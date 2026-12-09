/**
 * @businessplus/api — quote-request service (business logic)
 *
 * The orchestration layer for the cart → quote-request submission flow.
 * Owns everything the repository deliberately does not: form validation,
 * reference-number generation sequencing, snapshotting live catalog
 * data into durable request items, moderation, cart cleanup, queue
 * enqueue for downstream matching, and wire mapping.
 *
 * THE SUBMISSION FLOW (submitCartAsQuoteRequest)
 *
 *   1. Load the customer's cart. Empty or missing → 422.
 *   2. Load the target address (ownership + city match). Foreign or
 *      out-of-city → 404 / 422 respectively.
 *   3. For each cart item: validate formData against the CURRENT service
 *      FormSchema; build a durable snapshot. Items that fail hard (service
 *      gone, inactive, no longer in city) are skipped with a warning.
 *   4. If zero items survive validation → 422.
 *   5. Moderate the customer note (if any):
 *        - 'allowed'   → store as-is
 *        - 'redacted'  → store sanitized, emit a warning
 *        - 'rejected'  → 422 with a per-field error
 *      Writes one ModerationLog per scan (entity fields null).
 *   6. Generate the ref number (atomic counter — see repository).
 *   7. Insert the QuoteRequest.
 *   8. Back-fill the ModerationLog with the new entity id.
 *   9. Enqueue the `matching.distribute_lead` job for the worker.
 *  10. Delete the cart.
 *  11. Return the result envelope with accepted count + warnings.
 *
 * WHY VALIDATION IS SOFT (warnings) NOT HARD (throw)
 *
 *   A customer can add items to their cart, walk away, and come back
 *   days later to submit. In that window, an admin might have edited a
 *   service's form (added a required field) or paused a service in the
 *   customer's city. Throwing on the FIRST problem would leave the
 *   customer stuck with a cart they cannot submit and a confusing error.
 *
 *   Soft validation lets the request succeed with the items that ARE
 *   still valid, and returns per-item warnings so the UI can tell the
 *   customer "the cleaning request could not be submitted because the
 *   service is no longer available in Dubai."
 *
 *   The exception: if ALL items fail, we throw — a request with zero
 *   items is not a meaningful document.
 *
 * MODERATION PHILOSOPHY (Phase 6)
 *
 *   The customer note is user-controlled free text and is the classic
 *   off-platform-contact vector: "call me on +971...", "email me at
 *   bob at gmail dot com". The pipeline scans it, and the outcome
 *   decides:
 *
 *     - Clean             → stored as-is, no warning.
 *     - Redacted          → sanitized text stored, one `moderation_redacted`
 *                           warning added to the result. The submission
 *                           still succeeds — the customer's request was
 *                           legitimate, only the contact info was
 *                           stripped. Aligned with the soft-validation
 *                           philosophy above.
 *     - Rejected          → 422 with a per-field error. The pipeline
 *                           only escalates to 'rejected' when three or
 *                           more high-severity findings are present —
 *                           that is a deliberate attempt at abuse, not
 *                           an accident.
 *
 *   On every submission that includes a note, exactly one ModerationLog
 *   is written (in the `moderateTextAndLog` call). The log's `entityType`
 *   and `entityId` are back-filled after the QuoteRequest insert, so an
 *   admin reviewing the log can jump straight to the request it
 *   concerned.
 *
 *   Scope note for Phase 6: this file moderates the customer NOTE only.
 *   Moderation of each cart item's `formData` (text/textarea fields) is
 *   deferred to a follow-up so the current change stays reviewable.
 *   Tracked in handoff_v7.md.
 *
 * QUEUE ENQUEUE — WHY NON-FATAL (Phase 7)
 *
 *   Step 9 enqueues the matching job for the worker to consume. This
 *   call can fail for reasons entirely outside the customer's control
 *   (Redis outage, network blip, Upstash maintenance). Failing the
 *   submission at this point would be user-hostile: their QuoteRequest
 *   is already persisted with a valid refNumber, their cart is about
 *   to be cleared, and the customer has done nothing wrong.
 *
 *   The correct posture is: log the failure loudly, let the submission
 *   succeed, and reconcile out-of-band — the admin rerun endpoint
 *   (`POST /admin/matching/rerun`, Phase 7 tail) exists exactly for
 *   this case. Same discipline as the cart-delete step (which is also
 *   best-effort).
 *
 *   The idempotency key derives from the quoteRequestId alone (no
 *   colons) so a retried submission that somehow re-enqueues the same
 *   job is a BullMQ no-op. A quote request is only ever submitted once,
 *   so `quoteRequestId` is a stable, unique-per-job key.
 *
 * PHASE 11 — JOB-COMPLETION FLOW (Option C)
 *
 *   The item construction below sets the four Phase 11 lifecycle
 *   fields (`awardedAt`, `completedAt`, `completionSource`,
 *   `disputedAt`) to their initial `null` values. A freshly-created
 *   item has been validated and snapshotted, but not awarded, not
 *   completed, and not disputed. The fields are populated later:
 *
 *     - `awardedAt`       ← Phase 9 award cascade (`awardItem` in the
 *                           repository — patched in File 8.1)
 *     - `completedAt`     ← Phase 11 customer-complete (this file,
 *                           `markItemComplete`) or the auto-complete
 *                           sweep (worker job)
 *     - `completionSource`← same as above ('customer' | 'auto' | 'admin')
 *     - `disputedAt`      ← Phase 13 dispute console
 *
 *   The wire contract (`QuoteRequestItem` in shared-types) is NOT
 *   extended with these fields — the client observes item completion
 *   via the existing `status: 'completed'` value. These are storage-
 *   only lifecycle timestamps.
 *
 *   `markItemComplete` (below) is the customer action. It performs the
 *   atomic item transition, then ALWAYS attempts the request-level
 *   rollup so a partially-failed prior call self-heals. See the
 *   function's own doc comment for the flow and the idempotent
 *   semantics.
 */

