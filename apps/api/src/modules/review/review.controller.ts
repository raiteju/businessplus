/**
 * @businessplus/api — review controller (HTTP boundary)
 *
 * Thin HTTP layer over `review.service.ts`. Reads typed values from
 * the request, delegates to the service, and writes the response
 * envelope. No business logic, no authorization decisions, no
 * validation — those live in the service, the routes' `authorize`
 * middleware, and the routes' Zod schemas respectively.
 *
 * ═════════════════════════════════════════════════════════════════════
 * HANDLERS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   createReviewHandler         POST   /reviews              customer
 *   listMyReviewsHandler        GET    /reviews/me           customer
 *   listProviderReviewsHandler  GET    /reviews?providerId=  public
 *   getReviewHandler            GET    /reviews/:id          any auth
 *   updateReviewHandler         PATCH  /reviews/:id          customer
 *   deleteReviewHandler         DELETE /reviews/:id          customer
 *   replyToReviewHandler        POST   /reviews/:id/reply    provider
 *   flagReviewHandler           POST   /reviews/:id/flag     provider|admin
 *
 * The public/authenticated/role mix is deliberately one router (see
 * `review.routes.ts`, Phase 11 File 7) rather than three. Same posture
 * as `payment.routes.ts` — one mount, per-route middleware.
 *
 * ═════════════════════════════════════════════════════════════════════
 * RESPONSE ENVELOPE — WHY NO 204
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Every response goes through one of the four helpers in
 *   `shared/core/ApiResponse.ts`:
 *
 *     sendSuccess(res, data, message)        -> 200 with a typed payload
 *     sendCreated(res, data, message)        -> 201 with the created entity
 *     sendEmpty(res, message)                -> 200 with `data: {}`
 *     sendPaginated(res, page, message)      -> 200 with a Paginated<T>
 *
 *   `204 No Content` is DELIBERATELY NOT USED. The client parses the
 *   success envelope unconditionally, so a bodyless 204 would either
 *   throw a JSON parse error or produce a phantom success with no
 *   data. Every "success but no resource to return" endpoint —
 *   including DELETE and flag — responds 200 with `data: {}` via
 *   `sendEmpty`. Uniform client parsing is worth one extra byte on the
 *   wire. See the `ApiResponse.ts` module header for the full rule.
 *
 * ═════════════════════════════════════════════════════════════════════
 * `requireAuth(req)` — WHY, NOT `req.user!`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `req.user` is typed `AuthContext | undefined` (see
 *   `shared/types/express.d.ts`). Every handler gated by the
 *   `authenticate` middleware CAN safely use `req.user!`, but the
 *   codebase convention — stated explicitly in
 *   `shared/middleware/authenticate.ts` — is to call `requireAuth(req)`:
 *
 *     const user = requireAuth(req);
 *     const { userId, role } = user;
 *
 *   `requireAuth` centralizes the check and its error code
 *   (`AUTH_REQUIRED`) so no handler invents its own 401. It also
 *   protects against the "route accidentally mounted under
 *   optionalAuthenticate" case with a clean `ApiError.unauthorized`
 *   instead of a `TypeError` several lines into the handler.
 *
 *   `AuthContext` shape (from `@businessplus/shared-types`, populated
 *   by the middleware from the JWT payload):
 *
 *     { userId: string; role: 'customer' | 'provider' | 'admin'; email: string }
 *
 *   Note `userId`, not `id`.
 *
 * ═════════════════════════════════════════════════════════════════════
 * QUERY PARSING — WHY IT'S IN THE CONTROLLER, NOT THE SERVICE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Express hands the handler a `req.query` whose values are
 *   `string | string[] | ParsedQs | ParsedQs[] | undefined`. The
 *   route-layer Zod schema (`reviewListQuerySchema` in File 7) coerces
 *   strings to numbers where the shape is unambiguous. The private
 *   helpers below exist for the DEFAULTING story — a missing
 *   `?page=` should become `1`, not `NaN`. That's a wire-boundary
 *   concern, so it belongs here, not in the service.
 *
 *   `sort` is validated against the closed `ReviewSortField` union.
 *   An unknown value is silently dropped rather than cast — see the
 *   `'helpful'` reserved-value contract in `shared-types/review.ts`.
 */

import type { Request, Response } from 'express';

