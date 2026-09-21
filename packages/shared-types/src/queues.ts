/**
 * Queue contracts.
 *
 * Background jobs run on BullMQ queues backed by Redis. Each queue
 * has a well-defined name and a typed payload shape. Producers
 * (usually API modules) enqueue jobs; consumers (the worker app)
 * process them.
 *
 * The names and payloads are centralized here so both sides of the
 * queue are guaranteed to agree. Adding a new job type means adding
 * it to `QueueName`, `JobName`, and the payload map — TypeScript
 * forces all three to stay in sync.
 *
 * PHASE 11 ADDITION
 *
 *   `maintenance.auto_complete_sweep` — the Phase 11 fallback half of
 *   Option C (customer-marked-complete with auto-complete fallback).
 *   Scheduled at worker boot; the handler lives in
 *   `apps/worker/src/jobs/auto-complete.job.ts`.
 *
 * PHASE 12 ADDITION
 *
 *   `notifications.send_lead_digest` — the digest half of the
 *   provider-notification surface. Summarizes a provider's un-acted
 *   leads into one email instead of firing N individual
 *   `send_lead_assigned` notifications. Enqueued by the
 *   `maintenance.send_lead_digests` sweep; the handler lives in
 *   `apps/api/src/modules/notification/notification.service.ts`
 *   (`resolveLeadDigest`).
 */

import type { CurrencyCode } from './currency';

// ─────────────────────────────────────────────────────────────
// Queue names
// ─────────────────────────────────────────────────────────────

/**
 * The BullMQ queues the platform uses.
 *
 * Queues are separated by concern, not by priority. A slow
 * matching run doesn't block notifications; a failing OCR job
 * doesn't block matching. Each queue can be scaled independently
 * by running more workers on it.
 */
export type QueueName =
  | 'matching'       // 3-Match candidate selection + assignment
  | 'notifications'  // Email, push, in-app fan-out
  | 'ocr'            // Attachment OCR scanning
  | 'payments'       // Webhook processing + reconciliation
  | 'ratings'        // Provider avgRating + reviewCount recompute
  | 'maintenance';   // Scheduled sweeps (expiry, digests, cleanup)

// ─────────────────────────────────────────────────────────────
// Job names
// ─────────────────────────────────────────────────────────────

/**
 * Every job that can be enqueued, namespaced by queue.
 *
 * Convention: `<queue>.<action>`. The prefix makes logs searchable
 * ("show me all matching.* jobs in the last hour") and prevents
 * accidental collisions when two queues have conceptually similar
 * job names.
 */
export type JobName =
  // matching
  | 'matching.distribute_lead'
  | 'matching.rerun_for_item'
  // notifications
  | 'notifications.send_lead_assigned'
  | 'notifications.send_quotation_submitted'
  | 'notifications.send_quotation_accepted'
  | 'notifications.send_quotation_rejected'
  | 'notifications.send_review_published'
  | 'notifications.send_review_reply'
  | 'notifications.send_subscription_expiring'
  | 'notifications.send_subscription_expired'
  | 'notifications.send_credits_low'
  | 'notifications.send_email_verification'
  | 'notifications.send_password_reset'
  | 'notifications.send_welcome'
  | 'notifications.send_lead_digest'
  // ocr
  | 'ocr.scan_attachment'
  // payments
  | 'payments.process_webhook'
  | 'payments.reconcile_pending'
  | 'payments.expire_abandoned_checkouts'
  // ratings
  | 'ratings.recompute_provider'
  // maintenance
  | 'maintenance.expire_leads'
  | 'maintenance.expire_quotations'
  | 'maintenance.expire_quote_requests'
  | 'maintenance.cleanup_abandoned_carts'
  | 'maintenance.send_lead_digests'
  // maintenance — Phase 11
  | 'maintenance.auto_complete_sweep';

// ─────────────────────────────────────────────────────────────
// Job payloads
// ─────────────────────────────────────────────────────────────

// ── Matching ──

/**
 * Enqueued when a quote request is created. Produces one
 * `LeadAssignment` per (item, chosen provider) triple.
 */
