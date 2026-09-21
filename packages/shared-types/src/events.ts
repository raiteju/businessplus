/**
 * Domain event contracts.
 *
 * Every business action that other parts of the system react to is
 * modeled as a typed event. The event bus (BullMQ-backed) publishes
 * events by name and every subscriber receives a typed payload.
 *
 * Centralizing the event shapes here means:
 *   - Producers (API modules) and consumers (worker processors)
 *     cannot drift apart.
 *   - Adding a new field to an event surfaces as a compile error in
 *     every consumer until they handle it.
 *   - The full event taxonomy is documented in one place.
 */

import type { CurrencyCode } from './currency';

// ─────────────────────────────────────────────────────────────
// Event names
// ─────────────────────────────────────────────────────────────

/**
 * The complete set of domain events.
 *
 * Naming convention: `<aggregate>.<past-tense-verb>`.
 * The name describes something that HAS happened, not something
 * we want to happen. Producers emit facts; consumers react.
 */
export type DomainEventName =
  | 'quote_request.created'
  | 'quote_request.item_awarded'
  | 'quote_request.completed'
  | 'quote_request.cancelled'
  | 'quote_request.expired'
  | 'lead.assigned'
  | 'lead.notified'
  | 'lead.viewed'
  | 'lead.declined'
  | 'lead.expired'
  | 'quotation.submitted'
  | 'quotation.viewed'
  | 'quotation.accepted'
  | 'quotation.rejected'
  | 'quotation.withdrawn'
  | 'quotation.expired'
  | 'review.published'
  | 'review.flagged'
  | 'review.reply_posted'
  | 'subscription.activated'
  | 'subscription.renewed'
  | 'subscription.expired'
  | 'subscription.cancelled'
  | 'credits.purchased'
  | 'credits.consumed'
  | 'credits.refunded'
  | 'payment.order_created'
  | 'payment.order_paid'
  | 'payment.order_failed'
  | 'payment.refunded'
  | 'user.registered'
  | 'user.email_verified'
  | 'user.password_reset_requested'
  | 'user.password_changed'
  | 'provider.approved'
  | 'provider.rejected'
  | 'provider.suspended'
  | 'moderation.flagged'
  | 'moderation.rejected'
  | 'platform_config.changed';

// ─────────────────────────────────────────────────────────────
// Base event envelope
// ─────────────────────────────────────────────────────────────

/**
 * Common metadata carried by every event.
 *
 * The `id` field is the idempotency key — consumers must tolerate
 * receiving the same event more than once (BullMQ can redeliver).
 * The `occurredAt` is the wall clock at the moment the event was
 * produced, not when it was consumed.
 */
export interface DomainEventBase {
  readonly id: string;
  readonly name: DomainEventName;
  readonly occurredAt: string;
  readonly requestId: string | null;
  readonly actorId: string | null;
  readonly actorType: 'system' | 'customer' | 'provider' | 'admin';
}

// ─────────────────────────────────────────────────────────────
// Payloads — grouped by aggregate
// ─────────────────────────────────────────────────────────────

// ── Quote request ──

export interface QuoteRequestCreatedPayload {
  readonly quoteRequestId: string;
  readonly refNumber: string;
  readonly customerId: string;
  readonly cityId: string;
  readonly itemIds: readonly string[];
  readonly itemCount: number;
}

export interface QuoteRequestItemAwardedPayload {
  readonly quoteRequestId: string;
  readonly refNumber: string;
  readonly itemId: string;
  readonly customerId: string;
  readonly providerId: string;
  readonly quotationId: string;
  readonly amountMinor: number;
  readonly currency: CurrencyCode;
}

export interface QuoteRequestCompletedPayload {
  readonly quoteRequestId: string;
  readonly refNumber: string;
  readonly customerId: string;
  readonly itemIds: readonly string[];
}

export interface QuoteRequestCancelledPayload {
  readonly quoteRequestId: string;
  readonly refNumber: string;
  readonly customerId: string;
  readonly reason: string | null;
}

export interface QuoteRequestExpiredPayload {
  readonly quoteRequestId: string;
  readonly refNumber: string;
  readonly customerId: string;
}

// ── Lead ──

export interface LeadAssignedPayload {
  readonly leadAssignmentId: string;
  readonly quoteRequestId: string;
  readonly refNumber: string;
  readonly itemId: string;
  readonly providerId: string;
  readonly rank: number;
  readonly score: number;
  readonly distanceMeters: number;
}

