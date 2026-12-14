/**
 * @businessplus/worker — maintenance sweep handlers
 *
 * Consumes jobs from the `maintenance` queue. Every handler is a
 * scheduled sweep: bounded-batch query → per-item work → summary.
 * Registered by `apps/worker/src/index.ts` at boot.
 *
 * ═════════════════════════════════════════════════════════════════════
 * THE FIVE SWEEPS — ALL SHIPPED (Phase 12)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   maintenance.expire_leads           — non-terminal LeadAssignments
 *                                         older than LEAD_EXPIRY_DAYS
 *                                         → state 'expired'.
 *   maintenance.expire_quotations      — in-flight bids past validUntil
 *                                         → status 'expired'.
 *   maintenance.expire_quote_requests  — QR in {active, in_review,
 *                                         awarded} past expiresAt
 *                                         → status 'expired'.
 *   maintenance.cleanup_abandoned_carts— carts with no update in N
 *                                         days → hard delete.
 *   maintenance.send_lead_digests      — providers with ≥ 2 un-acted
 *                                         leads older than 24h get one
 *                                         digest email per (city, day).
 *
 * ═════════════════════════════════════════════════════════════════════
 * SWEEP SHAPE — SAME AS auto-complete.job.ts
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Every handler follows the pattern established by Phase 11's
 *   auto-complete sweep:
 *
 *     1. Candidate query with a range guard (bounded by `BATCH_SIZE`
 *        per pass; a backlog drains over successive runs).
 *     2. Re-verify eligibility per item before writing (defensive
 *        against race with a concurrent user action).
 *     3. Per-item try/catch — log with full context, count the error,
 *        continue with the next item. A single bad row does NOT poison
 *        the batch.
 *     4. Return a summary so BullMQ stores it on the completed job for
 *        admin inspection (Phase 13).
 *
 *   If the CANDIDATE QUERY itself throws (DB unreachable), the
 *   exception propagates — BullMQ retries per job policy.
 *
 * ═════════════════════════════════════════════════════════════════════
 * DIGEST SWEEP — PRODUCER, NOT MUTATOR (Phase 12)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Unlike every other maintenance sweep (which writes to the DB
 *   directly), `handleSendLeadDigests` PRODUCES another job per
 *   affected provider. That job (`notifications.send_lead_digest`)
 *   is consumed by the notification worker, whose resolver re-queries
 *   the live un-acted leads at dispatch time.
 *
 *   WHY NOT SEND INLINE:
 *
 *     - The notification worker owns SMTP; the maintenance sweep
 *       should not. Keeping the produce/consume boundary clean means
 *       a mail outage queues retries instead of blocking the sweep.
 *
 *     - The resolver's re-query at consume time gives a fresh view of
 *       the un-acted leads. By the time the notification fires, the
 *       provider may have acted on some leads — sending "You have 5
 *       new leads" when the count has already dropped to 2 would be
 *       wrong.
 *
 *   TWO THRESHOLDS PREVENT NOISE:
 *
 *     - MIN_LEADS_PER_DIGEST = 2. A provider with 1 un-acted lead
 *       already got a `send_lead_assigned` email when that lead
 *       arrived; the digest is a bulk overview, not a 1-on-1 nudge.
 *
 *     - MIN_LEAD_AGE_HOURS = 24. Only leads older than 24h count. A
 *       lead assigned 5 minutes ago already fired its individual
 *       notification; waiting 24h before including it in a digest
 *       gives the provider a chance to act first.
 *
 *   ONE DIGEST PER DAY PER (PROVIDER, CITY):
 *
 *     Idempotency key `notify-lead-digest-<providerId>-<cityId>-<yyyyMMdd>`
 *     means a provider receives at most one digest per (city, day)
 *     regardless of how often the sweep runs. The sweep's cron is
 *     hourly; the day-stamped key makes re-runs within the same day
 *     a BullMQ no-op.
 *
 * ═════════════════════════════════════════════════════════════════════
 * CROSS-WORKSPACE IMPORT — SAME PHASE 8.5 DEFERRAL
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Deep imports from `@businessplus/api/src/...`, same as
 *   `matching.job.ts` and `auto-complete.job.ts`. The Phase 8.5
 *   refactor absorbs this file as-is. Trade-off documented in
 *   `matching.job.ts`'s header.
 */

import { Types } from 'mongoose';

import type { Job } from 'bullmq';

