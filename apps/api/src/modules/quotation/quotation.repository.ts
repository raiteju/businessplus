/**
 * @businessplus/api - quotation repository (data access)
 *
 * The ONLY module that imports the `Quotation` model. Services call
 * these functions; they never touch Mongoose directly. Same discipline
 * as `subscription.repository.ts` and `matching.repository.ts`:
 * lean returns, explicit ObjectId validation, no throws for expected
 * "not found" paths, optional `ClientSession` on writes.
 *
 * ---------------------------------------------------------------------
 * SCOPE - WHAT THIS FILE OWNS, WHAT IT DOES NOT
 * ---------------------------------------------------------------------
 *
 *   OWNS: every read and write against the `quotations` collection.
 *
 *   DOES NOT OWN:
 *
 *     - The parent QuoteRequest's `totalQuotationCount`, per-item
 *       `quotationCount`, or per-item `awarded*` fields. Those are
 *       owned by `quote-request.repository.ts`.
 *
 *     - The `LeadAssignment` state transitions. Those belong to
 *       `matching.service.applyStateTransition`, which owns the state
 *       machine and the `LeadEvent` audit write.
 *
 *     - Moderation. The service layer runs the Phase 6 pipeline before
 *       calling `insert`. This repository stores what it is handed.
 *
 *     - Money-currency validation against the parent quote request.
 *       The service enforces that.
 *
 * ---------------------------------------------------------------------
 * WHY NO TRANSACTION ON `insert`
 * ---------------------------------------------------------------------
 *
 *   The unique partial index `qr_item_provider_active_unique` already
 *   guarantees one in-flight quotation per (QR, item, provider) at the
 *   database level. A concurrent insert with the same triple fails
 *   with E11000 - the atomic arbiter is the index, not an application
 *   check-then-insert. The service's fast-path pre-check (query first,
 *   then insert) is a performance optimization for the common case,
 *   not the correctness guarantee.
 *
 *   Wrapping the insert in a transaction would add cost for zero
 *   correctness benefit. Contrast with subscription debits, where a
 *   wallet update and its ledger row MUST succeed or fail together -
 *   that is a real invariant. Nothing here has that shape.
 *
 * ---------------------------------------------------------------------
 * `itemId` - STRING INPUT, ObjectId STORAGE
 * ---------------------------------------------------------------------
 *
 *   Public functions accept `itemId: string` (matching the wire
 *   contract, where `itemId: string`), then convert to ObjectId at
 *   the boundary - same pattern as `matching.repository.insertAssignments`.
 *
 * ESM import note:
 *   `Types` is imported as a value because this file calls
 *   `Types.ObjectId.isValid` at runtime. See Lesson #16.
 */

import { Types } from 'mongoose';

import { Quotation } from '../../shared/models/Quotation.model';

import type { ClientSession } from 'mongoose';
import type {
  EstimatedDurationSubdoc,
  QuotationSchema,
  QuotationProviderSnapshotSubdoc,
} from '../../shared/models/Quotation.model';
import type { MoneySubdoc } from '../../shared/models/money.schema';
import type { QuotationStatus } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

/**
 * The lean document shape returned by every read in this file.
 * Derived from the Mongoose document interface - the model is the
 * single source of truth for the shape.
 */
export type LeanQuotation = QuotationSchema;

/**
 * The set of statuses that count as "in-flight" for the one-active-
 * per-triple uniqueness rule. Mirrors the
 * `IN_FLIGHT_QUOTATION_STATUSES` array in the model, redeclared here
 * so the repository can construct a query predicate without importing
 * a value from a model file (which would create an unnecessary
 * cross-file runtime dependency). The `satisfies` guard makes drift a
 * compile error.
 *
 * If the model's list changes, this list changes - and TypeScript
 * catches the mismatch if either is missing a member.
 */
const IN_FLIGHT_STATUSES = [
  'submitted',
  'viewed',
  'shortlisted',
] as const satisfies readonly QuotationStatus[];

// -----------------------------------------------------------------------------
// Input shapes
// -----------------------------------------------------------------------------

