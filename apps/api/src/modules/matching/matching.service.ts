/**
 * @businessplus/api - matching service
 *
 * The 3-Match algorithm: given a quote request, discover eligible
 * providers per item, score them, and persist a ranked top-3 as
 * `LeadAssignment` rows. Runs in the worker (Phase 7 File 7), not on
 * Vercel - a matching run can take longer than the 10s function cap,
 * and the worker has no such constraint.
 *
 * ARCHITECTURE - PURE CORE, DI SHELL
 *
 *   Every scoring component is a pure function (no I/O, no clock, no
 *   logger). The orchestration functions take a `MatchingDeps` object
 *   that carries the logger, the weights, and a `now()` clock. That
 *   makes the score math unit-testable against `CandidateProvider`
 *   stubs without a Mongo connection and without mocking `Date.now`.
 *
 * SCORING FORMULA
 *
 *   score = w.proximity     * proximityScore      // [0, 1]
 *         + w.rating        * ratingScore         // [0, 1]
 *         + w.experience    * experienceScore     // [0, 1]
 *         + w.freshness     * freshnessScore      // [0, 1]
 *         - w.activePenalty * activeLeadLoad      // [0, 1]
 *
 *   Components are normalized to [0, 1] before weighting, so the
 *   weights represent relative importance (see matching-weights.ts).
 *   The score can go slightly negative when activePenalty dominates
 *   - that is intended: a heavily-loaded, far, low-rated provider
 *   should rank below an idle, near, well-rated one even if the
 *   comparison is marginal.
 *
 * CANDIDATE ELIGIBILITY - TWO FILTERS, TWO LAYERS
 *
 *   1. Hard filters in the repository query:
 *        - ProviderProfile.status === 'active'
 *        - ProviderProfile.cityId === job.cityId
 *        - ProviderProfile.services contains item.serviceId
 *        - distance to job <= cityRadiusMeters
 *
 *   2. Soft filters in this service (post-discovery):
 *        - rating < MINIMUM_ACCEPTABLE_RATING AND ratingCount > 0 -> exclude
 *        - provider already has a non-terminal assignment on this item
 *          -> exclude (rerun idempotency)
 *
 * TOP-N SELECTION - DETERMINISTIC TIE-BREAKING
 *
 *   Sort by score desc, then distance asc, then providerId asc.
 *   The third tie-breaker guarantees a total order for any input set,
 *   which matters when the worker is reprocessing a job and must land
 *   on the same shortlist twice. Uses an epsilon on the score
 *   comparison so floating-point noise doesn't defeat the distance
 *   tie-break.
 *
 * STATE MACHINE - TRANSITIONS IN ONE PLACE
 *
 *   `VALID_TRANSITIONS` is the exhaustive table of legal moves for
 *   `LeadState`. Every state transition (viewed, quoted, won, ...)
 *   flows through `applyStateTransition`, which:
 *     1. Reads the current assignment (to capture fromState).
 *     2. Rejects the transition if not in the table.
 *     3. Computes which timestamp field (notifiedAt / viewedAt /
 *        closedAt) to stamp based on the target state.
 *     4. Optionally stamps `quotationId` when the caller supplies it
 *        via metadata (see "QUOTATION ID PLUMBING" below).
 *     5. Updates the assignment atomically.
 *     6. Appends a `LeadEvent` audit row.
 *
 *   The audit write is not transactional with the update - see the
 *   "event-write discipline" note in `applyStateTransition`. The
 *   failure mode (assignment moved, no event) is recoverable via
 *   reconciliation; the opposite (event with no update) is not, so
 *   the update goes first.
 *
 * QUOTATION ID PLUMBING (Phase 9 fix)
 *
 *   The `quoted` state semantically means "a quotation has been
 *   submitted for this lead". The `LeadAssignment.quotationId` field
 *   is the FK reference to that quotation. Before this fix, the
 *   transition wrote `state: 'quoted'` but left `quotationId: null`,
 *   which broke the idempotency guard in
 *   `quotation.service.createQuotation` (its step 6 fast-path check
 *   reads `assignment.quotationId`).
 *
 *   The fix: `applyStateTransition` recognizes a well-known key
 *   `metadata.quotationId` (a valid ObjectId string) and writes it to
 *   `LeadAssignment.quotationId` in the SAME atomic update as
 *   `state`. This keeps the transition and the FK reference as one
 *   event, closing the window where `state === 'quoted'` but
 *   `quotationId === null`.
 *
 *   BACKWARD COMPATIBILITY: `metadata.quotationId` is optional.
 *   Callers that do not set it (decline, implicit-view, expiry sweep,
 *   admin reruns) produce a byte-identical patch to pre-fix behavior.
 *   The signature is unchanged.
 *
 *   SCOPE: the convention only applies to transitions whose metadata
 *   carries a `quotationId` field. Other metadata keys (`reason`,
 *   `note`, etc.) remain pure audit data - they go to the LeadEvent
 *   only, never to the assignment document.
 *
 * INJECTED DEPENDENCIES - WHY `now()`
 *
 *   Freshness scoring compares `lastLeadAt` against the wall clock.
 *   Passing `now()` through `MatchingDeps` lets tests pin time to a
 *   fixed instant and assert exact scores without flakiness. The
 *   default is `() => new Date()`.
 *
 * QUOTE REQUEST MODEL - DIRECT IMPORT, FLAGGED
 *
 *   This file imports `QuoteRequest` directly rather than going through
 *   `quote-request.repository.ts`. That repository currently exposes
 *   owner-scoped reads (findByIdForCustomer) but not a generic
 *   `findById(id)` - the matching engine runs as the system, not on
 *   behalf of a customer. Adding `findById(id)` to the quote-request
 *   repository is a Phase 7 candidate refactor; until then, this
 *   direct read is a documented exception.
 *
 * PROVIDER-FACING LEAD OPERATIONS (Phase 8.2)
 *
 *   The service now has TWO responsibilities:
 *
 *     1. MATCHING ENGINE (internal) - triggered by the worker.
 *        `runMatchingForQuoteRequest`, `runMatchingForItem`,
 *        `applyStateTransition`.
 *
 *     2. PROVIDER LEAD SURFACE (external) - triggered by HTTP handlers.
 *        `listProviderLeads`, `getProviderLeadDetail`,
 *        `declineLeadAsProvider`.
 *
 *   Same domain (leads), so same file. If a third responsibility
 *   appears (notifications, analytics, admin tooling), split into
 *   `matching-engine.service.ts` + `provider-leads.service.ts`.
 *
 * TIER MASKING - PHASE 8.2 APPROXIMATION
 *
 *   The wire contract (`ProviderLeadView` in `matching.ts`) describes
 *   tier-based masking:
 *
 *     full     -> all fields visible
 *     limited  -> address street-level data nulled, formData visible
 *     inactive -> street-level nulled, formData empty, note hidden
 *
 *   Phase 8.2 reads `tier` directly from `ProviderProfile.tier` (a
 *   cached field). Phase 8.4 introduces a real entitlement service that
 *   composes subscription + quota + platform-mode into a single
 *   `Entitlement` object; the masking function will read from that
 *   instead. The masking *shape* - what each tier hides - is already
 *   final.
 *
 * LOGGING - INJECTED INTERFACE, NOT PINO
 *
 *   `MatchingLogger` matches pino's call signature so the worker can
 *   pass its own logger without this file importing pino. Provider-
 *   facing HTTP operations use a console-backed fallback - acceptable
 *   for Phase 8.2, since `pino-http` already logs the request lifecycle
 *   at the middleware layer.
 *
 * NOTIFICATION ENQUEUE (Phase 12)
 *
 *   Immediately after `insertAssignments` succeeds for an item, this
 *   service enqueues one `notifications.send_lead_assigned` job per
 *   new assignment via the shared `bullmq-producer.enqueue` API. The
 *   enqueue is NON-FATAL - the assignment already exists on disk, and
 *   the `maintenance.expire_leads` sweep (Phase 12) cleans up any
 *   lead that was never successfully notified. Same posture as the
 *   matching-enqueue in `quote-request.service.ts` Step 9.
 *
 *   Runs in the worker transitively: `matching.job.ts` deep-imports
 *   this file, and `bullmq-producer.ts` creates its own cached
 *   `Queue('notifications')` instance on demand. That is a second
 *   ioredis connection beyond the worker's main one, matching the
 *   worker's existing pattern for the `maintenance` queue.
 *
 * ESM import note:
 *   `Types` is imported as a value (not `import type`) because this
 *   service constructs ObjectIds at runtime from string inputs (the
 *   queue job payload carries strings, not ObjectIds). See Lesson #16.
 */

