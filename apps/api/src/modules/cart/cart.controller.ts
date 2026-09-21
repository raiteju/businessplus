/**
 * @businessplus/api — cart controller (HTTP layer)
 *
 * Thin HTTP adapters over `cart.service.ts`. Five endpoints:
 *
 *   GET    /api/v1/cart                    — get (materialize) current cart
 *   POST   /api/v1/cart/items              — add a service
 *   PATCH  /api/v1/cart/items/:itemId      — edit an item
 *   DELETE /api/v1/cart/items/:itemId      — remove an item
 *   POST   /api/v1/cart/clear              — empty the cart
 *
 * ALL routes authenticated. Unlike catalog, the cart is user-scoped
 * state — a visitor with no account has no cart to look at. The
 * routes file mounts `authenticate` on every route; this controller
 * calls `requireAuth(req)` once at the top of each handler.
 *
 * THE `req.geo` CONTRACT
 *
 *   `cityId` for `GET /cart` and `POST /cart/items` comes from
 *   `req.geo.city.id` — the global geoContext middleware has already
 *   resolved it. There is no client-supplied `cityId` anywhere: the
 *   contract explicitly excludes it from `AddToCartInput` precisely so
 *   a client cannot tell the server "add this Dubai service to my NYC
 *   cart" (which would fail anyway at the availability check, but the
 *   point is to fail at the right layer).
 *
 * `req.geo` is accessed with `req.geo!` because the type is optional
 * (per express.d.ts) but the middleware is globally mounted. The
 * non-null assertion is documented at each site.
 *
 * WHAT THIS FILE OWNS
 *
 *   1. Zod schemas for the two mutating bodies. Exported for the
 *      routes file to wire through `validateBody`. Same discipline as
 *      catalog.controller.ts.
 *
 *   2. The `itemId` param schema. Same slug-format discipline we
 *      applied to catalog slugs — a bad id is rejected with 422
 *      before any service-layer work happens.
 *
 *   3. Response envelope composition. Every response wraps the cart
 *      under `{ cart }` — additive growth without breaking clients.
 *
 * WHAT THIS FILE DOES NOT DO
 *
 *   - No DB access. Service layer only.
 *   - No wire mapping. Service owns storage→wire.
 *   - No async try/catch. `asyncHandler` forwards rejections.
 *   - No validation imports. The routes file composes
 *     `validateBody` / `validateParams` around these handlers.
 */

import { z } from 'zod';

import { asyncHandler } from '../../shared/core/asyncHandler';
import { sendCreated, sendSuccess } from '../../shared/core/ApiResponse';
import { requireAuth } from '../../shared/middleware/authenticate';

import * as cartService from './cart.service';

import type { RequestHandler } from 'express';

// ─────────────────────────────────────────────────────────────────────────────
// Schemas — exported for the routes file to wire into middleware
// ─────────────────────────────────────────────────────────────────────────────

/**
 * MongoDB ObjectId format — 24 lowercase hex chars. Used for the
 * `serviceId` in AddToCartInput and the `:itemId` path param.
 */
const objectIdString = z
  .string()
  .trim()
  .regex(/^[a-fA-F0-9]{24}$/, 'must be a 24-character ObjectId');

/**
 * `formData` — the loose shape the cart layer accepts. Values are
 * strings (single-value fields) or arrays of strings (multi-select
 * fields). Deeper validation against the service's FormSchema happens
 * at submit time (Phase 5, quote-request service).
 *
 * The `.record()` wrapper means we accept any string key. A future
 * tightening could restrict to a maximum number of keys or a maximum
 * value length — not needed yet, and the model-level `validateFormData`
 * already rejects nested objects and non-string leaves.
 */
const formDataSchema = z.record(
  z.string(),
  z.union([z.string(), z.array(z.string())]),
);

/**
 * `POST /cart/items`.
 *
 * Note the absence of `categoryId` and `cityId` — both are derived
 * server-side (from the service snapshot and the request's GeoContext
 * respectively). Trusting the client for either would invite
 * inconsistency.
 */
export const addItemSchema = z.object({
  serviceId: objectIdString,
  formData: formDataSchema,
  attachmentPublicIds: z.array(z.string().min(1)).max(5).optional(),
});

export type AddItemBody = z.infer<typeof addItemSchema>;

