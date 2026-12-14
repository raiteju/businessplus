/**
 * @businessplus/worker — process entry point
 *
 * Boots the worker: validates env, opens Mongo + Redis, constructs a
 * BullMQ `Worker` for each queue, registers scheduled/repeatable jobs,
 * and installs graceful-shutdown handlers. This is the only file the
 * `start` / `dev` scripts invoke.
 *
 * STARTUP ORDER (MATTERS — DO NOT REORDER)
 *
 *   1. env validation          — config/env.ts runs at import time.
 *   2. logger                  — constructed at import time.
 *   3. connectDatabase()       — MUST complete before any Worker.
 *   4. getRedisConnection()    — synchronous handle; ioredis connects
 *                                in background.
 *   5. new Worker(...)         — one per queue.
 *      new Queue(...)          — one producer for `maintenance`
 *                                (schedules are registered below).
 *   6. schedule registration   — cron + one-shot entries.
 *   7. signal + exception
 *      handlers                — registered LAST.
 *
 * SHUTDOWN ORDER (REVERSE OF STARTUP — DO NOT REORDER)
 *
 *   1. Worker.close()          — stop fetching; wait for in-flight
 *                                jobs to finish (25s timeout).
 *   2. Queue.close()           — flush producer-side bookkeeping.
 *   3. closeRedis()
 *   4. disconnectDatabase()
 *   5. process.exit(exitCode)
 *
 * ═════════════════════════════════════════════════════════════════════
 * QUEUES REGISTERED (Phase 12)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   CONSUMED (Worker only):
 *
 *     matching        — matching.distribute_lead, matching.rerun_for_item
 *                       (produced by the API from quote-request.service
 *                        and admin/matching.admin.service)
 *
 *     notifications   — all thirteen notifications.* jobs
 *                       (produced by the API from the domain services
 *                        via shared/queue/bullmq-producer.ts)
 *
 *     maintenance     — six sweep jobs. Producer + consumer both live
 *                       on the worker side because the schedules are
 *                       registered here at boot.
 *
 *   PRODUCED (Queue only):
 *
 *     maintenance     — the schedule entries below.
 *
 * ═════════════════════════════════════════════════════════════════════
 * SCHEDULED JOBS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   maintenance.auto_complete_sweep
 *     — hourly cron + one-shot boot sweep.
 *     — boot sweep rationale: on fresh deploy after downtime, this
 *       sweep has the largest backlog and its effect is user-visible
 *       (reviews become available).
 *
 *   maintenance.expire_leads           — hourly.
 *   maintenance.expire_quotations      — hourly.
 *   maintenance.expire_quote_requests  — hourly.
 *   maintenance.cleanup_abandoned_carts — daily at 03:00 UTC.
 *   maintenance.send_lead_digests      — daily at 09:00 UTC + boot sweep.
 *     — 09:00 UTC chosen for the provider's morning in the median
 *       launch city. The day-stamped idempotency key (see
 *       `handleSendLeadDigests`) means a provider receives at most
 *       one digest per (city, UTC-day), so the exact hour is a
 *       convenience, not a correctness constraint.
 *     — boot sweep rationale: same as auto-complete — fresh deploy
 *       after extended downtime ships the day's digest promptly
 *       rather than waiting up to 15 hours for the next cron tick.
 *
 *   All schedule entries use fixed scheduler ids, so re-registering on
 *   every boot UPDATES rather than duplicates. See lesson #106.
 *
 * ═════════════════════════════════════════════════════════════════════
 * BULLMQ VERSION ASSUMPTION — 5.16+
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Repeatable schedules use `queue.upsertJobScheduler(...)`, not the
 *   removed `JobsOptions.repeat` field. See lesson #105. The
 *   one-shot boot sweeps use
 *   `queue.add(..., { jobId: ..., removeOnComplete: true })`.
 *
 * EXTENSIBILITY
 *
 *   This file registers three Workers (matching, notifications,
 *   maintenance). Future phases add Workers for `ocr`, `payments`
 *   dispatch, `ratings`. Each is a `new Worker(queueName, processor,
 *   opts)` plus a `worker.close()` via the `workers` array. Adding a
 *   queue = one array-push (Worker) + optionally one array-push
 *   (Queue producer) if the worker itself produces scheduled jobs.
 */

import { Queue, Worker, type Job } from 'bullmq';

import type {
  DistributeLeadJob,
  RerunMatchingJob,
} from '@businessplus/shared-types';

import { env } from './config/env';
import { connectDatabase, disconnectDatabase } from './config/database';
import { closeRedis, getRedisConnection } from './config/redis';