export interface DistributeLeadJob {
  readonly quoteRequestId: string;
  readonly itemIds: readonly string[];
}

/**
 * Enqueued by an admin when they want to force a re-run of matching
 * for a single item — usually because the first run produced a
 * shortfall and supply has since improved.
 */
export interface RerunMatchingJob {
  readonly quoteRequestId: string;
  readonly itemId: string;
}

// ── Notifications ──

export interface SendLeadAssignedJob {
  readonly leadAssignmentId: string;
  readonly quoteRequestId: string;
  readonly itemId: string;
  readonly providerId: string;
  readonly rank: number;
}

export interface SendQuotationSubmittedJob {
  readonly quotationId: string;
  readonly quoteRequestId: string;
  readonly customerId: string;
}

export interface SendQuotationAcceptedJob {
  readonly quotationId: string;
  readonly quoteRequestId: string;
  readonly providerId: string;
}

export interface SendQuotationRejectedJob {
  readonly quotationId: string;
  readonly providerId: string;
}

export interface SendReviewPublishedJob {
  readonly reviewId: string;
  readonly providerId: string;
}

export interface SendReviewReplyJob {
  readonly reviewId: string;
  readonly customerId: string;
}

export interface SendSubscriptionExpiringJob {
  readonly subscriptionId: string;
  readonly providerId: string;
  readonly daysUntilExpiry: number;
}

export interface SendSubscriptionExpiredJob {
  readonly subscriptionId: string;
  readonly providerId: string;
}

export interface SendCreditsLowJob {
  readonly providerId: string;
  readonly currentBalance: number;
}

export interface SendEmailVerificationJob {
  readonly userId: string;
  readonly email: string;
  readonly verificationToken: string;
}

export interface SendPasswordResetJob {
  readonly userId: string;
  readonly email: string;
  readonly resetToken: string;
}

export interface SendWelcomeJob {
  readonly userId: string;
  readonly email: string;
  readonly role: string;
}

/**
 * PHASE 12 — a provider's un-acted leads, summarized into one email.
 *
 * CARRIES A POINTER, NOT THE DATA. The resolver re-queries the live
 * leads at dispatch time — a job delayed by a queue hiccup would
 * otherwise send a stale digest listing leads the provider already
 * responded to (or that expired). Same discipline as
 * `SendLeadAssignedJob` (carries `leadAssignmentId`, not the
 * assignment snapshot).
 *
 * FIELDS
 *
 *   - `providerId` — the recipient. Required.
 *
 *   - `cityId` — the city the digest covers. Nullable for a future
 *     "all cities for this provider" mode. The current sweep
 *     (File 9.5) always supplies a concrete city id; the field is
 *     nullable so the eventual "combined digest" mode does not
 *     require a payload shape change.
 *
 *   - `leadCount` — HINT, not authoritative. Included so a producer
 *     that already knows the count can pass it (avoids a redundant
 *     aggregation in a future admin-triggered path) and so the
 *     completed-job summary can be read from
 *     `queue.getJob(id).returnvalue` without a second query. The
 *     resolver re-derives the count from its live query and does
 *     not trust this value for logic.
 */
export interface SendLeadDigestJob {
  readonly providerId: string;
  readonly cityId: string | null;
  readonly leadCount: number;
}

// ── OCR ──

export interface ScanAttachmentJob {
  readonly attachmentPublicId: string;
  readonly surface: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly userId: string | null;
}

// ── Payments ──

export interface ProcessWebhookJob {
  readonly webhookEventId: string;
}

export interface ReconcilePendingJob {
  readonly olderThanMinutes: number;
}

export interface ExpireAbandonedCheckoutsJob {
  readonly olderThanHours: number;
}

// ── Ratings ──

export interface RecomputeProviderRatingJob {
  readonly providerId: string;
}

// ── Maintenance ──

export interface ExpireLeadsJob {
  readonly batchSize: number;
}

export interface ExpireQuotationsJob {
  readonly batchSize: number;
}

export interface ExpireQuoteRequestsJob {
  readonly batchSize: number;
}