import { Types } from 'mongoose';

import {
  DEFAULT_MATCHING_WEIGHTS,
  ACTIVE_LEAD_SATURATION,
  EXPERIENCE_CAP,
  FRESHNESS_WINDOW_DAYS,
  MINIMUM_ACCEPTABLE_RATING,
  NEW_PROVIDER_JOB_THRESHOLD,
} from '@businessplus/shared-config';

import { ApiError } from '../../shared/core/ApiError';
import { QuoteRequest } from '../../shared/models/QuoteRequest.model';
import { enqueue } from '../../shared/queue/bullmq-producer';

import * as providerRepo from '../provider/provider.repository';
import { hasPaidPlan, loadContactCards } from '../subscription/contact-access';

import {
  countActiveAssignments,
  findAssignmentById,
  findAssignmentsByItem,
  findAssignmentsByProvider,
  findCandidates,
  insertAssignments,
  insertEvent,
  updateAssignmentState,
  type CandidateProvider,
  type InsertAssignmentInput,
  type UpdateAssignmentStateInput,
} from './matching.repository';

import type {
  LeadCustomerContact,
  LeadState,
  MatchingWeights,
  Paginated,
  ProviderLeadAddressView,
  ProviderLeadView,
  SubscriptionTier,
} from '@businessplus/shared-types';
import type { LeadAssignmentDocument } from '../../shared/models/LeadAssignment.model';
import type {
  QuoteRequestItemSubdoc,
  QuoteRequestSchema,
} from '../../shared/models/QuoteRequest.model';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * How many providers to shortlist per item. The 3-Match algorithm's
 * namesake. Changing this changes the shape of the product (more
 * competing quotes per job = more customer value = more provider
 * frustration), so it is a constant here, not a config knob.
 */
const MATCH_TARGET_SIZE = 3;

/**
 * The set of terminal lead states. A lead in one of these has closed
 * and cannot transition further. Declared locally because the
 * `@businessplus/shared-types` package does not yet export
 * `TerminalLeadState`; the two-model duplication of this list
 * (`LeadAssignment.model.ts`, `LeadEvent.model.ts`) is intentional -
 * see the file headers there.
 */
const TERMINAL_LEAD_STATES: readonly LeadState[] = [
  'won',
  'lost',
  'expired',
  'declined',
];

/**
 * The exhaustive transition table for `LeadState`. Every legal move
 * from every state is listed here. Terminal states map to the empty
 * array - the absence of an entry is a bug, not a policy choice.
 *
 * `satisfies Record<LeadState, readonly LeadState[]>` makes the table
 * compiler-checked: adding a member to `LeadState` without adding its
 * outgoing edges here fails to compile.
 *
 * The `as const` preserves literal-tuple precision for callers who
 * want it, but note that indexing by a union-typed `LeadState` yields
 * a union of tuples whose `.includes()` collapses to `never`. Consumers
 * widen the lookup result to `readonly LeadState[]` before calling
 * `.includes()` - see `applyStateTransition` for the pattern.
 */
const VALID_TRANSITIONS = {
  assigned: ['notified', 'expired', 'declined'],
  notified: ['viewed', 'expired', 'declined'],
  viewed: ['quoted', 'expired', 'declined'],
  quoted: ['shortlisted', 'won', 'lost', 'expired'],
  shortlisted: ['won', 'lost', 'expired'],
  won: [],
  lost: [],
  expired: [],
  declined: [],
} as const satisfies Record<LeadState, readonly LeadState[]>;

/**
 * Epsilon for score comparison during sort. Two scores within this
 * distance are treated as equal, letting the distance tie-breaker
 * decide the order. Without it, floating-point noise from the
 * weighted sum could arbitrarily order two providers who are
 * functionally tied.
 */
