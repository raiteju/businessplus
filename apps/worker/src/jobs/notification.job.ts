/**
 * @businessplus/worker — notification job handler
 *
 * Consumes jobs from the `notifications` queue and delegates to the
 * API's `notification.service.sendNotification`. Twelve job names are
 * supported (see the `notifications.*` entries in
 * `shared-types/src/queues.ts`); the service dispatches on `job.name`
 * to the matching resolver + template.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY THIS FILE IS THIN
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The rendering and dispatch pipeline lives entirely in
 *   `apps/api/src/modules/notification/notification.service.ts`. This
 *   file is the BullMQ boundary only:
 *
 *     - Bind a child logger for job-scoped log lines.
 *     - Call the service.
 *     - Return the service's result so BullMQ stores it with the
 *       completed job (retrievable via `queue.getJob(id).returnvalue`
 *       for post-hoc debugging).
 *
 *   Same posture as `auto-complete.job.ts` — the worker owns the
 *   consumer contract, the API owns the business logic.
 *
 * ═════════════════════════════════════════════════════════════════════
 * CROSS-WORKSPACE IMPORT — SAME PHASE 8.5 DEFERRAL
 * ═════════════════════════════════════════════════════════════════════
 *
 *   This file deep-imports from `@businessplus/api/src/...`, same as
 *   `matching.job.ts` and `auto-complete.job.ts`. The trade-off is
 *   documented in full in `matching.job.ts`'s header — the transitive
 *   imports are narrow, no HTTP layer is pulled in, and the Phase 8.5
 *   refactor absorbs this file as-is.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ERROR POSTURE — THROW ON EVERYTHING
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Unlike `matching.job.ts`, this handler does NOT return a stub for
 *   "permanent failure". Two reasons:
 *
 *     1. The only resolver-level permanent failure is "recipient email
 *        is missing" — that is a producer bug (the enqueue site shipped
 *        a user id that doesn't exist or has no email). Retrying won't
 *        fix it, but silently succeeding hides it. The API service
 *        throws a clear error; BullMQ records it as failed; the log
 *        line names the entity. Ops can grep for it.
 *
 *     2. SMTP transient failures (timeout, connection refused) SHOULD
 *        retry — the producer's `attempts` + exponential backoff policy
 *        handles that. Swallowing them here would defeat the retry.
 *
 *   The console fallback (SMTP unconfigured) is NOT an error: the
 *   service returns `channel: 'console-fallback'` and this handler
 *   treats it as success. That is correct — the whole point of the
 *   fallback is to make the pipeline exercisable without SMTP.
 *
 * ═════════════════════════════════════════════════════════════════════
 * LOGGING — CHILD LOGGER PER JOB
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Every log line carries `jobId` + `jobName` via
 *   `logger.child(...)`. Same discipline as `matching.job.ts`. The
 *   result summary is logged at `info`; a failing call is logged at
 *   `error` before re-throwing so the log stream carries the full
 *   context even if BullMQ's own failure logging is off.
 */

import type { Job } from 'bullmq';

import {
  sendNotification,
  type SendNotificationResult,
} from '@businessplus/api/src/modules/notification/notification.service';

import { logger } from '../lib/logger';

// ─────────────────────────────────────────────────────────────────────────────
// Handler
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Handle one notification job.
 *
 * Returns the `SendNotificationResult` produced by the API service —
 * `{ notificationType, channel, recipientEmail }` — so BullMQ stores
 * it with the completed job. Useful for the admin inspector (Phase 13)
 * and for post-hoc "did the email actually go out?" debugging via
 * `queue.getJob(id).returnvalue`.
 */
export async function handleSendNotification(
  job: Job,
): Promise<SendNotificationResult> {
  const jobLog = logger.child({
    jobId: job.id ?? null,
    jobName: job.name,
  });

  jobLog.info({}, 'notification.job.started');

  let result: SendNotificationResult;
  try {
    result = await sendNotification({
      name: job.name,
      data: job.data,
    });
  } catch (err) {
    // Log before re-throwing so the log stream carries full context
    // even if BullMQ's own failure logging is off. Same discipline as
    // every other worker handler.
    jobLog.error({ err }, 'notification.job.failed');
    throw err;
  }

  jobLog.info(
    {
      notificationType: result.notificationType,
      channel: result.channel,
      recipientEmail: result.recipientEmail,
    },
    'notification.job.completed',
  );

  return result;
}