/**
 * `PATCH /cart/items/:itemId`.
 *
 * Partial update — omitted fields retain their current values. At
 * least one field must be present; an empty `{}` PATCH is a client
 * bug and returns 422 (same convention as the address module).
 */
export const updateItemSchema = z
  .object({
    formData: formDataSchema.optional(),
    attachmentPublicIds: z.array(z.string().min(1)).max(5).optional(),
  })
  .refine(
    (obj) => obj.formData !== undefined || obj.attachmentPublicIds !== undefined,
    { message: 'At least one field is required' },
  );

export type UpdateItemBody = z.infer<typeof updateItemSchema>;

/**
 * `:itemId` path param. The item id is a String field on the model
 * generated from an ObjectId — so the format is the same 24-char hex.
 * Validating the format up front means the repository's `$pull` /
 * positional update never sees a malformed id.
 */
export const itemIdParamSchema = z.object({
  itemId: objectIdString,
});

type ItemIdParam = z.infer<typeof itemIdParamSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Param reader — single localized cast
// ─────────────────────────────────────────────────────────────────────────────

function readItemId(req: { params: unknown }): string {
  const { itemId } = req.params as ItemIdParam;
  return itemId;
}

// ─────────────────────────────────────────────────────────────────────────────
// Handlers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * `GET /api/v1/cart`
 *
 * Authenticated. Returns the caller's cart, materializing an empty one
 * on first access. `cityId` comes from the request's resolved geo
 * context — see file header.
 *
 * `req.geo!` is safe because geoContext is mounted globally at
 * `/api/v1` in routes/index.ts and always resolves a city (or throws
 * before reaching this handler).
 */
export const getCart: RequestHandler = asyncHandler(async (req, res) => {
  const { userId } = requireAuth(req);
  const cart = await cartService.getCartForUser(userId, req.geo!.city.id);
  sendSuccess(res, { cart }, 'Cart fetched');
});

/**
 * `POST /api/v1/cart/items`
 *
 * Authenticated. Adds a service to the caller's cart. 201 with the
 * updated cart so the frontend can render without a follow-up GET.
 */
export const addItem: RequestHandler = asyncHandler(async (req, res) => {
  const { userId } = requireAuth(req);
  const body = req.body as AddItemBody;
  const cart = await cartService.addItemToCart(userId, req.geo!.city.id, {
    serviceId: body.serviceId,
    formData: body.formData,
    attachmentPublicIds: body.attachmentPublicIds,
  });
  sendCreated(res, { cart }, 'Item added to cart');
});

/**
 * `PATCH /api/v1/cart/items/:itemId`
 *
 * Authenticated. Partial update. Empty body rejected by the schema's
 * `.refine()`. 404 on foreign or unknown item id.
 */
export const updateItem: RequestHandler = asyncHandler(async (req, res) => {
  const { userId } = requireAuth(req);
  const body = req.body as UpdateItemBody;
  const cart = await cartService.updateCartItem(userId, readItemId(req), {
    formData: body.formData,
    attachmentPublicIds: body.attachmentPublicIds,
  });
  sendSuccess(res, { cart }, 'Cart item updated');
});

/**
 * `DELETE /api/v1/cart/items/:itemId`
 *
 * Authenticated. Removing a nonexistent item id is idempotent (see
 * cart.service.ts) — the response is the updated cart, not a 404. A
 * 404 IS returned when the user has no cart at all, which is a
 * different "nothing to operate on" case.
 *
 * Returns the updated cart (200), not an empty body — the frontend
 * uses this response to update local state without a follow-up GET.
 */
export const removeItem: RequestHandler = asyncHandler(async (req, res) => {
  const { userId } = requireAuth(req);
  const cart = await cartService.removeCartItem(userId, readItemId(req));
  sendSuccess(res, { cart }, 'Cart item removed');
});

/**
 * `POST /api/v1/cart/clear`
 *
 * Authenticated. Empties the items array, keeps the cart document
 * (and its city lock). Returns the emptied cart.
 */
export const clearCart: RequestHandler = asyncHandler(async (req, res) => {
  const { userId } = requireAuth(req);
  const cart = await cartService.clearCartForUser(userId);
  sendSuccess(res, { cart }, 'Cart cleared');
});