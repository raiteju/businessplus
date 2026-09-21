/**
 * @businessplus/api — admin matching service
 *
 * Business logic for admin-triggered matching reruns. Small by design
 * — a rerun is "verify the target exists, then enqueue the worker
 * job". There is no scoring, no algorithm, no state mutation on the
 * API side. The actual matching run happens in the worker.
 *
 * WHY THIS EXISTS
 *
 *   Matching normally runs as a side-effect of a customer submitting a
 *   cart (see `quote-request.service.ts` Step 9). That enqueue is
 *   non-fatal — a Redis outage during submission must not fail the
 *   customer. The trade-off is that a submission with a failed enqueue
 *   leaves a persisted QuoteRequest with NO assignments and no retry.
 *
 *   This admin endpoint is the recovery path. Ops can POST a rerun
 *   for a specific (quoteRequest, item) pair and the worker picks it
 *   up on the next cycle. It also serves as the correct way to force
 *   a re-run after the supply side changes (a new provider onboarded,
 *   a paused provider reactivated).
 *
 * MODULE PLACEMENT — WHY `admin/` AND NOT `matching/`
 *
 *   The matching module owns the engine and the provider-facing lead
 *   surface. This file is an ADMIN surface that happens to enqueue a
 *   matching job. Different audience, different authorization policy,
 *   different failure mode. Keeping it in `admin/` means the trust
 *   boundary is visible at the folder level — "anything in this
 *   folder is admin-only, and its routes enforce it".
 *
 *   The service still imports from `matching.*` and `queues.ts` — the
 *   URL namespace and the code namespace are independent.
 *
 * VERIFICATION BEFORE ENQUEUE
 *
 *   The service loads the QuoteRequest and confirms the item exists
 *   before enqueuing. This is a defensive check that costs one DB
 *   read but prevents the worst class of admin footgun: enqueueing a
 *   job for a target that does not exist, which would burn a worker
 *   cycle producing a confusing "QR not found" log — or worse, an
 *   orphaned assignment if the target ID happened to be valid but
 *   stale.
 *
 *   A missing QR or item yields a clean 404 at the API layer, which
 *   is what the admin console can render as an actionable error. The
 *   worker's own checks remain in place as defense in depth.
 *
 * NOT NON-FATAL (unlike the customer submission enqueue)
 *
 *   The submission flow treats enqueue failure as non-fatal because
 *   the customer's experience must not depend on Redis being up. That
 *   rationale does NOT apply here — the entire purpose of this
 *   endpoint is to enqueue a job. If enqueue fails, the operation
 *   failed. The service lets the error propagate; the error handler
 *   surfaces it as a 500 with the actual upstream message.
 *
 * IDEMPOTENCY KEY — WHY A NONCE, NOT A STABLE KEY
 *
 *   `enqueue()` requires an idempotency key (BullMQ's `jobId`). For
 *   the customer submission flow the key is `match-distribute-{qrId}`
 *   — a stable per-entity key that makes a doubled submission a
 *   no-op.
 *
 *   For reruns a stable key would be wrong: an admin may legitimately
 *   want to rerun the SAME item multiple times in a day (new provider
 *   onboarded, then another one). We therefore append a fresh
 *   `ObjectId` nonce to make each call a distinct job. Rapid
 *   double-clicks are still possible but produce at most one wasted
 *   worker cycle — the underlying `runMatchingForItem` is idempotent
 *   (excludes providers with non-terminal existing assignments), so
 *   the second run finds nobody new and inserts zero rows.
 *
 *   The nonce is generated server-side, so it does not depend on
 *   client cooperation. Malicious or buggy clients cannot force a
 *   dedupe by sending a reused nonce — they never supply the nonce
 *   at all.
 *
 * RESULT SHAPE
 *
 *   Returns a small receipt — the BullMQ jobId, the target IDs, and
 *   the enqueue timestamp. The admin console will show these for
 *   tracking; the worker's own logs carry the jobId in every line, so
 *   log correlation works.
 *
 *   Deliberately NOT added to `@businessplus/shared-types` yet. No
 *   client consumes this shape (Phase 13's admin console is the
 *   first would-be consumer). Extract to shared-types at that point.
 *   YAGNI until then.
 *
 * ESM import note:
 *   `Types` is imported as a value because `Types.ObjectId.isValid`
 *   is called at runtime to reject malformed IDs before hitting the
 *   DB. See Lesson #16.
 */

import { Types } from 'mongoose';

import { ApiError } from '../../shared/core/ApiError';
import { enqueue } from '../../shared/queue/bullmq-producer';
import { QuoteRequest } from '../../shared/models/QuoteRequest.model';