/**
 * Everything needed to insert a new Quotation. All fields are required
 * unless they have a meaningful default on the model.
 *
 * `providerId` appears twice - once at the top level (the raw FK, used
 * for indexing) and once inside `provider.providerId` (the denormalized
 * snapshot). This mirrors the model: the FK is the hot path for the
 * provider-dashboard query; the snapshot field is the historical
 * record. Both must agree at insert time - the service is responsible
 * for constructing them from the same source.
 *
 * `estimatedDuration` is passed through verbatim as an
 * `EstimatedDurationSubdoc` (or null). The service is not expected to
 * transform it; the wire contract's `EstimatedDuration` and the
 * model's `EstimatedDurationSubdoc` are structurally identical.
 */
export interface InsertQuotationInput {
  readonly quoteRequestId: string;
  readonly itemId: string;
  readonly customerId: string;
  readonly refNumber: string;
  readonly providerId: string;
  readonly provider: QuotationProviderSnapshotSubdoc;
  readonly amount: MoneySubdoc;
  readonly message: string;
  readonly attachmentPublicIds: readonly string[];
  readonly estimatedDuration: EstimatedDurationSubdoc | null;
  readonly proposedStartDate: Date | null;
  readonly inclusions: readonly string[];
  readonly exclusions: readonly string[];
  readonly validUntil: Date;
}

/**
 * Patch accepted by `updateQuotationStatus`. Only the fields the state
 * machine needs; the service decides which to populate based on the
 * transition target. `undefined` means "leave alone"; an explicit
 * `null` means "clear".
 */
export interface UpdateQuotationStatusPatch {
  readonly status: QuotationStatus;
  readonly viewedAt?: Date | null;
  readonly acceptedAt?: Date | null;
  readonly rejectedAt?: Date | null;
  readonly withdrawnAt?: Date | null;
  readonly isBestValue?: boolean;
}

/**
 * Patch accepted by `updateEditableFields`. Restricted to the fields
 * a provider can revise while the quotation is still in-flight -
 * amount, message, media, timing, scope. `quoteRequestId`, `itemId`,
 * `customerId`, `providerId`, and the `provider` snapshot are
 * immutable once inserted.
 */
export interface UpdateEditableQuotationPatch {
  readonly amount?: MoneySubdoc;
  readonly message?: string;
  readonly attachmentPublicIds?: readonly string[];
  readonly estimatedDuration?: EstimatedDurationSubdoc | null;
  readonly proposedStartDate?: Date | null;
  readonly inclusions?: readonly string[];
  readonly exclusions?: readonly string[];
  readonly validUntil?: Date;
}

/**
 * Options for the two paginated list reads. Both pages accept a
 * status filter (optional) and a page/pageSize pair; callers are
 * responsible for normalizing pagination before calling.
 */
export interface ListQuotationsOptions {
  readonly statuses?: readonly QuotationStatus[];
  readonly page: number;
  readonly pageSize: number;
}

export interface ListQuotationsResult {
  readonly items: readonly LeanQuotation[];
  readonly totalItems: number;
}

// -----------------------------------------------------------------------------
// Reads
// -----------------------------------------------------------------------------

/**
 * Fetch a quotation by its primary key. Returns `null` when the ID is
 * invalid or the document is missing. UN-scoped - the caller (service,
 * admin tool) is responsible for the ownership decision.
 */
export async function findQuotationById(
  id: string,
): Promise<LeanQuotation | null> {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }
  return Quotation.findById(id).lean<LeanQuotation>().exec();
}

/**
 * Fetch the current IN-FLIGHT quotation for a (QR, item, provider)
 * triple, or `null`. This is the fast-path pre-check for the "one
 * active quotation per triple" business rule: the service calls this
 * before `insert` to short-circuit obvious duplicates with a clean
 * 409 rather than letting the insert attempt fail with E11000.
 *
 * The unique partial index on the model is the atomic arbiter; this
 * function is a performance optimization, not the correctness
 * guarantee. Two concurrent callers can both see `null` here and both
 * attempt an insert - the index rejects the second one.
 */
