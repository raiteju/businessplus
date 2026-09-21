/**
 * @businessplus/api — quotation service
 *
 * Provider-side quotation submission and reads. The submission path is
 * the FIRST real consumer of the subscription subsystem's
 * `consumeResponseForQuotation` — everything Phase 8.4 built (entitlement
 * gate, quota counter, transactional credit debit, idempotency) is
 * exercised here in production for the first time.
 *
 * ═════════════════════════════════════════════════════════════════════
 * SCOPE — WHAT THIS FILE OWNS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Provider-side writes and reads:
 *
 *     1. createQuotation(providerId, input)
 *        The submission path. Validates the target, runs moderation,
 *        inserts the quotation, charges the provider via the
 *        subscription subsystem, bumps the QR counters, and fires the
 *        LeadAssignment state transition.
 *
 *     2. listProviderQuotations(providerId, page, pageSize)
 *        Paginated read of a provider's own quotations.
 *
 *     3. getProviderQuotationDetail(id, providerId)
 *        Single quotation with ownership enforcement.
 *
 *   NOT in this file (deferred to follow-up Phase 9 files):
 *
 *     - Customer-side accept / reject / best-value. The customer's
 *       award action cascades to the item's status, closes sibling
 *       quotations, and updates provider stats — a distinct concern
 *       with its own state machine. Slated for a follow-up.
 *
 *     - Withdraw. The LeadAssignment state machine has no
 *       `quoted → viewed` back-transition, so a provider who withdraws
 *       leaves the assignment at `quoted` and cannot re-quote the same
 *       lead. That is a state-machine limitation to fix before the
 *       withdraw endpoint ships.
 *
 *     - Expiry sweep. The repository has `findExpiredQuotations`;
 *       the caller (a scheduled job) is Phase 12.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ORDER OF OPERATIONS — WHY INSERT BEFORE CHARGE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The credit-charge idempotency key is `quotation-charge-{quotationId}`.
 *   `quotationId` is the MongoDB-generated `_id` of the quotation — it
 *   does not exist until the insert runs. Charging first would require
 *   pre-generating an ObjectId in the service and passing it to the
 *   repository as an explicit `_id`, which is a repository change.
 *
 *   Insert-first, charge-second, and on charge failure mark the
 *   inserted quotation as `rejected`. This ordering has three nice
 *   properties:
 *
 *     1. NO REPOSITORY CHANGE. Uses `insertQuotation` and
 *        `updateQuotationStatus` as shipped.
 *
 *     2. RETRYABLE AFTER ROLLBACK. A rejected quotation is NOT in the
 *        partial unique index's in-flight set
 *        (`submitted | viewed | shortlisted`), so a retry from the
 *        provider inserts cleanly.
 *
 *     3. BETTER AUDIT HANDFOOT. A tombstone row documents the failed
 *        attempt — a hard-delete would leave no trace.
 *
 *   The narrow window where this design is imperfect: if the charge
 *   fails AND the tombstone write ALSO fails, the quotation stays in
 *   `submitted` state and blocks a retry via the unique index. That is
 *   a rare crash window (two consecutive DB failures) recoverable via
 *   reconciliation; acceptable at POC scale. Documented for the
 *   follow-up phase.
 *
 * ═════════════════════════════════════════════════════════════════════
 * CHARGE DISCRIMINATION — ALL FOUR OUTCOMES ARE SUCCESS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `consumeResponseForQuotation` returns one of:
 *
 *     - `full_tier`          — subscription covers it; no counter.
 *     - `quota_consumed`     — limited-tier subscription slot used.
 *     - `credit_consumed`    — one credit debited.
 *     - `idempotent_replay`  — the same quotation was already charged.
 *
 *   With a fresh `quotationId` (MongoDB just generated it),
 *   `idempotent_replay` should never occur. All four outcomes mean
 *   "the provider paid" — the quotation row is committed, counters
 *   get bumped, and the state transition fires.
 *
 *   The service does NOT branch on outcome kind. The distinction
 *   matters to the subscription subsystem (its state changed), not to
 *   this caller. See the outcome contract in `subscription.service.ts`.
 *
 * ═════════════════════════════════════════════════════════════════════
 * IMPLICIT VIEW TRANSITION
 * ═════════════════════════════════════════════════════════════════════
 *
 *   A provider may submit a quotation directly from a `notified` lead
 *   without having first opened it. The state machine has no
 *   `notified → quoted` edge:
 *
 *       notified → viewed (implicit here) → quoted (explicit)
 *
 *   Both transitions write their own `LeadEvent`, which means the audit
 *   trail cleanly records "the submission act implicitly marked the
 *   lead viewed" via the `viewed` event's `metadata.reason`. This is
 *   the same discipline as an email client marking a thread read when
 *   you reply to it.
 *
 * ═════════════════════════════════════════════════════════════════════
 * MODERATION — TWO-STAGE WRITE WITH BACK-FILL
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `moderateTextAndLog` writes a ModerationLog row with `entityId`
 *   null (the quotation does not exist yet), returns `{ result, logId }`,
 *   and expects the caller to `backfillModerationEntity()` after the
 *   owning document is inserted. This file follows that discipline —
 *   the back-fill runs immediately after `insertQuotation` succeeds,
 *   so the log row is durably linked even if the subsequent charge
 *   fails.
 *
 *   `result.action === 'rejected'` aborts the submission with a 422
 *   BEFORE insertion. `result.action === 'redacted'` proceeds with
 *   `result.sanitized` as the stored message. `allowed` stores the
 *   sanitized text unchanged (it equals the input in that case).
 *
 * ═════════════════════════════════════════════════════════════════════
 * CURRENCY — PLATFORM DEFAULT (PHASE 9 LIMITATION)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The `CreateQuotationInput` contract has no currency field — the
 *   client submits only `amountMinor`. The service must derive the
 *   currency. Two candidates:
 *
 *     - City's currency (per-city, correct in a multi-currency world).
 *     - PlatformConfig.defaultCurrency (single value, wrong the moment
 *       two cities use different currencies).
 *
 *   At POC scale, all quotations for a given QR are city-scoped, and
 *   the platform's launch cities use different currencies (Dubai AED,
 *   NYC USD, Kathmandu NPR). Using the platform default is therefore
 *   INCORRECT the moment a non-default-currency city goes live.
 *
 *   Phase 9 ships with the platform default as a known limitation.
 *   The correct fix — a `currency` field on QuoteRequest populated at
 *   submit time from the City — is a Phase 10 refinement. Flagged
 *   here so it does not get lost.
 *
 * ═════════════════════════════════════════════════════════════════════
 * COUNTER BUMPS — DIRECT QuoteRequest WRITE, DOCUMENTED EXCEPTION
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The service bumps `QuoteRequest.totalQuotationCount` and the
 *   per-item `items[].quotationCount`, and flips the item's status to
 *   `quotations_received`. It does so via a direct `QuoteRequest.updateOne`
 *   rather than through the (nonexistent) quote-request repository.
 *   Same documented exception as `matching.service.ts` importing
 *   `QuoteRequest` directly — see its file header ("QUOTE REQUEST MODEL
 *   — DIRECT IMPORT, FLAGGED").
 *
 * ═════════════════════════════════════════════════════════════════════
 * IDEMPOTENT RETRY — ASSIGNMENT STATE IS THE ARBITER
 * ═════════════════════════════════════════════════════════════════════
 *
 *   A provider that submits the same quotation twice should not be
 *   charged twice. The idempotency guard is the LeadAssignment's
 *   `quotationId` field: once the submission succeeds,
 *   `assignment.state === 'quoted'` AND `assignment.quotationId !== null`.
 *   On retry, the service detects this and returns the EXISTING
 *   quotation without re-charging. If the assignment is in a LATER
 *   state (`shortlisted`, `won`, `lost`, `expired`, `declined`), the
 *   service returns 409 `QUOTATION_ALREADY_SUBMITTED`.
 *
 * ═════════════════════════════════════════════════════════════════════
 * NOTIFICATION ENQUEUE (Phase 12)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   After every successful submission — quotation persisted, provider
 *   charged, counters bumped, assignment transitioned to `'quoted'` —
 *   this service enqueues one `notifications.send_quotation_submitted`
 *   job for the customer. The enqueue runs at step 18, immediately
 *   before the final re-read.
 *
 *   NON-FATAL: the quotation is already durable; the customer can
 *   always see new quotations by refreshing their list. The email is
 *   a nudge, not a gate. Same posture as Phase 7's matching-job
 *   enqueue failure in `quote-request.service.ts` Step 9.
 *
 *   The idempotent-replay early return (step 6) short-circuits BEFORE
 *   step 18, so a retried submission never re-enqueues. The BullMQ
 *   idempotency key `notify-quotation-submitted-<quotationId>` is a
 *   second layer for the rare Redis-flap retry where the initial
 *   enqueue was lost mid-flight.
 *
 * ESM import note:
 *   `Types` is imported as a value because the service constructs
 *   ObjectIds at runtime (converting wire strings to storage types).
 *   See Lesson #16.
 */

