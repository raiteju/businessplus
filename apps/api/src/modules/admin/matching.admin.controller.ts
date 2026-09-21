/**
 * @businessplus/api — admin matching controller (HTTP layer)
 *
 * Thin HTTP adapter over `matching.admin.service.ts`. One endpoint:
 *
 *   POST /api/v1/admin/matching/rerun   — force a rerun of matching
 *                                         for a single (QR, item) pair
 *
 * ALL routes authenticated AND restricted to `role: 'admin'`. Role
 * enforcement happens at the route boundary via `authorize('admin')`
 * middleware; this file assumes the caller has already passed that
 * gate. The `adminId` (used only for the audit log line) comes from
 * `req.user.userId` — never from the request body.
 *
 * WHY A DEDICATED ADMIN CONTROLLER FOR A SINGLE ENDPOINT
 *
 *   A one-route controller looks like overhead until you consider the
 *   alternatives:
 *
 *     1. Put it in `matching.controller.ts`. Wrong audience — that
 *        file is provider-facing and mounted under `/provider/*`. Its
 *        authorization policy is `authorize('provider')`. Sharing a
 *        controller across two role-gated surfaces muddles the trust
 *        boundary and forces future readers to trace which route
 *        mounts which handler.
 *
 *     2. Skip the controller — mount the service call inline in the
 *        routes file. Violates the codebase's separation: handlers
 *        cast `req.body`, compose responses, and read `req.user`;
 *        routes wire middleware and paths. Mixing the two is how a
 *        codebase loses its shape.
 *
 *   A dedicated controller per trust boundary is the right cost. When
 *   Phase 13 grows the admin surface (users, catalog, moderation
 *   queue), each concern gets its own controller in this folder.
 *
 * RESPONSE ENVELOPE
 *
 *   Per `@businessplus/shared-types/api.ts`, resources sit directly
 *   inside `ApiSuccessResponse.data`. So the handler returns
 *   `res.data = RequestMatchingRerunResult` — the enqueue receipt.
 *
 *   No `sendCreated` — the endpoint enqueues a job, it does not create
 *   a persisted resource. The job is ephemeral Redis state. 200 is
 *   correct; 201 would falsely imply a durable new entity.
 *
 * WHY THE RESPONSE INCLUDES THE JOB ID
 *
 *   The admin console displays "rerun queued, tracking ID: X". Every
 *   worker log line for this job carries the same jobId in its
 *   `jobId` field — so an operator can search the logs by the value
 *   the console showed them. Closing this correlation loop is the
 *   entire reason the jobId is in the response instead of only being
 *   logged server-side.
 *
 * WHAT THIS FILE OWNS
 *
 *   1. The Zod schema for the request body, exported for the routes
 *      file to wire through `validateBody`.
 *
 *   2. Body reading — a localized cast where the middleware contract
 *      says "this is already validated".
 *
 *   3. Response envelope composition.
 *
 * WHAT THIS FILE DOES NOT DO
 *
 *   - No DB access. Service layer only.
 *   - No queue calls. Service owns the enqueue.
 *   - No async try/catch. `asyncHandler` forwards rejections.
 */

import { z } from 'zod';

import { asyncHandler } from '../../shared/core/asyncHandler';
import { sendSuccess } from '../../shared/core/ApiResponse';
import { requireAuth } from '../../shared/middleware/authenticate';

import * as matchingAdminService from './matching.admin.service';

import type { RequestHandler } from 'express';

// ─────────────────────────────────────────────────────────────────────────────
// Schema — exported for the routes file to wire into middleware
// ─────────────────────────────────────────────────────────────────────────────

/**
 * MongoDB ObjectId format — 24 hex characters. Duplicated from the
 * other controllers intentionally; each module owns its own
 * validation boundary (same rationale as documented elsewhere in the
 * codebase — no shared "helpers" grab-bag).
 */
const objectIdString = z
  .string()
  .trim()
  .regex(/[a-fA-F0-9]{24}/, 'must be a 24-character ObjectId');

/**
 * `POST /admin/matching/rerun` request body.
 *
 * Both fields are required — this endpoint has no sensible default
 * target. The service re-validates shape as defense in depth, so a
 * caller that skips the route validator (internal script) still gets
 * a clean error rather than a Mongoose exception.
 *
 * Note on `itemId`: the QR stores `items[].id` as a generated String
 * (not a Mongo ObjectId — see QuoteRequest.model.ts). The id happens
 * to be a 24-char hex string because it is generated from
 * `new Types.ObjectId().toString()`, so the ObjectId format check is
 * correct today. If a future change makes item ids non-ObjectId-shaped,
 * this is the single boundary that needs updating.
 */
export const rerunMatchingBodySchema = z.object({
  quoteRequestId: objectIdString,
  itemId: objectIdString,
});

export type RerunMatchingBody = z.infer<typeof rerunMatchingBodySchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Body reader — single localized cast
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Read the validated body. The `as` cast is safe because the routes
 * file wires `rerunMatchingBodySchema` through `validateBody`, so by
 * the time a request reaches the handler, the body has already passed
 * validation and has the exact inferred shape.
 */
function readBody(req: { body: unknown }): RerunMatchingBody {
  return req.body as RerunMatchingBody;
}

// ─────────────────────────────────────────────────────────────────────────────
// Handler
// ─────────────────────────────────────────────────────────────────────────────

/**
 * `POST /api/v1/admin/matching/rerun`
 *
 * Authenticated + admin-only. Enqueues a `matching.rerun_for_item`
 * job for the given (quoteRequest, item) pair. The worker picks it up
 * within its normal polling window (sub-second on an idle queue).
 *
 * The endpoint does NOT wait for the worker. It returns the enqueue
 * receipt immediately. Admin tooling that wants to observe the
 * outcome polls the provider's lead list (via
 * `GET /provider/leads`) or reads the worker logs by jobId.
 *
 * Errors (thrown by the service, shaped by `errorHandler`):
 *   - 404 — quote request not found
 *   - 404 — item not found on the quote request
 *   - 422 — malformed IDs (defense-in-depth; route validator runs first)
 *   - 500 — Redis enqueue failure (unlike the customer submission
 *           flow, this is fatal — the whole point of the endpoint is
 *           to enqueue)
 */
export const rerunMatching: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const body = readBody(req);

    const receipt = await matchingAdminService.requestMatchingRerun(
      {
        quoteRequestId: body.quoteRequestId,
        itemId: body.itemId,
      },
      userId,
    );

    sendSuccess(res, receipt, 'Matching rerun enqueued');
  },
);