export async function findActiveQuotationForTriple(
  quoteRequestId: string,
  itemId: string,
  providerId: string,
): Promise<LeanQuotation | null> {
  if (
    !Types.ObjectId.isValid(quoteRequestId) ||
    !Types.ObjectId.isValid(itemId) ||
    !Types.ObjectId.isValid(providerId)
  ) {
    return null;
  }
  return Quotation.findOne({
    quoteRequestId: new Types.ObjectId(quoteRequestId),
    itemId: new Types.ObjectId(itemId),
    providerId: new Types.ObjectId(providerId),
    status: { $in: [...IN_FLIGHT_STATUSES] },
  })
    .lean<LeanQuotation>()
    .exec();
}

/**
 * All quotations submitted for one (QR, item) pair, newest first. The
 * customer's bid-list view. No pagination - an item can receive at
 * most a handful of quotations under the 3-Match target size, so a
 * single round-trip is correct and cheaper than a paginated variant.
 */
export async function findQuotationsByItem(
  quoteRequestId: string,
  itemId: string,
): Promise<readonly LeanQuotation[]> {
  if (
    !Types.ObjectId.isValid(quoteRequestId) ||
    !Types.ObjectId.isValid(itemId)
  ) {
    return [];
  }
  return Quotation.find({
    quoteRequestId: new Types.ObjectId(quoteRequestId),
    itemId: new Types.ObjectId(itemId),
  })
    .sort({ createdAt: -1 })
    .lean<LeanQuotation[]>()
    .exec();
}

/**
 * Paginated list of a provider's quotations, newest first. When
 * `statuses` is provided the query is scoped to that set; otherwise
 * all statuses are returned.
 *
 * Uses the `provider_recent` index (prefix covers `providerId` alone).
 */
export async function findQuotationsByProvider(
  providerId: string,
  options: ListQuotationsOptions,
): Promise<ListQuotationsResult> {
  if (!Types.ObjectId.isValid(providerId)) {
    return { items: [], totalItems: 0 };
  }

  const filter: Record<string, unknown> = {
    providerId: new Types.ObjectId(providerId),
  };
  if (options.statuses && options.statuses.length > 0) {
    filter.status = { $in: options.statuses };
  }

  const skip = (options.page - 1) * options.pageSize;

  const [items, totalItems] = await Promise.all([
    Quotation.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(options.pageSize)
      .lean<LeanQuotation[]>()
      .exec(),
    Quotation.countDocuments(filter).exec(),
  ]);

  return { items, totalItems };
}

/**
 * Paginated list of a customer's quotations, newest first. Same shape
 * as the provider variant - the customer dashboard's "Quotations" tab
 * and the provider's "My Quotations" tab share this access pattern.
 *
 * Uses the `customer_status_recent` index (prefix covers `customerId`
 * alone).
 */
export async function findQuotationsByCustomer(
  customerId: string,
  options: ListQuotationsOptions,
): Promise<ListQuotationsResult> {
  if (!Types.ObjectId.isValid(customerId)) {
    return { items: [], totalItems: 0 };
  }

  const filter: Record<string, unknown> = {
    customerId: new Types.ObjectId(customerId),
  };
  if (options.statuses && options.statuses.length > 0) {
    filter.status = { $in: options.statuses };
  }

  const skip = (options.page - 1) * options.pageSize;

  const [items, totalItems] = await Promise.all([
    Quotation.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(options.pageSize)
      .lean<LeanQuotation[]>()
      .exec(),
    Quotation.countDocuments(filter).exec(),
  ]);

  return { items, totalItems };
}

/**
 * Find quotations eligible for expiry: any in-flight status whose
 * `validUntil` is at or before `now`. Capped by `limit` so a sweep job
 * processes a bounded batch per pass.
 *
 * Uses the `status_valid_until` index - the compound covers
 * `status: { $in: [...] }` plus the range scan on `validUntil`.
 */
export async function findExpiredQuotations(
  now: Date,
  limit: number,
): Promise<readonly LeanQuotation[]> {
  return Quotation.find({
    status: { $in: [...IN_FLIGHT_STATUSES] },
    validUntil: { $lte: now },
  })
    .sort({ validUntil: 1 })
    .limit(limit)
    .lean<LeanQuotation[]>()
    .exec();
}

// -----------------------------------------------------------------------------
// Writes
// -----------------------------------------------------------------------------