import { Types } from 'mongoose';

import { ApiError } from '../../shared/core/ApiError';
import {
  backfillModerationEntity,
  moderateTextAndLog,
} from '../../shared/moderation/moderate';
import {
  PLATFORM_CONFIG_SINGLETON_ID,
  PlatformConfig,
} from '../../shared/models/PlatformConfig.model';
import { QuoteRequest } from '../../shared/models/QuoteRequest.model';
import { User } from '../../shared/models/User.model';
import { enqueue } from '../../shared/queue/bullmq-producer';

import { findAssignmentsByItem } from '../matching/matching.repository';
import {
  applyStateTransition,
  type MatchingDeps,
} from '../matching/matching.service';
import * as providerRepo from '../provider/provider.repository';
import { consumeResponseForQuotation } from '../subscription/subscription.service';

import * as repo from './quotation.repository';

import type {
  CreateQuotationInput,
  CurrencyCode,
  Paginated,
  Quotation,
} from '@businessplus/shared-types';
import type { PlatformConfigSchema } from '../../shared/models/PlatformConfig.model';
import type { QuotationProviderSnapshotSubdoc } from '../../shared/models/Quotation.model';
import type { QuoteRequestSchema } from '../../shared/models/QuoteRequest.model';
import type { LeanQuotation } from './quotation.repository';

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fallback deps for the state-transition helper. Same shape as
 * `matching.service.ts`'s private `FALLBACK_DEPS`, redeclared here
 * because that constant is not exported. The console-backed adapter
 * is acceptable for HTTP-driven flows — `pino-http` already logs the
 * full request lifecycle at the middleware layer.
 *
 * The weights are all zeros because the quotation flow never scores
 * candidates; `MatchingWeights` is only meaningful to the matching
 * engine. Passing zeros makes that intent explicit.
 */