const SCORE_EPSILON = 1e-9;

const MS_PER_DAY = 1000 * 60 * 60 * 24;

// -----------------------------------------------------------------------------
// Injected dependencies
// -----------------------------------------------------------------------------

/**
 * Minimal logging interface. Matches pino's `(obj, msg)` call
 * signature so the worker can pass its own pino instance without this
 * file importing pino. Tests pass a no-op.
 */
export interface MatchingLogger {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
}

/**
 * Everything the matching service needs from the outside world. Kept
 * deliberately small - if a new dependency creeps in (a cache, an
 * HTTP client), that's a signal the service is doing too much.
 */
export interface MatchingDeps {
  readonly logger: MatchingLogger;
  readonly weights: MatchingWeights;
  readonly now: () => Date;
}

/**
 * Fallback deps for provider-facing HTTP operations.
 *
 * The HTTP path does not naturally have a `MatchingDeps` object - the
 * request handler receives `req` and `res`, not a scoring context. For
 * read operations (list, detail) no scoring happens, so a fallback is
 * sufficient. For the `decline` transition, `applyStateTransition` uses
 * the logger to record the transition - the console-backed adapter
 * below emits that line in a both `console.warn`-safe and grep-friendly
 * format. `pino-http` independently logs the full request lifecycle.
 *
 * If log quality becomes critical for provider operations, refactor
 * to accept a deps param from the controller and pass `req.log`.
 */
const FALLBACK_DEPS: MatchingDeps = {
  logger: {
    info: (obj, msg) => console.warn(`[matching] ${msg}`, obj),
    warn: (obj, msg) => console.warn(`[matching] ${msg}`, obj),
    error: (obj, msg) => console.error(`[matching] ${msg}`, obj),
  },
  weights: DEFAULT_MATCHING_WEIGHTS,
  now: () => new Date(),
};

// -----------------------------------------------------------------------------
// Pure scoring components
// -----------------------------------------------------------------------------

/**
 * Linear falloff from 1.0 at the job's location to 0.0 at the
 * city-radius boundary. Candidates beyond the boundary never reach
 * this function - the repository's `maxDistance` filters them out.
 *
 * Linear (not exponential) because proximity is a blunt signal at
 * our scale; a provider 500m away is not meaningfully better than
 * one 800m away, and exponential would over-weight the difference.
 */
export function computeProximityScore(
  distanceMeters: number,
  cityRadiusMeters: number,
): number {
  if (cityRadiusMeters <= 0) {
    return 0;
  }
  const ratio = distanceMeters / cityRadiusMeters;
  if (ratio >= 1) {
    return 0;
  }
  return 1 - ratio;
}

/**
 * Rating component. An unrated provider (ratingCount === 0) is
 * treated as neutral (0.5) - they get a shot, but do not outrank a
 * proven 4.8. A rated provider below `MINIMUM_ACCEPTABLE_RATING` is
 * scored at 0 (and excluded upstream by `isEligible`). A rated
 * provider at or above the floor scales linearly to 1.0 at a perfect
 * 5.0 rating.
 */
export function computeRatingScore(
  rating: number,
  ratingCount: number,
): number {
  if (ratingCount === 0) {
    return 0.5;
  }
  if (rating < MINIMUM_ACCEPTABLE_RATING) {
    return 0;
  }
  const span = 5.0 - MINIMUM_ACCEPTABLE_RATING;
  if (span <= 0) {
    return 1;
  }
  const normalized = (rating - MINIMUM_ACCEPTABLE_RATING) / span;
  return Math.min(1, Math.max(0, normalized));
}

/**
 * Experience component. Logarithmic so that a 500-job veteran is
 * meaningfully ahead of a 50-job newcomer, but not overwhelmingly so.
 * Providers below `NEW_PROVIDER_JOB_THRESHOLD` are halved - a small
 * penalty that says "unproven" without excluding them.
 */
export function computeExperienceScore(completedJobs: number): number {
  const denominator = Math.log1p(EXPERIENCE_CAP);
  if (denominator <= 0) {
    return 0;
  }
  const raw = Math.log1p(Math.max(0, completedJobs)) / denominator;
  const capped = Math.min(1, Math.max(0, raw));
  if (completedJobs < NEW_PROVIDER_JOB_THRESHOLD) {
    return capped * 0.5;
  }
  return capped;
}

/**
 * Freshness component. A provider who has never received a lead
 * scores 0 - we have no signal that they are currently active. A
 * provider who received a lead yesterday scores near 1. A provider
 * whose last lead was `FRESHNESS_WINDOW_DAYS` ago (or older) scores 0.
 */
export function computeFreshnessScore(
  lastLeadAt: Date | null,
  now: Date,
): number {
  if (lastLeadAt === null) {
    return 0;
  }
  const elapsedMs = now.getTime() - lastLeadAt.getTime();
  if (elapsedMs <= 0) {
    return 1;
  }
  const daysSince = elapsedMs / MS_PER_DAY;
  if (daysSince >= FRESHNESS_WINDOW_DAYS) {
    return 0;
  }
  return 1 - daysSince / FRESHNESS_WINDOW_DAYS;
}

/**
 * Active-lead penalty. A provider with no open leads scores 0
 * penalty; a provider at `ACTIVE_LEAD_SATURATION` (3) open leads
 * scores the maximum 1.0. The weighted subtraction in `scoreCandidate`
 * converts this into a preference for less-loaded providers without
 * excluding anyone.
 */
export function computeActivePenalty(activeLeadCount: number): number {
  if (ACTIVE_LEAD_SATURATION <= 0) {
    return 0;
  }
  const ratio = activeLeadCount / ACTIVE_LEAD_SATURATION;
  return Math.min(1, Math.max(0, ratio));
}

/**
 * Context passed to `scoreCandidate` - bundles the wall clock, the
 * weights, and the reference distance used by the proximity component.
 * Kept as a single object so adding a sixth component later does not
 * change the function signature.
 */
export interface ScoringContext {
  readonly weights: MatchingWeights;
  readonly cityRadiusMeters: number;
  readonly now: Date;
}

/**
 * Final weighted score for one candidate. Pure - no I/O, no clock,
 * no logger. The `activeLeadCount` is passed in (the caller batched
 * the count queries) rather than fetched here so this remains a
 * unit-testable function of its inputs.
 */