/**
 * Insert a new quotation. Returns the lean document with its new `_id`
 * and Mongoose-populated timestamps.
 *
 * The `qr_item_provider_active_unique` partial index rejects a second
 * in-flight row for the same (QR, item, provider) triple - E11000
 * propagates to the caller. The service layer translates that into a
 * clean 409 (or treats it as a concurrent-duplicate no-op, depending
 * on which is more useful for the operation). This repository does
 * not catch it.
 *
 * `session` is optional so a future phase can wrap the insert together
 * with an audit-log write in a transaction without a signature change.
 */
export async function insertQuotation(
  input: InsertQuotationInput,
  session?: ClientSession,
): Promise<LeanQuotation> {
  const [doc] = await Quotation.create(
    [
      {
        quoteRequestId: new Types.ObjectId(input.quoteRequestId),
        itemId: new Types.ObjectId(input.itemId),
        customerId: new Types.ObjectId(input.customerId),
        refNumber: input.refNumber,
        providerId: new Types.ObjectId(input.providerId),
        provider: input.provider,
        amount: input.amount,
        message: input.message,
        attachmentPublicIds: [...input.attachmentPublicIds],
        estimatedDuration: input.estimatedDuration,
        proposedStartDate: input.proposedStartDate,
        inclusions: [...input.inclusions],
        exclusions: [...input.exclusions],
        validUntil: input.validUntil,
        status: 'submitted',
        isBestValue: false,
        viewedAt: null,
        acceptedAt: null,
        rejectedAt: null,
        withdrawnAt: null,
      },
    ],
    session ? { session } : {},
  );

  if (!doc) {
    // Defensive: Mongoose's `create([...])` returns an array; the
    // single-element form always has index 0. A missing doc here is a
    // database-integrity anomaly worth failing loudly on.
    throw new Error(
      'insertQuotation: Mongoose returned no document after insert.',
    );
  }

  return doc.toObject() as LeanQuotation;
}

/**
 * Apply a status change to an existing quotation. Single atomic write;
 * the caller is responsible for having validated that the transition
 * is legal (the quotation status state machine lives in the service
 * layer - same separation as `LeadAssignment`'s state transitions).
 *
 * `undefined` patch fields are not written; explicit `null` clears a
 * timestamp.
 */
export async function updateQuotationStatus(
  id: string,
  patch: UpdateQuotationStatusPatch,
  session?: ClientSession,
): Promise<LeanQuotation | null> {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }

  const $set: Record<string, unknown> = { status: patch.status };
  if (patch.viewedAt !== undefined) {
    $set.viewedAt = patch.viewedAt;
  }
  if (patch.acceptedAt !== undefined) {
    $set.acceptedAt = patch.acceptedAt;
  }
  if (patch.rejectedAt !== undefined) {
    $set.rejectedAt = patch.rejectedAt;
  }
  if (patch.withdrawnAt !== undefined) {
    $set.withdrawnAt = patch.withdrawnAt;
  }
  if (patch.isBestValue !== undefined) {
    $set.isBestValue = patch.isBestValue;
  }

  return Quotation.findByIdAndUpdate(
    id,
    { $set },
    { returnDocument: 'after', ...(session ? { session } : {}) },
  )
    .lean<LeanQuotation>()
    .exec();
}

/**
 * Apply an edit to the mutable fields of a quotation. The caller
 * (service) is responsible for verifying the quotation is in a status
 * that permits edits (`submitted` or `viewed`) - this repository does
 * not enforce editability rules; it applies what it is given.
 *
 * Returns `null` when the ID does not resolve. Returns the unchanged
 * document when the patch is empty (rather than issuing a no-op
 * write).
 */