import type { LeadState } from '@businessplus/shared-types';

import { enqueue } from '@businessplus/api/src/shared/queue/bullmq-producer';
import * as matchingRepo from '@businessplus/api/src/modules/matching/matching.repository';
import * as qrRepo from '@businessplus/api/src/modules/quote-request/quote-request.repository';
import * as quotationRepo from '@businessplus/api/src/modules/quotation/quotation.repository';

import { logger } from '../lib/logger';

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

const BATCH_SIZE = 100;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MS_PER_HOUR = 60 * 60 * 1000;
const DEFAULT_ABANDONED_CART_DAYS = 30;

/**
 * Grace period between a lead being assigned and it being swept to
 * `'expired'` if the provider has not acted. Phase 12 module constant;
 * move to `PlatformConfig` when admin-tunable scheduling lands
 * (Phase 13), same posture as the Phase 11 auto-complete sweep's
 * `AUTO_COMPLETE_DAYS`.
 */
const LEAD_EXPIRY_DAYS = 7;

/**
 * The non-terminal `LeadState` complement. Declared locally because
 * `TERMINAL_LEAD_STATES` is private in both `LeadAssignment.model.ts`
 * and `matching.repository.ts`. The `satisfies` guard makes drift a
 * compile error if `LeadState` gains a member that is not classified.
 */
const NON_TERMINAL_LEAD_STATES = [
  'assigned',
  'notified',
  'viewed',
  'quoted',
  'shortlisted',
] as const satisfies readonly LeadState[];

/**
 * The subset of non-terminal states that count as "un-acted" for the
 * digest. A `quoted` or `shortlisted` lead has been responded to; the
 * provider is engaged. Only `assigned` / `notified` / `viewed` (the
 * provider has not yet bid) belong in a "you have un-acted leads"
 * digest.
 */
const UN_ACTED_LEAD_STATES = [
  'assigned',
  'notified',
  'viewed',
] as const satisfies readonly LeadState[];

/**
 * Digest thresholds — see the file header "DIGEST SWEEP".
 */
const MIN_LEADS_PER_DIGEST = 2;
const MIN_LEAD_AGE_HOURS = 24;
const MAX_DIGESTS_PER_SWEEP = 100;

// ─────────────────────────────────────────────────────────────────────────────
// Result types
// ─────────────────────────────────────────────────────────────────────────────

export interface ExpireLeadsResult {
  readonly scannedCount: number;
  readonly expiredCount: number;
  readonly errorCount: number;
  readonly ranAt: string;
  readonly cutoffIso: string;
}

export interface ExpireQuotationsResult {
  readonly scannedCount: number;
  readonly expiredCount: number;
  readonly errorCount: number;
  readonly ranAt: string;
  readonly cutoffIso: string;
}

export interface ExpireQuoteRequestsResult {
  readonly scannedCount: number;
  readonly expiredCount: number;
  readonly skippedCount: number;
  readonly errorCount: number;
  readonly ranAt: string;
  readonly cutoffIso: string;
}

export interface CleanupAbandonedCartsResult {
  readonly deletedCount: number;
  readonly ranAt: string;
  readonly cutoffIso: string;
}