export function scoreCandidate(
  candidate: CandidateProvider,
  activeLeadCount: number,
  ctx: ScoringContext,
): number {
  const proximity = computeProximityScore(
    candidate.distanceMeters,
    ctx.cityRadiusMeters,
  );
  const rating = computeRatingScore(candidate.rating, candidate.ratingCount);
  const experience = computeExperienceScore(candidate.completedJobs);
  const freshness = computeFreshnessScore(candidate.lastLeadAt, ctx.now);
  const activePenalty = computeActivePenalty(activeLeadCount);

  return (
    ctx.weights.proximity * proximity +
    ctx.weights.rating * rating +
    ctx.weights.experience * experience +
    ctx.weights.freshness * freshness -
    ctx.weights.activePenalty * activePenalty
  );
}

/**
 * A candidate is eligible for shortlisting if they have no reviews
 * (unrated, trusted) or their rating is at/above the minimum
 * acceptable floor. Providers below the floor with at least one
 * review are excluded entirely - see matching-weights.ts for the
 * rationale ("prevents 1-star averages from being matched at all").
 */
export function isEligible(candidate: CandidateProvider): boolean {
  if (candidate.ratingCount === 0) {
    return true;
  }
  return candidate.rating >= MINIMUM_ACCEPTABLE_RATING;
}

// -----------------------------------------------------------------------------
// State transitions
// -----------------------------------------------------------------------------

/**
 * The actor performing a state transition. `id` is null when the
 * actor is `system` (matching, expiry sweep). The union mirrors the
 * `actorType` field on `LeadEvent`.
 */
export interface StateTransitionActor {
  readonly id: Types.ObjectId | null;
  readonly type: 'system' | 'provider' | 'customer' | 'admin';
}

/**
 * Return true if the given state is terminal - no further transitions
 * allowed. Uses a linear scan of `TERMINAL_LEAD_STATES`; the list has
 * four entries, so a `Set` is overkill.
 */
function isTerminalState(state: LeadState): boolean {
  return TERMINAL_LEAD_STATES.includes(state);
}

/**
 * Apply a state transition to a lead assignment and append the
 * corresponding `LeadEvent`. Returns the updated assignment, or
 * `null` if the ID did not resolve.
 *
 * Throws on an illegal transition - that is a programming error
 * (e.g. trying to transition a `won` lead), not a runtime data
 * condition. Callers who want to defensively skip should check
 * `currentState` themselves via `findAssignmentById`.
 *
 * QUOTATION ID PLUMBING:
 *   When `metadata.quotationId` is a valid ObjectId string, it is
 *   written to `LeadAssignment.quotationId` in the same atomic update
 *   as `state`. This is the ONLY metadata key with structural meaning
 *   - every other key (`reason`, `note`, ...) is audit-only and goes
 *   to the `LeadEvent` document but not to the assignment. See the
 *   file header ("QUOTATION ID PLUMBING").
 *
 *   If the metadata omits `quotationId` or supplies a malformed one,
 *   the patch is produced WITHOUT that field, matching pre-Phase-9
 *   behavior. Existing callers (decline, implicit-view, expiry sweep,
 *   admin reruns) are unaffected.
 *
 * EVENT-WRITE DISCIPLINE:
 *   The assignment update runs first; the event write runs second.
 *   If the event write fails, the assignment has moved but the audit
 *   trail has a gap - recoverable by a future reconciliation pass.
 *   The reverse order (event first, update fails) would leave an
 *   event describing a transition that never happened, which is
 *   worse: it makes the audit trail lie. Fail in the recoverable
 *   direction.
 */
export async function applyStateTransition(
  assignmentId: Types.ObjectId,
  toState: LeadState,
  actor: StateTransitionActor,
  metadata: Record<string, unknown>,
  deps: MatchingDeps,
): Promise<LeadAssignmentDocument | null> {
  const current = await findAssignmentById(assignmentId);
  if (current === null) {
    deps.logger.warn(
      { assignmentId: String(assignmentId), toState },
      'matching.transition.missing_assignment',
    );
    return null;
  }

  const fromState = current.state as LeadState;
  // Widened from the literal-tuple union produced by indexing the
  // `as const` transition table. Without this annotation, `.includes()`
  // collapses to a `never` parameter (TS2345) because the union of
  // tuple types has no common element type.
  const allowed: readonly LeadState[] = VALID_TRANSITIONS[fromState];
  if (!allowed.includes(toState)) {
    throw new Error(
      `matching: illegal transition ${fromState} -> ${toState} on ` +
        `assignment ${String(assignmentId)}`,
    );
  }

  const nowDate = deps.now();

  // -- Optional: quotationId stamp --
  //
  // Recognized ONLY when the caller supplied a valid ObjectId string
  // under `metadata.quotationId`. Guards against three cases:
  //   1. Caller did not supply the key (most transitions).
  //   2. Caller supplied a non-string value (malformed).
  //   3. Caller supplied a string that is not a valid ObjectId.
  // In all three cases, the field is simply not written - the patch
  // stays byte-identical to the pre-Phase-9 shape. See the JSDoc
  // above and the file header.
  const rawQuotationId = metadata.quotationId;
  const quotationIdToStamp: Types.ObjectId | null =
    typeof rawQuotationId === 'string' &&
    Types.ObjectId.isValid(rawQuotationId)
      ? new Types.ObjectId(rawQuotationId)
      : null;

  const patch: UpdateAssignmentStateInput = {
    id: assignmentId,
    toState,
    ...(toState === 'notified' ? { notifiedAt: nowDate } : {}),
    ...(toState === 'viewed' ? { viewedAt: nowDate } : {}),
    ...(isTerminalState(toState) ? { closedAt: nowDate } : {}),
    ...(quotationIdToStamp !== null
      ? { quotationId: quotationIdToStamp }
      : {}),
  };

  const updated = await updateAssignmentState(patch);
  if (updated === null) {
    return null;
  }

  await insertEvent({
    leadAssignmentId: updated._id,
    quoteRequestId: updated.quoteRequestId,
    itemId: updated.itemId,
    providerId: updated.providerId,
    fromState,
    toState,
    actorId: actor.id,
    actorType: actor.type,
    metadata,
  });

  deps.logger.info(
    {
      assignmentId: String(updated._id),
      fromState,
      toState,
      actorType: actor.type,
      quotationId:
        quotationIdToStamp !== null ? quotationIdToStamp.toString() : null,
    },
    'matching.transition.applied',
  );

  return updated;
}

