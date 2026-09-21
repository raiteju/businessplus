/**
 * @businessplus/api — quotation customer service
 *
 * The customer-side counterpart to `quotation.service.ts`. Where the
 * provider service handles SUBMISSION (a provider responding to a
 * lead), this service handles DECISION (a customer acting on the bids
 * they received).
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY A SEPARATE FILE (NOT A SECTION IN quotation.service.ts)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Two audiences, two trust boundaries. Every function here starts
 *   with "load the quotation, verify the CALLER'S customerId owns its
 *   parent QR". Every function in `quotation.service.ts` starts with
 *   "load the assignment, verify the CALLER'S providerId owns it".
 *   The ownership model is different, the notification model is
 *   different (a customer action notifies a provider, not the other
 *   way), and the failure modes are different. Keeping them in
 *   separate files makes the audience visible at the folder level,
 *   same discipline as `modules/admin/` living outside
 *   `modules/matching/`.
 *
 * ═════════════════════════════════════════════════════════════════════
 * THE FIVE OPERATIONS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   1. viewQuotation(id, customerId)
 *      Flip `submitted → viewed`, stamp `viewedAt`. Idempotent — a
 *      second call on an already-`viewed` quotation is a no-op. A call
 *      on a terminal quotation (rejected/expired/withdrawn/accepted)
 *      returns the current state without mutation — reading a closed
 *      bid does not reopen it.
 *
 *   2. toggleBestValue(id, customerId, isBestValue)
 *      Set the `isBestValue` flag. The flag is orthogonal to `status`
 *      per the wire contract — independent of accept/reject. Only
 *      permitted on in-flight quotations; toggling on a closed bid
 *      yields 422.
 *
 *   3. rejectQuotation(id, customerId, reason?)
 *      Flip `submitted|viewed|shortlisted → rejected`, stamp
 *      `rejectedAt`. Does NOT touch the LeadAssignment — the customer
 *      rejecting ONE bid does not lose the LEAD; they may still accept
 *      a different bid. Assignments transition to `lost` only when a
 *      winner is chosen (see acceptQuotation step 5).
 *
 *      `reason` is accepted for API shape compatibility but currently
 *      NOT persisted. The Quotation model has no `rejectReason` field;
 *      adding one is a follow-up. Documented here so a future reader
 *      does not assume the reason is lost by bug — it is lost by
 *      design (YAGNI until a consumer needs it).
 *
 *   4. acceptQuotation(id, customerId)
 *      The award. Cascades across four collections. See
 *      "ACCEPT — THE CASCADE" below.
 *
 *   5. listQuotationsForItem(quoteRequestId, itemId, customerId)
 *      The customer's bid-list view for one item. Ownership-scoped
 *      through the parent QR.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ACCEPT — THE CASCADE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Accepting a quotation is not a single write. It is a decision that
 *   closes an auction, awards a job, and marks the losing bidders. The
 *   writes touch four collections in this order:
 *
 *     1. Quotation (bulk)     reject all in-flight siblings of the winner
 *     2. Quotation (single)   set the winner to `accepted`
 *     3. LeadAssignment       winner's assignment → `won` (skip if already)
 *     4. QuoteRequest         award the item (via quoteRequestRepo.awardItem)
 *     5. LeadAssignment       each loser's assignment → `lost` (skip if already)
 *     6. QuoteRequest         roll up QR status (any item awarded → `awarded`)
 *
 *   NO TRANSACTION — deliberately. Threading a `ClientSession` through
 *   `applyStateTransition` would require changing its signature and
 *   therefore touching `matching.service.ts` (currently verified at
 *   31/31 green), plus every one of its callers. That is a refactor
 *   whose blast radius exceeds its benefit at POC scale.
 *
 *   Instead: ORDERED WRITES + IDEMPOTENT FAST-PATH + PER-STEP RECOVERY.
 *
 *     - The fast-path at the top of `acceptQuotation` checks whether
 *       the item is already awarded to the requested quotation. If it
 *       is, the function returns the current state WITHOUT repeating
 *       side effects. A re-run after a partial failure does not
 *       double-reject, double-award, or double-transition.
 *
 *     - The bulk reject is idempotent (second call matches 0).
 *     - The accept-winner write is idempotent (`$set` on status +
 *       timestamp — re-running sets the same values).
 *     - The award-item write is idempotent (same `$set` on the item).
 *     - Assignment transitions are guarded: if the assignment is
 *       already in the target state (`won`/`lost`), we skip the call
 *       rather than letting `applyStateTransition` throw on an
 *       illegal transition.
 *
 *   DIRECTION OF RECOVERABILITY: steps 1–4 leave the CUSTOMER-VISIBLE
 *   state consistent (item awarded, winner accepted, siblings closed).
 *   Steps 5–6 are audit/reporting. If step 5 or 6 fails, a reconciliation
 *   pass can close them — the customer sees a correct UI, and the
 *   drift is confined to lead lifecycle telemetry.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY THE LOSER ASSIGNMENTS ARE `lost`, NOT `expired`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `lost` means "the customer chose someone else" — semantically
 *   precise for a losing bid. `expired` would suggest the lead timed
 *   out without a decision, which is false. The state machine allows
 *   both from `quoted`, so we choose the honest one.
 *
 *   Assignments whose provider DID NOT submit a quotation (still in
 *   `assigned`/`notified`/`viewed`) are NOT transitioned. They lost by
 *   never bidding; forcing them to `lost` would misattribute a decision
 *   to them that they did not make. The item's status (`awarded`)
 *   already blocks new submissions — see `createQuotation` step 4.
 *
 * ═════════════════════════════════════════════════════════════════════
 * QR STATUS ROLLUP
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Per the model header: "the request-level status rolls up the
 *   aggregate". The chosen rule: any awarded item flips the parent QR
 *   to `awarded`. This is the model author's documented example, and
 *   it matches the customer's mental model — once you've committed to
 *   at least one provider, the request is no longer "just active".
 *
 *   The item-level status remains the driver for per-card UI (the
 *   "Accept quote" button on one card is not gated by another card's
 *   state). The QR-level rollup is only a summary signal.
 *
 * ═════════════════════════════════════════════════════════════════════
 * OWNERSHIP — 404 NOT 403
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Every operation loads the quotation, then verifies the CALLER owns
 *   the parent QR (`qr.customerId === customerId`). A foreign
 *   quotation yields 404, not 403 — the caller cannot learn whether
 *   another customer's quotation exists. Same discipline as
 *   `getProviderLeadDetail`.
 *
 * ═════════════════════════════════════════════════════════════════════
 * NOTIFICATION ENQUEUE (Phase 12)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   After the cascade completes (winner accepted, siblings rejected,
 *   item awarded, QR rolled up), step 12 enqueues two kinds of
 *   notifications:
 *
 *     - `notifications.send_quotation_accepted` — one job, to the
 *       winning provider.
 *     - `notifications.send_quotation_rejected` — one job per losing
 *       provider.
 *
 *   Both are NON-FATAL. The cascade writes are already durable;
 *   the notifications are nudges, not gates. Same posture as Phase
 *   7's matching-job enqueue failure and Phase 12 Files 8.1 / 8.2.
 *
 *   The accepted notification fires FIRST so that, in the unlikely
 *   event of a mid-loop Redis failure, the most important recipient
 *   (the winner) has been reached before any loser was notified.
 *
 *   IDEMPOTENCY-KEY GAP: the fast-path at step 3 short-circuits a
 *   retried accept call, so a notification that failed on the first
 *   attempt is NOT retried by a second call. A notification-
 *   reconciliation sweep is the eventual fix; it lands in a later
 *   phase. Documented here so the limitation is explicit.
 *
 * ESM import note:
 *   `Types` is imported as a value because the service constructs
 *   ObjectIds at runtime. See Lesson #16.
 */