import {
  QUOTE_REQUEST_DEFAULT_TTL_DAYS,
  QUOTE_REQUEST_MAX_ITEMS,
} from './quote-request.constants';

import { ApiError } from '../../shared/core/ApiError';
import {
  backfillModerationEntity,
  moderateTextAndLog,
} from '../../shared/moderation/moderate';
import { enqueue } from '../../shared/queue/bullmq-producer';

import * as addressRepo from '../address/address.repository';
import * as cartRepo from '../cart/cart.repository';
import * as catalogRepo from '../catalog/catalog.repository';
import * as providerRepo from '../provider/provider.repository';
import * as qrRepo from './quote-request.repository';

import type {
  City,
  CreateQuoteRequestInput,
  CreateQuoteRequestResult,
  FormField,
  FormSchema,
  Paginated,
  QuoteRequest,
  QuoteRequestAddressSnapshot,
  QuoteRequestItem,
  QuoteRequestItemServiceSnapshot,
  QuoteRequestItemStatus,
  QuoteRequestStatus,
  QuoteRequestSummary,
  QuoteRequestWarning,
  QuoteRequestWarningCode,
} from '@businessplus/shared-types';
import type { CartItemSubdoc } from '../../shared/models/Cart.model';
import type {
  QuoteRequestAddressSnapshotSubdoc,
  QuoteRequestItemServiceSnapshotSubdoc,
  QuoteRequestItemSubdoc,
} from '../../shared/models/QuoteRequest.model';
import type {
  ListForCustomerFilters,
  ListForCustomerPagination,
  LeanQuoteRequest,
} from './quote-request.repository';

// ─────────────────────────────────────────────────────────────────────────────
// Wire mappers (storage → shared-types)
// ─────────────────────────────────────────────────────────────────────────────

function toWireItemServiceSnapshot(
  sub: QuoteRequestItemServiceSnapshotSubdoc,
): QuoteRequestItemServiceSnapshot {
  return {
    serviceId: sub.serviceId.toString(),
    serviceName: sub.serviceName,
    serviceSlug: sub.serviceSlug,
    categoryId: sub.categoryId.toString(),
    categoryName: sub.categoryName,
    categorySlug: sub.categorySlug,
    thumbnailPublicId: sub.thumbnailPublicId,
  };
}