const FALLBACK_DEPS: MatchingDeps = {
  logger: {
    info: (obj, msg) => console.warn(`[quotation] ${msg}`, obj),
    warn: (obj, msg) => console.warn(`[quotation] ${msg}`, obj),
    error: (obj, msg) => console.error(`[quotation] ${msg}`, obj),
  },
  weights: {
    proximity: 0,
    rating: 0,
    experience: 0,
    freshness: 0,
    activePenalty: 0,
  },
  now: () => new Date(),
};

/**
 * The moderation surface identifier for a quotation message. Used as
 * the `surface` argument to `moderateTextAndLog`. Extracted as a
 * named constant so a future surface rename is a one-line change.
 *
 * The `'quotation_message'` literal follows the same snake_case
 * convention as `'quote_request_note'` (the example in `moderate.ts`'s
 * header comment). If the contract's `ModerationSurface` union does
 * not include it, typecheck will flag it and the literal becomes the
 * correct value from the union.
 */
const MODERATION_SURFACE_QUOTATION_MESSAGE = 'quotation_message' as const;

/**
 * The `entityType` value recorded when back-filling the moderation log
 * with the owning quotation's id. Matches the collection name so a
 * future audit query can join `moderation_logs` to `quotations`
 * without a mapping table.
 */
const MODERATION_ENTITY_TYPE_QUOTATION = 'quotation' as const;

// ─────────────────────────────────────────────────────────────────────────────
// Public API — createQuotation
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Submit a quotation for a specific item on a specific quote request.
 *
 * Throws:
 *   - 400 `INVALID_INPUT`                  — malformed IDs, amount,
 *                                            message, or dates.
 *   - 404 `QUOTE_REQUEST_NOT_FOUND`        — parent QR missing.
 *   - 404 `ITEM_NOT_FOUND`                 — item not on the QR.
 *   - 404 `LEAD_NOT_FOUND`                 — provider not assigned.
 *   - 404 `PROVIDER_NOT_FOUND`             — provider User missing.
 *   - 404 `PROVIDER_PROFILE_NOT_FOUND`     — provider profile missing.
 *   - 409 `QUOTATION_ALREADY_SUBMITTED`    — assignment in a post-quote
 *                                            state.
 *   - 422 `QUOTE_REQUEST_EXPIRED`          — parent QR past expiresAt.
 *   - 422 `QUOTE_REQUEST_CLOSED`           — parent QR cancelled /
 *                                            completed / expired.
 *   - 422 `ITEM_NOT_ACCEPTING`             — item already awarded,
 *                                            completed, or cancelled.
 *   - 422 `LEAD_NOT_RESPONDABLE`           — assignment state cannot
 *                                            transition to `quoted`.
 *   - 422 `MESSAGE_REJECTED`               — moderation rejected the
 *                                            message.
 *   - 422 `PROVIDER_CANNOT_RESPOND`        — entitlement gate refused
 *                                            (from subscription svc).
 *   - 422 `PROVIDER_INSUFFICIENT_CREDITS`  — debit failed (from
 *                                            subscription svc).
 *   - 500 `PLATFORM_CONFIG_MISSING`        — config singleton absent.
 */
