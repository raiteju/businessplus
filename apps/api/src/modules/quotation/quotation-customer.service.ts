/**
 * @businessplus/api - quotation customer service
 *
 * The customer-side counterpart to `quotation.service.ts`. Where the
 * provider service handles SUBMISSION (a provider responding to a
 * lead), this service handles DECISION (a customer acting on the bids
 * they received).
 *
 * ---------------------------------------------------------------------
 * WHY A SEPARATE FILE (NOT A SECTION IN quotation.service.ts)
 * ---------------------------------------------------------------------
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
 * ---------------------------------------------------------------------
 * THE FIVE OPERATIONS
 * ---------------------------------------------------------------------
 *
 *   1. viewQuotation(id, customerId)
 *      Flip `submitted -> viewed`, stamp `viewedAt`. Idempotent - a
 *      second call on an already-`viewed` quotation is a no-op. A call
 *      on a terminal quotation (rejected/expired/withdrawn/accepted)
 *      returns the current state without mutation - reading a closed
 *      bid does not reopen it.
 *
 *   2. toggleBestValue(id, customerId, isBestValue)
 *      Set the `isBestValue` flag. The flag is orthogonal to `status`
 *      per the wire contract - independent of accept/reject. Only
 *      permitted on in-flight quotations; toggling on a closed bid
 *      yields 422.
 *
 *   3. rejectQuotation(id, customerId, reason?)
 *      Flip `submitted|viewed|shortlisted -> rejected`, stamp
 *      `rejectedAt`. Does NOT touch the LeadAssignment - the customer
 *      rejecting ONE bid does not lose the LEAD; they may still accept
 *      a different bid. Assignments transition to `lost` only when a
 *      winner is chosen (see acceptQuotation step 5).
 *
 *      `reason` is accepted for API shape compatibility but currently
 *      NOT persisted. The Quotation model has no `rejectReason` field;
 *      adding one is a follow-up. Documented here so a future reader
 *      does not assume the reason is lost by bug - it is lost by
 *      design (YAGNI until a consumer needs it).
 *
 *   4. acceptQuotation(id, customerId)
 *      The award. Cascades across four collections. See
 *      "ACCEPT - THE CASCADE" below.
 *
 *   5. listQuotationsForItem(quoteRequestId, itemId, customerId)
 *      The customer's bid-list view for one item. Ownership-scoped
 *      through the parent QR.
 *
 * ---------------------------------------------------------------------
 * ACCEPT - THE CASCADE
 * ---------------------------------------------------------------------
 *
 *   Accepting a quotation is not a single write. It is a decision that
 *   closes an auction, awards a job, and marks the losing bidders. The
 *   writes touch four collections in this order:
 *
 *     1. Quotation (bulk)     reject all in-flight siblings of the winner
 *     2. Quotation (single)   set the winner to `accepted`
 *     3. LeadAssignment       winner's assignment -> `won` (skip if already)
 *     4. QuoteRequest         award the item (via quoteRequestRepo.awardItem)
 *     5. LeadAssignment       each loser's assignment -> `lost` (skip if already)
 *     6. QuoteRequest         roll up QR status (any item awarded -> `awarded`)
 *
 *   NO TRANSACTION - deliberately. Threading a `ClientSession` through
 *   `applyStateTransition` would require changing its signature and
 *   therefore touching `matching.service.ts`, plus every one of its
 *   callers. That is a refactor whose blast radius exceeds its benefit
 *   at POC scale.
 *
 *   Instead: ORDERED WRITES + IDEMPOTENT FAST-PATH + PER-STEP RECOVERY.
 *
 *     - The fast-path at the top of `acceptQuotation` checks whether
 *       the item is already awarded to the requested quotation. If it
 *       is, the function returns the current state WITHOUT repeating
 *       side effects.
 *
 *     - The bulk reject is idempotent (second call matches 0).
 *     - The accept-winner write is idempotent (`$set` on status +
 *       timestamp).
 *     - The award-item write is idempotent (same `$set` on the item).
 *     - Assignment transitions are guarded: if the assignment is
 *       already in the target state (`won`/`lost`), we skip the call
 *       rather than letting `applyStateTransition` throw on an
 *       illegal transition.
 *
 *   DIRECTION OF RECOVERABILITY: steps 1-4 leave the CUSTOMER-VISIBLE
 *   state consistent. Steps 5-6 are audit/reporting. If step 5 or 6
 *   fails, a reconciliation pass can close them.
 *
 * ---------------------------------------------------------------------
 * WHY THE LOSER ASSIGNMENTS ARE `lost`, NOT `expired`
 * ---------------------------------------------------------------------
 *
 *   `lost` means "the customer chose someone else" - semantically
 *   precise for a losing bid. `expired` would suggest the lead timed
 *   out without a decision, which is false.
 *
 *   Assignments whose provider DID NOT submit a quotation (still in
 *   `assigned`/`notified`/`viewed`) are NOT transitioned. They lost by
 *   never bidding; forcing them to `lost` would misattribute a decision
 *   to them that they did not make.
 *
 * ---------------------------------------------------------------------
 * QR STATUS ROLLUP
 * ---------------------------------------------------------------------
 *
 *   Per the model header: "the request-level status rolls up the
 *   aggregate". The chosen rule: any awarded item flips the parent QR
 *   to `awarded`.
 *
 * ---------------------------------------------------------------------
 * OWNERSHIP - 404 NOT 403
 * ---------------------------------------------------------------------
 *
 *   Every operation loads the quotation, then verifies the CALLER owns
 *   the parent QR (`qr.customerId === customerId`). A foreign
 *   quotation yields 404, not 403.
 *
 * ---------------------------------------------------------------------
 * NOTIFICATION ENQUEUE (Phase 12)
 * ---------------------------------------------------------------------
 *
 *   After the cascade completes, step 12 enqueues two kinds of
 *   notifications: `send_quotation_accepted` to the winner, and one
 *   `send_quotation_rejected` per losing provider. Both are NON-FATAL.
 *
 *   IDEMPOTENCY-KEY GAP: the fast-path at step 3 short-circuits a
 *   retried accept call, so a notification that failed on the first
 *   attempt is NOT retried by a second call. A notification-
 *   reconciliation sweep is the eventual fix.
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
import { hasPaidPlan, loadContactCards } from '../subscription/contact-access';

import * as quotationRepo from './quotation.repository';

import type {
  Quotation,
  QuotationStatus,
} from '@businessplus/shared-types';
import type { QuoteRequestSchema } from '../../shared/models/QuoteRequest.model';
import type { LeanQuotation } from './quotation.repository';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Fallback deps for the state-transition helper. Same shape as the
 * copies in `matching.service.ts` and `quotation.service.ts`. The
 * weights are irrelevant here - this service never scores candidates.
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
 * `IN_FLIGHT_STATUSES` in `quotation.repository.ts` - redeclared
 * locally with a `satisfies` guard so drift is a compile error.
 */
