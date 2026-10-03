/**
 * @businessplus/api -- admin-moderation.controller (HTTP boundary)
 *
 * Thin HTTP layer over `admin-moderation.service.ts`. Reads typed
 * values from the request, delegates to the service, writes the
 * response envelope. No business logic, no authorization decisions,
 * no DB.
 *
 * HANDLERS
 *
 *   listModerationHandler     GET    /admin/moderation          admin only
 *   getModerationHandler      GET    /admin/moderation/:id      admin only
 *   reviewModerationHandler   POST   /admin/moderation/:id/review  admin only
 *
 * ROLE GATE -- WHY IT'S NOT HERE
 *
 *   Every route in this slice is gated by
 *   `authenticate + authorize('admin')` at the routes layer
 *   (`admin-moderation.routes.ts`). The controller assumes the caller
 *   has already passed that gate; it does NOT re-check the role.
 *   Same posture as `admin-media.controller.ts` and every other
 *   admin controller in this codebase.
 *
 * QUERY PARSING -- WHY IT'S INLINE, NOT A SHARED MIDDLEWARE
 *
 *   `readQueryString` / `readQueryInt` are local copies of the same
 *   helpers in `admin-media.controller.ts` (which itself copied them
 *   from `media.controller.ts`). This IS the codebase convention:
 *   Express's `req.query` is typed as `string | string[] | ParsedQs`
 *   per slot, and each controller needs a small, self-contained
 *   reader that narrows those shapes to the specific strings its
 *   schema accepts.
 *
 *   See `admin-media.controller.ts` header "QUERY PARSING -- WHY
 *   IT'S INLINE, NOT A SHARED MIDDLEWARE" for the full rationale.
 *
 * FILTER SEMANTICS -- WHY FIVE SEPARATE FILTERS, NOT ONE
 *
 *   The list endpoint accepts five orthogonal filters:
 *
 *     - status:      'pending' | 'reviewed' | 'all'
 *     - action:      pipeline outcome (allowed | redacted | rejected | flagged)
 *     - surface:     content channel (quote_request_note, review_body, ...)
 *     - maxSeverity: 'low' | 'medium' | 'high'
 *     - userId:      24-hex ObjectId
 *
 *   Each is a SEPARATE axis. Operators combine them ("high-severity
 *   pending review_body flags" is a real query). A single combined
 *   "filter" string would collapse the axes and force the client to
 *   parse tokens -- the wrong shape. Same reasoning as
 *   `AdminMediaListQuery`, which exposes `status` and `resourceTypes`
 *   as independent fields.
 *
 *   Every filter is OPTIONAL. Omitting `status` yields the 'pending'
 *   default (the queue itself). Omitting anything else means "no
 *   filter on this axis".
 *
 * REVIEW DECISION -- WHY IT'S NOT VALIDATED BEYOND THE UNION
 *
 *   The body schema accepts exactly the three literals the wire
 *   contract names. It does NOT reject `restore_original` on the
 *   grounds that the entity rewrite is deferred -- the decision is
 *   DURABLY PERSISTED by the service, which is the point of recording
 *   it. The eventual cross-module rewrite is a follow-up slice; see
 *   `ModerationLog.model.ts` "WHY REVIEW DECISION AND NOTE ARE
 *   PERSISTED". Rejecting the decision here would make the operator
 *   unable to record their actual judgment, which is a lie in the
 *   opposite direction.
 *
 * NOTE FIELD -- WHY min(1) AFTER trim()
 *
 *   The wire contract declares `note?: string`. An empty or
 *   whitespace-only string is semantically identical to "no note" --
 *   the service normalizes both to null. The Zod schema's
 *   `.trim().min(1)` rejects the empty-after-trim case at the edge,
 *   so the operator sees a clean 422 rather than a silent no-op.
 *   Same discipline as `RejectVerificationInput.reason` in
 *   `admin-provider.controller.ts` (5-500 char enforcement at the
 *   boundary).
 *
 * RESPONSE ENVELOPE
 *
 *   `sendPaginated` for the list, `sendSuccess` for the detail and
 *   the review. No 204 (see `ApiResponse.ts` module header for the
 *   codebase-wide rule). No `sendCreated` -- a review is a
 *   transition on an existing resource, not a create.
 */