// -----------------------------------------------------------------------------
// Notification enqueue (Phase 12)
// -----------------------------------------------------------------------------

/**
 * Enqueue one `notifications.send_lead_assigned` job per freshly
 * inserted assignment.
 *
 * NON-FATAL - see the file header ("NOTIFICATION ENQUEUE (Phase 12)").
 * Each enqueue is independently try/caught: a Redis failure on one
 * assignment must not skip the notifications for the others. The
 * assignment document is the source of truth; a missed notification
 * is recoverable via the maintenance sweep that eventually expires
 * un-acted leads.
 *
 * The `idempotencyKey` is `notify-lead-<assignmentObjectId>` - no
 * colon (BullMQ delimiter), derived from a stable business identifier,
 * so a retried enqueue is a no-op while the job is still pending.
 */
async function enqueueLeadAssignedNotifications(
  assignments: readonly LeadAssignmentDocument[],
  deps: MatchingDeps,
): Promise<void> {
  for (const assignment of assignments) {
    const assignmentId = assignment._id.toString();
    try {
      await enqueue(
        'notifications.send_lead_assigned',
        {
          leadAssignmentId: assignmentId,
          quoteRequestId: assignment.quoteRequestId.toString(),
          itemId: assignment.itemId.toString(),
          providerId: assignment.providerId.toString(),
          rank: assignment.rank,
        },
        {
          idempotencyKey: `notify-lead-${assignmentId}`,
        },
      );
    } catch (err) {
      deps.logger.warn(
        {
          err: err instanceof Error ? err.message : String(err),
          assignmentId,
        },
        'matching.item.notification_enqueue_failed',
      );
    }
  }
}

// -----------------------------------------------------------------------------
// Orchestration - matching engine entry points
// -----------------------------------------------------------------------------

/**
 * Input to `runMatchingForQuoteRequest`. `cityRadiusMeters` comes from
 * the caller because this service does not read the `City` model -
 * the worker loads the city once and passes the radius in, keeping
 * matching's read surface minimal.
 */
export interface RunMatchingInput {
  readonly quoteRequestId: string;
  readonly cityRadiusMeters: number;
}

/**
 * Per-item summary of a matching run. Mirrors the `MatchingRunResult`
 * contract shape from `@businessplus/shared-types` (a future phase
 * will persist a subset of these on the quote request's
 * `matchingSummary`).
 */
export interface ItemMatchResult {
  readonly itemId: string;
  readonly candidateCount: number;
  readonly assignedCount: number;
  readonly shortfall: boolean;
  readonly durationMs: number;
  readonly assignments: readonly LeadAssignmentDocument[];
}

/**
 * Top-level result of a matching run across all items on a quote
 * request.
 */
export interface RunMatchingResult {
  readonly quoteRequestId: string;
  readonly ranAt: Date;
  readonly itemResults: readonly ItemMatchResult[];
}

/**
 * Run matching for every item on a quote request.
 *
 * Loads the quote request once, then runs per-item matching
 * sequentially. Sequential (not parallel) deliberately: a single
 * worker process handles one job at a time, and parallel item
 * matching would multiply the DB load without a wall-clock benefit
 * - the items are small, and the bottleneck is provider-profile
 * candidate discovery, not CPU.
 *
 * Returns a summary even when the quote request has already been
 * matched or partially matched - every item is attempted, and the
 * per-item repository-level idempotency (excluding non-terminal
 * existing assignments) makes reruns safe.
 */
export async function runMatchingForQuoteRequest(
  input: RunMatchingInput,
  deps: MatchingDeps,
): Promise<RunMatchingResult> {
  const ranAt = deps.now();

  if (!Types.ObjectId.isValid(input.quoteRequestId)) {
    deps.logger.warn(
      { quoteRequestId: input.quoteRequestId },
      'matching.run.invalid_id',
    );
    return {
      quoteRequestId: input.quoteRequestId,
      ranAt,
      itemResults: [],
    };
  }

  const quoteRequest = await QuoteRequest.findById(
    new Types.ObjectId(input.quoteRequestId),
  )
    .lean<QuoteRequestSchema>()
    .exec();

  if (quoteRequest === null) {
    deps.logger.warn(
      { quoteRequestId: input.quoteRequestId },
      'matching.run.quote_request_not_found',
    );
    return {
      quoteRequestId: input.quoteRequestId,
      ranAt,
      itemResults: [],
    };
  }

  const itemResults: ItemMatchResult[] = [];

  for (const item of quoteRequest.items) {
    const result = await runMatchingForItem(
      quoteRequest,
      item,
      input.cityRadiusMeters,
      deps,
    );
    itemResults.push(result);
  }

  deps.logger.info(
    {
      quoteRequestId: String(quoteRequest._id),
      refNumber: quoteRequest.refNumber,
      itemCount: itemResults.length,
      totalAssigned: itemResults.reduce((n, r) => n + r.assignedCount, 0),
    },
    'matching.run.completed',
  );

  return {
    quoteRequestId: String(quoteRequest._id),
    ranAt,
    itemResults,
  };
}

/**
 * Run matching for a single item on a quote request.
 *
 * Exported separately from the top-level runner because the admin
 * rerun flow (`matching.rerun_for_item` queue job) targets a single
 * item, not the whole request. Reruns are idempotent: providers with
 * a non-terminal assignment on this item are excluded from the
 * candidate set, so the second run only considers new providers.
 *
 * Phase 12 adds the notification enqueue hook immediately after a
 * successful `insertAssignments` - see
 * `enqueueLeadAssignedNotifications`.
 */