const IN_FLIGHT_STATUSES = [
  'submitted',
  'viewed',
  'shortlisted',
] as const satisfies readonly QuotationStatus[];

// -----------------------------------------------------------------------------
// Result types
// -----------------------------------------------------------------------------

/**
 * The outcome of an accept action. Contains the wire quotation plus
 * the number of siblings the operation closed. Not added to
 * `@businessplus/shared-types` - no client consumes the wrapper yet.
 */
export interface AcceptQuotationResult {
  readonly quotation: Quotation;
  readonly siblingsRejected: number;
}

// -----------------------------------------------------------------------------
// Public API - reads
// -----------------------------------------------------------------------------

/**
 * List every quotation on a single item of the caller's own quote
 * request, newest first. Ownership is enforced by loading the QR
 * through the customer-scoped repository.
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
  return withProviderContacts(rows.map(toQuotationView));
}

// -----------------------------------------------------------------------------
// Public API - state changes
// -----------------------------------------------------------------------------

/**
 * Mark a quotation as viewed by the customer. Idempotent - a second
 * call on an already-viewed quotation is a no-op.
 */
export async function viewQuotation(
  quotationId: string,
  customerId: string,
): Promise<Quotation> {
  const quotation = await loadOwnedQuotation(quotationId, customerId);

  if (quotation.status !== 'submitted') {
    return withProviderContact(toQuotationView(quotation));
  }

  const updated = await quotationRepo.updateQuotationStatus(quotationId, {
    status: 'viewed',
    viewedAt: new Date(),
  });
  if (updated === null) {
    throw ApiError.notFound('Quotation not found.', {
      code: 'QUOTATION_NOT_FOUND',
    });
  }
  return withProviderContact(toQuotationView(updated));
}

/**
 * Toggle the "Best Value" flag on a quotation. Orthogonal to `status`
 * per the wire contract. Only permitted on in-flight quotations.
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
      'This quotation is no longer open - its best-value flag cannot be changed.',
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
 * Reject a single quotation. Flip in-flight -> `rejected`, stamp
 * `rejectedAt`. Does NOT touch the LeadAssignment.
 */
