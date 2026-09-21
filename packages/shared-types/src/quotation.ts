/**
 * Quotation contracts.
 *
 * A Quotation is a provider's price response to a specific item
 * within a QuoteRequest. Multiple providers can quote the same item;
 * the customer compares them and awards one (or none).
 */

import type { Money } from './currency';

// ─────────────────────────────────────────────────────────────
// Status
// ─────────────────────────────────────────────────────────────

/**
 * Lifecycle state of a quotation.
 *
 * - `submitted`   — provider just sent it; customer hasn't viewed
 * - `viewed`      — customer opened the quotation
 * - `shortlisted` — customer marked it for closer consideration
 * - `accepted`    — customer awarded this quotation (item becomes awarded)
 * - `rejected`    — customer rejected this quotation
 * - `withdrawn`   — provider retracted before the customer decided
 * - `expired`     — quotation's own validity window passed
 */
export type QuotationStatus =
  | 'submitted'
  | 'viewed'
  | 'shortlisted'
  | 'accepted'
  | 'rejected'
  | 'withdrawn'
  | 'expired';

// ─────────────────────────────────────────────────────────────
// Provider snapshot
// ─────────────────────────────────────────────────────────────

/**
 * A denormalized snapshot of the provider at quotation-submission time.
 *
 * Captured so the customer's quotation list renders in one query.
 * If a provider later changes their business name or their rating
 * shifts, historical quotations keep showing what the customer saw
 * when they made their decision.
 */
export interface QuotationProviderSnapshot {
  readonly providerId: string;
  readonly userId: string;
  readonly businessName: string;
  readonly avatarPublicId: string | null;

  /**
   * The provider's average rating at the time of quotation, 0–5.
   * Stored as a plain number (not Money) because ratings are not
   * currency. Two decimals of precision is enough for display.
   */
  readonly rating: number;

  /**
   * Total reviews the provider had at quotation time. Used alongside
   * `rating` to communicate confidence ("4.9 from 127 reviews").
   */
  readonly reviewCount: number;

  /**
   * Total completed jobs at quotation time. A visible trust signal.
   */
  readonly completedJobCount: number;

  /**
   * Whether the provider was verified (KYC passed) at quotation time.
   */
  readonly verified: boolean;
}

// ─────────────────────────────────────────────────────────────
// Quotation
// ─────────────────────────────────────────────────────────────

/**
 * The full quotation document shape returned to clients.
 */
export interface Quotation {
  readonly id: string;

  /**
   * The quote request this quotation responds to.
   */
  readonly quoteRequestId: string;

  /**
   * The specific item within the quote request.
   */
  readonly itemId: string;

  /**
   * The customer who submitted the request. Denormalized from the
   * quote request so provider dashboards can filter by customer
   * without a second lookup.
   */
  readonly customerId: string;

  /**
   * The ref number of the parent quote request (`REF-JB0001`). Used
   * everywhere in the UI — never the raw quote-request ObjectId.
   */
  readonly refNumber: string;

  /**
   * The provider who submitted this quotation.
   */
  readonly providerId: string;

  /**
   * Denormalized provider data at submission time.
   */
  readonly provider: QuotationProviderSnapshot;

  /**
   * The provider's proposed price for this item. Always in the same
   * currency as the parent quote request.
   */
  readonly amount: Money;

  /**
   * The provider's message to the customer. Passed through the
   * anti-bypass moderation pipeline before storage — contact info
   * and external links are redacted.
   */
  readonly message: string;

  /**
   * Cloudinary public IDs for provider-supplied images (e.g.,
   * "here's what my previous kitchen work looked like"). Optional.
   */
  readonly attachmentPublicIds: readonly string[];

  /**
   * Estimated duration in days, from acceptance to completion. A
   * customer comparing two quotations weighs both price and time.
   */
  readonly estimatedDurationDays: number | null;

  /**
   * Proposed start date, ISO 8601. Null if the provider is flexible.
   */
  readonly proposedStartDate: string | null;

  /**
   * Optional list of included services, materials, or notes about
   * what the price covers. Free-form strings rendered as bullets.
   */
  readonly inclusions: readonly string[];

  /**
   * Optional list of exclusions — what's NOT included in the price.
   * Prevents post-award disputes about scope.
   */
  readonly exclusions: readonly string[];