export interface CleanupAbandonedCartsJob {
  readonly olderThanDays: number;
}

export interface SendLeadDigestsJob {
  readonly cityId: string | null;
}

/**
 * PHASE 11 — the auto-complete sweep.
 *
 * No parameters. The sweep reads its tuning from module constants
 * inside `apps/worker/src/jobs/auto-complete.job.ts`:
 *
 *   - `AUTO_COMPLETE_DAYS`  — grace window between award and auto-
 *                             completion (default 7).
 *   - `BATCH_SIZE`          — candidate cap per sweep (default 100).
 *
 * The two invocations registered at worker boot
 * (`queue.upsertJobScheduler` for the hourly cron + `queue.add` for
 * the one-shot boot sweep) both pass `data: {}`, which matches this
 * shape.
 *
 * FORWARD COMPATIBILITY
 *
 *   When the schedule becomes admin-tunable (Phase 13), the fields
 *   below land here and get read via `job.data` in the handler:
 *
 *     - `batchSize?: number`
 *     - `cutoffDays?: number`
 *
 *   Because both would be optional, existing `data: {}` invocations
 *   remain type-valid — no migration required.
 */
export interface AutoCompleteSweepJob {
  // Empty by design — see the JSDoc above.
}

// ─────────────────────────────────────────────────────────────
// Typed job map
// ─────────────────────────────────────────────────────────────

/**
 * Maps every job name to its payload shape.
 *
 * Same pattern as `DomainEventMap` — adding a job to `JobName`
 * requires an entry here, or TypeScript errors. Both sides of the
 * queue are guaranteed to agree.
 */
export interface JobPayloadMap {
  'matching.distribute_lead': DistributeLeadJob;
  'matching.rerun_for_item': RerunMatchingJob;

  'notifications.send_lead_assigned': SendLeadAssignedJob;
  'notifications.send_quotation_submitted': SendQuotationSubmittedJob;
  'notifications.send_quotation_accepted': SendQuotationAcceptedJob;
  'notifications.send_quotation_rejected': SendQuotationRejectedJob;
  'notifications.send_review_published': SendReviewPublishedJob;
  'notifications.send_review_reply': SendReviewReplyJob;
  'notifications.send_subscription_expiring': SendSubscriptionExpiringJob;
  'notifications.send_subscription_expired': SendSubscriptionExpiredJob;
  'notifications.send_credits_low': SendCreditsLowJob;
  'notifications.send_email_verification': SendEmailVerificationJob;
  'notifications.send_password_reset': SendPasswordResetJob;
  'notifications.send_welcome': SendWelcomeJob;
  'notifications.send_lead_digest': SendLeadDigestJob;

  'ocr.scan_attachment': ScanAttachmentJob;

  'payments.process_webhook': ProcessWebhookJob;
  'payments.reconcile_pending': ReconcilePendingJob;
  'payments.expire_abandoned_checkouts': ExpireAbandonedCheckoutsJob;

  'ratings.recompute_provider': RecomputeProviderRatingJob;

  'maintenance.expire_leads': ExpireLeadsJob;
  'maintenance.expire_quotations': ExpireQuotationsJob;
  'maintenance.expire_quote_requests': ExpireQuoteRequestsJob;
  'maintenance.cleanup_abandoned_carts': CleanupAbandonedCartsJob;
  'maintenance.send_lead_digests': SendLeadDigestsJob;

  // Phase 11
  'maintenance.auto_complete_sweep': AutoCompleteSweepJob;
}

/**
 * A typed job. `T` is the job name; TypeScript resolves the payload
 * type from `JobPayloadMap`.
 */
export type Job<T extends JobName> = {
  readonly name: T;
  readonly payload: JobPayloadMap[T];
  readonly idempotencyKey: string;
  readonly enqueuedAt: string;
};

/**
 * Convenience type used when producing a currency-bearing job (e.g.,
 * subscription charges). Kept here so payment-related payloads can
 * stay consistent without importing `Money` into every file.
 */
export type JobCurrency = CurrencyCode;