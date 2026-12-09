/**
 * @businessplus/worker — auto-complete sweep job
 *
 * The Phase 11 "Option C" fallback half: a scheduled sweep that flips
 * awarded-but-forgotten items into `completed` after a grace window
 * (`AUTO_COMPLETE_DAYS`), so the review flow is never blocked by a
 * customer who simply forgot to tap "mark complete".
 *
 * The customer-facing half of Option C lives in
 * `apps/api/src/modules/quote-request/quote-request.service.ts`
 * (`markItemComplete`). Both paths write through the SAME repository
 * primitive (`qrRepo.markItemComplete`) with different
 * `completionSource` values ('customer' vs 'auto'), so the audit
 * trail records who/what closed the job.
 *
 * ═════════════════════════════════════════════════════════════════════
 * THE SWEEP QUERY — THREE GUARDS, ALL IN THE FILTER
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `items.$elemMatch = { status: 'awarded',
 *                         awardedAt: { $ne: null, $lte: cutoff },
 *                         disputedAt: null }`
 *
 *   - `status: 'awarded'` — the only legal input state. An item
 *     already `'completed'` (customer-marked) or `'cancelled'` is
 *     excluded. Reaching a still-`'pending'` item is impossible
 *     because it never had an `awardedAt`, but including the guard
 *     costs nothing.
 *
 *   - `awardedAt: { $ne: null, $lte: cutoff }` — the `$ne: null` is
 *     defensive: any item created before File 8.1's `awardItem` patch
 *     has `awardedAt: null`, and MongoDB's range comparisons on null
 *     are surprising. Skipping them is correct — a null-anchored item
 *     has no valid start time to sweep against, and completing it
 *     would falsify the audit trail. A Phase 12 reconciliation (or a
 *     one-off backfill) can seed those items if the gap ever matters.
 *
 *   - `disputedAt: null` — the Phase 13 dispute guard. A disputed item
 *     is frozen in place; only an admin resolution moves it. This is
 *     exactly the "automated action must not step on an open dispute"
 *     principle the repository's file header describes.
 *
 * ═════════════════════════════════════════════════════════════════════
 * BATCHING
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `BATCH_SIZE = 100` candidates per sweep. A backlog of thousands
 *   drains over successive hourly runs rather than blowing worker
 *   memory or a BullMQ job timeout. If throughput ever becomes a
 *   concern, either lower the cron interval or raise the batch — the
 *   per-item cost is one atomic `findOneAndUpdate` on an indexed
 *   subdocument path.
 *
 * ═════════════════════════════════════════════════════════════════════
 * IDEMPOTENCY + SELF-HEALING
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Every step is idempotent:
 *
 *     - `markItemComplete` uses a filter requiring
 *       `'items.$.status': 'awarded'`. A second call on an
 *       already-completed item matches zero documents and returns
 *       null — counted as a `noop`, not an error.
 *
 *     - `markRequestCompletedIfAllTerminal` uses a filter requiring
 *       "no item is still in flight". A second call on an already-
 *       completed request matches zero and returns null. When it
 *       DOES match, it sets `status: 'completed'` and `completedAt`
 *       atomically.
 *
 *   The rollup is attempted whenever a QR had at least one ELIGIBLE
 *   item in this scan — even if `markItemComplete` returned null
 *   (raced out by a concurrent sweep / customer action). Rationale:
 *   if a previous sweep completed an item but crashed between the
 *   item write and the rollup, the next sweep self-heals the request
 *   status. Cheap, and prevents the "request stays `awarded` forever
 *   because every item is complete but no rollup ran" failure mode.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ERROR POSTURE — CONTINUE, DON'T ABORT
 * ═════════════════════════════════════════════════════════════════════
 *
 *   A single DB error on one item does NOT abort the sweep. The
 *   error is logged with full context (`qrId`, `itemId`) and counted
 *   in `errorCount`; the loop continues with the next item. Same
 *   posture as `matching.job.ts` — a transient blip on one row must
 *   not leave a hundred other completed items stalled.
 *
 *   The returned summary distinguishes three signals:
 *
 *     - `itemsCompleted`   — the sweep did work.
 *     - `noopCount`        — items were eligible at query time but
 *                            were transitioned by someone else
 *                            between the read and the write. Not an
 *                            error; a benign race.
 *     - `errorCount`       — a genuine failure. A persistently high
 *                            value across sweeps is the signal to
 *                            investigate.
 *
 *   If the sweep throws entirely (candidate query fails — the DB is
 *   unreachable), the exception propagates to BullMQ, which retries
 *   per the job's policy. That's the correct posture: no work was
 *   done, so retry is safe and desirable.
 *
 * ═════════════════════════════════════════════════════════════════════
 * CROSS-WORKSPACE IMPORT — SAME PHASE 8.5 DEFERRAL AS matching.job.ts
 * ═════════════════════════════════════════════════════════════════════
 *
 *   This file deep-imports from `@businessplus/api/src/...`:
 *
 *     - `QuoteRequest` (model) for the candidate query.
 *     - `quote-request.repository` for the atomic writes.
 *
 *   The `matching.job.ts` file already established this pattern and
 *   documents the trade-off in its own header. Same reasoning applies
 *   here: the transitive imports are narrow (mongoose, shared-types,
 *   shared-config, sibling model files), no HTTP layer is pulled in,
 *   and the API's `package.json` has no `exports` field so subpath
 *   resolution works. The Phase 8.5 refactor (extract to
 *   `packages/shared-matching/`) absorbs this file as-is.
 */

import type { Job } from 'bullmq';