  /**
   * The date this quotation is valid until. After this date, the
   * status becomes `expired` and the customer can no longer accept it.
   */
  readonly validUntil: string;

  /**
   * Current lifecycle state of the quotation.
   */
  readonly status: QuotationStatus;

  /**
   * Whether the customer has marked this as their "Best Value" pick
   * (the highlighted row in the mockup). Independent of `status` —
   * multiple quotations can be best-value across different items.
   */
  readonly isBestValue: boolean;

  /**
   * When the customer first opened the quotation. Drives the
   * `viewed` status transition and analytics on response time.
   */
  readonly viewedAt: string | null;

  /**
   * When the customer accepted the quotation. Null unless status
   * is `accepted`.
   */
  readonly acceptedAt: string | null;

  /**
   * When the customer rejected the quotation. Null unless status
   * is `rejected`.
   */
  readonly rejectedAt: string | null;

  readonly createdAt: string;
  readonly updatedAt: string;
}

// ─────────────────────────────────────────────────────────────
// Provider-facing list shape
// ─────────────────────────────────────────────────────────────

/**
 * Compact row shape for the provider's "My Quotations" list.
 */
export interface QuotationProviderRow {
  readonly id: string;
  readonly refNumber: string;
  readonly itemId: string;
  readonly serviceName: string;
  readonly customerCityName: string;
  readonly amount: Money;
  readonly status: QuotationStatus;
  readonly submittedAt: string;
  readonly viewedAt: string | null;
  readonly acceptedAt: string | null;
}

// ─────────────────────────────────────────────────────────────
// Customer-facing list shape
// ─────────────────────────────────────────────────────────────

/**
 * Compact row shape for the customer's quotation list.
 *
 * Contains just enough for the modal view in the mockup: provider
 * name, avatar, rating, price, and current status.
 */
export interface QuotationCustomerRow {
  readonly id: string;
  readonly refNumber: string;
  readonly itemId: string;
  readonly serviceName: string;
  readonly provider: QuotationProviderSnapshot;
  readonly amount: Money;
  readonly estimatedDurationDays: number | null;
  readonly status: QuotationStatus;
  readonly isBestValue: boolean;
  readonly messagePreview: string;
  readonly submittedAt: string;
}

// ─────────────────────────────────────────────────────────────
// Input DTOs
// ─────────────────────────────────────────────────────────────

/**
 * Request body for `POST /quotations`.
 *
 * The provider submits a quotation for a specific item on a specific
 * quote request. The API validates:
 *   - Provider is assigned to this item (via LeadAssignment).
 *   - Provider tier permits a response (subscription/quota check).
 *   - Amount currency matches the quote request's currency.
 *   - Message passes moderation.
 */
export interface CreateQuotationInput {
  readonly quoteRequestId: string;
  readonly itemId: string;
  readonly amountMinor: number;
  readonly message: string;
  readonly attachmentPublicIds?: readonly string[];
  readonly estimatedDurationDays?: number;
  readonly proposedStartDate?: string;
  readonly inclusions?: readonly string[];
  readonly exclusions?: readonly string[];
  readonly validUntil: string;
}

/**
 * Request body for `PATCH /quotations/:id`.
 *
 * Providers can edit their quotation while it's still in `submitted`
 * or `viewed` status. Once the customer shortlists or awards, edits
 * are locked. Amount, message, duration, and validity can be updated;
 * the parent quote request and item cannot be changed.
 */
export interface UpdateQuotationInput {
  readonly amountMinor?: number;
  readonly message?: string;
  readonly attachmentPublicIds?: readonly string[];
  readonly estimatedDurationDays?: number;
  readonly proposedStartDate?: string;
  readonly inclusions?: readonly string[];
  readonly exclusions?: readonly string[];
  readonly validUntil?: string;
}

/**
 * Request body for `POST /quotations/:id/accept` — customer awards
 * this quotation. Empty body; the URL identifies the target.
 */
export type AcceptQuotationInput = Record<string, never>;

/**
 * Request body for `POST /quotations/:id/reject`.
 */
export interface RejectQuotationInput {
  /**
   * Optional reason the customer rejected. Moderated. Helps the
   * provider improve future quotations — but never mandatory, to
   * keep the rejection flow frictionless.
   */
  readonly reason?: string;
}

/**
 * Request body for `POST /quotations/:id/withdraw` — provider retracts.
 */
export interface WithdrawQuotationInput {
  readonly reason?: string;
}