function toWireItem(sub: QuoteRequestItemSubdoc): QuoteRequestItem {
  return {
    id: sub.id,
    service: toWireItemServiceSnapshot(sub.service),
    formData: sub.formData,
    attachmentPublicIds: sub.attachmentPublicIds,
    schemaVersion: sub.schemaVersion,
    status: sub.status as QuoteRequestItemStatus,
    quotationCount: sub.quotationCount,
    awardedQuotationId: sub.awardedQuotationId
      ? sub.awardedQuotationId.toString()
      : null,
    awardedProviderId: sub.awardedProviderId
      ? sub.awardedProviderId.toString()
      : null,
    awardedAmount: sub.awardedAmount
      ? {
          amountMinor: sub.awardedAmount.amountMinor,
          currency: sub.awardedAmount.currency,
        }
      : null,
    createdAt: sub.createdAt.toISOString(),
    updatedAt: sub.updatedAt.toISOString(),
  };
}

function toWireAddress(
  sub: QuoteRequestAddressSnapshotSubdoc,
): QuoteRequestAddressSnapshot {
  const [longitude, latitude] = sub.geoPoint.coordinates;
  return {
    streetAddress: sub.streetAddress,
    buildingName: sub.buildingName,
    aptNo: sub.aptNo,
    cityId: sub.cityId.toString(),
    cityName: sub.cityName,
    geoPoint: [longitude, latitude] as const,
    geocoded: sub.geocoded,
  };
}

function toWireQuoteRequest(lean: LeanQuoteRequest): QuoteRequest {
  return {
    id: lean._id.toString(),
    refNumber: lean.refNumber,
    customerId: lean.customerId.toString(),
    cityId: lean.cityId.toString(),
    address: toWireAddress(lean.address),
    items: lean.items.map(toWireItem),
    status: lean.status as QuoteRequestStatus,
    totalQuotationCount: lean.totalQuotationCount,
    customerNote: lean.customerNote,
    expiresAt: lean.expiresAt.toISOString(),
    firstAwardedAt: lean.firstAwardedAt ? lean.firstAwardedAt.toISOString() : null,
    completedAt: lean.completedAt ? lean.completedAt.toISOString() : null,
    createdAt: lean.createdAt.toISOString(),
    updatedAt: lean.updatedAt.toISOString(),
  };
}

function toWireSummary(lean: LeanQuoteRequest): QuoteRequestSummary {
  const itemCount = lean.items.length;

  let title: string;
  if (itemCount === 1) {
    const only = lean.items[0];
    title = only ? only.service.serviceName : '1 service';
  } else {
    title = `${itemCount} services`;
  }

  const first = lean.items[0];
  const formData = first ? first.formData : {};

  return {
    id: lean._id.toString(),
    refNumber: lean.refNumber,
    status: lean.status as QuoteRequestStatus,
    title,
    itemCount,
    totalQuotationCount: lean.totalQuotationCount,
    budgetHint: extractHint(formData, (k) =>
      k.toLowerCase().includes('budget'),
    ),
    urgencyHint: extractHint(formData, (k) =>
      ['whenneeded', 'urgency', 'urgencylevel'].includes(k.toLowerCase()),
    ),
    createdAt: lean.createdAt.toISOString(),
    updatedAt: lean.updatedAt.toISOString(),
  };
}