export interface LeadNotifiedPayload {
  readonly leadAssignmentId: string;
  readonly providerId: string;
  readonly channels: readonly string[];
}

export interface LeadViewedPayload {
  readonly leadAssignmentId: string;
  readonly providerId: string;
}

export interface LeadDeclinedPayload {
  readonly leadAssignmentId: string;
  readonly providerId: string;
  readonly reason: string | null;
}

export interface LeadExpiredPayload {
  readonly leadAssignmentId: string;
  readonly providerId: string;
}

// ── Quotation ──

export interface QuotationSubmittedPayload {
  readonly quotationId: string;
  readonly quoteRequestId: string;
  readonly refNumber: string;
  readonly itemId: string;
  readonly customerId: string;
  readonly providerId: string;
  readonly amountMinor: number;
  readonly currency: CurrencyCode;
}

export interface QuotationViewedPayload {
  readonly quotationId: string;
  readonly customerId: string;
  readonly providerId: string;
}

export interface QuotationAcceptedPayload {
  readonly quotationId: string;
  readonly quoteRequestId: string;
  readonly refNumber: string;
  readonly itemId: string;
  readonly customerId: string;
  readonly providerId: string;
}

export interface QuotationRejectedPayload {
  readonly quotationId: string;
  readonly customerId: string;
  readonly providerId: string;
  readonly reason: string | null;
}

export interface QuotationWithdrawnPayload {
  readonly quotationId: string;
  readonly providerId: string;
  readonly reason: string | null;
}

export interface QuotationExpiredPayload {
  readonly quotationId: string;
  readonly providerId: string;
}

// ── Review ──

export interface ReviewPublishedPayload {
  readonly reviewId: string;
  readonly providerId: string;
  readonly customerId: string;
  readonly rating: number;
  readonly quoteRequestId: string;
}

export interface ReviewFlaggedPayload {
  readonly reviewId: string;
  readonly flaggedByUserId: string;
  readonly reason: string;
}

export interface ReviewReplyPostedPayload {
  readonly reviewId: string;
  readonly providerId: string;
  readonly customerId: string;
}

// ── Subscription ──

export interface SubscriptionActivatedPayload {
  readonly subscriptionId: string;
  readonly providerId: string;
  readonly tier: string;
  readonly billingPeriod: string;
  readonly currentPeriodEndsAt: string;
}

export interface SubscriptionRenewedPayload {
  readonly subscriptionId: string;
  readonly providerId: string;
  readonly currentPeriodEndsAt: string;
}

export interface SubscriptionExpiredPayload {
  readonly subscriptionId: string;
  readonly providerId: string;
}

export interface SubscriptionCancelledPayload {
  readonly subscriptionId: string;
  readonly providerId: string;
  readonly reason: string | null;
}

// ── Credits ──

export interface CreditsPurchasedPayload {
  readonly walletId: string;
  readonly providerId: string;
  readonly credits: number;
  readonly orderId: string;
}

export interface CreditsConsumedPayload {
  readonly walletId: string;
  readonly providerId: string;
  readonly credits: number;
  readonly reason: string;
  readonly referenceId: string | null;
}

export interface CreditsRefundedPayload {
  readonly walletId: string;
  readonly providerId: string;
  readonly credits: number;
  readonly reason: string;
  readonly referenceId: string | null;
}

// ── Payment ──

export interface PaymentOrderCreatedPayload {
  readonly orderId: string;
  readonly userId: string | null;
  readonly kind: string;
  readonly amountMinor: number;
  readonly currency: CurrencyCode;
}

export interface PaymentOrderPaidPayload {
  readonly orderId: string;
  readonly userId: string | null;
  readonly paypalOrderId: string;
  readonly amountMinor: number;
  readonly currency: CurrencyCode;
}

export interface PaymentOrderFailedPayload {
  readonly orderId: string;
  readonly userId: string | null;
  readonly reason: string;
}

export interface PaymentRefundedPayload {
  readonly orderId: string;
  readonly refundAmountMinor: number;
  readonly currency: CurrencyCode;
  readonly reason: string;
}

// ── User ──

export interface UserRegisteredPayload {
  readonly userId: string;
  readonly email: string;
  readonly role: string;
}

export interface UserEmailVerifiedPayload {
  readonly userId: string;
  readonly email: string;
}

export interface UserPasswordResetRequestedPayload {
  readonly userId: string;
  readonly email: string;
}

export interface UserPasswordChangedPayload {
  readonly userId: string;
  readonly email: string;
}

// ── Provider ──

export interface ProviderApprovedPayload {
  readonly providerId: string;
  readonly userId: string;
}