import { QuoteRequest } from '@businessplus/api/src/shared/models/QuoteRequest.model';
import * as qrRepo from '@businessplus/api/src/modules/quote-request/quote-request.repository';
import * as providerRepo from '@businessplus/api/src/modules/provider/provider.repository';

import { logger } from '../lib/logger';

import type { QuoteRequestSchema } from '@businessplus/api/src/shared/models/QuoteRequest.model';

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The grace period between an item being awarded and the sweep
 * completing it on the customer's behalf. Anchored to `awardedAt`.
 *
 * Phase 11 module constant. Move to `PlatformConfig.autoCompleteDays`
 * when admin-tunable scheduling lands (Phase 13), same posture as the
 * Phase 10 payment constants.
 */
const AUTO_COMPLETE_DAYS = 7;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Upper bound on candidates per sweep. See "BATCHING" in the file
 * header.
 */
const BATCH_SIZE = 100;

// ─────────────────────────────────────────────────────────────────────────────
// Result type
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Summary returned by the sweep. Stored by BullMQ on the completed
 * job (retrievable via `queue.getJob(id).returnvalue`) for admin
 * inspection and for post-hoc debugging without re-reading the DB.
 *
 * `ranAt` and `cutoffIso` are both stamped so an operator can audit
 * "which cutoff produced this run?" without inferring it from the
 * timestamp (a future change to `AUTO_COMPLETE_DAYS` would make the
 * inference unreliable retroactively).
 */
export interface AutoCompleteSweepResult {
  readonly scannedRequestCount: number;
  readonly itemsCompleted: number;
  readonly requestsCompleted: number;
  readonly noopCount: number;
  readonly errorCount: number;
  readonly ranAt: string;
  readonly cutoffIso: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Handler
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Handle one `maintenance.auto_complete_sweep` job.
 *
 * Scheduled by `apps/worker/src/index.ts` at boot (a repeatable job
 * registered on the `maintenance` queue). No payload is expected —
 * `job.data` is `{}` and the sweep's parameters are the module
 * constants above.
 */
export async function handleAutoCompleteSweep(
  job: Job,
): Promise<AutoCompleteSweepResult> {
  const jobLog = logger.child({
    jobId: job.id ?? null,
    jobName: job.name,
  });

  const now = new Date();
  const cutoff = new Date(now.getTime() - AUTO_COMPLETE_DAYS * MS_PER_DAY);

  jobLog.info(
    {
      cutoffIso: cutoff.toISOString(),
      autoCompleteDays: AUTO_COMPLETE_DAYS,
      batchSize: BATCH_SIZE,
    },
    'auto_complete.sweep.started',
  );

  // ── Candidate query. See "THE SWEEP QUERY" in the file header. ──
  //
  // The `$elemMatch` guarantees at least one item on the QR is
  // eligible. We iterate ALL items on each candidate below (not just
  // the matching one), because a single QR may hold several items
  // that are each independently eligible.
  const candidates = await QuoteRequest.find({
    items: {
      $elemMatch: {
        status: 'awarded',
        awardedAt: { $ne: null, $lte: cutoff },
        disputedAt: null,
      },
    },
  })
    .limit(BATCH_SIZE)
    .lean<QuoteRequestSchema[]>()
    .exec();

  let itemsCompleted = 0;
  let requestsCompleted = 0;
  let noopCount = 0;
  let errorCount = 0;

  for (const qr of candidates) {
    const qrId = qr._id.toString();

    // Track whether ANY item on this QR was eligible in this scan,
    // even if every `markItemComplete` returns null (race). The
    // rollup below runs whenever `hadEligible` is true so a
    // previously-crashed sweep self-heals.
    let hadEligible = false;

    for (const item of qr.items) {
      // Re-verify eligibility (see file header "RE-VERIFICATION").
      if (
        item.status !== 'awarded' ||
        item.awardedAt === null ||
        item.awardedAt.getTime() > cutoff.getTime() ||
        item.disputedAt !== null
      ) {
        continue;
      }

      hadEligible = true;

      try {
        const updated = await qrRepo.markItemComplete(qrId, item.id, 'auto');
        if (updated === null) {
          // Raced out — a concurrent customer-marked-complete or a
          // sibling sweep claimed it. Benign.
          noopCount += 1;
        } else {
          itemsCompleted += 1;
          // Credit the winning provider once per real transition.
          if (item.awardedProviderId) {
            try {
              await providerRepo.incrementCompletedJobsByUserId(
                String(item.awardedProviderId),
              );
            } catch (err) {
              jobLog.warn(
                { err, qrId, itemId: item.id },
                'auto_complete.sweep.completed_jobs_increment_failed',
              );
            }
          }
        }
      } catch (err) {
        errorCount += 1;
        jobLog.error(
          { err, qrId, itemId: item.id },
          'auto_complete.sweep.item_failed',
        );
      }
    }

    if (!hadEligible) {
      continue;
    }

    // ── Request-level rollup. See "IDEMPOTENCY + SELF-HEALING". ──
    try {
      const afterRollup = await qrRepo.markRequestCompletedIfAllTerminal(qrId);
      if (afterRollup !== null && afterRollup.status === 'completed') {
        requestsCompleted += 1;
      }
    } catch (err) {
      errorCount += 1;
      jobLog.error({ err, qrId }, 'auto_complete.sweep.rollup_failed');
    }
  }

  const result: AutoCompleteSweepResult = {
    scannedRequestCount: candidates.length,
    itemsCompleted,
    requestsCompleted,
    noopCount,
    errorCount,
    ranAt: now.toISOString(),
    cutoffIso: cutoff.toISOString(),
  };

  jobLog.info(result, 'auto_complete.sweep.completed');

  return result;
}