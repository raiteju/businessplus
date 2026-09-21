/**
 * @businessplus/api — quotation customer controller (HTTP layer)
 *
 * Thin HTTP adapters over `quotation-customer.service.ts`. Five
 * customer-facing endpoints:
 *
 *   GET    /api/v1/quote-requests/:qrId/items/:itemId/quotations
 *   POST   /api/v1/quotations/:id/view
 *   PATCH  /api/v1/quotations/:id/best-value
 *   POST   /api/v1/quotations/:id/reject
 *   POST   /api/v1/quotations/:id/accept
 *
 * ALL routes authenticated AND restricted to `role: 'customer'`.
 * Ownership is enforced in the service by comparing the caller's
 * `userId` against the parent quote request's `customerId`. A foreign
 * quotation yields 404, not 403 — same discipline as the provider
 * side. See `quotation-customer.service.ts` for the reasoning.
 *
 * ═════════════════════════════════════════════════════════════════════
 * URL SCHEME (OPTION B — FLAT ACTIONS, NESTED LIST)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The list endpoint is nested under the quote request because
 *   "quotations for item X on request Y" is a query scoped by both
 *   IDs. The action endpoints are flat — the `:id` alone resolves the
 *   quotation, and the service derives the parent QR and item from it.
 *   Same discipline as `provider/quotations/:id`.
 *
 *   The nesting is achieved at the ROUTER level, not here. This
 *   controller reads `req.params.qrId` and `req.params.itemId`
 *   assuming a `mergeParams: true` router in the parent — a
 *   coordination documented at the mount site.
 *
 * ═════════════════════════════════════════════════════════════════════
 * RESPONSE ENVELOPE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Every endpoint returns 200 with `data` as the wire resource — a
 *   `Quotation`, an array of `Quotation`, or the accept wrapper
 *   `{ quotation, siblingsRejected }`. None of these CREATE a new
 *   top-level resource, so none use `sendCreated`.
 *
 *   The list endpoint returns the raw array, not a `Paginated<...>`
 *   wrapper: an item's bid count is bounded by the 3-Match target size
 *   and cannot realistically warrant pagination. If that ever changes,
 *   swap to a paginated variant — a one-endpoint change.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHAT THIS FILE OWNS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   1. Zod schemas for the path params and the two bodies with input.
 *      Exported for the routes file to wire through
 *      `validateParams` / `validateBody`.
 *
 *   2. Request readers — single localized casts where the middleware
 *      contract says "this is already validated".
 *
 *   3. Response envelope composition.
 *
 * WHAT THIS FILE DOES NOT DO
 *
 *   - No DB access. Service layer only.
 *   - No wire mapping. Service owns storage → wire.
 *   - No async try/catch. `asyncHandler` forwards rejections.
 *   - No ownership check. The service owns it (via
 *     `quoteRequestRepo.findByIdForCustomer`).
 */

import { z } from 'zod';

import { asyncHandler } from '../../shared/core/asyncHandler';
import { sendSuccess } from '../../shared/core/ApiResponse';
import { requireAuth } from '../../shared/middleware/authenticate';

import * as quotationCustomerService from './quotation-customer.service';

import type { RequestHandler } from 'express';

// ─────────────────────────────────────────────────────────────────────────────
// Schemas — exported for the routes file to wire into middleware
// ─────────────────────────────────────────────────────────────────────────────

/**
 * MongoDB ObjectId format — 24 hex characters. Same regex used by
 * `provider.controller.ts`, `quote-request.controller.ts`, and
 * `quotation.controller.ts`. Duplicated rather than shared: each
 * module owns its own validation boundary (see the codebase's "no
 * shared helpers grab-bag" discipline).
 */
const objectIdString = z
  .string()
  .trim()
  .regex(/^[a-fA-F0-9]{24}$/, 'must be a 24-character ObjectId');

/**
 * `:id` path param for every action endpoint. Names the quotation by
 * its primary key.
 */
export const quotationIdParamSchema = z.object({
  id: objectIdString,
});

type QuotationIdParam = z.infer<typeof quotationIdParamSchema>;

/**
 * `:qrId` + `:itemId` path params for the list endpoint. The router
 * that mounts this schema must use `mergeParams: true` — see the file
 * header.
 */
export const itemQuotationsParamsSchema = z.object({
  qrId: objectIdString,
  itemId: objectIdString,
});

type ItemQuotationsParams = z.infer<typeof itemQuotationsParamsSchema>;

/**
 * Body for `POST /quotations/:id/reject`. Reason is optional and
 * currently NOT persisted (the model has no `rejectReason` field — see
 * the service file header). Accepted here so the API shape matches the
 * wire contract; a future phase can start persisting it without a
 * breaking change.
 *
 * Max length 500 is a defensive cap — the contract does not mandate
 * one, but a rejection reason is a short note, not an essay.
 */
export const rejectQuotationBodySchema = z.object({
  reason: z.string().trim().min(1).max(500).optional(),
});

type RejectQuotationBody = z.infer<typeof rejectQuotationBodySchema>;

/**
 * Body for `PATCH /quotations/:id/best-value`. A single boolean; the
 * flag is orthogonal to status per the wire contract.
 *
 * The endpoint is PATCH because it updates one field of an existing
 * resource. A PUT would imply full replacement, which would require
 * re-sending the entire quotation — wrong ergonomics for a toggle.
 */