export async function runMatchingForItem(
  quoteRequest: QuoteRequestSchema,
  item: QuoteRequestItemSubdoc,
  cityRadiusMeters: number,
  deps: MatchingDeps,
): Promise<ItemMatchResult> {
  const startMs = deps.now().getTime();
  const itemIdObj = new Types.ObjectId(item.id);

  // Exclude providers who already hold a non-terminal assignment on
  // this item. Terminal assignments (expired/lost/declined) do not
  // disqualify - a provider who declined yesterday could be a better
  // match today if supply improved.
  const existing = await findAssignmentsByItem(quoteRequest._id, itemIdObj);
  const excludeProviderIds = existing
    .filter((a) => !TERMINAL_LEAD_STATES.includes(a.state as LeadState))
    .map((a) => a.providerId);

  const candidates = await findCandidates({
    serviceId: item.service.serviceId,
    cityId: quoteRequest.cityId,
    jobGeoPoint: quoteRequest.address.geoPoint,
    maxDistanceMeters: cityRadiusMeters,
    excludeProviderIds,
  });

  const eligible = candidates.filter(isEligible);

  // Per-candidate active-lead lookup. Parallelised because the
  // per-item candidate set is small (bounded by the repo's
  // MAX_CANDIDATES_PER_ITEM = 50). If this ever becomes a hot spot,
  // replace with a single $group aggregation over the candidate IDs.
  const scoringCtx: ScoringContext = {
    weights: deps.weights,
    cityRadiusMeters,
    now: deps.now(),
  };
  const scored = await Promise.all(
    eligible.map(async (candidate) => {
      const activeLeadCount = await countActiveAssignments(candidate.providerId);
      return {
        candidate,
        activeLeadCount,
        score: scoreCandidate(candidate, activeLeadCount, scoringCtx),
      };
    }),
  );

  // Sort by score desc, then distance asc, then providerId asc.
  // The third key gives a total order for any input, so reprocessing
  // a job lands on the same shortlist even under tied scores and
  // tied distances.
  const sorted = [...scored].sort((a, b) => {
    if (Math.abs(b.score - a.score) > SCORE_EPSILON) {
      return b.score - a.score;
    }
    if (a.candidate.distanceMeters !== b.candidate.distanceMeters) {
      return a.candidate.distanceMeters - b.candidate.distanceMeters;
    }
    return String(a.candidate.providerId).localeCompare(
      String(b.candidate.providerId),
    );
  });

  const topN = sorted.slice(0, MATCH_TARGET_SIZE);

  const insertPayloads: InsertAssignmentInput[] = topN.map((entry, idx) => ({
    quoteRequestId: quoteRequest._id,
    itemId: itemIdObj,
    refNumber: quoteRequest.refNumber,
    providerId: entry.candidate.providerId,
    cityId: quoteRequest.cityId,
    rank: idx + 1,
    score: entry.score,
    distanceMeters: entry.candidate.distanceMeters,
    tierAtAssignment: entry.candidate.tier,
  }));

  const assignments: readonly LeadAssignmentDocument[] =
    insertPayloads.length > 0
      ? await insertAssignments(insertPayloads)
      : [];

  // -- Phase 12 - enqueue notification jobs --
  //
  // Runs AFTER the assignments have been persisted. Non-fatal by
  // design: the row exists; a missed notification is recovered by
  // the `maintenance.expire_leads` sweep when the lead ages out.
  // Per-assignment try/catch is inside the helper.
  await enqueueLeadAssignedNotifications(assignments, deps);

  const durationMs = deps.now().getTime() - startMs;
  const assignedCount = assignments.length;
  const shortfall = assignedCount < MATCH_TARGET_SIZE;

  if (shortfall) {
    deps.logger.warn(
      {
        quoteRequestId: String(quoteRequest._id),
        refNumber: quoteRequest.refNumber,
        itemId: item.id,
        serviceName: item.service.serviceName,
        candidateCount: candidates.length,
        eligibleCount: eligible.length,
        assignedCount,
      },
      'matching.item.shortfall',
    );
  }

  deps.logger.info(
    {
      quoteRequestId: String(quoteRequest._id),
      itemId: item.id,
      candidateCount: candidates.length,
      eligibleCount: eligible.length,
      assignedCount,
      shortfall,
      durationMs,
    },
    'matching.item.completed',
  );

  return {
    itemId: item.id,
    candidateCount: candidates.length,
    assignedCount,
    shortfall,
    durationMs,
    assignments,
  };
}

// =============================================================================
// PROVIDER-FACING LEAD OPERATIONS (Phase 8.2)
//
// Read + decline surface that pairs with the matching engine above.
// Called from HTTP handlers in `matching.controller.ts`, not from the
// worker.
//
// MASKING ARCHITECTURE
//
//   Every read goes through `toProviderLeadView`, which applies tier
//   masking. The tier source is `ProviderProfile.tier` today; Phase 8.4
//   replaces this with a computed `Entitlement.tier`. The masking
//   contract itself (`ProviderLeadView` in shared-types) is stable.
//
// OWNERSHIP ENFORCEMENT
//
//   Every function verifies that the caller's userId matches the
//   assignment's `providerId`. A foreign assignment yields 404 (not
//   403) - same discipline as customer-scoped reads; we do not leak
//   the existence of other providers' leads.
// =============================================================================

/**
 * Input to `listProviderLeads`. Pagination is normalized by the
 * controller before reaching this layer - this function does not
 * apply defaults.
 */
export interface ListProviderLeadsInput {
  readonly states?: readonly LeadState[];
  readonly page: number;
  readonly pageSize: number;
}

/**
 * Fetch a page of the caller's own leads, masked per tier.
 *
 * Returns the full `ProviderLeadView` for each row rather than a
 * lightweight summary. Rationale: the view carries everything the
 * provider list UI needs (service name, category, masked address,
 * distance, state, timestamps) and the lead count per provider is
 * small (bounded by the matching engine's target of 3 per item).
 * Loading the parent QuoteRequest for each row is N extra reads; at
 * POC scale that is negligible. If a future provider accumulates
 * hundreds of leads, add a `ProviderLeadSummary` shape to the
 * contract and switch this endpoint to it.
 *
 * Assignments whose parent QuoteRequest is missing (data integrity
 * issue - should never happen since QRs are immutable once created)
 * are silently skipped. Logging a warning per row on a list endpoint
 * would be noisy; if the situation becomes common, a reconciliation
 * job should surface it, not the read path.
 */