function extractHint(
  formData: Record<string, string | string[]>,
  predicate: (key: string) => boolean,
): string | null {
  for (const key of Object.keys(formData)) {
    if (!predicate(key)) {
      continue;
    }
    const value = formData[key];
    if (typeof value === 'string' && value.length > 0) {
      return value;
    }
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Form validation
// ─────────────────────────────────────────────────────────────────────────────

interface ItemValidationResult {
  readonly item: QuoteRequestItemSubdoc | null;
  readonly warnings: readonly QuoteRequestWarning[];
}

async function validateAndBuildItem(
  cartItem: CartItemSubdoc,
  cityId: string,
): Promise<ItemValidationResult> {
  const warnings: QuoteRequestWarning[] = [];
  const serviceId = cartItem.service.serviceId.toString();
  const serviceName = cartItem.service.serviceName;

  const makeWarning = (
    code: QuoteRequestWarningCode,
    message: string,
  ): QuoteRequestWarning => ({
    itemId: cartItem.id,
    serviceName,
    code,
    message,
  });

  const service = await catalogRepo.findActiveServiceById(serviceId);
  if (!service) {
    warnings.push(
      makeWarning('schema_outdated', `${serviceName} is no longer available.`),
    );
    return { item: null, warnings };
  }

  const available = await catalogRepo.isServiceAvailableInCity(serviceId, cityId);
  if (!available) {
    warnings.push(
      makeWarning(
        'schema_outdated',
        `${serviceName} is not currently offered in your city.`,
      ),
    );
    return { item: null, warnings };
  }

  const formSchema = service.formSchema as FormSchema;

  const validationWarnings = validateFormDataAgainstSchema(
    cartItem.formData,
    formSchema,
    cartItem.id,
    serviceName,
  );
  warnings.push(...validationWarnings);

  const hardFailures = validationWarnings.filter(
    (w) => w.code === 'field_missing',
  );
  if (hardFailures.length > 0) {
    return { item: null, warnings };
  }

  const snapshot: QuoteRequestItemServiceSnapshotSubdoc = {
    serviceId: service._id,
    serviceName: service.name,
    serviceSlug: service.slug,
    categoryId: cartItem.service.categoryId,
    categoryName: cartItem.service.categoryName,
    categorySlug: cartItem.service.categorySlug,
    thumbnailPublicId: cartItem.service.thumbnailPublicId,
  };

  const now = new Date();
  const item: QuoteRequestItemSubdoc = {
    id: cartItem.id,
    service: snapshot,
    formData: cartItem.formData,
    attachmentPublicIds: [...cartItem.attachmentPublicIds],
    schemaVersion: formSchema.version,
    status: 'pending',
    quotationCount: 0,
    awardedQuotationId: null,
    awardedProviderId: null,
    awardedAmount: null,
    createdAt: now,
    updatedAt: now,

    // Phase 11 — job-completion lifecycle fields.
    // Populated later by the award cascade / completion flow / dispute
    // console. Null here means "freshly constructed, nothing has
    // happened to this item yet".
    awardedAt: null,
    completedAt: null,
    completionSource: null,
    disputedAt: null,
  };

  return { item, warnings };
}

function validateFormDataAgainstSchema(
  formData: Record<string, string | string[]>,
  schema: FormSchema,
  itemId: string,
  serviceName: string,
): QuoteRequestWarning[] {
  const warnings: QuoteRequestWarning[] = [];

  const fieldById = new Map<string, FormField>();
  for (const f of schema.fields) {
    fieldById.set(f.id, f);
  }

  for (const field of schema.fields) {
    const raw = formData[field.id];

    if (raw === undefined || (Array.isArray(raw) && raw.length === 0) || raw === '') {
      if (field.required) {
        warnings.push({
          itemId,
          serviceName,
          code: 'field_missing',
          message: `Missing required field: ${field.label}`,
        });
      }
      continue;
    }

    const fieldWarning = validateFieldValue(field, raw, itemId, serviceName);
    if (fieldWarning) {
      warnings.push(fieldWarning);
    }
  }

  for (const key of Object.keys(formData)) {
    if (!fieldById.has(key)) {
      warnings.push({
        itemId,
        serviceName,
        code: 'schema_outdated',
        message: `Field '${key}' is no longer part of this service's form.`,
      });
    }
  }

  return warnings;
}

function validateFieldValue(
  field: FormField,
  value: string | string[],
  itemId: string,
  serviceName: string,
): QuoteRequestWarning | null {
  const make = (
    code: QuoteRequestWarningCode,
    message: string,
  ): QuoteRequestWarning => ({ itemId, serviceName, code, message });

  switch (field.type) {
    case 'select': {
      const valid = field.options.map((o) => o.value);
      if (field.multiple) {
        const arr = Array.isArray(value) ? value : [value];
        for (const v of arr) {
          if (!valid.includes(v)) {
            return make('field_missing', `Invalid option for ${field.label}: '${v}'`);
          }
        }
      } else {
        if (Array.isArray(value) || !valid.includes(value)) {
          return make('field_missing', `Invalid option for ${field.label}`);
        }
      }
      return null;
    }
    case 'radio': {
      const valid = field.options.map((o) => o.value);
      if (Array.isArray(value) || !valid.includes(value)) {
        return make('field_missing', `Invalid option for ${field.label}`);
      }
      return null;
    }
    case 'checkbox': {
      const valid = field.options.map((o) => o.value);
      const arr = Array.isArray(value) ? value : [value];
      for (const v of arr) {
        if (!valid.includes(v)) {
          return make('field_missing', `Invalid option for ${field.label}: '${v}'`);
        }
      }
      return null;
    }
    case 'text':
    case 'textarea': {
      if (Array.isArray(value)) {
        return make('field_missing', `${field.label} must be a single value`);
      }
      if (field.minLength !== null && value.length < field.minLength) {
        return make(
          'field_missing',
          `${field.label} must be at least ${field.minLength} characters`,
        );
      }
      if (field.maxLength !== null && value.length > field.maxLength) {
        return make(
          'field_missing',
          `${field.label} must be at most ${field.maxLength} characters`,
        );
      }
      return null;
    }
    case 'number': {
      if (Array.isArray(value)) {
        return make('field_missing', `${field.label} must be a number`);
      }
      const n = Number(value);
      if (!Number.isFinite(n)) {
        return make('field_missing', `${field.label} must be a number`);
      }
      if (field.integerOnly && !Number.isInteger(n)) {
        return make('field_missing', `${field.label} must be a whole number`);
      }
      if (field.min !== null && n < field.min) {
        return make('field_missing', `${field.label} must be at least ${field.min}`);
      }
      if (field.max !== null && n > field.max) {
        return make('field_missing', `${field.label} must be at most ${field.max}`);
      }
      return null;
    }
    case 'date': {
      if (Array.isArray(value)) {
        return make('field_missing', `${field.label} must be a date string`);
      }
      const t = Date.parse(value);
      if (Number.isNaN(t)) {
        return make('field_missing', `${field.label} must be a valid date`);
      }
      return null;
    }
    default: {
      const _exhaustive: never = field;
      void _exhaustive;
      return null;
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Reads
// ─────────────────────────────────────────────────────────────────────────────

export async function getQuoteRequestForCustomer(
  id: string,
  customerId: string,
): Promise<QuoteRequest> {
  const lean = await qrRepo.findByIdForCustomer(id, customerId);
  if (!lean) {
    throw ApiError.notFound('Quote request not found');
  }
  return toWireQuoteRequest(lean);
}

export interface ListQuoteRequestsInput {
  readonly status?: string;
  readonly page: number;
  readonly pageSize: number;
}

export async function listQuoteRequestsForCustomer(
  customerId: string,
  input: ListQuoteRequestsInput,
): Promise<Paginated<QuoteRequestSummary>> {
  const filters: ListForCustomerFilters = input.status
    ? { status: input.status }
    : {};

  const skip = (input.page - 1) * input.pageSize;
  const pagination: ListForCustomerPagination = {
    skip,
    limit: input.pageSize,
  };

  const [rows, totalItems] = await Promise.all([
    qrRepo.listForCustomer(customerId, filters, pagination),
    qrRepo.countForCustomer(customerId, filters),
  ]);

  const totalPages = Math.max(1, Math.ceil(totalItems / input.pageSize));

  return {
    items: rows.map(toWireSummary),
    page: input.page,
    pageSize: input.pageSize,
    totalItems,
    totalPages,
    hasNextPage: input.page < totalPages,
    hasPrevPage: input.page > 1,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Mutations
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Mark one awarded item complete. The customer-facing action of the
 * Phase 11 job-completion flow (Option C). Auto-completion is a worker
 * job (Phase 11 File 9) that calls the same repository primitive with
 * `completionSource: 'auto'`.
 *
 * FLOW
 *
 *   1. Load the QR with ownership scoping. Foreign → 404.
 *   2. Locate the item within the QR. Missing → 404.
 *   3. State guard:
 *        - `'completed'` → idempotent short-circuit (still attempt the
 *          rollup below).
 *        - `'awarded'`   → proceed with the item transition.
 *        - anything else → 422 `ITEM_NOT_COMPLETABLE`.
 *   4. Atomic item transition via `qrRepo.markItemComplete`. If the
 *      write returns null, a concurrent delete moved the item out from
 *      under us — 404 (the customer's next read would 404 anyway).
 *   5. Roll up the request: `markRequestCompletedIfAllTerminal`. This
 *      is ALWAYS attempted, even on the idempotent path. Rationale:
 *      if a previous call completed the item but the rollup failed
 *      (blip between the two writes), the customer's next call
 *      self-heals the QR status. The rollup is conditional on all
 *      items being terminal, so it is a no-op when there is still
 *      work in flight.
 *
 * IDEMPOTENT SEMANTICS
 *
 *   A second call on an already-completed item returns the current QR
 *   with the same shape as a first call. No error, no state change.
 *   This matches the codebase-wide posture for user-initiated actions
 *   that may be retried by the client on a network hiccup.
 *
 * WHY WE DO NOT CHECK `disputedAt`
 *
 *   A customer explicitly marking their own item complete is a valid
 *   action even while a Phase 13 dispute is open — the customer's own
 *   action resolves the ambiguity. The auto-complete sweep is where
 *   the `disputedAt: null` guard belongs, because an automated action
 *   must not step on an open dispute. See the repository's file header
 *   ("PHASE 11 ADDITIONS") for the same reasoning.
 *
 * WHAT THIS DOES NOT DO
 *
 *   - No notification enqueue. A real product would notify the winning
 *     provider. The notification subsystem (Phase 12) does not exist
 *     yet; adding a fire-and-forget enqueue now would be dead code
 *     that no worker consumes. Same discipline as skipping flag-record
 *     persistence in `review.service.ts`.
 *
 *   - No `LeadEvent` write. The lead's state machine already advanced
 *     to `'won'` at the accept cascade; item completion does not
 *     change the lead's lifecycle.
 */
export async function markItemComplete(
  quoteRequestId: string,
  itemId: string,
  customerId: string,
): Promise<QuoteRequest> {
  // Step 1 — load with ownership scope.
  const qr = await qrRepo.findByIdForCustomer(quoteRequestId, customerId);
  if (!qr) {
    throw ApiError.notFound('Quote request not found');
  }

  // Step 2 — locate the item.
  const item = qr.items.find((i) => i.id === itemId);
  if (!item) {
    throw ApiError.notFound('Item not found on quote request');
  }

  // Step 3 — state guard.
  //
  // Only `'awarded'` (proceed) and `'completed'` (idempotent) are
  // legal. `'pending'` and `'quotations_received'` have no winner to
  // complete against; `'cancelled'` is terminal and completing it
  // would falsify the audit trail.
  if (item.status !== 'awarded' && item.status !== 'completed') {
    throw ApiError.unprocessableEntity(
      'Only awarded items can be marked complete',
      [`itemId: current item status is '${item.status}'`],
      { code: 'ITEM_NOT_COMPLETABLE' },
    );
  }

  // Step 4 — atomic item transition, skipped on the idempotent path.
  let current = qr;
  if (item.status === 'awarded') {
    const afterItemWrite = await qrRepo.markItemComplete(
      quoteRequestId,
      itemId,
      'customer',
    );
    if (!afterItemWrite) {
      // The filter in `markItemComplete` requires
      // `'items.$.status': 'awarded'`. A null here means a concurrent
      // write moved the item (or the QR) between our read and this
      // call. Treat as not-found — the customer's next read would
      // 404, and a clean 404 is more honest than a stale success.
      throw ApiError.notFound('Quote request not found');
    }
    current = afterItemWrite;

    // Credit the winning provider with one completed job. Only on the
    // real transition (not the idempotent path), so it counts once.
    // Non-fatal: the completion is already persisted; a missed +1 is
    // a stats drift, not a reason to fail the customer's action.
    if (item.awardedProviderId) {
      try {
        await providerRepo.incrementCompletedJobsByUserId(
          String(item.awardedProviderId),
        );
      } catch (err) {
        console.warn('quote-request: failed to increment provider completedJobs', {
          quoteRequestId,
          itemId,
          providerId: String(item.awardedProviderId),
          err,
        });
      }
    }
  }

  // Step 5 — request-level rollup. Always attempted (see doc comment
  // for the self-healing rationale).
  const afterRollup = await qrRepo.markRequestCompletedIfAllTerminal(
    quoteRequestId,
  );

  return toWireQuoteRequest(afterRollup ?? current);
}

// ─────────────────────────────────────────────────────────────────────────────
// Submit flow
// ─────────────────────────────────────────────────────────────────────────────

interface ModeratedNoteResult {
  /**
   * The text to persist. `null` when the customer supplied no note.
   * Otherwise the sanitized version of their note (identical to the
   * original when the pipeline found nothing).
   */
  readonly note: string | null;

  /**
   * The ModerationLog id, or `null` when there was no note to scan.
   * Used after insert to back-fill the log with the entity reference.
   */
  readonly logId: string | null;

  /**
   * Zero or one warning to attach to the result envelope. A warning is
   * produced only when action is `'redacted'` — clean notes produce no
   * warning, and rejected notes throw before returning.
   */
  readonly warnings: readonly QuoteRequestWarning[];
}

/**
 * Scan the customer note (if any) and prepare the text to persist.
 *
 * Extracted from the main flow so the moderation step is a single,
 * auditable call site — if a future surface needs the same treatment
 * (quotation messages, review bodies), the pattern is: call
 * `moderateTextAndLog`, act on `action`, back-fill after insert.
 */
async function moderateCustomerNote(
  rawNote: string | undefined,
  userId: string,
): Promise<ModeratedNoteResult> {
  if (rawNote === undefined || rawNote.length === 0) {
    return { note: null, logId: null, warnings: [] };
  }

  const { result, logId } = await moderateTextAndLog(
    rawNote,
    'quote_request_note',
    { userId },
  );

  if (result.action === 'rejected') {
    // Three or more high-severity findings in one note is abuse, not
    // an accident. Fail hard so the customer knows to remove the
    // contact info — silently redacting a message that tried three
    // different evasion techniques would teach them nothing.
    throw ApiError.unprocessableEntity(
      'Your note contains too much contact information',
      [
        'customerNote: Contact details are not permitted in the note. ' +
          'All communication must stay on BusinessPlus until a provider is hired.',
      ],
      { code: 'NOTE_MODERATION_REJECTED' },
    );
  }

  if (result.action === 'redacted') {
    return {
      note: result.sanitized,
      logId,
      warnings: [
        {
          itemId: null,
          serviceName: null,
          code: 'moderation_redacted',
          message:
            'Contact details were removed from your note. ' +
            'Please keep all communication on BusinessPlus.',
        },
      ],
    };
  }

  // action === 'allowed'
  return {
    note: result.sanitized,
    logId,
    warnings: [],
  };
}

export async function submitCartAsQuoteRequest(
  userId: string,
  city: City,
  input: CreateQuoteRequestInput,
): Promise<CreateQuoteRequestResult> {
  // Step 1 — load the cart.
  const cart = await cartRepo.findCartByUserId(userId);
  if (!cart) {
    throw ApiError.unprocessableEntity(
      'Your cart is empty',
      ['cart: no cart exists for this user'],
      { code: 'CART_EMPTY' },
    );
  }
  if (cart.items.length === 0) {
    throw ApiError.unprocessableEntity(
      'Your cart is empty',
      ['cart: cart contains no items'],
      { code: 'CART_EMPTY' },
    );
  }
  if (cart.items.length > QUOTE_REQUEST_MAX_ITEMS) {
    throw ApiError.unprocessableEntity(
      'Too many items in cart',
      [
        `cart: cart has ${cart.items.length} items, maximum is ${QUOTE_REQUEST_MAX_ITEMS}`,
      ],
      { code: 'CART_TOO_MANY_ITEMS' },
    );
  }

  // Step 2 — resolve + validate the target address.
  const addressLean = await addressRepo.findByIdForUser(input.addressId, userId);
  if (!addressLean) {
    throw ApiError.notFound('Address not found');
  }
  if (addressLean.cityId.toString() !== city.id) {
    throw ApiError.unprocessableEntity(
      'Address is not in your current city',
      [
        `addressId: '${input.addressId}' is not in the current city. ` +
          `Save an address in ${city.name} to submit here.`,
      ],
      { code: 'ADDRESS_CITY_MISMATCH' },
    );
  }

  // Step 3 — validate + snapshot each cart item.
  const acceptedItems: QuoteRequestItemSubdoc[] = [];
  const allWarnings: QuoteRequestWarning[] = [];

  for (const cartItem of cart.items) {
    const result = await validateAndBuildItem(cartItem, city.id);
    allWarnings.push(...result.warnings);
    if (result.item) {
      acceptedItems.push(result.item);
    }
  }

  // Step 4 — nothing survived validation.
  if (acceptedItems.length === 0) {
    throw ApiError.unprocessableEntity(
      'None of the items in your cart could be submitted',
      allWarnings.map((w) => `${w.serviceName}: ${w.message}`),
      {
        code: 'ALL_ITEMS_REJECTED',
        metadata: { warningCount: allWarnings.length },
      },
    );
  }

  // Step 5 — moderate the customer note.
  //
  // Runs before the insert so the sanitized text is what gets stored.
  // Produces a ModerationLog document (with entity fields null) that
  // is back-filled in step 8. If the note triggered the reject
  // threshold, this throws and the whole submission fails — the
  // remaining steps never run.
  const moderated = await moderateCustomerNote(input.customerNote, userId);
  allWarnings.push(...moderated.warnings);

  // Step 6 — reference number.
  const refNumber = await qrRepo.nextRefNumber();

  // Step 7 — address snapshot + expiry, then insert.
  const addressSnapshot: QuoteRequestAddressSnapshotSubdoc = {
    streetAddress: addressLean.streetAddress,
    buildingName: addressLean.buildingName,
    aptNo: addressLean.aptNo,
    cityId: addressLean.cityId,
    cityName: city.name,
    geoPoint: {
      type: 'Point',
      coordinates: addressLean.geoPoint.coordinates,
    },
    geocoded: addressLean.geocoded,
  };

  const expiresAt = new Date(
    Date.now() + QUOTE_REQUEST_DEFAULT_TTL_DAYS * 24 * 60 * 60 * 1000,
  );

  const created = await qrRepo.createQuoteRequest(refNumber, {
    customerId: userId,
    cityId: city.id,
    address: addressSnapshot,
    items: acceptedItems,
    customerNote: moderated.note,
    expiresAt,
  });

  // Step 8 — back-fill the ModerationLog with the entity reference.
  //
  // Best-effort, non-fatal: the entity and the log both exist at this
  // point. If the back-fill fails, the request still succeeds — the
  // customer got their refNumber, and the log is present, just not
  // linked. Failing the submission at this point would be user-hostile
  // for an ancillary write. The owning service logs and continues,
  // same discipline as the cart-delete step below.
  if (moderated.logId !== null) {
    try {
      await backfillModerationEntity(
        moderated.logId,
        'quote_request',
        created._id.toString(),
      );
    } catch (err) {
      console.warn(
        'quote-request: failed to back-fill moderation log',
        { logId: moderated.logId, entityId: created._id.toString(), err },
      );
    }
  }

  // Step 9 — enqueue the matching job for the worker to consume.
  //
  // Non-fatal by design. The QuoteRequest is already persisted with a
  // valid refNumber; the customer has done nothing wrong; Redis being
  // down is not their problem. If enqueue fails, we log loudly and
  // continue — the admin rerun endpoint reconciles out-of-band.
  //
  // Idempotency key = `quoteRequestId` (no colons). A quote request
  // is submitted exactly once, so this key is stable and unique. If
  // a retried submission somehow re-enqueues the same job while the
  // first is still pending, BullMQ treats the second as a no-op.
  try {
    await enqueue(
      'matching.distribute_lead',
      {
        quoteRequestId: created._id.toString(),
        itemIds: acceptedItems.map((item) => item.id),
      },
      {
        idempotencyKey: `match-distribute-${created._id.toString()}`,
      },
    );
  } catch (err) {
    console.warn(
      'quote-request: failed to enqueue matching job — manual rerun may be needed',
      {
        quoteRequestId: created._id.toString(),
        refNumber: created.refNumber,
        err,
      },
    );
  }

  // Step 10 — clear the cart. Failure here does NOT roll back the request.
  try {
    await cartRepo.deleteCart(userId);
  } catch (err) {
    void err;
  }

  // Step 11 — result envelope.
  return {
    quoteRequestId: created._id.toString(),
    refNumber: created.refNumber,
    acceptedItemCount: acceptedItems.length,
        warnings: allWarnings,
    matchedProviderCount: 0,
  };
}