export interface ProviderRejectedPayload {
  readonly providerId: string;
  readonly userId: string;
  readonly reason: string;
}

export interface ProviderSuspendedPayload {
  readonly providerId: string;
  readonly userId: string;
  readonly reason: string;
}

// ── Moderation ──

export interface ModerationFlaggedPayload {
  readonly moderationLogId: string;
  readonly surface: string;
  readonly userId: string | null;
  readonly maxSeverity: string;
}

export interface ModerationRejectedPayload {
  readonly moderationLogId: string;
  readonly surface: string;
  readonly userId: string | null;
  readonly reason: string;
}

// ── Platform config ──

export interface PlatformConfigChangedPayload {
  readonly previousMode: string;
  readonly newMode: string;
  readonly changedByUserId: string;
}

// ─────────────────────────────────────────────────────────────
// Typed event map
// ─────────────────────────────────────────────────────────────

/**
 * Maps every event name to its payload type.
 *
 * This is what makes the event bus fully type-safe. When a producer
 * emits `'quotation.submitted'`, TypeScript forces the payload to be
 * a `QuotationSubmittedPayload`. When a consumer subscribes, its
 * handler receives the correct payload type with no casting.
 *
 * Adding a new event means adding its name to `DomainEventName` AND
 * an entry to this map. TypeScript will error until both are done,
 * so the two can never drift.
 */
export interface DomainEventMap {
  'quote_request.created': QuoteRequestCreatedPayload;
  'quote_request.item_awarded': QuoteRequestItemAwardedPayload;
  'quote_request.completed': QuoteRequestCompletedPayload;
  'quote_request.cancelled': QuoteRequestCancelledPayload;
  'quote_request.expired': QuoteRequestExpiredPayload;

  'lead.assigned': LeadAssignedPayload;
  'lead.notified': LeadNotifiedPayload;
  'lead.viewed': LeadViewedPayload;
  'lead.declined': LeadDeclinedPayload;
  'lead.expired': LeadExpiredPayload;

  'quotation.submitted': QuotationSubmittedPayload;
  'quotation.viewed': QuotationViewedPayload;
  'quotation.accepted': QuotationAcceptedPayload;
  'quotation.rejected': QuotationRejectedPayload;
  'quotation.withdrawn': QuotationWithdrawnPayload;
  'quotation.expired': QuotationExpiredPayload;

  'review.published': ReviewPublishedPayload;
  'review.flagged': ReviewFlaggedPayload;
  'review.reply_posted': ReviewReplyPostedPayload;

  'subscription.activated': SubscriptionActivatedPayload;
  'subscription.renewed': SubscriptionRenewedPayload;
  'subscription.expired': SubscriptionExpiredPayload;
  'subscription.cancelled': SubscriptionCancelledPayload;

  'credits.purchased': CreditsPurchasedPayload;
  'credits.consumed': CreditsConsumedPayload;
  'credits.refunded': CreditsRefundedPayload;

  'payment.order_created': PaymentOrderCreatedPayload;
  'payment.order_paid': PaymentOrderPaidPayload;
  'payment.order_failed': PaymentOrderFailedPayload;
  'payment.refunded': PaymentRefundedPayload;

  'user.registered': UserRegisteredPayload;
  'user.email_verified': UserEmailVerifiedPayload;
  'user.password_reset_requested': UserPasswordResetRequestedPayload;
  'user.password_changed': UserPasswordChangedPayload;

  'provider.approved': ProviderApprovedPayload;
  'provider.rejected': ProviderRejectedPayload;
  'provider.suspended': ProviderSuspendedPayload;

  'moderation.flagged': ModerationFlaggedPayload;
  'moderation.rejected': ModerationRejectedPayload;

  'platform_config.changed': PlatformConfigChangedPayload;
}

// ─────────────────────────────────────────────────────────────
// Complete event type
// ─────────────────────────────────────────────────────────────

/**
 * A fully-typed domain event.
 *
 * `T` is the event name. Given `T`, TypeScript resolves the payload
 * type automatically from `DomainEventMap`. This is what enables
 * typed dispatch and subscription without casts at any call site.
 *
 * Example:
 * ```ts
 * function emit<T extends DomainEventName>(
 *   name: T,
 *   payload: DomainEventMap[T],
 * ): void { /* ... *\/ }
 * ```
 */
export type DomainEvent<T extends DomainEventName> = DomainEventBase & {
  readonly name: T;
  readonly payload: DomainEventMap[T];
};