/**
 * @businessplus/api — quote-request controller (HTTP layer)
 *
 * Thin HTTP adapters over `quote-request.service.ts`. Four endpoints:
 *
 *   POST /api/v1/quote-requests                             — submit the current cart as a new request
 *   GET  /api/v1/quote-requests                             — paginated list of the caller's requests
 *   GET  /api/v1/quote-requests/:id                         — one request (ownership-scoped)
 *   POST /api/v1/quote-requests/:qrId/items/:itemId/complete — Phase 11: mark one awarded item complete
 *
 * ALL routes authenticated. Quote requests are user-scoped state — an
 * anonymous visitor has no cart and therefore nothing to submit, and
 * the dashboard list/detail are always "mine" views.
 *
 * `req.geo` CONTRACT
 *
 *   `POST` needs `req.geo.city` because submission locks the request
 *   to the caller's current city (the service also re-validates that
 *   the target address belongs to that city). `req.geo!` is safe
 *   because `geoContext` is mounted globally at `/api/v1` in
 *   `routes/index.ts` and always resolves a city (or throws before
 *   reaching any handler). Same discipline as cart.controller.ts.
 *
 * RESPONSE ENVELOPE
 *
 *   Per `@businessplus/shared-types/api.ts`, `Paginated<T>` is designed
 *   to sit directly inside `ApiSuccessResponse.data` — so the list
 *   handler does NOT wrap it under an extra key. The single-resource,
 *   submit, and completion handlers likewise return their payload
 *   directly. This keeps the client contract uniform: `res.data` IS
 *   the resource.
 *
 * WHAT THIS FILE OWNS
 *
 *   1. Zod schemas for the submit body, the list query, and the two
 *      path-param shapes (`:id` for single-resource reads; `:qrId` +
 *      `:itemId` for the Phase 11 completion endpoint). Exported for
 *      the routes file to wire through `validateBody` / `validateQuery`
 *      / `validateParams`.
 *
 *   2. The `readId` / `readQuery` / `readItemParams` param readers —
 *      single localized casts where the middleware contract says "this
 *      is already validated".
 *
 *   3. Response envelope composition.
 *
 * WHAT THIS FILE DOES NOT DO
 *
 *   - No DB access. Service layer only.
 *   - No wire mapping. Service owns storage → wire.
 *   - No async try/catch. `asyncHandler` forwards rejections.
 *   - No `normalizePagination` re-implementation — the shared helper
 *     handles clamping and whitelisting.
 *
 * PHASE 11 — COMPLETION ENDPOINT
 *
 *   `POST /:qrId/items/:itemId/complete` is the customer-facing half
 *   of the Option C job-completion flow. The auto-complete sweep (a
 *   worker job, Phase 11 File 9) calls the same service primitive with
 *   `completionSource: 'auto'`; this HTTP path uses `'customer'`.
 *
 *   The endpoint is deliberately nested under `/quote-requests/:qrId/
 *   items/:itemId/...` — the item is a subdocument of the request, so
 *   the URL reflects the ownership hierarchy. A flat `/items/:itemId`
 *   route would have required a lookup to find the parent QR just to
 *   check ownership.
 */

import { z } from 'zod';

import { normalizePagination } from '@businessplus/shared-config';

import { asyncHandler } from '../../shared/core/asyncHandler';
import { sendCreated, sendSuccess } from '../../shared/core/ApiResponse';
import { requireAuth } from '../../shared/middleware/authenticate';

import * as quoteRequestService from './quote-request.service';

import type { RequestHandler } from 'express';
import type { CreateQuoteRequestInput } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Schemas — exported for the routes file to wire into middleware
// ─────────────────────────────────────────────────────────────────────────────

/**
 * MongoDB ObjectId format — 24 lowercase (or uppercase) hex chars.
 * Matches the cart module's `objectIdString`; duplicated intentionally
 * so each module owns its own validation boundary and we avoid a
 * "helpers" grab-bag file.
 */
const objectIdString = z
  .string()
  .trim()
  .regex(/^[a-fA-F0-9]{24}$/, 'must be a 24-character ObjectId');

/**
 * The full lifecycle union of `QuoteRequestStatus` from shared-types.
 * Kept literal here (not imported as a `z.enum`) so the wire contract
 * stays a source of truth and this file fails to compile if the union
 * ever drops a member.
 */
const quoteRequestStatusSchema = z.enum([
  'active',
  'in_review',
  'awarded',
  'completed',
  'cancelled',
  'expired',
]);

/**
 * `POST /quote-requests`.
 *
 * `addressId` is required and format-checked here; ownership and
 * city-match are re-validated in the service (defence in depth — a
 * valid ObjectId is not the same as "belongs to me").
 *
 * `customerNote` is capped at 2000 chars. The moderation pipeline
 * (Phase 6) will additionally redact contact info, but the length
 * bound belongs at the schema boundary.
 */
export const createQuoteRequestSchema = z.object({
  addressId: objectIdString,
  customerNote: z.string().trim().min(1).max(2000).optional(),
});

export type CreateQuoteRequestBody = z.infer<typeof createQuoteRequestSchema>;

/**
 * `GET /quote-requests`.
 *
 * Pagination fields are coerced from query strings. `sortBy`/
 * `sortOrder` are accepted for forward-compatibility with the shared
 * pagination contract; the service currently sorts by `createdAt desc`
 * and will honour explicit sort params when that feature lands.
 */