import { Types } from 'mongoose';

import { ApiError } from '../../shared/core/ApiError';
import { QuoteRequest } from '../../shared/models/QuoteRequest.model';
import { enqueue } from '../../shared/queue/bullmq-producer';

import { findAssignmentsByItem } from '../matching/matching.repository';
import {
  applyStateTransition,
  type MatchingDeps,
} from '../matching/matching.service';
import * as quoteRequestRepo from '../quote-request/quote-request.repository';

import * as quotationRepo from './quotation.repository';

import type {
  Quotation,
  QuotationStatus,
} from '@businessplus/shared-types';
import type { QuoteRequestSchema } from '../../shared/models/QuoteRequest.model';
import type { LeanQuotation } from './quotation.repository';

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fallback deps for the state-transition helper. Same shape as the
 * copies in `matching.service.ts` and `quotation.service.ts`. The
 * weights are irrelevant here — this service never scores candidates.
 */
const FALLBACK_DEPS: MatchingDeps = {
  logger: {
    info: (obj, msg) => console.warn(`[quotation-customer] ${msg}`, obj),
    warn: (obj, msg) => console.warn(`[quotation-customer] ${msg}`, obj),
    error: (obj, msg) => console.error(`[quotation-customer] ${msg}`, obj),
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
 * The states a quotation can be in and still be acted upon. Mirrors
 * `IN_FLIGHT_STATUSES` in `quotation.repository.ts` — redeclared
 * locally with a `satisfies` guard so drift is a compile error.
 */
const IN_FLIGHT_STATUSES = [
  'submitted',
  'viewed',
  'shortlisted',
] as const satisfies readonly QuotationStatus[];

// ─────────────────────────────────────────────────────────────────────────────
// Result types
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The outcome of an accept action. Contains the wire quotation plus
 * the number of siblings the operation closed. Not added to
 * `@businessplus/shared-types` — no client consumes the wrapper yet,
 * and extracting a one-use shape is premature (see the same discipline
 * applied to `RequestMatchingRerunResult` in the admin module).
 */
export interface AcceptQuotationResult {
  readonly quotation: Quotation;
  readonly siblingsRejected: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API — reads
// ─────────────────────────────────────────────────────────────────────────────

/**
 * List every quotation on a single item of the caller's own quote
 * request, newest first. Ownership is enforced by loading the QR
 * through the customer-scoped repository — a foreign QR yields 404.
 *
 * No pagination: the 3-Match target caps in-flight bids per item at a
 * small number, and additional bids can only accumulate after a
 * withdrawal + resubmission. If that changes, add a paginated variant
 * alongside `findQuotationsByItem`.
 */
export async function listQuotationsForItem(
  quoteRequestId: string,
  itemId: string,
  customerId: string,
): Promise<readonly Quotation[]> {
  if (
    !Types.ObjectId.isValid(quoteRequestId) ||
    !Types.ObjectId.isValid(itemId)
  ) {
    throw ApiError.notFound('Quote request not found.', {
      code: 'QUOTE_REQUEST_NOT_FOUND',
    });
  }

  // Ownership check via the customer-scoped repository read. `null`
  // means the QR does not exist OR is not owned by this customer —
  // both are 404, deliberately indistinguishable.
  const qr = await quoteRequestRepo.findByIdForCustomer(
    quoteRequestId,
    customerId,
  );
  if (qr === null) {
    throw ApiError.notFound('Quote request not found.', {
      code: 'QUOTE_REQUEST_NOT_FOUND',
    });
  }

  const item = qr.items.find((i) => i.id === itemId);
  if (!item) {
    throw ApiError.notFound('Item not found on quote request.', {
      code: 'ITEM_NOT_FOUND',
    });
  }

  const rows = await quotationRepo.findQuotationsByItem(
    quoteRequestId,
    itemId,
  );
  return rows.map(toQuotationView);
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API — state changes
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Mark a quotation as viewed by the customer. Idempotent — a second
 * call on an already-viewed quotation is a no-op. A call on a terminal
 * quotation returns the current state without mutation: viewing a
 * closed bid does not reopen it.
 *
 * Updates `viewedAt` only on the transition from `submitted`. Once set,
 * a subsequent view does not refresh the timestamp — the "first opened"
 * semantic matters for response-time analytics.
 */
export async function viewQuotation(
  quotationId: string,
  customerId: string,
): Promise<Quotation> {
  const quotation = await loadOwnedQuotation(quotationId, customerId);

  // Only `submitted → viewed` is a real transition. Any other state
  // (viewed already, or terminal) → return current state unchanged.
  if (quotation.status !== 'submitted') {
    return toQuotationView(quotation);
  }

  const updated = await quotationRepo.updateQuotationStatus(quotationId, {
    status: 'viewed',
    viewedAt: new Date(),
  });
  if (updated === null) {
    // Race with a concurrent delete. Extremely unlikely; the caller's
    // next read would 404 anyway. Throw 404 to be honest.
    throw ApiError.notFound('Quotation not found.', {
      code: 'QUOTATION_NOT_FOUND',
    });
  }
  return toQuotationView(updated);
}

/**
 * Toggle the "Best Value" flag on a quotation. Orthogonal to `status`
 * per the wire contract — independent of accept/reject. Only permitted
 * on in-flight quotations; toggling a closed bid yields 422.
 */
export async function toggleBestValue(
  quotationId: string,
  customerId: string,
  isBestValue: boolean,
): Promise<Quotation> {
  const quotation = await loadOwnedQuotation(quotationId, customerId);

  const inFlight: readonly QuotationStatus[] = IN_FLIGHT_STATUSES;
  if (!inFlight.includes(quotation.status)) {
    throw ApiError.unprocessableEntity(
      'This quotation is no longer open — its best-value flag cannot be changed.',
      [`status: current quotation status is '${quotation.status}'`],
      { code: 'QUOTATION_NOT_IN_FLIGHT' },
    );
  }

  const updated = await quotationRepo.updateQuotationStatus(quotationId, {
    status: quotation.status,
    isBestValue,
  });
  if (updated === null) {
    throw ApiError.notFound('Quotation not found.', {
      code: 'QUOTATION_NOT_FOUND',
    });
  }
  return toQuotationView(updated);
}

/**
 * Reject a single quotation. Flip in-flight → `rejected`, stamp
 * `rejectedAt`. Does NOT touch the LeadAssignment — see the file header
 * ("THE FIVE OPERATIONS") for why.
 *
 * Idempotent: a second reject on an already-rejected quotation returns
 * the current state. A reject on a terminal quotation OTHER than
 * `rejected` (accepted/withdrawn/expired) yields 422.
 *
 * `reason` is accepted for API shape compatibility with the wire
 * contract but is currently NOT persisted (no `rejectReason` field on
 * the model). Documented in the file header.
 */
export async function rejectQuotation(
  quotationId: string,
  customerId: string,
  reason: string | undefined,
): Promise<Quotation> {
  // `reason` is accepted but unused — see the file header. A `void`
  // reference prevents `noUnusedParameters` from firing while making
  // the intent visible.
  void reason;

  const quotation = await loadOwnedQuotation(quotationId, customerId);

  // Idempotent retry path.
  if (quotation.status === 'rejected') {
    return toQuotationView(quotation);
  }

  // Terminal but not rejected — the customer cannot reject a bid they
  // already accepted, nor one the provider retracted or the system
  // expired. 422 with a state-specific message.
  const inFlight: readonly QuotationStatus[] = IN_FLIGHT_STATUSES;
  if (!inFlight.includes(quotation.status)) {
    throw ApiError.unprocessableEntity(
      `Cannot reject a quotation in state '${quotation.status}'.`,
      [`status: current quotation status is '${quotation.status}'`],
      { code: 'QUOTATION_NOT_REJECTABLE' },
    );
  }

  const updated = await quotationRepo.updateQuotationStatus(quotationId, {
    status: 'rejected',
    rejectedAt: new Date(),
  });
  if (updated === null) {
    throw ApiError.notFound('Quotation not found.', {
      code: 'QUOTATION_NOT_FOUND',
    });
  }
  return toQuotationView(updated);
}

/**
 * Accept a quotation. The award. See "ACCEPT — THE CASCADE" in the
 * file header for the full write sequence and the recovery model.
 *
 * Throws:
 *   - 404 `QUOTE_REQUEST_NOT_FOUND`  — parent QR missing or foreign.
 *   - 404 `ITEM_NOT_FOUND`           — item missing on the QR.
 *   - 404 `QUOTATION_NOT_FOUND`      — quotation missing or foreign.
 *   - 409 `ITEM_ALREADY_AWARDED`     — item is awarded to a DIFFERENT
 *                                       quotation; the customer must
 *                                       un-award (not supported) or
 *                                       accept the current winner.
 *   - 422 `QUOTATION_NOT_ACCEPTABLE` — quotation status is not one of
 *                                       submitted/viewed/shortlisted
 *                                       (excluding the fast-path
 *                                       self-idempotent case).
 *   - 422 `QUOTE_REQUEST_CLOSED`     — parent QR is cancelled or
 *                                       expired; no further awards.
 */
export async function acceptQuotation(
  quotationId: string,
  customerId: string,
): Promise<AcceptQuotationResult> {
  // ── 1. Load the quotation and verify customer ownership ──
  const quotation = await loadOwnedQuotation(quotationId, customerId);

  // ── 2. Load the parent QR and the target item ──
  const qr = await QuoteRequest.findById(quotation.quoteRequestId)
    .lean<QuoteRequestSchema>()
    .exec();
  if (qr === null) {
    // Ownership was already verified on the quotation (which requires
    // the QR to exist at insert time), so this is a data-integrity
    // anomaly — the QR was deleted between quotation creation and
    // accept. 404 for the caller; a reconciliation job would surface
    // the anomaly.
    throw ApiError.notFound('Quote request not found.', {
      code: 'QUOTE_REQUEST_NOT_FOUND',
    });
  }

  const item = qr.items.find((i) => i.id === quotation.itemId.toString());
  if (!item) {
    throw ApiError.notFound('Item not found on quote request.', {
      code: 'ITEM_NOT_FOUND',
    });
  }

  // ── 3. Idempotent fast-path — this item is already awarded ──
  //
  // Re-running after a partial failure of an earlier call. Return the
  // current state WITHOUT repeating side effects. The winner's
  // quotation is returned as-is; sibling rejections already happened.
  //
  // We check BOTH conditions: the item is awarded AND the winner is
  // the same quotation. If the item is awarded to a DIFFERENT
  // quotation, the customer is trying to change their mind, which the
  // state machine forbids (award is terminal at the item level).
  if (
    item.status === 'awarded' &&
    item.awardedQuotationId !== null &&
    item.awardedQuotationId.toString() === quotationId
  ) {
    return {
      quotation: toQuotationView(quotation),
      siblingsRejected: 0,
    };
  }

  if (
    item.status === 'awarded' &&
    item.awardedQuotationId !== null &&
    item.awardedQuotationId.toString() !== quotationId
  ) {
    throw ApiError.conflict(
      'This item has already been awarded to a different quotation.',
      { code: 'ITEM_ALREADY_AWARDED' },
    );
  }

  // ── 4. Reject if the QR itself is closed ──
  if (qr.status === 'cancelled' || qr.status === 'expired' || qr.status === 'completed') {
    throw ApiError.unprocessableEntity(
      'This quote request is no longer accepting awards.',
      [`status: quote request is '${qr.status}'`],
      { code: 'QUOTE_REQUEST_CLOSED' },
    );
  }

  // ── 5. Verify the quotation is acceptable ──
  //
  // The in-flight statuses are the only ones that can transition to
  // `accepted`. Terminal states (rejected/withdrawn/expired) are
  // refused. Note we've already handled the "this exact quotation is
  // already the winner" case in step 3.
  const inFlight: readonly QuotationStatus[] = IN_FLIGHT_STATUSES;
  if (!inFlight.includes(quotation.status)) {
    throw ApiError.unprocessableEntity(
      `Cannot accept a quotation in state '${quotation.status}'.`,
      [`status: current quotation status is '${quotation.status}'`],
      { code: 'QUOTATION_NOT_ACCEPTABLE' },
    );
  }

  // ── 6. Snapshot in-flight quotations for the assignment pass ──
  //
  // Must run BEFORE the bulk reject — after that write, the losers are
  // already `rejected` and we would not know which assignments to
  // transition to `lost`, nor which providers to notify.
  //
  // We capture the full lean documents for the losers so step 12 can
  // enqueue one notification per loser without re-reading.
  const allQuotations = await quotationRepo.findQuotationsByItem(
    qr._id.toString(),
    quotation.itemId.toString(),
  );
  const inFlightBefore = allQuotations.filter((q) =>
    inFlight.includes(q.status),
  );
  const winningQuotationId = quotationId;
  const losingQuotations = inFlightBefore.filter(
    (q) => q._id.toString() !== winningQuotationId,
  );
  const loserProviderIds = losingQuotations.map((q) =>
    q.providerId.toString(),
  );

  const now = new Date();

  // ── 7. Bulk-reject siblings (step 1 of the cascade) ──
  const siblingsRejected = await quotationRepo.rejectInFlightSiblingsOfItem(
    qr._id.toString(),
    quotation.itemId.toString(),
    winningQuotationId,
    now,
  );

  // ── 8. Accept the winner (step 2) ──
  const acceptedQuotation = await quotationRepo.updateQuotationStatus(
    winningQuotationId,
    {
      status: 'accepted',
      acceptedAt: now,
    },
  );
  if (acceptedQuotation === null) {
    // Race with a concurrent delete. Extremely unlikely; the customer
    // will see a 404 and can retry.
    throw ApiError.notFound('Quotation not found.', {
      code: 'QUOTATION_NOT_FOUND',
    });
  }

  // ── 9. Award the item on the QR (step 4) ──
  //
  // The repository write is idempotent — same $set on the item. The
  // `isFirstAwardOnRequest` flag uses the QR snapshot we loaded in
  // step 2; a race with a concurrent award on another item could
  // theoretically lose the timestamp precision by milliseconds, but
  // the repository's own comment explicitly accepts that trade-off.
  const isFirstAwardOnRequest = qr.firstAwardedAt === null;

  await quoteRequestRepo.awardItem(
    qr._id.toString(),
    quotation.itemId.toString(),
    {
      quotationId: winningQuotationId,
      providerId: quotation.providerId.toString(),
      amount: {
        amountMinor: quotation.amount.amountMinor,
        currency: quotation.amount.currency,
      },
      isFirstAwardOnRequest,
    },
  );

  // ── 10. Transition LeadAssignments (steps 3 + 5) ──
  //
  // Load every assignment on this item once. Then, for each:
  //   - winner → `won` (skip if already won)
  //   - loser with a submitted quotation → `lost` (skip if already lost)
  //
  // Loser provider ids come from the pre-reject snapshot (step 6), so
  // we only touch assignments whose provider actually bid. Providers
  // who never submitted are left in their current state — see the
  // file header ("WHY THE LOSER ASSIGNMENTS ARE `lost`, NOT `expired`").
  //
  // Failures here are LOGGED but not fatal — the customer-visible
  // state (QR item awarded, winner quotation accepted, siblings
  // rejected) is already durable. Drift in assignment state is a
  // reconciliation concern, not an error the customer can act on.
  const assignments = await findAssignmentsByItem(
    qr._id,
    new Types.ObjectId(quotation.itemId.toString()),
  );
  const winnerObjectId = quotation.providerId.toString();
  const loserProviderIdSet = new Set(loserProviderIds);
  const customerActorId = new Types.ObjectId(customerId);

  for (const assignment of assignments) {
    const assignmentProviderId = assignment.providerId.toString();

    if (assignmentProviderId === winnerObjectId) {
      // Winner: `quoted|shortlisted → won`. Skip if already won (a
      // re-run after the fast-path check missed due to item-award
      // race — defensively handle it).
      if (assignment.state === 'won') {
        continue;
      }
      try {
        await applyStateTransition(
          assignment._id,
          'won',
          { id: customerActorId, type: 'customer' },
          { quotationId: winningQuotationId },
          FALLBACK_DEPS,
        );
      } catch (err) {
        console.error('[quotation-customer] winner transition failed', {
          assignmentId: assignment._id.toString(),
          state: assignment.state,
          err: err instanceof Error ? err.message : String(err),
        });
      }
      continue;
    }

    // Loser: only transition assignments whose provider actually bid.
    if (!loserProviderIdSet.has(assignmentProviderId)) {
      continue;
    }
    if (assignment.state === 'lost') {
      continue;
    }
    try {
      await applyStateTransition(
        assignment._id,
        'lost',
        { id: customerActorId, type: 'customer' },
        { reason: 'sibling_quotation_accepted' },
        FALLBACK_DEPS,
      );
    } catch (err) {
      console.error('[quotation-customer] loser transition failed', {
        assignmentId: assignment._id.toString(),
        state: assignment.state,
        err: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // ── 11. Roll up QR status (step 6) ──
  //
  // Any item awarded → QR is `awarded`. This matches the model
  // header's documented example. Idempotent — a second write of the
  // same status is a no-op at the document level (though the $set
  // still touches the document's updatedAt, which is fine).
  if (qr.status !== 'awarded' && qr.status !== 'completed') {
    await quoteRequestRepo.updateStatus(qr._id.toString(), 'awarded');
  }

  // ── 12. Enqueue decision notifications (Phase 12) ──
  //
  // Runs after the cascade is fully durable. The accepted notification
  // fires FIRST, then one rejected notification per losing provider.
  // Non-fatal — the cascade writes are the source of truth. See
  // "NOTIFICATION ENQUEUE (Phase 12)" in the file header.
  await enqueueQuotationDecisionNotifications(
    acceptedQuotation,
    qr,
    losingQuotations,
  );

  // ── 13. Return ──
  return {
    quotation: toQuotationView(acceptedQuotation),
    siblingsRejected,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Private helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Load a quotation by id and verify the caller's customer owns its
 * parent QR. Returns the lean quotation on success.
 *
 * Ownership check semantics — 404 not 403 for a foreign quotation,
 * same discipline as the provider-side `getProviderLeadDetail`:
 *
 *   - Invalid ObjectId → 404.
 *   - Missing quotation → 404.
 *   - Existing but the parent QR is not owned by this customer → 404.
 *
 * Reads through `QuoteRequest.findByIdForCustomer` so the ownership
 * check is a single indexed probe on the customer-scoped path.
 */
async function loadOwnedQuotation(
  quotationId: string,
  customerId: string,
): Promise<LeanQuotation> {
  if (!Types.ObjectId.isValid(quotationId)) {
    throw ApiError.notFound('Quotation not found.', {
      code: 'QUOTATION_NOT_FOUND',
    });
  }

  const quotation = await quotationRepo.findQuotationById(quotationId);
  if (quotation === null) {
    throw ApiError.notFound('Quotation not found.', {
      code: 'QUOTATION_NOT_FOUND',
    });
  }

  // Ownership: the customer must own the quotation's parent QR. We
  // deliberately do NOT trust `quotation.customerId` for the auth
  // decision — that field is denormalized and a bug in an earlier
  // write could set it inconsistently with the QR. Read the QR
  // through the customer-scoped repository: a null result means the
  // QR does not exist OR is not owned by this customer.
  const ownedQr = await quoteRequestRepo.findByIdForCustomer(
    quotation.quoteRequestId.toString(),
    customerId,
  );
  if (ownedQr === null) {
    throw ApiError.notFound('Quotation not found.', {
      code: 'QUOTATION_NOT_FOUND',
    });
  }

  return quotation;
}

/**
 * Phase 12 — enqueue notifications for an accept decision.
 *
 * Fires one `send_quotation_accepted` job for the winner, then one
 * `send_quotation_rejected` job per losing provider. Both kinds are
 * NON-FATAL — see "NOTIFICATION ENQUEUE (Phase 12)" in the file
 * header. Order matters: the winner's notification is more important
 * than the losers', so it fires first.
 *
 * Idempotency keys derive from the quotation `_id`s — stable business
 * identifiers, no colons. See `bullmq-producer.ts` for the key rules.
 */
async function enqueueQuotationDecisionNotifications(
  winner: LeanQuotation,
  qr: QuoteRequestSchema,
  losers: readonly LeanQuotation[],
): Promise<void> {
  const winnerId = winner._id.toString();

  // Accepted → winning provider.
  try {
    await enqueue(
      'notifications.send_quotation_accepted',
      {
        quotationId: winnerId,
        quoteRequestId: qr._id.toString(),
        providerId: winner.providerId.toString(),
      },
      {
        idempotencyKey: `notify-quotation-accepted-${winnerId}`,
      },
    );
  } catch (err) {
    console.warn(
      '[quotation-customer] accepted notification enqueue failed',
      {
        quotationId: winnerId,
        err: err instanceof Error ? err.message : String(err),
      },
    );
  }

  // Rejected → each losing provider.
  for (const loser of losers) {
    const loserId = loser._id.toString();
    try {
      await enqueue(
        'notifications.send_quotation_rejected',
        {
          quotationId: loserId,
          providerId: loser.providerId.toString(),
        },
        {
          idempotencyKey: `notify-quotation-rejected-${loserId}`,
        },
      );
    } catch (err) {
      console.warn(
        '[quotation-customer] rejected notification enqueue failed',
        {
          quotationId: loserId,
          err: err instanceof Error ? err.message : String(err),
        },
      );
    }
  }
}

/**
 * Map a lean Quotation document to the wire contract shape.
 *
 * MIRRORED from `quotation.service.ts`'s private `toQuotationView`.
 * Same reasoning as `FALLBACK_DEPS` being duplicated in three services:
 * a pure function with no state has no drift risk worth paying a
 * cross-file export for. If either copy changes, the other must change
 * with it — the field list is small and lives in the model header.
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