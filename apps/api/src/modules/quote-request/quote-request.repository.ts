/**
 * @businessplus/api — quote-request repository (data access)
 *
 * The ONLY module that imports the `QuoteRequest` and `Counter` models.
 * Services call these functions; they never touch Mongoose directly.
 * Same discipline as every other repository in the codebase: lean
 * returns, explicit ObjectId validation, no throws for expected
 * "not found" paths.
 *
 * REFERENCE NUMBER GENERATION
 *
 *   `nextRefNumber()` is the only function here that mutates a
 *   non-QuoteRequest document. It atomically increments the
 *   `'quote_request_ref'` counter and formats the value using
 *   JOB_REFERENCE_PREFIX and JOB_REFERENCE_PAD_WIDTH from
 *   @businessplus/shared-config.
 *
 *   The increment is a single atomic `$inc` — concurrent calls get
 *   distinct values, guaranteed by MongoDB's per-document atomicity.
 *   The `upsert: true` handles the very first call (no counter
 *   document yet): it creates `{ _id: 'quote_request_ref', seq: 1 }`
 *   in one round-trip.
 *
 *   Gaps are possible if the process crashes between the increment
 *   and the subsequent QuoteRequest insert. That is acceptable — see
 *   Counter.model.ts for the durability trade-off. Duplicates are
 *   IMPOSSIBLE because `$inc` never returns the same value twice.
 *
 *   We do NOT retry on a duplicate-refNumber insert failure. The
 *   unique index on `refNumber` catches a theoretical collision (it
 *   cannot happen with atomic $inc), and if it ever did, a loud
 *   failure is the right response — the caller should investigate,
 *   not silently retry with the next value (which would mask a
 *   counter corruption).
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY EVERY ARRAY-ELEMENT FILTER USES `$elemMatch`, NOT `'items.$.x'`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   MongoDB's positional `$` operator is valid ONLY inside the
 *   **update document** (paired with a plain `'items.id': x` filter
 *   clause). Its behavior **inside a filter** is non-canonical and
 *   version-dependent — in practice on the current Atlas / MongoDB
 *   version it silently matches zero documents, so a
 *   `findOneAndUpdate` returns `null` even when a matching element
 *   exists.
 *
 *   This bit Phase 5 (`markItemQuotationsReceived`) and Phase 11
 *   (`markItemComplete`) — both shipped with the filter clause
 *   `'items.$.status': '<value>'` and were silently broken. Detected
 *   by the Phase 11 smoke test's isolated diagnostic:
 *
 *     - 'items.$.status': 'awarded'  →  NULL
 *     - items: { $elemMatch: { id, status: 'awarded' } }  →  FOUND
 *
 *   THE RULE, stated once and applied everywhere:
 *
 *     FILTER:  items: { $elemMatch: { id: x, status: y } }
 *     UPDATE:  { $set: { 'items.$.status': newStatus, ... } }
 *
 *   The `$` in the UPDATE side refers to the first array element
 *   matched by the FILTER's `$elemMatch` — that pairing is the
 *   canonical MongoDB idiom. Any deviation from this template is a
 *   bug.
 *
 * OWNERSHIP SCOPING
 *
 *   Every customer-facing read takes `customerId` and filters on it.
 *   `findByIdForCustomer` returns `null` for a foreign id — the caller
 *   cannot distinguish "doesn't exist" from "belongs to someone else",
 *   which is intentional (same discipline as address and cart).
 *
 *   Provider-facing queries (Phase 7) will be separate functions that
 *   filter by `cityId` and `status` — they do NOT belong in this file
 *   because their visibility rules are completely different.
 *
 * MUTATIONS ARE PRIMITIVES, NOT WORKFLOWS
 *
 *   Functions like `awardItem`, `incrementItemQuotationCount`, and
 *   `markExpired` are single-field atomic updates. The multi-step
 *   workflows that compose them (e.g. "when an item is awarded, also
 *   update the request status if all items are awarded, and schedule
 *   a notification") live in the SERVICE layer where they can be
 *   tested without a database.
 *
 * PHASE 11 ADDITIONS (job-completion flow, Option C)
 *
 *   Two new functions and one patched function:
 *
 *     - `awardItem` now sets `items[].awardedAt` on award. This is the
 *       anchor the Phase 11 auto-complete sweep uses to compute
 *       "awarded N days ago".
 *
 *     - `markItemComplete(requestId, itemId, source)` — the atomic
 *       item-level transition `awarded → completed`, guarded by an
 *       `$elemMatch` filter that requires the item to be `'awarded'`.
 *       Sets `completedAt`, `completionSource`, and `updatedAt`.
 *
 *     - `markRequestCompletedIfAllTerminal(requestId)` — the atomic
 *       request-level rollup. The filter uses
 *       `$not: { $elemMatch: { status: { $nin: ['completed',
 *       'cancelled'] } } }` — matches ONLY when every item is in a
 *       terminal state.
 *
 * TYPES IMPORT — RUNTIME
 *
 *   `Types` is imported as a value (not `import type`) because this
 *   repository constructs ObjectIds at runtime in filters and for
 *   validation. Same reasoning as cart.repository.ts and
 *   Cart.model.ts.
 */

