/**
 * Quote request contracts.
 *
 * A QuoteRequest is the customer's formal ask for quotations. It is
 * created when the customer submits their cart from the "Proceed"
 * button on the cart page. It produces a unique `refNumber` (e.g.
 * `REF-JB00001`) that all downstream documents — leads, quotations,
 * reviews — reference.
 */

import type { Money } from './currency';
import type { GeoPoint } from './geo';

// ─────────────────────────────────────────────────────────────
// Status lifecycle
// ─────────────────────────────────────────────────────────────

/**
 * Lifecycle state of a quote request.
 *
 * - `active`    — accepting provider quotations
 * - `in_review` — customer is evaluating received quotations
 * - `awarded`   — customer accepted one quotation; others rejected
 * - `completed` — job finished; review window opens
 * - `cancelled` — customer cancelled before awarding
 * - `expired`   — no activity within the expiry window
 */
export type QuoteRequestStatus =
  | 'active'
  | 'in_review'
  | 'awarded'
  | 'completed'
  | 'cancelled'
  | 'expired';

/**
 * Status of a single item within a quote request.
 *
 * Items can be awarded independently — a customer might accept a
 * plumber's quote for one item and a cleaner's quote for another.
 * This is why the item status is separate from the parent status.
 */
export type QuoteRequestItemStatus =
  | 'pending'
  | 'quotations_received'
  | 'awarded'
  | 'completed'
  | 'cancelled';

// ─────────────────────────────────────────────────────────────
// Item snapshot (immutable at submit time)
// ─────────────────────────────────────────────────────────────

/**
 * A denormalized snapshot of a cart item at the moment of submission.
 *
 * Everything needed to render the quote request in dashboards,
 * matching emails, and provider lead cards is captured here. We do
 * NOT re-read the service document on every render — a service might
 * be renamed or disabled, and we want the historical view to stay
 * truthful to what the customer asked for.
 */
export interface QuoteRequestItemServiceSnapshot {
  readonly serviceId: string;
  readonly serviceName: string;
  readonly serviceSlug: string;
  readonly categoryId: string;
  readonly categoryName: string;
  readonly categorySlug: string;
  readonly thumbnailPublicId: string | null;
}

/**
 * A single service line within a quote request.
 *
 * Beyond a cart item, this adds the submission-time capture of the
 * form schema version and the customer's answers — validated against
 * that schema version before the item was accepted.
 */
export interface QuoteRequestItem {
  readonly id: string;

  /**
   * The service this item refers to, denormalized for rendering.
   */
  readonly service: QuoteRequestItemServiceSnapshot;

  /**
   * The customer's answers to the service's form fields, exactly as
   * submitted. Keys are `FormField.id` values from the schema; values
   * are strings or arrays of strings.
   */
  readonly formData: Readonly<Record<string, string | readonly string[]>>;

  /**
   * Cloudinary public IDs for customer-uploaded attachments.
   */
  readonly attachmentPublicIds: readonly string[];

  /**
   * The version of the service's `FormSchema` this item was submitted
   * against. Used to interpret historical submissions when a service's
   * schema evolves.
   */
  readonly schemaVersion: number;

  /**
   * Current lifecycle state of this specific item.
   */
  readonly status: QuoteRequestItemStatus;

  /**
   * Count of quotations submitted for this item so far. Denormalized
   * so list endpoints don't need to aggregate.
   */
  readonly quotationCount: number;

  /**
   * If awarded: the ID of the accepted quotation for this item.
   * Null until the customer accepts a quotation.
   */
  readonly awardedQuotationId: string | null;

  /**
   * If awarded: the provider who won this item.
   */
  readonly awardedProviderId: string | null;

  /**
   * If awarded: the final agreed amount.
   */
  readonly awardedAmount: Money | null;

  readonly createdAt: string;
  readonly updatedAt: string;
}

// ─────────────────────────────────────────────────────────────
// Quote request
// ─────────────────────────────────────────────────────────────

/**
 * The full quote request document shape returned to clients.
 */
export interface QuoteRequest {
  readonly id: string;

  /**
   * Human-readable public identifier. Format: `REF-JB#####`.
   *
   * Generated atomically by the reference service at creation. All
   * downstream communication — emails, dashboards, provider cards —
   * uses this string, never the raw ObjectId.
   */
  readonly refNumber: string;

  /**
   * The customer who submitted the request.
   */
  readonly customerId: string;

  /**
   * The city this request belongs to. Locked from the cart's `cityId`.
   * All provider matching runs against this city's radius.
   */
  readonly cityId: string;

  /**
   * The address where the work is to be performed. Snapshotted at
   * submit time so subsequent edits to the user's saved address don't
   * change the historical record.
   */
  readonly address: QuoteRequestAddressSnapshot;

  /**
   * The services requested. The array length equals the number of
   * distinct cart items the customer submitted.
   */
  readonly items: readonly QuoteRequestItem[];

  /**
   * Rolled-up status of the whole request.
   */
  readonly status: QuoteRequestStatus;

  /**
   * Total number of quotations across all items. Denormalized for
   * the dashboard KPI card ("1,836 Quotation Received").
   */
  readonly totalQuotationCount: number;