import type { Request, Response } from 'express';
import { z } from 'zod';

import { requireAuth } from '../../shared/middleware/authenticate';
import {
  sendPaginated,
  sendSuccess,
} from '../../shared/core/ApiResponse';
import { asyncHandler } from '../../shared/core/asyncHandler';

import * as service from './admin-moderation.service';

import type {
  AdminModerationListQuery,
  AdminModerationStatusFilter,
  ModerationAction,
  ModerationReviewDecision,
  ModerationSeverity,
  ModerationSurface,
} from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────
// Local enum literals
//
// Local consts (rather than importing runtime values) because
// shared-types ships types only -- same pattern as
// `ALLOWED_RESOURCE_TYPES` in `admin-media.controller.ts`. Each
// const carries a `satisfies` guard against the wire union so drift
// becomes a compile error at the point of declaration, not a
// runtime 422 that only fires in production.
// ─────────────────────────────────────────────────────────────

const ALLOWED_STATUSES = [
  'pending',
  'reviewed',
  'all',
] as const satisfies readonly AdminModerationStatusFilter[];

const ALLOWED_ACTIONS = [
  'allowed',
  'redacted',
  'rejected',
  'flagged',
] as const satisfies readonly ModerationAction[];

const ALLOWED_SURFACES = [
  'quote_request_note',
  'quote_request_form',
  'quotation_message',
  'review_body',
  'review_reply',
  'review_comment',
  'provider_profile_bio',
  'address_notes',
  'support_message',
] as const satisfies readonly ModerationSurface[];

const ALLOWED_SEVERITIES = [
  'low',
  'medium',
  'high',
] as const satisfies readonly ModerationSeverity[];

const ALLOWED_DECISIONS = [
  'approve',
  'reject',
  'restore_original',
] as const satisfies readonly ModerationReviewDecision[];

// ─────────────────────────────────────────────────────────────
// Validation schemas
// ─────────────────────────────────────────────────────────────

/**
 * 24-char hexadecimal MongoDB ObjectId. Validated at the edge so a
 * malformed value (e.g. `/admin/moderation/not-an-id` or
 * `?userId=not-an-id`) rejects with a clean 422 rather than
 * reaching the repository and producing an empty result for the
 * wrong reason. Same pattern as `admin-media.controller.ts`.
 */
const objectIdString = z
  .string()
  .regex(/^[a-f0-9]{24}$/i, 'Invalid id format');

/**
 * A numeric query value as a string. The controller reads query
 * values as strings and does its own tolerant coercion (see
 * `readQueryInt`), so the schema keeps them strings. Same pattern
 * as `admin-media.controller.ts`.
 */
const numericQueryString = z.string().regex(/^\d+$/, 'Must be a number');

/**
 * Query schema for `GET /admin/moderation`.
 *
 * Every filter is optional. The service applies defaults (page 1,
 * pageSize 24, status 'pending'). See the file header "FILTER
 * SEMANTICS" for why each axis is separate.
 *
 * `userId` uses `objectIdString` so a malformed value rejects at the
 * route boundary with a specific error, rather than silently
 * matching nothing.
 */
export const adminModerationListQuerySchema = z.object({
  page: numericQueryString.optional(),
  pageSize: numericQueryString.optional(),
  status: z.enum(ALLOWED_STATUSES).optional(),
  action: z.enum(ALLOWED_ACTIONS).optional(),
  surface: z.enum(ALLOWED_SURFACES).optional(),
  maxSeverity: z.enum(ALLOWED_SEVERITIES).optional(),
  userId: objectIdString.optional(),
});