export async function createQuotation(
  providerId: string,
  input: CreateQuotationInput,
): Promise<Quotation> {
  // ── 1. Shape validation (defense in depth) ──
  //
  // The controller runs Zod first. This repeats the critical checks so
  // an internal caller (a script, a future admin tool) hitting the
  // service directly cannot bypass them.
  if (!Types.ObjectId.isValid(providerId)) {
    throw ApiError.badRequest('Invalid provider identity.', {
      code: 'INVALID_INPUT',
    });
  }
  if (!Types.ObjectId.isValid(input.quoteRequestId)) {
    throw ApiError.badRequest('quoteRequestId is not a valid ObjectId.', {
      code: 'INVALID_INPUT',
    });
  }
  if (!Types.ObjectId.isValid(input.itemId)) {
    throw ApiError.badRequest('itemId is not a valid ObjectId.', {
      code: 'INVALID_INPUT',
    });
  }
  if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) {
    throw ApiError.badRequest(
      'amountMinor must be a positive integer.',
      { code: 'INVALID_INPUT' },
    );
  }
  if (input.message.trim().length === 0) {
    throw ApiError.badRequest('message cannot be empty.', {
      code: 'INVALID_INPUT',
    });
  }

  const validUntilDate = new Date(input.validUntil);
  if (Number.isNaN(validUntilDate.getTime())) {
    throw ApiError.badRequest('validUntil is not a valid date.', {
      code: 'INVALID_INPUT',
    });
  }
  if (validUntilDate.getTime() <= Date.now()) {
    throw ApiError.badRequest('validUntil must be in the future.', {
      code: 'INVALID_INPUT',
    });
  }

  // ── 2. Load the parent quote request ──
  const qr = await QuoteRequest.findById(input.quoteRequestId)
    .lean<QuoteRequestSchema>()
    .exec();
  if (qr === null) {
    throw ApiError.notFound('Quote request not found.', {
      code: 'QUOTE_REQUEST_NOT_FOUND',
    });
  }

  // ── 3. Reject if the QR itself is closed ──
  //
  // Only a hint — the item-level check below is the authoritative
  // gate. A QR can be `in_review` overall while some items are still
  // actively collecting quotations.
  if (
    qr.status === 'cancelled' ||
    qr.status === 'expired' ||
    qr.status === 'completed'
  ) {
    throw ApiError.unprocessableEntity(
      'This quote request is no longer accepting quotations.',
      [`status: quote request is '${qr.status}'`],
      { code: 'QUOTE_REQUEST_CLOSED' },
    );
  }

  if (qr.expiresAt.getTime() <= Date.now()) {
    throw ApiError.unprocessableEntity(
      'This quote request has expired.',
      ['expiresAt: quote request is past its acceptance window'],
      { code: 'QUOTE_REQUEST_EXPIRED' },
    );
  }

  // ── 4. Find the target item ──
  const item = qr.items.find((i) => i.id === input.itemId);
  if (!item) {
    throw ApiError.notFound('Item not found on quote request.', {
      code: 'ITEM_NOT_FOUND',
    });
  }

  if (
    item.status === 'awarded' ||
    item.status === 'completed' ||
    item.status === 'cancelled'
  ) {
    throw ApiError.unprocessableEntity(
      'This item is no longer accepting quotations.',
      [`status: item is '${item.status}'`],
      { code: 'ITEM_NOT_ACCEPTING' },
    );
  }

  // ── 5. Locate the provider's LeadAssignment for this item ──
  //
  // `findAssignmentsByItem` returns all assignments for the item
  // (bounded by MATCH_TARGET_SIZE = 3), so a service-side filter is
  // cheaper than adding a dedicated repository method.
  const assignments = await findAssignmentsByItem(
    qr._id,
    new Types.ObjectId(input.itemId),
  );
  const assignment = assignments.find(
    (a) => a.providerId.toString() === providerId,
  );
  if (!assignment) {
    // 404, not 403 — same ownership discipline as
    // `declineLeadAsProvider`. The provider must not learn whether
    // other providers have assignments on this item.
    throw ApiError.notFound('Lead not found.', { code: 'LEAD_NOT_FOUND' });
  }

  // ── 6. Idempotent retry — the assignment is already quoted ──
  //
  // If a previous attempt (this same client, or a duplicate) already
  // transitioned the assignment to `quoted`, return the existing
  // quotation. No second charge fires.
  if (assignment.quotationId) {
    const existing = await repo.findQuotationById(
      assignment.quotationId.toString(),
    );
    if (
      existing !== null &&
      existing.status !== 'rejected' &&
      existing.status !== 'withdrawn'
    ) {
      return toQuotationView(existing);
    }
    // Fall through: quotation was tombstoned (charge rollback) or
    // missing entirely — state is inconsistent with the assignment
    // pointing at it. The state machine below will surface the
    // problem cleanly via the LEAD_NOT_RESPONDABLE branch.
  }

  // ── 7. Reject if the assignment is already in a post-quote state ──
  if (
    assignment.state === 'shortlisted' ||
    assignment.state === 'won' ||
    assignment.state === 'lost' ||
    assignment.state === 'expired' ||
    assignment.state === 'declined'
  ) {
    throw ApiError.conflict(
      'A quotation has already been submitted for this lead.',
      { code: 'QUOTATION_ALREADY_SUBMITTED' },
    );
  }

  // ── 8. Verify the state machine allows → quoted ──
  //
  // Valid predecessors of `quoted`:
  //   - 'viewed'    → 'quoted'  (explicit view already happened)
  //   - 'notified'  → 'viewed'  (implicit view, done in step 9)
  //                  → 'quoted'
  //
  // Anything else (`assigned`) means the provider has not yet
  // acknowledged the lead's assignment; the client should notify them
  // first. Reject.
  if (assignment.state !== 'viewed' && assignment.state !== 'notified') {
    throw ApiError.unprocessableEntity(
      'This lead cannot be responded to in its current state.',
      [`state: current lead state is '${assignment.state}'`],
      { code: 'LEAD_NOT_RESPONDABLE' },
    );
  }

  // ── 9. Implicit view — `notified` → `viewed` ──
  //
  // See "IMPLICIT VIEW TRANSITION" in the file header. Only fires when
  // the provider skipped explicit viewing. Writes its own LeadEvent
  // with a `reason` in metadata so the audit trail documents why.
  if (assignment.state === 'notified') {
    await applyStateTransition(
      assignment._id,
      'viewed',
      { id: null, type: 'system' },
      { reason: 'quotation_submit_implicit_view' },
      FALLBACK_DEPS,
    );
  }

  // ── 10. Moderate the message ──
  //
  // Phase 6 pipeline. Writes a ModerationLog row (entityId null) keyed
  // to this provider. The returned shape is `{ result, logId }` where
  // `result` carries `action`, `sanitized`, and `findings` — see
  // `moderate.ts`. `action === 'rejected'` means the message contains
  // disallowed content (multiple high-severity findings); the
  // submission aborts with a 422. `redacted` means contact info was
  // stripped — we store the sanitized text. `allowed` stores the
  // input unchanged (in that case sanitized === input).
  const moderation = await moderateTextAndLog(
    input.message,
    MODERATION_SURFACE_QUOTATION_MESSAGE,
    { userId: providerId },
  );

  if (moderation.result.action === 'rejected') {
    throw ApiError.unprocessableEntity(
      'Your quotation message was rejected by content moderation.',
      ['message: contains disallowed content'],
      { code: 'MESSAGE_REJECTED' },
    );
  }

  // ── 11. Build the provider snapshot ──
  const snapshot = await buildProviderSnapshot(providerId);

  // ── 12. Resolve currency ──
  //
  // See "CURRENCY — PLATFORM DEFAULT" in the file header. This is
  // INCORRECT for a non-default-currency city (e.g. NYC in USD while
  // the platform default is AED) and is a documented Phase 9
  // limitation. The currency is cast to CurrencyCode; the Money
  // sub-schema's own enum validator is the last line of defense if
  // the cast is ever wrong.
  const platformConfig = await loadPlatformConfigOrThrow();
  const currency = platformConfig.defaultCurrency as CurrencyCode;

  // ── 13. Insert the quotation ──
  //
  // No session — no second write must succeed-or-fail with this one.
  // The unique partial index on (qr, item, provider, in-flight) is
  // the atomic arbiter for concurrent duplicates. E11000 propagates;
  // the controller layer translates it to a 409.
  const inserted = await repo.insertQuotation({
    quoteRequestId: input.quoteRequestId,
    itemId: input.itemId,
    customerId: qr.customerId.toString(),
    refNumber: qr.refNumber,
    providerId,
    provider: snapshot,
    amount: { amountMinor: input.amountMinor, currency },
    message: moderation.result.sanitized,
    attachmentPublicIds: input.attachmentPublicIds ?? [],
    estimatedDurationDays: input.estimatedDurationDays ?? null,
    proposedStartDate:
      input.proposedStartDate !== undefined
        ? new Date(input.proposedStartDate)
        : null,
    inclusions: input.inclusions ?? [],
    exclusions: input.exclusions ?? [],
    validUntil: validUntilDate,
  });

  // ── 14. Back-fill the moderation log with the quotation's id ──
  //
  // Per `moderate.ts`'s "WHY A SEPARATE BACK-FILL STEP": the log was
  // written before the entity existed. Now it does. The call is
  // idempotent and safe to retry; a no-op is acceptable (the log may
  // have been swept between scan and back-fill, or the logId may be
  // invalid — either way we do not fail the submission).
  //
  // Non-fatal on failure: the audit row is ancillary, the quotation
  // is primary.
  try {
    await backfillModerationEntity(
      moderation.logId,
      MODERATION_ENTITY_TYPE_QUOTATION,
      inserted._id.toString(),
    );
  } catch (backfillErr) {
    console.error('[quotation] moderation back-fill failed', {
      quotationId: inserted._id.toString(),
      logId: moderation.logId,
      err:
        backfillErr instanceof Error
          ? backfillErr.message
          : String(backfillErr),
    });
  }

  // ── 15. Charge the provider ──
  //
  // THE GATED ACTION. `consumeResponseForQuotation` composes
  // entitlement + quota + credits and either succeeds (one of four
  // outcomes — see the file header) or throws 422
  // PROVIDER_CANNOT_RESPOND / PROVIDER_INSUFFICIENT_CREDITS. The
  // thrown cases propagate.
  //
  // On any non-throwing failure (an unexpected error) the quotation
  // is tombstoned to `rejected` so the partial unique index releases
  // it, allowing a retry. See "ORDER OF OPERATIONS" in the header.
  try {
    await consumeResponseForQuotation(providerId, inserted._id.toString());
  } catch (chargeErr) {
    // Best-effort tombstone. If this fails too, the quotation stays in
    // `submitted` and blocks a retry — a rare double-failure window,
    // documented and acceptable at POC scale.
    try {
      await repo.updateQuotationStatus(inserted._id.toString(), {
        status: 'rejected',
      });
    } catch (rollbackErr) {
      // Both the charge and the rollback failed. Log both and re-throw
      // the original charge error — the caller cannot action the
      // rollback failure anyway.
      console.error('[quotation] charge rollback also failed', {
        quotationId: inserted._id.toString(),
        providerId,
        chargeError:
          chargeErr instanceof Error ? chargeErr.message : String(chargeErr),
        rollbackError:
          rollbackErr instanceof Error
            ? rollbackErr.message
            : String(rollbackErr),
      });
    }
    throw chargeErr;
  }

  // ── 16. Bump the QR counters ──
  //
  // Direct write to QuoteRequest — see "COUNTER BUMPS" in the header
  // for why a repository layer is not warranted for this single case.
  // The `$inc` is atomic; the `$set` on item status is idempotent
  // (setting `quotations_received` on an already-`quotations_received`
  // item is a no-op).
  await QuoteRequest.updateOne(
    { _id: qr._id, 'items.id': input.itemId },
    {
      $inc: {
        totalQuotationCount: 1,
        'items.$.quotationCount': 1,
      },
      $set: { 'items.$.status': 'quotations_received' },
    },
  ).exec();

  // ── 17. Transition the assignment to `quoted` ──
  //
  // The assignment's `quotationId` is populated by the transition
  // metadata — the same field used in step 6 for the idempotent
  // retry. Order matters: this runs AFTER the charge so a provider
  // who fails entitlement never has an assignment marked `quoted`.
  await applyStateTransition(
    assignment._id,
    'quoted',
    { id: new Types.ObjectId(providerId), type: 'provider' },
    { quotationId: inserted._id.toString() },
    FALLBACK_DEPS,
  );

  // ── 18. Enqueue the customer notification (Phase 12) ──
  //
  // See "NOTIFICATION ENQUEUE (Phase 12)" in the file header. Runs
  // after every write the customer-facing read paths depend on, so a
  // notification that reaches the customer describes a fully-consistent
  // state. Non-fatal: the quotation row is durable regardless of
  // whether the enqueue succeeds.
  await enqueueQuotationSubmittedNotification(inserted, qr);

  // ── 19. Return the wire view ──
  //
  // Re-read through the repository so the returned document carries
  // the post-charge state if any fields changed during the flow.
  // (None should have, but re-reading is cheap and honest.)
  const finalDoc = await repo.findQuotationById(inserted._id.toString());
  if (finalDoc === null) {
    // Extremely defensive: the document was just inserted and just
    // charged. A missing row here means someone deleted it mid-flight.
    throw ApiError.internal(
      'Quotation disappeared immediately after insertion.',
      { code: 'QUOTATION_MISSING_AFTER_INSERT' },
    );
  }
  return toQuotationView(finalDoc);
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API — provider reads
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Paginated list of a provider's quotations, newest first. Returns
 * the full `Quotation` shape rather than the compact
 * `QuotationProviderRow` — the compact shape requires denormalized
 * `serviceName` / `customerCityName` fields that the Quotation model
 * does not currently carry. A frontend projection can be applied if
 * payload size becomes a concern; at POC scale the full shape is fine.
 */