import { Types } from 'mongoose';

import {
  JOB_REFERENCE_PAD_WIDTH,
  JOB_REFERENCE_PREFIX,
} from '@businessplus/shared-config';

import { Counter } from '../../shared/models/Counter.model';
import { QuoteRequest } from '../../shared/models/QuoteRequest.model';

import type {
  JobCompletionSource,
  QuoteRequestAddressSnapshotSubdoc,
  QuoteRequestItemSubdoc,
  QuoteRequestSchema,
} from '../../shared/models/QuoteRequest.model';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export type LeanQuoteRequest = QuoteRequestSchema;

export interface CreateQuoteRequestPayload {
  readonly customerId: string;
  readonly cityId: string;
  readonly address: QuoteRequestAddressSnapshotSubdoc;
  readonly items: readonly QuoteRequestItemSubdoc[];
  readonly customerNote: string | null;
  readonly expiresAt: Date;
}

export interface ListForCustomerFilters {
  readonly status?: string;
}

export interface ListForCustomerPagination {
  readonly skip: number;
  readonly limit: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Reference number generation
// ─────────────────────────────────────────────────────────────────────────────

export async function nextRefNumber(): Promise<string> {
  const doc = await Counter.findOneAndUpdate(
    { _id: 'quote_request_ref' },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  )
    .select('seq')
    .lean<{ seq: number } | null>()
    .exec();

  if (!doc) {
    throw new Error(
      'nextRefNumber: counter upsert returned null — this indicates a ' +
        'database or schema-integrity problem that must be investigated.',
    );
  }

  const padded = String(doc.seq).padStart(JOB_REFERENCE_PAD_WIDTH, '0');
  return `${JOB_REFERENCE_PREFIX}${padded}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Reads
// ─────────────────────────────────────────────────────────────────────────────

export async function findByIdForCustomer(
  id: string,
  customerId: string,
): Promise<LeanQuoteRequest | null> {
  if (!Types.ObjectId.isValid(id) || !Types.ObjectId.isValid(customerId)) {
    return null;
  }
  return QuoteRequest.findOne({
    _id: new Types.ObjectId(id),
    customerId: new Types.ObjectId(customerId),
  })
    .lean<LeanQuoteRequest>()
    .exec();
}

export async function findByRefNumber(
  refNumber: string,
): Promise<LeanQuoteRequest | null> {
  const normalized = refNumber.trim();
  if (normalized.length === 0) {
    return null;
  }
  return QuoteRequest.findOne({ refNumber: normalized })
    .lean<LeanQuoteRequest>()
    .exec();
}

export async function listForCustomer(
  customerId: string,
  filters: ListForCustomerFilters,
  pagination: ListForCustomerPagination,
): Promise<LeanQuoteRequest[]> {
  if (!Types.ObjectId.isValid(customerId)) {
    return [];
  }

  const filter: Record<string, unknown> = {
    customerId: new Types.ObjectId(customerId),
  };
  if (filters.status !== undefined) {
    filter.status = filters.status;
  }

  return QuoteRequest.find(filter)
    .sort({ createdAt: -1 })
    .skip(pagination.skip)
    .limit(pagination.limit)
    .lean<LeanQuoteRequest[]>()
    .exec();
}

export async function countForCustomer(
  customerId: string,
  filters: ListForCustomerFilters,
): Promise<number> {
  if (!Types.ObjectId.isValid(customerId)) {
    return 0;
  }

  const filter: Record<string, unknown> = {
    customerId: new Types.ObjectId(customerId),
  };
  if (filters.status !== undefined) {
    filter.status = filters.status;
  }

  return QuoteRequest.countDocuments(filter).exec();
}

// ─────────────────────────────────────────────────────────────────────────────
// Writes
// ─────────────────────────────────────────────────────────────────────────────

export async function createQuoteRequest(
  refNumber: string,
  payload: CreateQuoteRequestPayload,
): Promise<LeanQuoteRequest> {
  const doc = await QuoteRequest.create({
    refNumber,
    customerId: new Types.ObjectId(payload.customerId),
    cityId: new Types.ObjectId(payload.cityId),
    address: payload.address,
    items: [...payload.items],
    status: 'active',
    totalQuotationCount: 0,
    customerNote: payload.customerNote,
    expiresAt: payload.expiresAt,
    firstAwardedAt: null,
    completedAt: null,
    disputedAt: null,
  });

  return doc.toObject() as LeanQuoteRequest;
}

// ─────────────────────────────────────────────────────────────────────────────
// Mutations
//
// Every function below follows the canonical pattern:
//   FILTER: items: { $elemMatch: { ... } }         — array predicates
//   UPDATE: { $set: { 'items.$.field': value } }   — positional update
//
// Never the reverse. See the file header note for why.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Increment the quotation count on one item AND on the parent request.
 *
 * Two atomic updates on the same document (the item is a subdocument
 * of the request), applied within a single `updateOne` call.
 */
export async function incrementItemQuotationCount(
  requestId: string,
  itemId: string,
): Promise<LeanQuoteRequest | null> {
  if (!Types.ObjectId.isValid(requestId)) {
    return null;
  }
  if (itemId.length === 0) {
    return null;
  }

  return QuoteRequest.findOneAndUpdate(
    { _id: new Types.ObjectId(requestId), 'items.id': itemId },
    {
      $inc: {
        'items.$.quotationCount': 1,
        totalQuotationCount: 1,
      },
      $set: {
        'items.$.updatedAt': new Date(),
      },
    },
    { returnDocument: 'after' },
  )
    .lean<LeanQuoteRequest>()
    .exec();
}

/**
 * Mark one item as `quotations_received` (idempotent — a status set,
 * not a counter). Called when the first quotation lands for an item
 * that was previously `pending`.
 *
 * FILTER uses `$elemMatch` — see the file header. Previously shipped
 * with the non-canonical `'items.$.status': 'pending'` filter clause,
 * which silently matched zero documents and returned null on every
 * call. Fixed in Phase 11. No behavioral change is needed at the
 * call sites — the "not first quotation on this item" branch was
 * already treated as a no-op, so the latent bug was invisible.
 *
 * Returns null if the item is missing OR is not currently `'pending'`.
 */
export async function markItemQuotationsReceived(
  requestId: string,
  itemId: string,
): Promise<LeanQuoteRequest | null> {
  if (!Types.ObjectId.isValid(requestId)) {
    return null;
  }
  if (itemId.length === 0) {
    return null;
  }

  return QuoteRequest.findOneAndUpdate(
    {
      _id: new Types.ObjectId(requestId),
      items: { $elemMatch: { id: itemId, status: 'pending' } },
    },
    {
      $set: {
        'items.$.status': 'quotations_received',
        'items.$.updatedAt': new Date(),
      },
    },
    { returnDocument: 'after' },
  )
    .lean<LeanQuoteRequest>()
    .exec();
}

/**
 * Award one item to a provider.
 *
 * Records the winning quotation, provider, and amount on the item,
 * moves the item status to `awarded`, and — if this is the FIRST award
 * on the request — sets `firstAwardedAt` on the parent.
 *
 * FILTER here uses only `'items.id'` (no array-element predicate), so
 * the `$` in the UPDATE refers to that matched element. This is the
 * canonical pattern and needs no `$elemMatch`.
 *
 * PHASE 11 — `awardedAt` is set on every call. `awardItem` is invoked
 * at most once per item (the accept cascade's idempotent fast-path
 * short-circuits re-invocations), so `awardedAt` anchors the Phase 11
 * auto-complete sweep correctly.
 */
export async function awardItem(
  requestId: string,
  itemId: string,
  award: {
    readonly quotationId: string;
    readonly providerId: string;
    readonly amount: { readonly amountMinor: number; readonly currency: string };
    readonly isFirstAwardOnRequest: boolean;
  },
): Promise<LeanQuoteRequest | null> {
  if (!Types.ObjectId.isValid(requestId)) {
    return null;
  }
  if (
    itemId.length === 0 ||
    !Types.ObjectId.isValid(award.quotationId) ||
    !Types.ObjectId.isValid(award.providerId)
  ) {
    return null;
  }

  const now = new Date();

  const $set: Record<string, unknown> = {
    'items.$.status': 'awarded',
    'items.$.awardedQuotationId': new Types.ObjectId(award.quotationId),
    'items.$.awardedProviderId': new Types.ObjectId(award.providerId),
    'items.$.awardedAmount': {
      amountMinor: award.amount.amountMinor,
      currency: award.amount.currency,
    },
    'items.$.awardedAt': now,
    'items.$.updatedAt': now,
  };

  if (award.isFirstAwardOnRequest) {
    $set.firstAwardedAt = now;
  }

  return QuoteRequest.findOneAndUpdate(
    { _id: new Types.ObjectId(requestId), 'items.id': itemId },
    { $set },
    { returnDocument: 'after' },
  )
    .lean<LeanQuoteRequest>()
    .exec();
}

/**
 * PHASE 11 — mark one item completed.
 *
 * The atomic item-level transition `awarded → completed`. The FILTER
 * uses `$elemMatch` (canonical array predicate); the UPDATE uses the
 * positional `$` to target the matched element.
 *
 * Returns null if:
 *   - the request is missing or the id is malformed
 *   - the item is missing on the request
 *   - the item exists but its status is NOT `'awarded'` (idempotent
 *     already-`completed` items also fall here — the caller treats
 *     that as a benign no-op)
 *
 * Callers distinguish "item not found" from "invalid transition" by
 * reloading the request when this returns null — the repository does
 * not attempt the distinction because doing so would require a second
 * read inside this function, and the service needs to read the QR
 * anyway for the request-level rollup.
 */
export async function markItemComplete(
  requestId: string,
  itemId: string,
  source: JobCompletionSource,
): Promise<LeanQuoteRequest | null> {
  if (!Types.ObjectId.isValid(requestId)) {
    return null;
  }
  if (itemId.length === 0) {
    return null;
  }

  const now = new Date();

  return QuoteRequest.findOneAndUpdate(
    {
      _id: new Types.ObjectId(requestId),
      items: { $elemMatch: { id: itemId, status: 'awarded' } },
    },
    {
      $set: {
        'items.$.status': 'completed',
        'items.$.completedAt': now,
        'items.$.completionSource': source,
        'items.$.updatedAt': now,
      },
    },
    { returnDocument: 'after' },
  )
    .lean<LeanQuoteRequest>()
    .exec();
}

/**
 * PHASE 11 — roll up the request to `completed` iff every item is
 * terminal.
 *
 * The filter uses `$not: { $elemMatch: { status: { $nin: [...] } } }`:
 * "no item exists whose status is not in `['completed', 'cancelled']`".
 * Matches ONLY when every item is in a terminal state — a request with
 * any still-in-flight item produces `null`.
 *
 * `status` and `completedAt` are set together in one write.
 */
export async function markRequestCompletedIfAllTerminal(
  requestId: string,
): Promise<LeanQuoteRequest | null> {
  if (!Types.ObjectId.isValid(requestId)) {
    return null;
  }

  const now = new Date();

  return QuoteRequest.findOneAndUpdate(
    {
      _id: new Types.ObjectId(requestId),
      items: {
        $not: {
          $elemMatch: {
            status: { $nin: ['completed', 'cancelled'] },
          },
        },
      },
    },
    {
      $set: {
        status: 'completed',
        completedAt: now,
      },
    },
    { returnDocument: 'after' },
  )
    .lean<LeanQuoteRequest>()
    .exec();
}

/**
 * Update the overall status of a request. Single-field update used by
 * the service to transition between lifecycle states.
 */
export async function updateStatus(
  requestId: string,
  status: string,
): Promise<LeanQuoteRequest | null> {
  if (!Types.ObjectId.isValid(requestId)) {
    return null;
  }
  return QuoteRequest.findOneAndUpdate(
    { _id: new Types.ObjectId(requestId) },
    { $set: { status } },
    { returnDocument: 'after' },
  )
    .lean<LeanQuoteRequest>()
    .exec();
}

/**
 * Mark a request completed without checking item terminality. Retained
 * for admin override / reconciliation paths. Phase 11's normal
 * completion uses `markRequestCompletedIfAllTerminal` above.
 */
export async function markCompleted(
  requestId: string,
): Promise<LeanQuoteRequest | null> {
  if (!Types.ObjectId.isValid(requestId)) {
    return null;
  }
  return QuoteRequest.findOneAndUpdate(
    { _id: new Types.ObjectId(requestId) },
    { $set: { status: 'completed', completedAt: new Date() } },
    { returnDocument: 'after' },
  )
    .lean<LeanQuoteRequest>()
    .exec();
}