/**
 * Params schema for `GET /admin/moderation/:id` and
 * `POST /admin/moderation/:id/review`. The same `objectIdString`
 * validator covers both -- the `:id` refers to the ModerationLog's
 * `_id` in either case.
 */
export const adminModerationIdParamSchema = z.object({
  id: objectIdString,
});

/**
 * Body schema for `POST /admin/moderation/:id/review`.
 *
 * `decision` is a closed enum -- the three literals the wire
 * contract declares. See the file header "REVIEW DECISION -- WHY
 * IT'S NOT VALIDATED BEYOND THE UNION".
 *
 * `note` is optional. `.trim().min(1)` rejects whitespace-only input
 * at the edge; `.max(2000)` matches the model's `maxlength` so an
 * oversized note fails at the boundary, not with a Mongoose error.
 * See the file header "NOTE FIELD -- WHY min(1) AFTER trim()".
 */
export const reviewModerationBodySchema = z.object({
  decision: z.enum(ALLOWED_DECISIONS),
  note: z.string().trim().min(1).max(2000).optional(),
});

// ─────────────────────────────────────────────────────────────
// Query parsing helpers
//
// Local copies -- see the file header "QUERY PARSING -- WHY IT'S
// INLINE, NOT A SHARED MIDDLEWARE".
// ─────────────────────────────────────────────────────────────

/**
 * Read a single string from a query value. Express types the value
 * as `string | string[] | ParsedQs | ParsedQs[] | undefined`; we
 * accept only the scalar-string form. Anything else (array, nested
 * object, missing) resolves to `null`.
 */
function readQueryString(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/**
 * Read an integer from a query value. Returns `null` on any
 * non-numeric input -- the caller decides whether to substitute a
 * default.
 */
function readQueryInt(raw: unknown): number | null {
  const s = readQueryString(raw);
  if (s === null) {
    return null;
  }
  const n = Number(s);
  if (!Number.isFinite(n) || !Number.isInteger(n)) {
    return null;
  }
  return n;
}

/**
 * Read an enum-valued query parameter. Returns null when absent or
 * unrecognized.
 *
 * The route-layer Zod schema already rejects unrecognized values
 * with a 422 (see `adminModerationListQuerySchema`). This parser's
 * drop-on-invalid behavior is defense in depth for a direct caller
 * that bypassed the route (a test, a script). Falling back to
 * "no filter" (rather than erroring here) matches the contract of
 * every optional filter.
 */
function readEnum<T extends string>(
  raw: unknown,
  allowed: readonly T[],
): T | null {
  const s = readQueryString(raw);
  if (s === null) {
    return null;
  }
  for (const a of allowed) {
    if (a === s) {
      return a;
    }
  }
  return null;
}

/**
 * Parse `req.query` into the shared `AdminModerationListQuery` shape.
 *
 * Defaults are applied by the SERVICE (see
 * `admin-moderation.service.listModeration`), not here. The
 * controller's job is to produce a query object as close to what the
 * caller wrote as possible; the service is the layer that owns the
 * "what does an omitted value mean?" decision.
 *
 * Omitted fields stay omitted. An unrecognized value on a known
 * filter axis (e.g. `?action=bogus`) also collapses to "omitted" --
 * defense in depth for a bypassed route. The route-layer Zod schema
 * already rejects those with a 422 before the handler runs.
 */
function parseListQuery(req: Request): AdminModerationListQuery {
  const page = readQueryInt(req.query.page);
  const pageSize = readQueryInt(req.query.pageSize);
  const status = readEnum(req.query.status, ALLOWED_STATUSES);
  const action = readEnum(req.query.action, ALLOWED_ACTIONS);
  const surface = readEnum(req.query.surface, ALLOWED_SURFACES);
  const maxSeverity = readEnum(req.query.maxSeverity, ALLOWED_SEVERITIES);
  const userId = readQueryString(req.query.userId);

  return {
    ...(page !== null ? { page } : {}),
    ...(pageSize !== null ? { pageSize } : {}),
    ...(status !== null ? { status } : {}),
    ...(action !== null ? { action } : {}),
    ...(surface !== null ? { surface } : {}),
    ...(maxSeverity !== null ? { maxSeverity } : {}),
    ...(userId !== null ? { userId } : {}),
  };
}

// ─────────────────────────────────────────────────────────────
// Handlers
// ─────────────────────────────────────────────────────────────

/**
 * GET /admin/moderation
 *
 * Platform-wide paginated list of moderation logs. Owner identity is
 * joined into each row; the caller can filter by `status`, `action`,
 * `surface`, `maxSeverity`, and `userId`.
 *
 * Auth: admin only (enforced at the routes layer).
 * Query: `?page=&pageSize=&status=pending|reviewed|all&action=allowed|redacted|rejected|flagged&surface=<surface>&maxSeverity=low|medium|high&userId=<24-hex>`
 * Response: `Paginated<AdminModerationSummary>` in the success envelope.
 * Errors: 401 unauthenticated, 403 non-admin, 422 invalid query.
 */
export const listModerationHandler = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    // Call requireAuth even though we do not use `user` directly --
    // it validates the session is present and returns the typed
    // auth context. Same opener as every authenticated handler.
    requireAuth(req);

    const query = parseListQuery(req);
    const page = await service.listModeration(query);

    sendPaginated(res, page, 'Moderation logs retrieved');
  },
);