import { requireAuth } from '../../shared/middleware/authenticate';
import {
  sendCreated,
  sendEmpty,
  sendPaginated,
  sendSuccess,
} from '../../shared/core/ApiResponse';
import { asyncHandler } from '../../shared/core/asyncHandler';

import * as reviewService from './review.service';

import type {
  CreateReviewInput,
  CreateReviewReplyInput,
  FlagReviewInput,
  ReviewSortField,
  UpdateReviewInput,
} from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Query parsing helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The full set of wire-accepted sort fields, mirroring the
 * `ReviewSortField` union. Local constant (rather than importing a
 * value from shared-types) because shared-types ships types only —
 * every runtime union member set in this repo is redeclared at the
 * consumer with a `satisfies` guard. This pattern appears in
 * `Quotation.model.ts`, `QuoteRequest.model.ts`, and elsewhere.
 */
const REVIEW_SORT_FIELDS = [
  'recent',
  'rating_high',
  'rating_low',
  'helpful',
] as const satisfies readonly ReviewSortField[];

/**
 * Read a single string from a query value. Express types the value as
 * `string | string[] | ParsedQs | ParsedQs[] | undefined`; we accept
 * only the scalar-string form. Anything else (an array, a nested
 * object, a missing key) resolves to `null`.
 */
function readQueryString(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/**
 * Read an integer from a query value with a bounded range. Returns
 * `null` on any non-numeric input — the caller decides whether to
 * substitute a default.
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
 * Narrow a raw `?sort=` value against the closed union. Unknown values
 * are dropped, not cast — matches the reserved-value contract on
 * `'helpful'` and rejects noise silently rather than 422ing on a
 * typo'd sort field.
 */
function readSortField(raw: unknown): ReviewSortField | undefined {
  const s = readQueryString(raw);
  if (s === null) {
    return undefined;
  }
  for (const candidate of REVIEW_SORT_FIELDS) {
    if (candidate === s) {
      return candidate;
    }
  }
  return undefined;
}

/**
 * Parse the shared `ListReviewsQuery` shape off `req.query`.
 *
 * Defaults:
 *   - `page = 1` (never less than 1)
 *   - `pageSize = 20` (clamped to [1, 50])
 *   - `sort` omitted (service applies `'recent'`)
 *   - `minRating` / `maxRating` omitted (no rating filter)
 *   - `serviceSlug` omitted (all services)
 */
function parseListQuery(req: Request): reviewService.ListReviewsQuery {
  const rawPage = readQueryInt(req.query.page);
  const rawPageSize = readQueryInt(req.query.pageSize);
  const rawMinRating = readQueryInt(req.query.minRating);
  const rawMaxRating = readQueryInt(req.query.maxRating);

  const page = rawPage !== null && rawPage > 0 ? rawPage : 1;
  const pageSize =
    rawPageSize !== null && rawPageSize > 0
      ? Math.min(50, rawPageSize)
      : 20;

  // Clamp ratings to [1, 5]. Values outside the range are dropped
  // rather than 422'd — the route-layer Zod schema is the primary gate;
  // these bounds prevent a hand-typed `?minRating=100` from returning
  // an empty page silently.
  const minRating =
    rawMinRating !== null && rawMinRating >= 1 && rawMinRating <= 5
      ? rawMinRating
      : undefined;
  const maxRating =
    rawMaxRating !== null && rawMaxRating >= 1 && rawMaxRating <= 5
      ? rawMaxRating
      : undefined;

  const serviceSlug = readQueryString(req.query.serviceSlug) ?? undefined;
  const sort = readSortField(req.query.sort);

  return { page, pageSize, sort, minRating, maxRating, serviceSlug };
}

// ─────────────────────────────────────────────────────────────────────────────
// Handlers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * POST /reviews
 *
 * Customer-only. Creates a review against an awarded + completed
 * quotation. The service enforces the full precondition chain (see
 * `review.service.ts` header).
 */
export const createReviewHandler = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const user = requireAuth(req);
    const input = req.body as CreateReviewInput;

    const review = await reviewService.createReview(user.userId, input);

    sendCreated(res, review, 'Review created');
  },
);

/**
 * GET /reviews/me
 *
 * The authenticated customer's own review history. No status filter —
 * a customer sees their own pending / flagged / rejected reviews, same
 * as they see their own pending quote requests.
 */