import type { QuoteRequestSchema } from '../../shared/models/QuoteRequest.model';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Input to `requestMatchingRerun`. Both fields are ObjectId strings
 * (already validated by the controller's Zod schema). The service
 * re-validates shape as a defensive measure — a caller that skips the
 * route validator (e.g. an internal script) still gets a clean error
 * rather than a Mongoose cast exception.
 */
export interface RequestMatchingRerunInput {
  readonly quoteRequestId: string;
  readonly itemId: string;
}

/**
 * Receipt returned on successful enqueue. Everything the admin
 * console needs to display a confirmation and correlate subsequent
 * worker logs.
 */
export interface RequestMatchingRerunResult {
  /** BullMQ jobId — matches the value the worker logs on pickup. */
  readonly jobId: string;
  /** Echo of the target QR — useful for log correlation. */
  readonly quoteRequestId: string;
  /** Echo of the target item. */
  readonly itemId: string;
  /** Human-readable refNumber from the QR — displayed in the console. */
  readonly refNumber: string;
  /** Server-side enqueue timestamp. */
  readonly enqueuedAt: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Enqueue a `matching.rerun_for_item` job for a single (QR, item)
 * pair. Verifies the target exists before enqueueing.
 *
 * @param input     target IDs — the pair to rerun
 * @param adminId   authenticated admin's user ID, captured for the
 *                  audit log line. Not stored on the job payload —
 *                  the worker does not need it, and passing admin
 *                  identity through the queue would leak PII into
 *                  Redis for no operational benefit.
 */
export async function requestMatchingRerun(
  input: RequestMatchingRerunInput,
  adminId: string,
): Promise<RequestMatchingRerunResult> {
  // ── Shape validation (defense in depth) ────────────────────────────
  //
  // The route validator runs first in the HTTP path, but the service
  // is also callable from internal scripts. A malformed ID here means
  // a caller bug, not user input — 422 is the closest match, and the
  // message names the offending field so the bug is easy to fix.
  if (!Types.ObjectId.isValid(input.quoteRequestId)) {
    throw ApiError.unprocessableEntity(
      'Invalid quoteRequestId',
      [`quoteRequestId: '${input.quoteRequestId}' is not a valid ObjectId`],
      { code: 'ADMIN_RERUN_INVALID_QR_ID' },
    );
  }
  if (!Types.ObjectId.isValid(input.itemId)) {
    // item.id is stored as a String on the QR (see QuoteRequest.model
    // — the item id is a generated string, not a Mongo ObjectId). The
    // controller validates it against the ObjectId format for
    // consistency with the rest of the API's ID conventions. If a
    // future change makes item ids non-ObjectId-shaped, this check is
    // the single place that needs updating.
    throw ApiError.unprocessableEntity(
      'Invalid itemId',
      [`itemId: '${input.itemId}' is not a valid ObjectId`],
      { code: 'ADMIN_RERUN_INVALID_ITEM_ID' },
    );
  }

  // ── Verify the target exists ───────────────────────────────────────
  //
  // Load the QR, then check the item is on it. Two failure modes,
  // both 404:
  //
  //   1. QR missing — deleted, wrong ID, or typo. The admin should
  //      check their reference number.
  //
  //   2. Item missing from the QR — the QR exists but has no item
  //      with that id. Almost always a stale copy from the admin's
  //      UI (e.g. the QR was re-fetched and items were regenerated).
  //
  // Both are "the thing you're asking me to rerun does not exist",
  // which is a 404 from the caller's perspective. The `code` field
  // distinguishes them for client-side error mapping.
  const qr = await QuoteRequest.findById(input.quoteRequestId)
    .select('refNumber items.id')
    .lean<Pick<QuoteRequestSchema, '_id' | 'refNumber' | 'items'>>()
    .exec();

  if (qr === null) {
    throw ApiError.notFound('Quote request not found', {
      code: 'ADMIN_RERUN_QR_NOT_FOUND',
    });
  }

  const itemExists = qr.items.some((item) => item.id === input.itemId);
  if (!itemExists) {
    throw ApiError.notFound('Item not found on quote request', {
      code: 'ADMIN_RERUN_ITEM_NOT_FOUND',
      metadata: {
        quoteRequestId: input.quoteRequestId,
        itemId: input.itemId,
        refNumber: qr.refNumber,
      },
    });
  }

  // ── Enqueue the job ────────────────────────────────────────────────
  //
  // The nonce makes each call a distinct job. See the file header
  // ("IDEMPOTENCY KEY") for why a stable key would be wrong here.
  //
  // Any error from `enqueue()` propagates — a Redis outage during an
  // admin action should surface as a 500 so the admin knows to retry,
  // unlike the customer submission flow where the enqueue is
  // best-effort.
  const nonce = new Types.ObjectId().toString();
  const jobId = await enqueue(
    'matching.rerun_for_item',
    {
      quoteRequestId: input.quoteRequestId,
      itemId: input.itemId,
    },
    {
      idempotencyKey: `matching-rerun-${input.quoteRequestId}-${input.itemId}-${nonce}`,
    },
  );

  // ── Audit log ──────────────────────────────────────────────────────
  //
  // Admin actions deserve a log line even when everything succeeds.
  // `console.warn` (not `.log`) matches the codebase's log discipline;
  // a future structured logger adapter can replace this without
  // changing the call site.
  console.warn('[admin] matching rerun enqueued', {
    adminId,
    jobId,
    quoteRequestId: input.quoteRequestId,
    itemId: input.itemId,
    refNumber: qr.refNumber,
  });

  return {
    jobId,
    quoteRequestId: input.quoteRequestId,
    itemId: input.itemId,
    refNumber: qr.refNumber,
    enqueuedAt: new Date().toISOString(),
  };
}