export const setBestValueBodySchema = z.object({
  isBestValue: z.boolean(),
});

type SetBestValueBody = z.infer<typeof setBestValueBodySchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Param / body readers — single localized casts
// ─────────────────────────────────────────────────────────────────────────────

function readId(req: { params: unknown }): string {
  const { id } = req.params as QuotationIdParam;
  return id;
}

function readItemParams(req: { params: unknown }): ItemQuotationsParams {
  return req.params as ItemQuotationsParams;
}

function readRejectBody(req: { body: unknown }): RejectQuotationBody {
  return req.body as RejectQuotationBody;
}

function readBestValueBody(req: { body: unknown }): SetBestValueBody {
  return req.body as SetBestValueBody;
}

// ─────────────────────────────────────────────────────────────────────────────
// Handlers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * `GET /api/v1/quote-requests/:qrId/items/:itemId/quotations`
 *
 * Authenticated + customer-only. Returns every quotation submitted
 * for one item on the caller's own quote request, newest first.
 *
 * Errors:
 *   - 404 `QUOTE_REQUEST_NOT_FOUND` — QR missing or foreign.
 *   - 404 `ITEM_NOT_FOUND`          — item not on the QR.
 */
export const listQuotationsForItem: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const params = readItemParams(req);

    const quotations = await quotationCustomerService.listQuotationsForItem(
      params.qrId,
      params.itemId,
      userId,
    );

    sendSuccess(res, quotations, 'Quotations fetched');
  },
);

/**
 * `POST /api/v1/quotations/:id/view`
 *
 * Authenticated + customer-only. Marks a quotation as viewed. Safe to
 * call repeatedly — a second call on an already-viewed quotation is a
 * no-op. Does NOT refresh `viewedAt` on repeat calls (see the service
 * for the "first opened" semantics).
 *
 * Errors:
 *   - 404 `QUOTATION_NOT_FOUND` — quotation missing or foreign.
 */
export const viewQuotation: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const id = readId(req);

    const quotation = await quotationCustomerService.viewQuotation(id, userId);

    sendSuccess(res, quotation, 'Quotation marked viewed');
  },
);

/**
 * `PATCH /api/v1/quotations/:id/best-value`
 *
 * Authenticated + customer-only. Toggles the "Best Value" flag.
 * Orthogonal to status — a quotation can be best-value and rejected,
 * or best-value and accepted. Only in-flight quotations are
 * toggleable.
 *
 * Errors:
 *   - 404 `QUOTATION_NOT_FOUND`     — quotation missing or foreign.
 *   - 422 `QUOTATION_NOT_IN_FLIGHT` — quotation is terminal.
 */
export const toggleBestValue: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const id = readId(req);
    const body = readBestValueBody(req);

    const quotation = await quotationCustomerService.toggleBestValue(
      id,
      userId,
      body.isBestValue,
    );

    sendSuccess(res, quotation, 'Best-value flag updated');
  },
);

/**
 * `POST /api/v1/quotations/:id/reject`
 *
 * Authenticated + customer-only. Rejects a single quotation. Does NOT
 * cascade — see the service file header ("THE FIVE OPERATIONS"). The
 * related LeadAssignment is only marked `lost` when the customer
 * awards a WINNER, not when they reject a bid.
 *
 * Errors:
 *   - 404 `QUOTATION_NOT_FOUND`     — quotation missing or foreign.
 *   - 422 `QUOTATION_NOT_REJECTABLE` — quotation is terminal (accepted
 *                                      / withdrawn / expired); a
 *                                      quotation already in `rejected`
 *                                      is an idempotent no-op, not
 *                                      an error.
 */
export const rejectQuotation: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const id = readId(req);
    const body = readRejectBody(req);

    const quotation = await quotationCustomerService.rejectQuotation(
      id,
      userId,
      body.reason,
    );

    sendSuccess(res, quotation, 'Quotation rejected');
  },
);

/**
 * `POST /api/v1/quotations/:id/accept`
 *
 * Authenticated + customer-only. THE AWARD. Cascades across four
 * collections — see `quotation-customer.service.ts` for the full
 * sequence. Idempotent: a re-run after partial failure returns the
 * current state without repeating side effects.
 *
 * Takes NO body (`AcceptQuotationInput = Record<string, never>` in
 * the wire contract). The URL identifies the target.
 *
 * Errors:
 *   - 404 `QUOTE_REQUEST_NOT_FOUND`  — parent QR missing or foreign.
 *   - 404 `ITEM_NOT_FOUND`           — item missing on the QR.
 *   - 404 `QUOTATION_NOT_FOUND`      — quotation missing or foreign.
 *   - 409 `ITEM_ALREADY_AWARDED`     — item awarded to a DIFFERENT
 *                                       quotation.
 *   - 422 `QUOTE_REQUEST_CLOSED`     — parent QR is cancelled or
 *                                       expired.
 *   - 422 `QUOTATION_NOT_ACCEPTABLE` — quotation is terminal (rejected
 *                                       / withdrawn / expired).
 */
export const acceptQuotation: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const id = readId(req);

    const result = await quotationCustomerService.acceptQuotation(id, userId);

    sendSuccess(res, result, 'Quotation accepted');
  },
);