/**
 * @businessplus/worker — matching job handlers
 *
 * Consumes jobs from the `matching` queue and dispatches them to the
 * appropriate handler. Two jobs are currently supported:
 *
 *   matching.distribute_lead     — the initial 3-Match run for a
 *                                  freshly submitted quote request
 *   matching.rerun_for_item      — an admin-triggered rerun for a
 *                                  single (QR, item) pair
 *
 * CALLED BY
 *
 *   `apps/worker/src/index.ts` registers `matchingProcessor` on the
 *   BullMQ `Worker` instance for the `matching` queue. The processor
 *   dispatches on `job.name` to the handlers exported here.
 *
 * CROSS-WORKSPACE IMPORT — DELIBERATE POC COMPROMISE
 *
 *   This file imports from `@businessplus/api/src/...` (the matching
 *   service and two models) rather than from a shared package. That
 *   creates a worker → API dependency, which is architecturally
 *   backwards — workers should depend on shared code, not on HTTP
 *   services. The correct fix is to extract `matching.service.ts`,
 *   `matching.repository.ts`, and the model files into a new
 *   `packages/shared-matching/` workspace, and have both the API and
 *   the worker import from there.
 *
 *   That refactor is scheduled for Phase 8.5. Doing it now would derail
 *   the current phase. For the POC the deep import is acceptable
 *   because:
 *
 *     1. The API's `package.json` has no `exports` field, so Node's
 *        legacy subpath resolution lets us reach any file inside
 *        `apps/api/src/`.
 *
 *     2. The transitive imports of the service and the model files
 *        are narrow — mongoose, shared-types, shared-config, and
 *        sibling model files. No Express, no bcrypt, no Google auth.
 *
 *     3. Nothing in the imported files has an import-time side effect
 *        that would start a server or open a listener.
 *
 *   Flagged in `handoff_v9.md` as the primary Phase 8.5 refactor.
 *
 * KM → METERS CONVERSION
 *
 *   `City.serviceRadiusKm` is stored in kilometers. `matching.service.
 *   ts` expects `cityRadiusMeters` in meters because every distance
 *   in that layer is in meters. Each handler owns the conversion at
 *   its own boundary — the two layers stay internally consistent, and
 *   only the handlers need to know the wire is km.
 *
 * ERROR PHILOSOPHY — THROW vs RETURN
 *
 *   TRANSIENT (DB timeout, connection blip) → throw. BullMQ catches,
 *   marks failed, retries per the producer's `attempts: 3` /
 *   exponential backoff.
 *
 *   PERMANENT (invalid ObjectId, missing target) → return a stub. A
 *   retry will fail identically every time and clog the failed-jobs
 *   queue with noise.
 *
 *   AMBIGUOUS (QR exists but its city does not) → throw. A missing
 *   city for a persisted QR is a data-integrity problem that ops
 *   should investigate, not a race to retry around.
 *
 * LOGGING — CHILD LOGGER PER JOB
 *
 *   Every log line carries `jobId`, `quoteRequestId`, and (for rerun)
 *   `itemId` via `logger.child(...)`. That child is passed to the
 *   matching service as `MatchingDeps.logger`, so the entire matching
 *   run is filterable by job in the log aggregator.
 *
 * ESM import note:
 *   `Types` is imported as a value because this file calls
 *   `Types.ObjectId.isValid` at runtime. See Lesson #16.
 */

import { Types } from 'mongoose';

import type { Job } from 'bullmq';

import { DEFAULT_MATCHING_WEIGHTS } from '@businessplus/shared-config';

import type {
  DistributeLeadJob,
  RerunMatchingJob,
} from '@businessplus/shared-types';

import {
  runMatchingForQuoteRequest,
  runMatchingForItem,
  type ItemMatchResult,
  type MatchingDeps,
  type RunMatchingResult,
} from '@businessplus/api/src/modules/matching/matching.service';
import { QuoteRequest } from '@businessplus/api/src/shared/models/QuoteRequest.model';
import { City } from '@businessplus/api/src/shared/models/City.model';

import { logger } from '../lib/logger';