export async function listProviderLeads(
  userId: string,
  input: ListProviderLeadsInput,
): Promise<Paginated<ProviderLeadView>> {
  // Verify the caller is a provider. A missing profile means either
  // a customer-role account reaching a provider-only route (should
  // have been blocked by middleware), or a provider whose profile was
  // hard-deleted by an admin.
  const profile = await providerRepo.findProfileByUserId(userId);
  if (!profile) {
    throw ApiError.notFound('Provider profile not found', {
      code: 'PROVIDER_PROFILE_NOT_FOUND',
    });
  }

  // Guard against a malformed userId reaching the repository. The
  // JWT-derived userId is always valid in practice, but a defensive
  // check here converts an "invalid id" case into a clean 404
  // instead of a Mongoose cast error.
  if (!Types.ObjectId.isValid(userId)) {
    return {
      items: [],
      page: input.page,
      pageSize: input.pageSize,
      totalItems: 0,
      totalPages: 1,
      hasNextPage: false,
      hasPrevPage: false,
    };
  }

  const result = await findAssignmentsByProvider(
    new Types.ObjectId(userId),
    {
      ...(input.states !== undefined ? { states: input.states } : {}),
      page: input.page,
      pageSize: input.pageSize,
    },
  );

  // Deduplicate QuoteRequest IDs - a single QR can produce multiple
  // assignments (one per item), and we should not re-read it.
  const qrIds = Array.from(
    new Set(result.items.map((a) => a.quoteRequestId.toString())),
  ).map((s) => new Types.ObjectId(s));

  const qrMap = await loadQuoteRequestMap(qrIds);

  // Paid-plan contact sharing -- see subscription/contact-access.ts.
  const contacts = (await hasPaidPlan(userId))
    ? await loadContactCards(
        [...qrMap.values()].map((qr) => qr.customerId.toString()),
      )
    : null;

  const items: ProviderLeadView[] = [];
  for (const assignment of result.items) {
    const qr = qrMap.get(assignment.quoteRequestId.toString());
    if (!qr) {
      continue;
    }
    const view = toProviderLeadView(
      assignment,
      qr,
      profile.tier,
      contacts?.get(qr.customerId.toString()) ?? null,
    );
    if (view) {
      items.push(view);
    }
  }

  const totalPages = Math.max(1, Math.ceil(result.totalItems / input.pageSize));

  return {
    items,
    page: input.page,
    pageSize: input.pageSize,
    totalItems: result.totalItems,
    totalPages,
    hasNextPage: input.page < totalPages,
    hasPrevPage: input.page > 1,
  };
}

/**
 * Fetch a single lead in masked detail form.
 *
 * Ownership is enforced by comparing the authenticated userId against
 * the assignment's `providerId`. A foreign assignment yields 404 - we
 * do not distinguish "does not exist" from "belongs to another
 * provider", matching the ownership-scoping discipline used everywhere
 * else in the codebase.
 */
export async function getProviderLeadDetail(
  assignmentId: string,
  userId: string,
): Promise<ProviderLeadView> {
  if (!Types.ObjectId.isValid(assignmentId)) {
    throw ApiError.notFound('Lead not found', { code: 'LEAD_NOT_FOUND' });
  }

  const assignment = await findAssignmentById(
    new Types.ObjectId(assignmentId),
  );
  if (assignment === null || assignment.providerId.toString() !== userId) {
    throw ApiError.notFound('Lead not found', { code: 'LEAD_NOT_FOUND' });
  }

  const profile = await providerRepo.findProfileByUserId(userId);
  if (!profile) {
    throw ApiError.notFound('Provider profile not found', {
      code: 'PROVIDER_PROFILE_NOT_FOUND',
    });
  }

  const qr = await QuoteRequest.findById(assignment.quoteRequestId)
    .lean<QuoteRequestSchema>()
    .exec();
  if (qr === null) {
    // Data-integrity anomaly: an assignment exists whose parent QR is
    // gone. Treat as not-found for the caller; the anomaly is a
    // reconciliation-job concern, not this endpoint's.
    throw ApiError.notFound('Lead not found', { code: 'LEAD_NOT_FOUND' });
  }

  // Paid-plan contact sharing -- see subscription/contact-access.ts.
  const customerContact = (await hasPaidPlan(userId))
    ? ((await loadContactCards([qr.customerId.toString()])).get(
        qr.customerId.toString(),
      ) ?? null)
    : null;

  const view = toProviderLeadView(assignment, qr, profile.tier, customerContact);
  if (view === null) {
    throw ApiError.notFound('Lead not found', { code: 'LEAD_NOT_FOUND' });
  }
  return view;
}

/**
 * Decline a lead. Transitions the assignment to `'declined'` and
 * appends a `LeadEvent`. The `reason` is optional and stored on the
 * event's `metadata` for audit purposes - it is not shown to the
 * customer.
 *
 * Idempotency: a second decline on an already-declined lead is a
 * no-op that returns the current view. This makes the endpoint safe
 * to retry (a flaky client should not see a 500 for a double-tap).
 *
 * Terminal states other than `'declined'` produce a 422 - a lead in
 * `won` / `lost` / `expired` cannot be declined; the state machine
 * forbids it. The check runs before `applyStateTransition` so the
 * service throws `ApiError` (client-friendly) rather than the raw
 * `Error` that the transition helper would raise.
 */