export const listMyReviewsHandler = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const user = requireAuth(req);
    const query = parseListQuery(req);

    const page = await reviewService.listMyReviews(user.userId, query);

    sendPaginated(res, page, 'Reviews retrieved');
  },
);

/**
 * GET /reviews?providerId=<id>
 *
 * Public provider review list. Forces `status: 'published'` inside the
 * service — this endpoint has no way to leak a pending/flagged review.
 *
 * `providerId` is a required query param; missing → 422 from the route
 * layer. This handler assumes it's present.
 */
export const listProviderReviewsHandler = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    // The route-layer Zod schema guarantees `providerId` is a
    // non-empty string. If the guarantee ever weakens, the service's
    // filter builder will simply return an empty page — no 500.
    const providerId = readQueryString(req.query.providerId) ?? '';
    const query = parseListQuery(req);

    const page = await reviewService.listProviderReviews(providerId, query);

    sendPaginated(res, page, 'Reviews retrieved');
  },
);

/**
 * GET /reviews/:id
 *
 * Authenticated read of a single review. The service checks ownership
 * by role:
 *   - admin    → always allowed
 *   - customer → must own the review
 *   - provider → must be the review's subject
 *
 * A foreign review yields 404 (never 403) — the codebase-wide
 * ownership rule.
 */
export const getReviewHandler = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const user = requireAuth(req);
    const reviewId = req.params.id ?? '';

    const review = await reviewService.getReviewForUser(
      reviewId,
      user.userId,
      user.role,
    );

    sendSuccess(res, review, 'Review retrieved');
  },
);

/**
 * PATCH /reviews/:id
 *
 * Customer-only edit within the rolling 7-day window. The service
 * enforces the window and re-moderates the body if it changed.
 */
export const updateReviewHandler = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const user = requireAuth(req);
    const reviewId = req.params.id ?? '';
    const input = req.body as UpdateReviewInput;

    const review = await reviewService.updateReview(
      user.userId,
      reviewId,
      input,
    );

    sendSuccess(res, review, 'Review updated');
  },
);

/**
 * DELETE /reviews/:id
 *
 * Soft-delete the customer's own review. The row is preserved with
 * `status: 'removed'`; the unique partial index on `quotationId`
 * (filtered to `status !== 'removed'`) frees the key, so the customer
 * can leave a fresh review on the same quotation if they choose.
 *
 * Returns 200 with `data: {}` via `sendEmpty` — NOT a 204. The client
 * parses the success envelope unconditionally; a bodyless response
 * would break the parser. See the file header.
 */
export const deleteReviewHandler = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const user = requireAuth(req);
    const reviewId = req.params.id ?? '';

    await reviewService.deleteOwnReview(user.userId, reviewId);

    sendEmpty(res, 'Review deleted');
  },
);

/**
 * POST /reviews/:id/reply
 *
 * Provider-only. One reply per review — the service enforces
 * "cannot reply twice" and re-moderates the reply body.
 *
 * 201 because a reply is a created sub-resource (returned nested
 * inside the updated Review).
 */
export const replyToReviewHandler = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const user = requireAuth(req);
    const reviewId = req.params.id ?? '';
    const input = req.body as CreateReviewReplyInput;

    const review = await reviewService.replyToReview(
      user.userId,
      reviewId,
      input,
    );

    sendCreated(res, review, 'Reply posted');
  },
);

/**
 * POST /reviews/:id/flag
 *
 * Provider-of-the-review or admin. The service rejects the customer
 * (a customer cannot flag their own review) and rejects flagging a
 * non-published review. MVP note: the flag's `reason` / `note` are
 * accepted on the wire but not persisted — see `review.service.ts`
 * `flagReview` for the Phase 13 handoff.
 *
 * Returns 200 with `data: {}` via `sendEmpty` — the flag action
 * produces no resource to return (the review's status change is
 * observable via a subsequent GET). Same no-204 posture as DELETE.
 */
export const flagReviewHandler = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const user = requireAuth(req);
    const reviewId = req.params.id ?? '';
    const input = req.body as FlagReviewInput;

    await reviewService.flagReview(
      user.userId,
      user.role,
      reviewId,
      input,
    );

    sendEmpty(res, 'Review flagged');
  },
);