export const listQuoteRequestsQuerySchema = z.object({
  status: quoteRequestStatusSchema.optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).optional(),
  sortBy: z.string().trim().min(1).optional(),
  sortOrder: z.enum(['asc', 'desc']).optional(),
});

export type ListQuoteRequestsQuery = z.infer<
  typeof listQuoteRequestsQuerySchema
>;

/**
 * `:id` path param for `GET /quote-requests/:id`.
 */
export const quoteRequestIdParamSchema = z.object({
  id: objectIdString,
});

type QuoteRequestIdParam = z.infer<typeof quoteRequestIdParamSchema>;

/**
 * `:qrId` + `:itemId` path params for
 * `POST /quote-requests/:qrId/items/:itemId/complete`.
 *
 * `:qrId` matches the parent mount's `:qrId` segment — the same name
 * used by the nested quotation-list sub-router (`/quote-requests/
 * :qrId/items/:itemId/quotations`), so both routes' captured segments
 * carry consistent names. `:itemId` is the subdocument id (a hex
 * string, NOT an ObjectId — see `QuoteRequest.model.ts` for why item
 * ids are strings). The regex here deliberately accepts the same hex
 * shape as the model's default generator produces, which is what
 * every real item id looks like.
 */
export const quoteRequestItemParamsSchema = z.object({
  qrId: objectIdString,
  itemId: objectIdString,
});

type QuoteRequestItemParams = z.infer<typeof quoteRequestItemParamsSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Param readers — single localized casts
// ─────────────────────────────────────────────────────────────────────────────

function readId(req: { params: unknown }): string {
  const { id } = req.params as QuoteRequestIdParam;
  return id;
}

function readQuery(req: { query: unknown }): ListQuoteRequestsQuery {
  return req.query as ListQuoteRequestsQuery;
}

function readItemParams(req: { params: unknown }): QuoteRequestItemParams {
  return req.params as QuoteRequestItemParams;
}

// ─────────────────────────────────────────────────────────────────────────────
// Handlers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * `POST /api/v1/quote-requests`
 *
 * Authenticated. Converts the caller's current cart into a durable
 * quote request. 201 with the submission result — includes the new
 * `quoteRequestId`, the human `refNumber`, the accepted item count,
 * and any per-item warnings produced by soft validation.
 *
 * Errors (thrown by the service, shaped by `errorHandler`):
 *   - 404 — target address not found / not owned by caller
 *   - 422 — empty cart, cart too large, address in a different city,
 *           or all items rejected by validation
 */
export const createQuoteRequest: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const body = req.body as CreateQuoteRequestBody;

    const input: CreateQuoteRequestInput =
      body.customerNote !== undefined
        ? { addressId: body.addressId, customerNote: body.customerNote }
        : { addressId: body.addressId };

    const result = await quoteRequestService.submitCartAsQuoteRequest(
      userId,
      req.geo!.city,
      input,
    );

    sendCreated(res, result, 'Quote request submitted');
  },
);

/**
 * `GET /api/v1/quote-requests`
 *
 * Authenticated. Returns a page of the caller's quote requests in
 * dashboard-summary form. Response `data` is the `Paginated<
 * QuoteRequestSummary>` shape directly — not wrapped — per the
 * envelope contract in shared-types.
 *
 * Pagination is normalized via the shared `normalizePagination`
 * helper so `?pageSize=999999` clamps silently rather than 422s.
 */
export const listQuoteRequests: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const query = readQuery(req);

    const paging = normalizePagination(query);

    const page = await quoteRequestService.listQuoteRequestsForCustomer(
      userId,
      {
        status: query.status,
        page: paging.page,
        pageSize: paging.pageSize,
      },
    );

    sendSuccess(res, page, 'Quote requests fetched');
  },
);

/**
 * `GET /api/v1/quote-requests/:id`
 *
 * Authenticated. Returns the full request — items, address snapshot,
 * status rollups. Ownership is enforced in the service (foreign id
 * yields 404, not 403, to avoid leaking existence).
 */
export const getQuoteRequest: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const quoteRequest = await quoteRequestService.getQuoteRequestForCustomer(
      readId(req),
      userId,
    );
    sendSuccess(res, quoteRequest, 'Quote request fetched');
  },
);

/**
 * `POST /api/v1/quote-requests/:qrId/items/:itemId/complete`
 *
 * Authenticated. Marks ONE awarded item complete. Returns the full
 * updated `QuoteRequest` so the client re-renders from a single
 * authoritative response — same posture as `getQuoteRequest`.
 *
 * Idempotent: a second call on an already-completed item returns the
 * current state without error. See `quote-request.service.ts`
 * `markItemComplete` for the flow (state guard + atomic item write +
 * always-attempted request rollup).
 *
 * Errors (thrown by the service, shaped by `errorHandler`):
 *   - 404 — QR missing or foreign; item not found on QR; concurrent
 *           write moved the item between read and update
 *   - 422 `ITEM_NOT_COMPLETABLE` — item is `pending`, `quotations_
 *           received`, or `cancelled` (only `awarded` and `completed`
 *           are legal input states)
 */
export const markItemComplete: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const { qrId, itemId } = readItemParams(req);

    const updated = await quoteRequestService.markItemComplete(
      qrId,
      itemId,
      userId,
    );

    sendSuccess(res, updated, 'Item marked complete');
  },
);