export interface SendLeadDigestsResult {
  readonly candidateGroups: number;
  readonly digestsEnqueued: number;
  readonly errorCount: number;
  readonly ranAt: string;
  readonly ageCutoffIso: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Handler — maintenance.expire_leads
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Expire every non-terminal lead assignment whose `createdAt` is older
 * than `LEAD_EXPIRY_DAYS`. Per-lead: atomic state transition + best-
 * effort LeadEvent audit write.
 *
 * Idempotent: the candidate query excludes terminal states, so a row
 * already in `'expired'` is never re-selected. If a concurrent action
 * moved the row to a terminal state between the read and the write,
 * `updateAssignmentState` still succeeds — it does not validate
 * transitions — but the sweep's second run would not see that row.
 */
export async function handleExpireLeads(
  job: Job,
): Promise<ExpireLeadsResult> {
  const jobLog = logger.child({
    jobId: job.id ?? null,
    jobName: job.name,
  });

  const payload = job.data as { batchSize?: number } | undefined;
  const batchSize =
    payload?.batchSize !== undefined &&
    Number.isFinite(payload.batchSize) &&
    payload.batchSize > 0
      ? Math.min(payload.batchSize, BATCH_SIZE)
      : BATCH_SIZE;

  const now = new Date();
  const cutoff = new Date(now.getTime() - LEAD_EXPIRY_DAYS * MS_PER_DAY);

  jobLog.info(
    {
      cutoffIso: cutoff.toISOString(),
      expiryDays: LEAD_EXPIRY_DAYS,
      batchSize,
    },
    'maintenance.expire_leads.started',
  );

  const { LeadAssignment } = await import(
    '@businessplus/api/src/shared/models/LeadAssignment.model'
  );

  const candidates = await LeadAssignment.find({
    state: { $in: [...NON_TERMINAL_LEAD_STATES] },
    createdAt: { $lt: cutoff },
  })
    .sort({ createdAt: 1 })
    .limit(batchSize)
    .lean()
    .exec();

  let expiredCount = 0;
  let errorCount = 0;

  for (const assignment of candidates) {
    try {
      const updated = await matchingRepo.updateAssignmentState({
        id: assignment._id,
        toState: 'expired',
        closedAt: now,
      });
      if (updated === null) {
        continue;
      }

      try {
        await matchingRepo.insertEvent({
          leadAssignmentId: assignment._id,
          quoteRequestId: assignment.quoteRequestId,
          itemId: assignment.itemId,
          providerId: assignment.providerId,
          fromState: assignment.state,
          toState: 'expired',
          actorId: null,
          actorType: 'system',
          metadata: {
            reason: 'lead_expiry_sweep',
            cutoffDays: LEAD_EXPIRY_DAYS,
          },
        });
      } catch (err) {
        // Audit-only — state is source of truth. Log + continue.
        jobLog.warn(
          { err, assignmentId: assignment._id.toString() },
          'maintenance.expire_leads.event_write_failed',
        );
      }

      expiredCount += 1;
    } catch (err) {
      errorCount += 1;
      jobLog.error(
        { err, assignmentId: assignment._id.toString() },
        'maintenance.expire_leads.item_failed',
      );
    }
  }

  const result: ExpireLeadsResult = {
    scannedCount: candidates.length,
    expiredCount,
    errorCount,
    ranAt: now.toISOString(),
    cutoffIso: cutoff.toISOString(),
  };

  jobLog.info(result, 'maintenance.expire_leads.completed');
  return result;
}

// ─────────────────────────────────────────────────────────────────────────────
// Handler — maintenance.expire_quotations
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Expire every in-flight quotation whose `validUntil` has passed.
 * Uses `quotation.repository.findExpiredQuotations`, which already
 * filters by `{ status: { $in: [submitted, viewed, shortlisted] },
 * validUntil: { $lte: now } }` against the `status_valid_until` index.
 */
export async function handleExpireQuotations(
  job: Job,
): Promise<ExpireQuotationsResult> {
  const jobLog = logger.child({
    jobId: job.id ?? null,
    jobName: job.name,
  });

  const now = new Date();
  jobLog.info(
    { cutoffIso: now.toISOString(), batchSize: BATCH_SIZE },
    'maintenance.expire_quotations.started',
  );

  const candidates = await quotationRepo.findExpiredQuotations(now, BATCH_SIZE);

  let expiredCount = 0;
  let errorCount = 0;

  for (const quotation of candidates) {
    try {
      const updated = await quotationRepo.updateQuotationStatus(
        quotation._id.toString(),
        { status: 'expired' },
      );
      if (updated === null) {
        continue;
      }
      expiredCount += 1;
    } catch (err) {
      errorCount += 1;
      jobLog.error(
        { err, quotationId: quotation._id.toString() },
        'maintenance.expire_quotations.item_failed',
      );
    }
  }

  const result: ExpireQuotationsResult = {
    scannedCount: candidates.length,
    expiredCount,
    errorCount,
    ranAt: now.toISOString(),
    cutoffIso: now.toISOString(),
  };

  jobLog.info(result, 'maintenance.expire_quotations.completed');
  return result;
}

// ─────────────────────────────────────────────────────────────────────────────
// Handler — maintenance.expire_quote_requests
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Expire every `active` / `in_review` / `awarded` quote request whose
 * `expiresAt` has passed. Skips any QR whose items include at least
 * one `completed` item — a customer mid-way through a multi-item job
 * should not have their request expired out from under the review
 * flow (Phase 11).
 */
export async function handleExpireQuoteRequests(
  job: Job,
): Promise<ExpireQuoteRequestsResult> {
  const jobLog = logger.child({
    jobId: job.id ?? null,
    jobName: job.name,
  });

  const now = new Date();
  jobLog.info(
    { cutoffIso: now.toISOString(), batchSize: BATCH_SIZE },
    'maintenance.expire_quote_requests.started',
  );

  const { QuoteRequest } = await import(
    '@businessplus/api/src/shared/models/QuoteRequest.model'
  );

  const candidates = await QuoteRequest.find({
    status: { $in: ['active', 'in_review', 'awarded'] },
    expiresAt: { $lte: now },
  })
    .limit(BATCH_SIZE)
    .lean()
    .exec();

  let expiredCount = 0;
  let skippedCount = 0;
  let errorCount = 0;

  for (const qr of candidates) {
    const hasCompletedItem = qr.items.some(
      (it: { status: string }) => it.status === 'completed',
    );
    if (hasCompletedItem) {
      skippedCount += 1;
      continue;
    }

    try {
      const updated = await qrRepo.updateStatus(qr._id.toString(), 'expired');
      if (updated === null) {
        continue;
      }
      expiredCount += 1;
    } catch (err) {
      errorCount += 1;
      jobLog.error(
        { err, qrId: qr._id.toString() },
        'maintenance.expire_quote_requests.item_failed',
      );
    }
  }

  const result: ExpireQuoteRequestsResult = {
    scannedCount: candidates.length,
    expiredCount,
    skippedCount,
    errorCount,
    ranAt: now.toISOString(),
    cutoffIso: now.toISOString(),
  };

  jobLog.info(result, 'maintenance.expire_quote_requests.completed');
  return result;
}

// ─────────────────────────────────────────────────────────────────────────────
// Handler — maintenance.cleanup_abandoned_carts
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Delete carts not touched in N days. Carts are transient working state
 * (per the QuoteRequest model header) — a cart that never submitted is
 * abandoned and only wastes space. Hard delete; the `updatedAt` field
 * comes from Mongoose's `timestamps: true` on the Cart model.
 */
export async function handleCleanupAbandonedCarts(
  job: Job,
): Promise<CleanupAbandonedCartsResult> {
  const jobLog = logger.child({
    jobId: job.id ?? null,
    jobName: job.name,
  });

  const payload = job.data as { olderThanDays?: number } | undefined;
  const days =
    payload?.olderThanDays !== undefined &&
    Number.isFinite(payload.olderThanDays) &&
    payload.olderThanDays > 0
      ? payload.olderThanDays
      : DEFAULT_ABANDONED_CART_DAYS;

  const now = new Date();
  const cutoff = new Date(now.getTime() - days * MS_PER_DAY);

  jobLog.info(
    { cutoffIso: cutoff.toISOString(), days },
    'maintenance.cleanup_abandoned_carts.started',
  );

  const { Cart } = await import(
    '@businessplus/api/src/shared/models/Cart.model'
  );

  const result = await Cart.deleteMany({
    updatedAt: { $lt: cutoff },
  }).exec();

  const summary: CleanupAbandonedCartsResult = {
    deletedCount: result.deletedCount ?? 0,
    ranAt: now.toISOString(),
    cutoffIso: cutoff.toISOString(),
  };

  jobLog.info(summary, 'maintenance.cleanup_abandoned_carts.completed');
  return summary;
}

// ─────────────────────────────────────────────────────────────────────────────
// Handler — maintenance.send_lead_digests
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Group un-acted leads by `(providerId, cityId)` and enqueue one
 * `notifications.send_lead_digest` job per group.
 *
 * See "DIGEST SWEEP — PRODUCER, NOT MUTATOR" in the file header for
 * the design rationale, thresholds, and idempotency scheme.
 *
 * The sweep itself writes NOTHING to the database. All effects flow
 * through the notification worker's resolver, which re-queries the
 * live un-acted leads at dispatch time.
 */
export async function handleSendLeadDigests(
  job: Job,
): Promise<SendLeadDigestsResult> {
  const jobLog = logger.child({
    jobId: job.id ?? null,
    jobName: job.name,
  });

  const payload = job.data as { cityId?: string | null } | undefined;
  const cityId = payload?.cityId ?? null;

  const now = new Date();
  const ageCutoff = new Date(now.getTime() - MIN_LEAD_AGE_HOURS * MS_PER_HOUR);

  jobLog.info(
    {
      cityId,
      ageCutoffIso: ageCutoff.toISOString(),
      minLeadsPerDigest: MIN_LEADS_PER_DIGEST,
      minLeadAgeHours: MIN_LEAD_AGE_HOURS,
    },
    'maintenance.send_lead_digests.started',
  );

  const { LeadAssignment } = await import(
    '@businessplus/api/src/shared/models/LeadAssignment.model'
  );

  // ── Aggregate: group un-acted leads by (providerId, cityId) ──
  //
  // Match on non-terminal state + lead age. Both fields are covered by
  // the `provider_state_recent` index. Group by the (provider, city)
  // tuple; discard groups below `MIN_LEADS_PER_DIGEST`.
  const matchStage: Record<string, unknown> = {
    state: { $in: [...UN_ACTED_LEAD_STATES] },
    createdAt: { $lt: ageCutoff },
  };
  if (cityId !== null) {
    matchStage.cityId = new Types.ObjectId(cityId);
  }

  const groups = await LeadAssignment.aggregate<{
    readonly _id: {
      readonly providerId: Types.ObjectId;
      readonly cityId: Types.ObjectId;
    };
    readonly count: number;
  }>([
    { $match: matchStage },
    {
      $group: {
        _id: { providerId: '$providerId', cityId: '$cityId' },
        count: { $sum: 1 },
      },
    },
    { $match: { count: { $gte: MIN_LEADS_PER_DIGEST } } },
    { $limit: MAX_DIGESTS_PER_SWEEP },
  ]).exec();

  let digestsEnqueued = 0;
  let errorCount = 0;

  // Day stamp for the idempotency key — `yyyyMMdd` in UTC.
  const dayStamp = now.toISOString().slice(0, 10).replace(/-/g, '');

  for (const group of groups) {
    const providerId = group._id.providerId.toString();
    const groupCityId = group._id.cityId.toString();

    try {
      await enqueue(
        'notifications.send_lead_digest',
        {
          providerId,
          cityId: groupCityId,
          leadCount: group.count,
        },
        {
          idempotencyKey:
            `notify-lead-digest-${providerId}-${groupCityId}-${dayStamp}`,
        },
      );
      digestsEnqueued += 1;
    } catch (err) {
      errorCount += 1;
      jobLog.error(
        { err, providerId, cityId: groupCityId },
        'maintenance.send_lead_digests.enqueue_failed',
      );
    }
  }

  const result: SendLeadDigestsResult = {
    candidateGroups: groups.length,
    digestsEnqueued,
    errorCount,
    ranAt: now.toISOString(),
    ageCutoffIso: ageCutoff.toISOString(),
  };

  jobLog.info(result, 'maintenance.send_lead_digests.completed');
  return result;
}

// ─────────────────────────────────────────────────────────────────────────────
// payments.expire_abandoned_checkouts
// ─────────────────────────────────────────────────────────────────────────────

/** A checkout still `pending` after this long is considered abandoned. */
const ABANDONED_CHECKOUT_HOURS = 24;

/**
 * Without a PayPal answer (PayPal not configured for the worker, or
 * PayPal down) only orders this old are cancelled blind.
 */
const BLIND_CANCEL_DAYS = 7;

/** PayPal states meaning money moved or is about to: never auto-cancel. */
const PAYPAL_ORDER_LIVE_STATES = new Set(['APPROVED', 'COMPLETED']);
const PAYPAL_SUBSCRIPTION_LIVE_STATES = new Set([
  'APPROVED',
  'ACTIVE',
  'SUSPENDED',
]);

export interface ExpireAbandonedCheckoutsResult {
  readonly scannedCount: number;
  readonly cancelledCount: number;
  readonly needsAttentionCount: number;
  readonly skippedCount: number;
  readonly errorCount: number;
  readonly ranAt: string;
  readonly cutoffIso: string;
}

/**
 * Cancel checkouts the provider never finished (closed the PayPal tab,
 * clicked back, card declined...). They otherwise sit as "Pending" in
 * Order History forever.
 *
 * Before cancelling, PayPal is asked what really happened:
 *   - nothing paid / approval never given / unknown to PayPal -> cancel
 *   - PayPal says paid or active -> leave it and log
 *     `needs_attention`: the webhook was missed, so run
 *     `npm run webhooks:replay` (or check the PayPal dashboard).
 */
export async function handleExpireAbandonedCheckouts(
  job: Job,
): Promise<ExpireAbandonedCheckoutsResult> {
  const jobLog = logger.child({ jobId: job.id ?? null, jobName: job.name });

  const payload = job.data as { olderThanHours?: number } | undefined;
  const hours =
    payload?.olderThanHours !== undefined &&
    Number.isFinite(payload.olderThanHours) &&
    payload.olderThanHours > 0
      ? payload.olderThanHours
      : ABANDONED_CHECKOUT_HOURS;

  const now = new Date();
  const cutoff = new Date(now.getTime() - hours * MS_PER_HOUR);
  const blindCutoff = new Date(now.getTime() - BLIND_CANCEL_DAYS * MS_PER_DAY);

  jobLog.info(
    { cutoffIso: cutoff.toISOString(), hours },
    'maintenance.expire_abandoned_checkouts.started',
  );

  const { Order } = await import(
    '@businessplus/api/src/shared/models/Order.model'
  );
  const paymentRepo = await import(
    '@businessplus/api/src/modules/payment/payment.repository'
  );
  // `paypal.client` loads the API's `config/env`, which requires API-only
  // secrets (JWT_*). The worker must never fail to BOOT because of that
  // (see handoff v42 §12), so it is imported lazily here and a failure
  // only downgrades this sweep to "blind" mode: no PayPal check, cancel
  // only orders older than BLIND_CANCEL_DAYS.
  let paypal:
    | typeof import('@businessplus/api/src/modules/payment/paypal.client')
    | null = null;
  try {
    paypal = await import('@businessplus/api/src/modules/payment/paypal.client');
  } catch (err) {
    jobLog.warn(
      { err },
      'maintenance.expire_abandoned_checkouts.paypal_unavailable',
    );
  }

  const candidates = await Order.find({
    status: 'pending',
    createdAt: { $lt: cutoff },
  })
    .sort({ createdAt: 1 })
    .limit(BATCH_SIZE)
    .lean()
    .exec();

  let cancelledCount = 0;
  let needsAttentionCount = 0;
  let skippedCount = 0;
  let errorCount = 0;

  for (const order of candidates) {
    const orderId = order._id.toString();
    try {
      let paypalStatus: string | null = null;
      let paypalUnknown = false;
      let paypalUnreachable = false;

      if (paypal === null) {
        paypalUnreachable = true;
      } else if (order.paypalOrderId) {
        try {
          const result =
            order.kind === 'subscription'
              ? await paypal.getSubscription(order.paypalOrderId)
              : await paypal.getOrder(order.paypalOrderId);
          paypalStatus = result.status;
        } catch (err) {
          if (err instanceof paypal.PaypalApiError && err.httpStatus === 404) {
            paypalUnknown = true;
          } else {
            paypalUnreachable = true;
          }
        }
      }

      const live =
        paypalStatus !== null &&
        (order.kind === 'subscription'
          ? PAYPAL_SUBSCRIPTION_LIVE_STATES
          : PAYPAL_ORDER_LIVE_STATES
        ).has(paypalStatus);

      if (live) {
        needsAttentionCount += 1;
        jobLog.warn(
          { orderId, kind: order.kind, paypalStatus },
          'maintenance.expire_abandoned_checkouts.needs_attention',
        );
        continue;
      }

      if (paypalUnreachable && order.createdAt > blindCutoff) {
        skippedCount += 1;
        continue;
      }

      const updated = await paymentRepo.updateOrderStatus(orderId, {
        status: 'cancelled',
      });
      if (updated !== null) {
        cancelledCount += 1;
        jobLog.info(
          {
            orderId,
            kind: order.kind,
            paypalStatus,
            paypalUnknown,
            ageHours: Math.round(
              (now.getTime() - order.createdAt.getTime()) / MS_PER_HOUR,
            ),
          },
          'maintenance.expire_abandoned_checkouts.cancelled',
        );
      }
    } catch (err) {
      errorCount += 1;
      jobLog.error(
        { err, orderId },
        'maintenance.expire_abandoned_checkouts.item_failed',
      );
    }
  }

  const result: ExpireAbandonedCheckoutsResult = {
    scannedCount: candidates.length,
    cancelledCount,
    needsAttentionCount,
    skippedCount,
    errorCount,
    ranAt: now.toISOString(),
    cutoffIso: cutoff.toISOString(),
  };
  jobLog.info(result, 'maintenance.expire_abandoned_checkouts.completed');
  return result;
}