/**
 * GET /admin/moderation/:id
 *
 * One moderation log (reviewed OR pending) for the detail view.
 *
 * Auth: admin only (enforced at the routes layer).
 * Params: `:id` -- 24-hex ObjectId.
 * Response: `AdminModerationView` in the success envelope.
 * Errors: 401 unauthenticated, 403 non-admin, 404 not found,
 *         422 invalid id.
 */
export const getModerationHandler = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    requireAuth(req);

    const id = req.params.id ?? '';
    const view = await service.getModerationById(id);

    sendSuccess(res, view, 'Moderation log retrieved');
  },
);

/**
 * POST /admin/moderation/:id/review
 *
 * Record an admin's decision on a pending log. One-shot per log --
 * a second review (from a stale view or a concurrent session)
 * rejects with 409. See `admin-moderation.service.ts` "THE ONE-SHOT
 * REVIEW CONTRACT" for the full reasoning.
 *
 * Returns the post-review `AdminModerationView` so the frontend can
 * render the reviewed state without a re-fetch.
 *
 * Auth: admin only (enforced at the routes layer).
 * Params: `:id` -- 24-hex ObjectId.
 * Body: `{ decision: 'approve' | 'reject' | 'restore_original'; note?: string }`.
 * Response: `AdminModerationView` in the success envelope.
 * Errors: 401 unauthenticated, 403 non-admin, 404 not found,
 *         409 already reviewed, 422 invalid id or invalid body.
 */
export const reviewModerationHandler = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    // Capture `user` -- the review write takes an actor id for
    // symmetry with the other admin write endpoints. The service
    // currently ignores it (reserved for a future audit row); see
    // `admin-moderation.service.reviewModeration` for the
    // underscore-parameter note.
    const user = requireAuth(req);

    const id = req.params.id ?? '';
    // The body has been validated by `validateBody(reviewModerationBodySchema)`
    // at the routes layer, so the shape is guaranteed. The cast
    // narrows Express's `req.body: any` to the schema's inferred
    // type -- same pattern as every `validateBody` consumer in the
    // codebase.
    const input = req.body as {
      readonly decision: ModerationReviewDecision;
      readonly note?: string;
    };

    const view = await service.reviewModeration(
      id,
      input,
      user.userId,
    );

    sendSuccess(res, view, 'Moderation log reviewed');
  },
);