import type {
  QuoteRequestItemSubdoc,
  QuoteRequestSchema,
} from '@businessplus/api/src/shared/models/QuoteRequest.model';

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Kilometers-to-meters. Named so the conversion at each handler's
 * boundary is self-documenting rather than a bare `* 1000`.
 */
const METERS_PER_KM = 1000;

// ─────────────────────────────────────────────────────────────────────────────
// Lean shapes
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Projection for the initial-distribute handler. Only `cityId` and
 * `refNumber` are needed — the matching service re-loads the full QR
 * itself.
 */
interface LeanQuoteRequestForDistribute {
  readonly cityId: Types.ObjectId;
  readonly refNumber: string;
}

/**
 * City projection shared by both handlers. Only the fields the
 * handlers need to compute `cityRadiusMeters` and log context.
 */
interface LeanCityForJob {
  readonly name: string;
  readonly serviceRadiusKm: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Handler: matching.distribute_lead
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Handle one `matching.distribute_lead` job.
 *
 * Loads the quote request and its city, then delegates to
 * `runMatchingForQuoteRequest`. Returns the matching summary so BullMQ
 * stores it with the completed job (useful for the admin inspector
 * and for post-hoc debugging via `queue.getJob(id).returnvalue`).
 */
export async function handleDistributeLead(
  job: Job<DistributeLeadJob>,
): Promise<RunMatchingResult> {
  const { quoteRequestId } = job.data;
  const jobLog = logger.child({
    jobId: job.id ?? null,
    quoteRequestId,
  });

  jobLog.info({ itemCount: job.data.itemIds.length }, 'matching.job.started');

  // ── Permanent-failure guard: malformed ObjectId ──
  if (!Types.ObjectId.isValid(quoteRequestId)) {
    jobLog.warn({}, 'matching.job.invalid_quote_request_id');
    return emptyDistributeResult(quoteRequestId);
  }

  // ── Load the quote request ──
  const quoteRequest = await QuoteRequest.findById(quoteRequestId)
    .select('cityId refNumber')
    .lean<LeanQuoteRequestForDistribute>()
    .exec();

  // ── Permanent-failure guard: quote request missing ──
  if (quoteRequest === null) {
    jobLog.warn({}, 'matching.job.quote_request_not_found');
    return emptyDistributeResult(quoteRequestId);
  }

  // ── Load the city for its radius ──
  const city = await City.findById(quoteRequest.cityId)
    .select('name serviceRadiusKm')
    .lean<LeanCityForJob>()
    .exec();

  // ── Ambiguous-failure case: treat as permanent ──
  //
  // A persisted QR referencing a missing city is a data integrity
  // problem, not a race. Throwing surfaces it in the failed-jobs list
  // where ops can investigate.
  if (city === null) {
    throw new Error(
      `matching.job: city ${String(quoteRequest.cityId)} referenced by ` +
        `quote request ${quoteRequestId} (${quoteRequest.refNumber}) does not exist`,
    );
  }

  const cityRadiusMeters = city.serviceRadiusKm * METERS_PER_KM;

  // ── Assemble dependencies ──
  const deps: MatchingDeps = {
    logger: jobLog,
    weights: DEFAULT_MATCHING_WEIGHTS,
    now: () => new Date(),
  };

  // ── Run matching ──
  const result = await runMatchingForQuoteRequest(
    { quoteRequestId, cityRadiusMeters },
    deps,
  );

  // ── Summary log ──
  jobLog.info(
    {
      refNumber: quoteRequest.refNumber,
      cityName: city.name,
      cityRadiusMeters,
      itemCount: result.itemResults.length,
      totalAssigned: result.itemResults.reduce(
        (n, r) => n + r.assignedCount,
        0,
      ),
      shortfallCount: result.itemResults.filter((r) => r.shortfall).length,
    },
    'matching.job.completed',
  );

  return result;
}

// ─────────────────────────────────────────────────────────────────────────────
// Handler: matching.rerun_for_item
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Handle one `matching.rerun_for_item` job.
 *
 * Loads the quote request and its city, locates the target item on the
 * QR, and calls `runMatchingForItem` for that single item. This is the
 * admin-triggered path that recovers from a failed enqueue or forces a
 * re-run after the supply side changes.
 *
 * Idempotency: `runMatchingForItem` excludes providers who already
 * hold a non-terminal assignment on the item. A rerun on an item that
 * already has 3 assignments will find nobody new and insert zero rows.
 * The worker treats that as a successful no-op (result with
 * `assignedCount: 0`), NOT an error.
 *
 * RETURN CONTRACT: `ItemMatchResult | null`.
 *   - Non-null → the run happened (possibly with 0 assignments).
 *   - null     → permanent failure (invalid ID, QR missing, item
 *                missing). BullMQ records the job as completed with
 *                a null return value; the failure is logged but not
 *                retried.
 */
export async function handleRerunForItem(
  job: Job<RerunMatchingJob>,
): Promise<ItemMatchResult | null> {
  const { quoteRequestId, itemId } = job.data;
  const jobLog = logger.child({
    jobId: job.id ?? null,
    quoteRequestId,
    itemId,
  });

  jobLog.info({}, 'matching.rerun.started');

  // ── Permanent-failure guard: malformed ObjectId ──
  if (!Types.ObjectId.isValid(quoteRequestId)) {
    jobLog.warn({}, 'matching.rerun.invalid_quote_request_id');
    return null;
  }

  // ── Load the full QR ──
  //
  // Unlike the distribute handler, this one needs the full document
  // because `runMatchingForItem` requires the `items` array and the
  // `address.geoPoint` — it does its own `findCandidates` with the
  // job's geo origin.
  const quoteRequest = await QuoteRequest.findById(quoteRequestId)
    .lean<QuoteRequestSchema>()
    .exec();

  if (quoteRequest === null) {
    jobLog.warn({}, 'matching.rerun.quote_request_not_found');
    return null;
  }

  // ── Locate the target item ──
  //
  // Permanent-failure guard: the QR exists but has no item with the
  // given id. Almost always a stale copy in the admin's UI after the
  // QR was re-fetched. Retrying would fail identically.
  const item: QuoteRequestItemSubdoc | undefined = quoteRequest.items.find(
    (i) => i.id === itemId,
  );
  if (!item) {
    jobLog.warn(
      { refNumber: quoteRequest.refNumber },
      'matching.rerun.item_not_found',
    );
    return null;
  }

  // ── Load the city for its radius ──
  const city = await City.findById(quoteRequest.cityId)
    .select('name serviceRadiusKm')
    .lean<LeanCityForJob>()
    .exec();

  if (city === null) {
    throw new Error(
      `matching.rerun: city ${String(quoteRequest.cityId)} referenced by ` +
        `quote request ${quoteRequestId} (${quoteRequest.refNumber}) does not exist`,
    );
  }

  const cityRadiusMeters = city.serviceRadiusKm * METERS_PER_KM;

  // ── Assemble dependencies ──
  const deps: MatchingDeps = {
    logger: jobLog,
    weights: DEFAULT_MATCHING_WEIGHTS,
    now: () => new Date(),
  };

  // ── Run matching for the single item ──
  const result = await runMatchingForItem(
    quoteRequest,
    item,
    cityRadiusMeters,
    deps,
  );

  // ── Summary log ──
  jobLog.info(
    {
      refNumber: quoteRequest.refNumber,
      cityName: city.name,
      cityRadiusMeters,
      itemId: item.id,
      serviceName: item.service.serviceName,
      candidateCount: result.candidateCount,
      assignedCount: result.assignedCount,
      shortfall: result.shortfall,
      durationMs: result.durationMs,
    },
    'matching.rerun.completed',
  );

  return result;
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Build the stub result returned by `handleDistributeLead` for
 * permanent-failure cases.
 *
 * `ranAt` is stamped with `new Date()` even though nothing ran — the
 * field is part of `RunMatchingResult` and downstream consumers should
 * not have to special-case its presence. The empty `itemResults`
 * array is the signal that no work was done.
 */
function emptyDistributeResult(quoteRequestId: string): RunMatchingResult {
  return {
    quoteRequestId,
    ranAt: new Date(),
    itemResults: [],
  };
}