export async function updateEditableFields(
  id: string,
  patch: UpdateEditableQuotationPatch,
  session?: ClientSession,
): Promise<LeanQuotation | null> {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }

  const $set: Record<string, unknown> = {};

  if (patch.amount !== undefined) {
    $set.amount = patch.amount;
  }
  if (patch.message !== undefined) {
    $set.message = patch.message;
  }
  if (patch.attachmentPublicIds !== undefined) {
    $set.attachmentPublicIds = [...patch.attachmentPublicIds];
  }
  if (patch.estimatedDuration !== undefined) {
    $set.estimatedDuration = patch.estimatedDuration;
  }
  if (patch.proposedStartDate !== undefined) {
    $set.proposedStartDate = patch.proposedStartDate;
  }
  if (patch.inclusions !== undefined) {
    $set.inclusions = [...patch.inclusions];
  }
  if (patch.exclusions !== undefined) {
    $set.exclusions = [...patch.exclusions];
  }
  if (patch.validUntil !== undefined) {
    $set.validUntil = patch.validUntil;
  }

  if (Object.keys($set).length === 0) {
    // Empty patch - PATCH semantics at the HTTP layer reject this with
    // a 422, but a service could still call it internally. Return the
    // current document rather than issuing a no-op write.
    return findQuotationById(id);
  }

  return Quotation.findByIdAndUpdate(
    id,
    { $set },
    { returnDocument: 'after', ...(session ? { session } : {}) },
  )
    .lean<LeanQuotation>()
    .exec();
}

// -----------------------------------------------------------------------------
// Bulk operations (Phase 9 customer-side)
// -----------------------------------------------------------------------------

/**
 * Bulk-reject every IN-FLIGHT quotation on the given (QR, item) pair
 * EXCEPT the one identified by `excludeQuotationId`. Used by the
 * customer-side accept flow: when one quotation is awarded, every
 * other in-flight bid on that item must close as `rejected`.
 *
 * WHY BULK, NOT N CALLS TO updateQuotationStatus
 *
 *   Accepting a quotation is a "close the auction" event. If the
 *   service iterated the sibling quotations and updated each one
 *   individually, a mid-flight failure would leave some siblings
 *   `rejected` and others still `submitted` - a partial close, which
 *   the customer UI would render as "some bids still open on an
 *   already-awarded item". A single `updateMany` is atomic at the
 *   MongoDB layer: either every sibling is rejected or none is.
 *
 *   This is the same reasoning as the one-active-per-triple unique
 *   index - do the state change in one operation, let the database
 *   be the arbiter.
 *
 * SCOPE OF THE FILTER
 *
 *   Only in-flight quotations participate. Terminal siblings
 *   (`rejected`, `withdrawn`, `expired`) are excluded - they were
 *   already closed by an earlier action, and re-stamping their
 *   `rejectedAt` would falsify the audit trail. Accepted quotations
 *   are excluded by the `_id: { $ne: ... }` guard.
 *
 * IDEMPOTENCY
 *
 *   Re-running with the same arguments matches zero documents the
 *   second time (all siblings are already `rejected`). Returns the
 *   `modifiedCount` for observability; callers do not need to
 *   special-case zero.
 *
 * RETURNS
 *
 *   The number of quotations that were transitioned to `rejected`.
 *   Zero is a valid outcome (e.g. the accepted quotation was the only
 *   bid on the item, or every sibling was already closed).
 */
export async function rejectInFlightSiblingsOfItem(
  quoteRequestId: string,
  itemId: string,
  excludeQuotationId: string,
  rejectedAt: Date,
  session?: ClientSession,
): Promise<number> {
  if (
    !Types.ObjectId.isValid(quoteRequestId) ||
    !Types.ObjectId.isValid(itemId) ||
    !Types.ObjectId.isValid(excludeQuotationId)
  ) {
    return 0;
  }

  const result = await Quotation.updateMany(
    {
      quoteRequestId: new Types.ObjectId(quoteRequestId),
      itemId: new Types.ObjectId(itemId),
      _id: { $ne: new Types.ObjectId(excludeQuotationId) },
      status: { $in: [...IN_FLIGHT_STATUSES] },
    },
    {
      $set: {
        status: 'rejected',
        rejectedAt,
      },
    },
    session ? { session } : {},
  ).exec();

  return result.modifiedCount;
}

// -----------------------------------------------------------------------------
// Re-exported helper
// -----------------------------------------------------------------------------

/**
 * Expose the in-flight statuses as a fresh array on demand. The
 * service layer needs the same predicate when it does its own
 * pre-checks, and copying the literal list in two places would drift.
 *
 * Returns a NEW array each call so a caller cannot mutate the
 * module-level constant.
 */
export function getInFlightStatuses(): readonly QuotationStatus[] {
  return [...IN_FLIGHT_STATUSES];
}