export async function declineLeadAsProvider(
  assignmentId: string,
  userId: string,
  reason: string | undefined,
): Promise<ProviderLeadView> {
  if (!Types.ObjectId.isValid(assignmentId)) {
    throw ApiError.notFound('Lead not found', { code: 'LEAD_NOT_FOUND' });
  }

  const assignment = await findAssignmentById(
    new Types.ObjectId(assignmentId),
  );
  if (assignment === null || assignment.providerId.toString() !== userId) {
    throw ApiError.notFound('Lead not found', { code: 'LEAD_NOT_FOUND' });
  }

  // Idempotent retry path. Returning the current view (masked per
  // tier) lets a flaky client reconcile without a follow-up read.
  if (assignment.state === 'declined') {
    return getProviderLeadDetail(assignmentId, userId);
  }

  // Terminal but not declined. The state machine forbids the
  // transition; convert to a client-friendly 422.
  if (TERMINAL_LEAD_STATES.includes(assignment.state as LeadState)) {
    throw ApiError.unprocessableEntity(
      'This lead has already closed',
      [`state: cannot decline a lead in state '${assignment.state}'`],
      { code: 'LEAD_ALREADY_CLOSED' },
    );
  }

  const metadata: Record<string, unknown> = {};
  if (reason !== undefined && reason.length > 0) {
    metadata.reason = reason;
  }

  const updated = await applyStateTransition(
    assignment._id,
    'declined',
    { id: new Types.ObjectId(userId), type: 'provider' },
    metadata,
    FALLBACK_DEPS,
  );

  if (updated === null) {
    // Transition helper could not find the assignment. Race with a
    // concurrent delete - extremely unlikely given assignments are
    // immutable once created, but defensively 404.
    throw ApiError.notFound('Lead not found', { code: 'LEAD_NOT_FOUND' });
  }

  // Re-fetch through the detail path so the returned view reflects
  // the updated state and any timestamp changes.
  return getProviderLeadDetail(assignmentId, userId);
}

// -----------------------------------------------------------------------------
// Provider-lead helpers (private)
// -----------------------------------------------------------------------------

/**
 * Load a set of QuoteRequests keyed by their string ID.
 *
 * Batched read - a single `find({ _id: { $in: ids } })` for the whole
 * set. Called by `listProviderLeads` after deduplicating the parent
 * IDs across the page. A QR missing from the returned map means the
 * document was deleted or its ObjectId was malformed; the caller
 * skips such rows silently.
 */
async function loadQuoteRequestMap(
  ids: readonly Types.ObjectId[],
): Promise<Map<string, QuoteRequestSchema>> {
  const map = new Map<string, QuoteRequestSchema>();
  if (ids.length === 0) {
    return map;
  }
  const rows = await QuoteRequest.find({ _id: { $in: ids } })
    .lean<QuoteRequestSchema[]>()
    .exec();
  for (const row of rows) {
    map.set(row._id.toString(), row);
  }
  return map;
}

/**
 * Map an assignment + its parent QuoteRequest to the wire view,
 * applying tier-based masking.
 *
 * Returns `null` when the assignment's `itemId` does not resolve to an
 * item on the QR. That is a data-integrity anomaly (items are
 * immutable on a persisted QR) - the caller decides whether to 404 or
 * skip. Returning `null` (rather than throwing) keeps the batch map
 * path simple and makes the detail path's 404 explicit.
 *
 * MASKING DETAILS - see the file header for the tier philosophy.
 * `full` sees everything; `limited` and `inactive` see a masked
 * address and no note; `inactive` additionally sees empty `formData`.
 * `canRespond` is computed from the state plus tier; a real entitlement
 * check (quota, platform mode) lands in Phase 8.4.
 *
 * QUOTEREQUESTID IS REQUIRED FOR QUOTATION SUBMISSION
 *   The wire view exposes `quoteRequestId` so the Web client can
 *   construct a valid `CreateQuotationInput` on the lead detail page.
 *   Both `quoteRequestId` and `itemId` are required fields on that
 *   input. Without this field, the provider cannot respond to a lead
 *   through the UI. See `ProviderLeadView` in shared-types for the
 *   full reasoning.
 */
function toProviderLeadView(
  assignment: LeadAssignmentDocument,
  qr: QuoteRequestSchema,
  tier: SubscriptionTier,
  customerContact: LeadCustomerContact | null,
): ProviderLeadView | null {
  const item = qr.items.find((i) => i.id === assignment.itemId.toString());
  if (!item) {
    return null;
  }

  const isFull = tier === 'full';
  const isInactive = tier === 'inactive';

  const address = toMaskedAddress(
    qr.address,
    assignment.distanceMeters,
    tier,
  );

  const isExpired =
    assignment.state === 'expired' || qr.expiresAt.getTime() < Date.now();

  const isTerminal =
    assignment.state === 'won' ||
    assignment.state === 'lost' ||
    assignment.state === 'declined' ||
    isExpired;

  const canRespond = !isInactive && !isTerminal;

  let cannotRespondReason: string | null = null;
  if (isInactive) {
    cannotRespondReason = 'Upgrade to a paid plan to respond to leads';
  } else if (isExpired) {
    cannotRespondReason = 'This lead has expired';
  } else if (isTerminal) {
    cannotRespondReason = 'This lead is no longer open';
  }

  return {
    leadAssignmentId: assignment._id.toString(),
    quoteRequestId: assignment.quoteRequestId.toString(),
    refNumber: assignment.refNumber,
    itemId: item.id,
    serviceName: item.service.serviceName,
    categoryName: item.service.categoryName,
    address,
    formData: isInactive ? {} : item.formData,
    customerNote: isFull ? qr.customerNote : null,
    attachmentCount: item.attachmentPublicIds.length,
    attachmentPublicIds: isInactive ? [] : [...item.attachmentPublicIds],
    canRespond,
    cannotRespondReason,
    state: assignment.state as LeadState,
    assignedAt: assignment.createdAt.toISOString(),
    expiresAt: qr.expiresAt.toISOString(),
    customerContact,
  };
}

/**
 * Build the masked address view for a given tier.
 *
 * `full` sees the full street-level address. `limited` and `inactive`
 * see the city name and distance only - street, building, and apt are
 * nulled. The `area` field is described in the contract as a
 * reverse-geocoded coarse indicator ("Dubai Marina"); reverse
 * geocoding is not implemented yet, so it is always null. Distance is
 * always visible - it is the sole location signal that all tiers
 * share, by design (see the contract's JSDoc for
 * `ProviderLeadAddressView`).
 */
function toMaskedAddress(
  qrAddress: QuoteRequestSchema['address'],
  distanceMeters: number,
  tier: SubscriptionTier,
): ProviderLeadAddressView {
  const isFull = tier === 'full';
  return {
    streetAddress: isFull ? qrAddress.streetAddress : null,
    buildingName: isFull ? qrAddress.buildingName : null,
    aptNo: isFull ? qrAddress.aptNo : null,
    cityName: qrAddress.cityName,
    area: null,
    distanceMeters,
  };
}