import { handleAutoCompleteSweep } from './jobs/auto-complete.job';
import {
  handleDistributeLead,
  handleRerunForItem,
} from './jobs/matching.job';
import { handleSendNotification } from './jobs/notification.job';
import {
  handleCleanupAbandonedCarts,
  handleExpireAbandonedCheckouts,
  handleExpireLeads,
  handleExpireQuotations,
  handleExpireQuoteRequests,
  handleSendLeadDigests,
} from './jobs/maintenance.job';

import { logger } from './lib/logger';

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Upper bound on graceful shutdown. Chosen to sit under Railway's
 * ~30s SIGTERM→SIGKILL grace window (Render's default is similar).
 */
const SHUTDOWN_TIMEOUT_MS = 25_000;

// ── Schedule crons ──

const AUTO_COMPLETE_CRON = '0 * * * *';       // hourly
const EXPIRE_LEADS_CRON = '0 * * * *';        // hourly
const EXPIRE_QUOTATIONS_CRON = '0 * * * *';   // hourly
const EXPIRE_QR_CRON = '0 * * * *';           // hourly
const CLEANUP_CARTS_CRON = '0 3 * * *';       // daily at 03:00 UTC
const LEAD_DIGEST_CRON = '0 9 * * *';
const EXPIRE_CHECKOUTS_CRON = '30 * * * *'; // hourly at :30         // daily at 09:00 UTC

// ── Schedule scheduler-ids (dedup keys) ──

const AUTO_COMPLETE_CRON_JOB_ID = 'auto-complete-sweep-cron';
const AUTO_COMPLETE_BOOT_JOB_ID = 'auto-complete-sweep-boot';
const EXPIRE_LEADS_CRON_JOB_ID = 'expire-leads-cron';
const EXPIRE_QUOTATIONS_CRON_JOB_ID = 'expire-quotations-cron';
const EXPIRE_QR_CRON_JOB_ID = 'expire-quote-requests-cron';
const CLEANUP_CARTS_CRON_JOB_ID = 'cleanup-abandoned-carts-cron';
const LEAD_DIGEST_CRON_JOB_ID = 'lead-digest-cron';
const LEAD_DIGEST_BOOT_JOB_ID = 'lead-digest-boot';
const EXPIRE_CHECKOUTS_CRON_JOB_ID = 'expire-abandoned-checkouts-cron';

// ─────────────────────────────────────────────────────────────────────────────
// Processors
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Processor for the `matching` queue. See Phase 7 header for the
 * dispatch rationale.
 */
async function matchingProcessor(job: Job): Promise<unknown> {
  switch (job.name) {
    case 'matching.distribute_lead': {
      return handleDistributeLead(job as Job<DistributeLeadJob>);
    }
    case 'matching.rerun_for_item': {
      return handleRerunForItem(job as Job<RerunMatchingJob>);
    }
    default: {
      throw new Error(
        `worker: matching queue received unknown job name '${job.name}'. ` +
          `This indicates a producer bug — check the enqueue call site.`,
      );
    }
  }
}

/**
 * Processor for the `notifications` queue. Every `notifications.*` job
 * name is dispatched to `handleSendNotification`, which delegates to
 * the API's notification service. Unknown names throw.
 *
 * The prefix check (`startsWith('notifications.')`) is deliberate: the
 * notification set grows frequently (13 names today, more later) and a
 * per-name switch would need updating on every addition. The service's
 * own `sendNotification` switch already validates the name — an
 * unknown name that slipped past the prefix check fails there with a
 * clear message.
 */
async function notificationProcessor(job: Job): Promise<unknown> {
  if (job.name.startsWith('notifications.')) {
    return handleSendNotification(job);
  }
  throw new Error(
    `worker: notifications queue received unknown job name '${job.name}'. ` +
      `This indicates a producer bug — check the enqueue call site.`,
  );
}

/**
 * Processor for the `maintenance` queue. Six sweep names, all
 * dispatched to the corresponding handler in `maintenance.job.ts` or
 * `auto-complete.job.ts`.
 */
async function maintenanceProcessor(job: Job): Promise<unknown> {
  switch (job.name) {
    case 'maintenance.auto_complete_sweep': {
      return handleAutoCompleteSweep(job);
    }
    case 'maintenance.expire_leads': {
      return handleExpireLeads(job);
    }
    case 'maintenance.expire_quotations': {
      return handleExpireQuotations(job);
    }
    case 'maintenance.expire_quote_requests': {
      return handleExpireQuoteRequests(job);
    }
    case 'maintenance.cleanup_abandoned_carts': {
      return handleCleanupAbandonedCarts(job);
    }
    case 'maintenance.send_lead_digests': {
      return handleSendLeadDigests(job);
    }
    // Payments housekeeping runs on the maintenance queue: there is no
    // dedicated payments worker, and it is a periodic sweep like the rest.
    case 'payments.expire_abandoned_checkouts': {
      return handleExpireAbandonedCheckouts(job);
    }
    default: {
      throw new Error(
        `worker: maintenance queue received unknown job name '${job.name}'. ` +
          `This indicates a producer bug — check the enqueue call site.`,
      );
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Shutdown state
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Guard against double-shutdown. SIGTERM followed quickly by SIGINT
 * (or two SIGTERMs) would otherwise run the shutdown sequence twice,
 * racing on Redis and Mongo closure. The first caller wins; subsequent
 * calls are no-ops.
 */
let shuttingDown = false;

// ─────────────────────────────────────────────────────────────────────────────
// Shutdown
// ─────────────────────────────────────────────────────────────────────────────

async function shutdown(
  reason: string,
  workers: readonly Worker[],
  queues: readonly Queue[],
  exitCode: number,
): Promise<void> {
  if (shuttingDown) {
    logger.warn({ reason }, 'worker.shutdown.duplicate_ignored');
    return;
  }
  shuttingDown = true;

  logger.info(
    { reason, workerCount: workers.length, queueCount: queues.length },
    'worker.shutdown.begin',
  );

  // ── Step 1: close Workers, racing against a hard timeout ──
  const timeout = new Promise<'timeout'>((resolve) => {
    setTimeout(() => resolve('timeout'), SHUTDOWN_TIMEOUT_MS).unref();
  });

  try {
    const closeAll = Promise.all(workers.map((w) => w.close()));
    const winner = await Promise.race([closeAll, timeout]);
    if (winner === 'timeout') {
      logger.warn(
        { timeoutMs: SHUTDOWN_TIMEOUT_MS },
        'worker.shutdown.worker_close_timeout',
      );
    } else {
      logger.info({}, 'worker.shutdown.workers_closed');
    }
  } catch (err) {
    logger.error({ err }, 'worker.shutdown.worker_close_failed');
  }

  // ── Step 2: close Queues (producers) ──
  try {
    await Promise.all(queues.map((q) => q.close()));
    logger.info({}, 'worker.shutdown.queues_closed');
  } catch (err) {
    logger.error({ err }, 'worker.shutdown.queue_close_failed');
  }

  // ── Step 3: close Redis ──
  try {
    await closeRedis();
  } catch (err) {
    logger.error({ err }, 'worker.shutdown.redis_close_failed');
  }

  // ── Step 4: close Mongo ──
  try {
    await disconnectDatabase();
  } catch (err) {
    logger.error({ err }, 'worker.shutdown.mongo_close_failed');
  }

  logger.info({ reason, exitCode }, 'worker.shutdown.complete');
  process.exit(exitCode);
}

// ─────────────────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  logger.info(
    {
      nodeEnv: env.NODE_ENV,
      logLevel: env.LOG_LEVEL,
      concurrency: env.WORKER_CONCURRENCY,
      verboseJobLogs: env.WORKER_VERBOSE_JOB_LOGS,
    },
    'worker.startup.begin',
  );

  // ── Mongo first ──
  await connectDatabase();

  // ── Redis handle ──
  const redis = getRedisConnection();

  const workers: Worker[] = [];
  const queues: Queue[] = [];

  // ═════════════════════════════════════════════════════════════════
  // Worker: matching (consumer only — API produces)
  // ═════════════════════════════════════════════════════════════════

  const matchingWorker = new Worker('matching', matchingProcessor, {
    connection: redis,
    concurrency: env.WORKER_CONCURRENCY,
  });
  workers.push(matchingWorker);

  matchingWorker.on('error', (err) => {
    logger.error({ err, queue: 'matching' }, 'worker.queue.error');
  });
  matchingWorker.on('failed', (job, err) => {
    logger.error(
      {
        err,
        queue: 'matching',
        jobId: job?.id ?? null,
        jobName: job?.name ?? null,
        attemptsMade: job?.attemptsMade ?? null,
      },
      'worker.job.failed',
    );
  });
  if (env.WORKER_VERBOSE_JOB_LOGS) {
    matchingWorker.on('active', (job) => {
      logger.info(
        { queue: 'matching', jobId: job.id, jobName: job.name },
        'worker.job.active',
      );
    });
    matchingWorker.on('completed', (job) => {
      logger.info(
        { queue: 'matching', jobId: job.id, jobName: job.name },
        'worker.job.completed',
      );
    });
    matchingWorker.on('stalled', (jobId) => {
      logger.warn({ queue: 'matching', jobId }, 'worker.job.stalled');
    });
  }

  // ═════════════════════════════════════════════════════════════════
  // Worker: notifications (consumer only — API produces)
  // ═════════════════════════════════════════════════════════════════

  const notificationWorker = new Worker(
    'notifications',
    notificationProcessor,
    {
      connection: redis,
      concurrency: env.WORKER_CONCURRENCY,
    },
  );
  workers.push(notificationWorker);

  notificationWorker.on('error', (err) => {
    logger.error({ err, queue: 'notifications' }, 'worker.queue.error');
  });
  notificationWorker.on('failed', (job, err) => {
    logger.error(
      {
        err,
        queue: 'notifications',
        jobId: job?.id ?? null,
        jobName: job?.name ?? null,
        attemptsMade: job?.attemptsMade ?? null,
      },
      'worker.job.failed',
    );
  });
  if (env.WORKER_VERBOSE_JOB_LOGS) {
    notificationWorker.on('active', (job) => {
      logger.info(
        { queue: 'notifications', jobId: job.id, jobName: job.name },
        'worker.job.active',
      );
    });
    notificationWorker.on('completed', (job) => {
      logger.info(
        { queue: 'notifications', jobId: job.id, jobName: job.name },
        'worker.job.completed',
      );
    });
    notificationWorker.on('stalled', (jobId) => {
      logger.warn({ queue: 'notifications', jobId }, 'worker.job.stalled');
    });
  }

  // ═════════════════════════════════════════════════════════════════
  // Worker: maintenance (consumer + producer — schedules below)
  // ═════════════════════════════════════════════════════════════════

  const maintenanceWorker = new Worker(
    'maintenance',
    maintenanceProcessor,
    {
      connection: redis,
      concurrency: env.WORKER_CONCURRENCY,
    },
  );
  workers.push(maintenanceWorker);

  maintenanceWorker.on('error', (err) => {
    logger.error({ err, queue: 'maintenance' }, 'worker.queue.error');
  });
  maintenanceWorker.on('failed', (job, err) => {
    logger.error(
      {
        err,
        queue: 'maintenance',
        jobId: job?.id ?? null,
        jobName: job?.name ?? null,
        attemptsMade: job?.attemptsMade ?? null,
      },
      'worker.job.failed',
    );
  });
  if (env.WORKER_VERBOSE_JOB_LOGS) {
    maintenanceWorker.on('active', (job) => {
      logger.info(
        { queue: 'maintenance', jobId: job.id, jobName: job.name },
        'worker.job.active',
      );
    });
    maintenanceWorker.on('completed', (job) => {
      logger.info(
        { queue: 'maintenance', jobId: job.id, jobName: job.name },
        'worker.job.completed',
      );
    });
    maintenanceWorker.on('stalled', (jobId) => {
      logger.warn({ queue: 'maintenance', jobId }, 'worker.job.stalled');
    });
  }

  // ═════════════════════════════════════════════════════════════════
  // Queue: maintenance producer (schedule registration)
  // ═════════════════════════════════════════════════════════════════

  const maintenanceQueue = new Queue('maintenance', { connection: redis });
  queues.push(maintenanceQueue);

  try {
    // ── maintenance.auto_complete_sweep ──
    // Hourly cron + one-shot boot sweep. See file header for rationale.

    await maintenanceQueue.upsertJobScheduler(
      AUTO_COMPLETE_CRON_JOB_ID,
      { pattern: AUTO_COMPLETE_CRON },
      {
        name: 'maintenance.auto_complete_sweep',
        data: {},
        opts: {
          removeOnComplete: true,
          removeOnFail: 100,
        },
      },
    );

    await maintenanceQueue.add(
      'maintenance.auto_complete_sweep',
      {},
      {
        jobId: AUTO_COMPLETE_BOOT_JOB_ID,
        removeOnComplete: true,
      },
    );

    // ── maintenance.expire_leads ──
    await maintenanceQueue.upsertJobScheduler(
      EXPIRE_LEADS_CRON_JOB_ID,
      { pattern: EXPIRE_LEADS_CRON },
      {
        name: 'maintenance.expire_leads',
        data: {},
        opts: {
          removeOnComplete: true,
          removeOnFail: 100,
        },
      },
    );

    // ── maintenance.expire_quotations ──
    await maintenanceQueue.upsertJobScheduler(
      EXPIRE_QUOTATIONS_CRON_JOB_ID,
      { pattern: EXPIRE_QUOTATIONS_CRON },
      {
        name: 'maintenance.expire_quotations',
        data: {},
        opts: {
          removeOnComplete: true,
          removeOnFail: 100,
        },
      },
    );

    // ── maintenance.expire_quote_requests ──
    await maintenanceQueue.upsertJobScheduler(
      EXPIRE_QR_CRON_JOB_ID,
      { pattern: EXPIRE_QR_CRON },
      {
        name: 'maintenance.expire_quote_requests',
        data: {},
        opts: {
          removeOnComplete: true,
          removeOnFail: 100,
        },
      },
    );

    // ── maintenance.cleanup_abandoned_carts ──
    await maintenanceQueue.upsertJobScheduler(
      CLEANUP_CARTS_CRON_JOB_ID,
      { pattern: CLEANUP_CARTS_CRON },
      {
        name: 'maintenance.cleanup_abandoned_carts',
        data: {},
        opts: {
          removeOnComplete: true,
          removeOnFail: 100,
        },
      },
    );

    // ── maintenance.send_lead_digests ──
    // Daily cron + one-shot boot sweep. See file header for rationale.

    await maintenanceQueue.upsertJobScheduler(
      LEAD_DIGEST_CRON_JOB_ID,
      { pattern: LEAD_DIGEST_CRON },
      {
        name: 'maintenance.send_lead_digests',
        data: {},
        opts: {
          removeOnComplete: true,
          removeOnFail: 100,
        },
      },
    );

    await maintenanceQueue.add(
      'maintenance.send_lead_digests',
      {},
      {
        jobId: LEAD_DIGEST_BOOT_JOB_ID,
        removeOnComplete: true,
      },
    );

    // ── payments.expire_abandoned_checkouts ──
    await maintenanceQueue.upsertJobScheduler(
      EXPIRE_CHECKOUTS_CRON_JOB_ID,
      { pattern: EXPIRE_CHECKOUTS_CRON },
      {
        name: 'payments.expire_abandoned_checkouts',
        data: {},
        opts: {
          removeOnComplete: true,
          removeOnFail: 100,
        },
      },
    );

    logger.info(
      {
        queue: 'maintenance',
        schedules: [
          { name: 'maintenance.auto_complete_sweep', cron: AUTO_COMPLETE_CRON },
          { name: 'maintenance.expire_leads', cron: EXPIRE_LEADS_CRON },
          { name: 'maintenance.expire_quotations', cron: EXPIRE_QUOTATIONS_CRON },
          { name: 'maintenance.expire_quote_requests', cron: EXPIRE_QR_CRON },
          { name: 'maintenance.cleanup_abandoned_carts', cron: CLEANUP_CARTS_CRON },
          { name: 'maintenance.send_lead_digests', cron: LEAD_DIGEST_CRON },
          { name: 'payments.expire_abandoned_checkouts', cron: EXPIRE_CHECKOUTS_CRON },
        ],
        bootSweeps: [
          'maintenance.auto_complete_sweep',
          'maintenance.send_lead_digests',
        ],
      },
      'worker.schedule.registered',
    );
  } catch (err) {
    // Non-fatal: the worker still consumes jobs. If scheduling failed
    // (Redis hiccup during boot), the next successful boot retries.
    logger.error(
      { err, queue: 'maintenance' },
      'worker.schedule.registration_failed',
    );
  }

  // ═════════════════════════════════════════════════════════════════
  // Signal + exception handlers
  // ═════════════════════════════════════════════════════════════════

  process.on('SIGTERM', () => {
    void shutdown('SIGTERM', workers, queues, 0);
  });
  process.on('SIGINT', () => {
    void shutdown('SIGINT', workers, queues, 0);
  });

  process.on('uncaughtException', (err) => {
    logger.fatal({ err }, 'worker.uncaught_exception');
    void shutdown('uncaughtException', workers, queues, 1);
  });
  process.on('unhandledRejection', (reason) => {
    logger.fatal({ reason }, 'worker.unhandled_rejection');
    void shutdown('unhandledRejection', workers, queues, 1);
  });

  logger.info(
    {
      workerCount: workers.length,
      queueCount: queues.length,
      workers: ['matching', 'notifications', 'maintenance'],
      concurrency: env.WORKER_CONCURRENCY,
    },
    'worker.startup.complete',
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Bootstrap
// ─────────────────────────────────────────────────────────────────────────────

await main().catch((err: unknown) => {
  logger.fatal({ err }, 'worker.startup.failed');
  process.exit(1);
});