export async function listProviderQuotations(
  providerId: string,
  page: number,
  pageSize: number,
): Promise<Paginated<Quotation>> {
  if (!Types.ObjectId.isValid(providerId)) {
    // Defensive — the JWT-derived userId is always valid. Convert the
    // impossible case into a clean empty page rather than an
    // unhandled cast error downstream.
    return {
      items: [],
      page,
      pageSize,
      totalItems: 0,
      totalPages: 1,
      hasNextPage: false,
      hasPrevPage: false,
    };
  }

  const result = await repo.findQuotationsByProvider(providerId, {
    page,
    pageSize,
  });

  const totalPages = Math.max(1, Math.ceil(result.totalItems / pageSize));

  return {
    items: result.items.map(toQuotationView),
    page,
    pageSize,
    totalItems: result.totalItems,
    totalPages,
    hasNextPage: page < totalPages,
    hasPrevPage: page > 1,
  };
}

/**
 * Fetch a single quotation with ownership enforcement. A foreign
 * quotation yields 404 — same discipline as `getProviderLeadDetail`.
 * The caller cannot learn whether a quotation exists for another
 * provider.
 */
export async function getProviderQuotationDetail(
  quotationId: string,
  providerId: string,
): Promise<Quotation> {
  if (!Types.ObjectId.isValid(quotationId)) {
    throw ApiError.notFound('Quotation not found.', {
      code: 'QUOTATION_NOT_FOUND',
    });
  }

  const quotation = await repo.findQuotationById(quotationId);
  if (quotation === null) {
    throw ApiError.notFound('Quotation not found.', {
      code: 'QUOTATION_NOT_FOUND',
    });
  }

  if (quotation.providerId.toString() !== providerId) {
    // 404, not 403. Do not leak existence to a non-owner.
    throw ApiError.notFound('Quotation not found.', {
      code: 'QUOTATION_NOT_FOUND',
    });
  }

  return toQuotationView(quotation);
}