  /**
   * Free-text note the customer can attach to the request. Optional.
   * Passed through the anti-bypass moderation pipeline before storage.
   */
  readonly customerNote: string | null;

  /**
   * When the request stops accepting new quotations. After this point,
   * the request transitions to `expired` (if not already awarded).
   */
  readonly expiresAt: string;

  /**
   * If awarded: the timestamp of the first item award. Used for the
   * "awarded X days ago" display and duration analytics.
   */
  readonly firstAwardedAt: string | null;

  /**
   * If completed: the timestamp all items finished. Triggers the
   * review window.
   */
  readonly completedAt: string | null;

  readonly createdAt: string;
  readonly updatedAt: string;
}

/**
 * A denormalized snapshot of the customer's address at submission time.
 */
export interface QuoteRequestAddressSnapshot {
  readonly streetAddress: string;
  readonly buildingName: string | null;
  readonly aptNo: string | null;
  readonly cityId: string;
  readonly cityName: string;
  readonly geoPoint: GeoPoint;
  readonly geocoded: boolean;
}

// ─────────────────────────────────────────────────────────────
// Dashboard list shape
// ─────────────────────────────────────────────────────────────

/**
 * Compact row shape used in the customer dashboard "My Jobs" table.
 *
 * Deliberately smaller than the full `QuoteRequest` — the dashboard
 * shows dozens of rows at once and doesn't need the full item list
 * until the customer opens a specific request.
 */
export interface QuoteRequestSummary {
  readonly id: string;
  readonly refNumber: string;
  readonly status: QuoteRequestStatus;

  /**
   * A short human label: the first item's service name, or
   * "3 services" if there are multiple items.
   */
  readonly title: string;

  /**
   * Total number of services in this request.
   */
  readonly itemCount: number;

  /**
   * Total quotations received across all items.
   */
  readonly totalQuotationCount: number;

  /**
   * Rolling budget hint from the customer's form data, if any. Extracted
   * at submit time — the actual amounts come from provider quotations.
   */
  readonly budgetHint: string | null;

  /**
   * The urgency label from the customer's form data, if any.
   */
  readonly urgencyHint: string | null;

  readonly createdAt: string;
  readonly updatedAt: string;
}

// ─────────────────────────────────────────────────────────────
// Input DTOs
// ─────────────────────────────────────────────────────────────

/**
 * Request body for `POST /quote-requests`.
 *
 * Everything except `addressId` and `customerNote` is derived from
 * the customer's cart server-side. Trusting the client for items,
 * city, or totals would invite tampering.
 */
export interface CreateQuoteRequestInput {
  /**
   * The saved address where the work happens. Must belong to the
   * authenticated user and must be in the same city as the cart.
   */
  readonly addressId: string;

  /**
   * Optional free-text note from the customer. Moderated before
   * storage.
   */
  readonly customerNote?: string;
}

/**
 * Response from `POST /quote-requests` on success.
 *
 * Returned so the "Job Posted Successfully" screen can show the
 * reference number and link to the dashboard.
 */
export interface CreateQuoteRequestResult {
  readonly quoteRequestId: string;
  readonly refNumber: string;

  /**
   * Number of items accepted. May be less than the cart's item count
   * if some items were rejected by validation — the response
   * includes warnings in that case.
   */
  readonly acceptedItemCount: number;

  /**
   * Per-item warnings for anything that wasn't accepted as-is.
   * Empty on a fully clean submission.
   */
  readonly warnings: readonly QuoteRequestWarning[];

  /**
   * How many providers were matched per item. The UI can display
   * "You will receive up to N quotes."
   */
  readonly matchedProviderCount: number;
}

/**
 * A single warning about a submitted item.
 *
 * `itemId` and `serviceName` are nullable because some warnings are
 * NOT tied to a specific item:
 *
 *   - Item-level warnings (missing required field on the cleaning
 *     item, service no longer available in this city) set both fields
 *     to the offending item's identity so the frontend can attach the
 *     warning to that row in the cart summary.
 *
 *   - Request-level warnings (customer note contained contact info
 *     that was redacted by the moderation pipeline) set both fields
 *     to null. The frontend renders these at the top of the warnings
 *     area as "regarding your submission" rather than "regarding item
 *     X". Rendering them as if they belonged to an item would be
 *     misleading, and fabricating a sentinel string id would couple
 *     the frontend to a magic value.
 *
 * Making the fields nullable is backward-compatible: every existing
 * warning still passes a string, and the compiler enforces that a
 * warning is one of the two shapes at the construction site.
 */
export interface QuoteRequestWarning {
  readonly itemId: string | null;
  readonly serviceName: string | null;
  readonly code: QuoteRequestWarningCode;
  readonly message: string;
}

/**
 * Machine-readable warning codes. Used by the frontend to render
 * appropriate UI (e.g., highlight a field, offer a fix).
 */
export type QuoteRequestWarningCode =
  | 'schema_outdated'      // The service's form schema changed since cart add
  | 'field_missing'        // A required field had no answer
  | 'moderation_redacted'  // Text was redacted by the anti-bypass pipeline
  | 'attachment_rejected'; // An attachment failed validation or OCR scan