export async function rejectQuotation(
  quotationId: string,
  customerId: string,
  reason: string | undefined,
): Promise<Quotation> {
  // `reason` is accepted but unused - see the file header.
  void reason;

  const quotation = await loadOwnedQuotation(quotationId, customerId);

  if (quotation.status === 'rejected') {
    return toQuotationView(quotation);
  }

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
 * Accept a quotation. The award. See "ACCEPT - THE CASCADE" in the
 * file header for the full write sequence and the recovery model.
 */
export async function acceptQuotation(
  quotationId: string,
  customerId: string,
): Promise<AcceptQuotationResult> {
  // -- 1. Load the quotation and verify customer ownership --
  const quotation = await loadOwnedQuotation(quotationId, customerId);

  // -- 2. Load the parent QR and the target item --
  const qr = await QuoteRequest.findById(quotation.quoteRequestId)
    .lean<QuoteRequestSchema>()
    .exec();
  if (qr === null) {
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

  // -- 3. Idempotent fast-path - this item is already awarded --
  if (
    item.status === 'awarded' &&
    item.awardedQuotationId !== null &&
    item.awardedQuotationId.toString() === quotationId
  ) {
    return {
      quotation: await withProviderContact(toQuotationView(quotation)),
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

  // -- 4. Reject if the QR itself is closed --
  if (
    qr.status === 'cancelled' ||
    qr.status === 'expired' ||
    qr.status === 'completed'
  ) {
    throw ApiError.unprocessableEntity(
      'This quote request is no longer accepting awards.',
      [`status: quote request is '${qr.status}'`],
      { code: 'QUOTE_REQUEST_CLOSED' },
    );
  }

  // -- 5. Verify the quotation is acceptable --
  const inFlight: readonly QuotationStatus[] = IN_FLIGHT_STATUSES;
  if (!inFlight.includes(quotation.status)) {
    throw ApiError.unprocessableEntity(
      `Cannot accept a quotation in state '${quotation.status}'.`,
      [`status: current quotation status is '${quotation.status}'`],
      { code: 'QUOTATION_NOT_ACCEPTABLE' },
    );
  }

  // -- 6. Snapshot in-flight quotations for the assignment pass --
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

  // -- 7. Bulk-reject siblings (step 1 of the cascade) --
  const siblingsRejected = await quotationRepo.rejectInFlightSiblingsOfItem(
    qr._id.toString(),
    quotation.itemId.toString(),
    winningQuotationId,
    now,
  );

  // -- 8. Accept the winner (step 2) --
  const acceptedQuotation = await quotationRepo.updateQuotationStatus(
    winningQuotationId,
    {
      status: 'accepted',
      acceptedAt: now,
    },
  );
  if (acceptedQuotation === null) {
    throw ApiError.notFound('Quotation not found.', {
      code: 'QUOTATION_NOT_FOUND',
    });
  }

  // -- 9. Award the item on the QR (step 4) --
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

  // -- 10. Transition LeadAssignments (steps 3 + 5) --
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

  // -- 11. Roll up QR status (step 6) --
  if (qr.status !== 'awarded' && qr.status !== 'completed') {
    await quoteRequestRepo.updateStatus(qr._id.toString(), 'awarded');
  }

  // -- 12. Enqueue decision notifications (Phase 12) --
  await enqueueQuotationDecisionNotifications(
    acceptedQuotation,
    qr,
    losingQuotations,
  );

  // -- 13. Return --
  return {
    quotation: await withProviderContact(toQuotationView(acceptedQuotation)),
    siblingsRejected,
  };
}

// -----------------------------------------------------------------------------
// Private helpers
// -----------------------------------------------------------------------------

/**
 * Load a quotation by id and verify the caller's customer owns its
 * parent QR. Returns the lean quotation on success.
 *
 * Ownership check semantics - 404 not 403 for a foreign quotation.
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
 * Phase 12 - enqueue notifications for an accept decision.
 *
 * Fires one `send_quotation_accepted` job for the winner, then one
 * `send_quotation_rejected` job per losing provider. Both kinds are
 * NON-FATAL. Order matters: the winner's notification is more important
 * than the losers', so it fires first.
 */
async function enqueueQuotationDecisionNotifications(
  winner: LeanQuotation,
  qr: QuoteRequestSchema,
  losers: readonly LeanQuotation[],
): Promise<void> {
  const winnerId = winner._id.toString();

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
 * cross-file export for.
 *
 * `estimatedDuration` is emitted verbatim from storage. The
 * sub-document shape `{ value, unit }` matches the wire contract's
 * `EstimatedDuration` field-for-field. See the Quotation model header
 * for the structure rationale.
 */
/**
 * Add the provider's contact details (or the locked flag) to quotations
 * shown to the customer. Shared when the provider has an active paid
 * plan or the quotation is accepted -- see subscription/contact-access.ts.
 */
async function withProviderContacts(
  views: readonly Quotation[],
): Promise<readonly Quotation[]> {
  const providerIds = [...new Set(views.map((v) => v.providerId))];
  const paid = new Map<string, boolean>();
  await Promise.all(
    providerIds.map(async (id) => {
      paid.set(id, await hasPaidPlan(id));
    }),
  );

  const shareable = (v: Quotation): boolean =>
    paid.get(v.providerId) === true || v.status === 'accepted';

  const cards = await loadContactCards(
    views.filter(shareable).map((v) => v.providerId),
  );

  return views.map((v) => {
    const card = shareable(v) ? cards.get(v.providerId) : undefined;
    return card !== undefined
      ? {
          ...v,
          providerContact: { email: card.email, phone: card.phone },
          contactLocked: false,
        }
      : { ...v, providerContact: null, contactLocked: true };
  });
}

async function withProviderContact(view: Quotation): Promise<Quotation> {
  const [withContact] = await withProviderContacts([view]);
  return withContact ?? view;
}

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
    estimatedDuration: q.estimatedDuration,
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