// ─────────────────────────────────────────────────────────────────────────────
// Private helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Load the provider's User row and ProviderProfile, then compose them
 * into the wire snapshot. Parallel reads; either missing is a hard 404
 * — the snapshot has no meaningful fallback for an absent business
 * name or a missing profile.
 *
 * Field mapping (see the model file's "PROVIDER SNAPSHOT" section):
 *
 *   User.name            → businessName
 *   User.avatarUrl       → avatarPublicId (currently null — Cloudinary
 *                         public-id plumbing is pending)
 *   ProviderProfile.rating          → rating
 *   ProviderProfile.ratingCount     → reviewCount
 *   ProviderProfile.completedJobs   → completedJobCount
 *   (deferred KYC)                  → verified (always false today)
 */
async function buildProviderSnapshot(
  providerId: string,
): Promise<QuotationProviderSnapshotSubdoc> {
  const [user, profile] = await Promise.all([
    User.findById(providerId)
      .select('_id name avatarUrl')
      .lean<{
        _id: Types.ObjectId;
        name: string;
        avatarUrl: string | null;
      }>()
      .exec(),
    providerRepo.findProfileByUserId(providerId),
  ]);

  if (user === null) {
    // A provider User that vanished mid-session (admin hard-delete)
    // reaches this branch. Surface as 404 — the caller cannot respond
    // as a User that no longer exists.
    throw ApiError.notFound('Provider account not found.', {
      code: 'PROVIDER_NOT_FOUND',
    });
  }

  if (profile === null) {
    throw ApiError.notFound('Provider profile not found.', {
      code: 'PROVIDER_PROFILE_NOT_FOUND',
    });
  }

  return {
    providerId: user._id,
    businessName: user.name,
    // `User.avatarUrl` is a full URL; the wire contract wants a
    // Cloudinary public ID. Until the URL-builder lands, this is null
    // and the frontend renders a default avatar.
    avatarPublicId: null,
    rating: profile.rating,
    reviewCount: profile.ratingCount,
    completedJobCount: profile.completedJobs,
    // KYC verification is deferred (see ProviderProfile.model.ts
    // header). The field is preserved so the wire contract does not
    // change when verification ships.
    verified: false,
  };
}

/**
 * Load the PlatformConfig singleton. Same contract as the private
 * helper in `entitlement.service.ts` — throws 500 on a missing
 * document rather than silently defaulting, because a missing config
 * is a deployment bug (the seed step did not run) and a silent
 * fallback would change platform behavior invisibly.
 */
async function loadPlatformConfigOrThrow(): Promise<PlatformConfigSchema> {
  const config = await PlatformConfig.findById(PLATFORM_CONFIG_SINGLETON_ID)
    .lean<PlatformConfigSchema>()
    .exec();
  if (config === null) {
    throw ApiError.internal(
      'Platform configuration is missing. An administrator must run ' +
        'the config seed to restore service.',
      { code: 'PLATFORM_CONFIG_MISSING' },
    );
  }
  return config;
}

/**
 * Phase 12 — enqueue the customer notification for a new quotation.
 *
 * NON-FATAL by design. The quotation row is durable; the customer can
 * see new quotations by refreshing their dashboard. The email is a
 * nudge, not a gate. Same posture as Phase 7's matching-job enqueue
 * failure in `quote-request.service.ts` Step 9.
 *
 * Idempotency: key is `notify-quotation-submitted-<quotationId>`. The
 * ObjectId is unique and stable, so a retried call after a Redis flap
 * dedupes. The idempotent-replay path in `createQuotation` step 6
 * short-circuits BEFORE this helper runs — a retried submission that
 * returns the existing quotation never re-enqueues.
 */
async function enqueueQuotationSubmittedNotification(
  quotation: LeanQuotation,
  qr: QuoteRequestSchema,
): Promise<void> {
  const quotationId = quotation._id.toString();
  try {
    await enqueue(
      'notifications.send_quotation_submitted',
      {
        quotationId,
        quoteRequestId: qr._id.toString(),
        customerId: qr.customerId.toString(),
      },
      {
        idempotencyKey: `notify-quotation-submitted-${quotationId}`,
      },
    );
  } catch (err) {
    console.warn(
      '[quotation] failed to enqueue customer notification — ' +
        'customer can still see the quotation via the dashboard',
      {
        quotationId,
        err: err instanceof Error ? err.message : String(err),
      },
    );
  }
}

/**
 * Map a lean Quotation document to the wire contract shape.
 *
 * Storage → wire conversions:
 *   - ObjectId → hex string (every reference field).
 *   - Date → ISO 8601 string (every timestamp).
 *   - Nullable Dates → null preserved.
 *   - The `provider` snapshot's `userId` is emitted as a copy of
 *     `providerId` — the wire contract carries both, and this codebase
 *     treats them as the same User._id. See the model header.
 */
function toQuotationView(q: LeanQuotation): Quotation {
  return {
    id: q._id.toString(),
    quoteRequestId: q.quoteRequestId.toString(),
    itemId: q.itemId.toString(),
    customerId: q.customerId.toString(),
    refNumber: q.refNumber,
    providerId: q.providerId.toString(),
    provider: {
      providerId: q.provider.providerId.toString(),
      // The wire contract carries `userId` as a duplicate of
      // `providerId`. See Quotation.model.ts header.
      userId: q.provider.providerId.toString(),
      businessName: q.provider.businessName,
      avatarPublicId: q.provider.avatarPublicId,
      rating: q.provider.rating,
      reviewCount: q.provider.reviewCount,
      completedJobCount: q.provider.completedJobCount,
      verified: q.provider.verified,
    },
    amount: {
      amountMinor: q.amount.amountMinor,
      currency: q.amount.currency,
    },
    message: q.message,
    attachmentPublicIds: q.attachmentPublicIds,
    estimatedDurationDays: q.estimatedDurationDays,
    proposedStartDate:
      q.proposedStartDate !== null
        ? q.proposedStartDate.toISOString()
        : null,
    inclusions: q.inclusions,
    exclusions: q.exclusions,
    validUntil: q.validUntil.toISOString(),
    status: q.status,
    isBestValue: q.isBestValue,
    viewedAt: q.viewedAt !== null ? q.viewedAt.toISOString() : null,
    acceptedAt: q.acceptedAt !== null ? q.acceptedAt.toISOString() : null,
    rejectedAt: q.rejectedAt !== null ? q.rejectedAt.toISOString() : null,
    createdAt: q.createdAt.toISOString(),
    updatedAt: q.updatedAt.toISOString(),
  };
}