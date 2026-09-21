/**
 * @businessplus/api — cart routes
 *
 * Express router binding the cart handlers to their URLs, plus the
 * per-route middleware chain. Mirrors the shape of the other feature
 * routers: named export, `Router()` from express, inline middleware
 * per route, controller imported as a namespace.
 *
 * Mounting in the app (see routes/index.ts):
 *   router.use('/cart', cartRouter);   // router aggregator
 *   app.use('/api/v1', routes);        // app.ts
 *
 * Final URL layout (with the /api/v1 prefix):
 *
 *   GET    /api/v1/cart                    (authenticated)
 *   POST   /api/v1/cart/items              (authenticated, validated body)
 *   PATCH  /api/v1/cart/items/:itemId      (authenticated, validated body + param)
 *   DELETE /api/v1/cart/items/:itemId      (authenticated, validated param)
 *   POST   /api/v1/cart/clear              (authenticated)
 *
 * EVERY route is behind `authenticate`. Unlike catalog (public), the
 * cart is user-scoped state — a visitor with no account has nothing to
 * look at and cannot add anything to a nonexistent cart.
 *
 * NO `geoContext` HERE. It is already mounted globally at the `/api/v1`
 * prefix in `routes/index.ts`. The two handlers that need it
 * (`getCart`, `addItem`) read `req.geo.city.id` directly. Mounting it
 * again here would double the geo lookup for no benefit.
 *
 * MIDDLEWARE ORDER (mirrors auth/address/catalog)
 *
 *   authenticate  →  validateBody(schema)  →  validateParams(schema)  →  handler
 *
 *   `authenticate` runs FIRST so an unauthenticated request is rejected
 *   with 401 BEFORE we spend CPU parsing and validating its body. Reject
 *   cheap, reject early. Also the correct status: we cannot say "your
 *   payload is malformed" if we do not yet know who you are.
 *
 *   `validateBody` and `validateParams` run in that order because the
 *   body is the larger surface and the more common failure mode — a
 *   client that forgets to attach an `Authorization` header AND sends a
 *   bad body should be told about the auth problem first.
 *
 * ROUTE ORDERING — STATIC BEFORE PARAM
 *
 *   Express matches top-to-bottom, first-match wins. This file declares:
 *
 *     /items              BEFORE   /items/:itemId
 *     /clear              anywhere (no overlap with /items/*)
 *
 *   The `/items` and `/items/:itemId` pair is the classic trap: if the
 *   param route were declared first, `POST /cart/items` would match
 *   `:itemId = 'items'`, then `validateParams` would reject it as an
 *   invalid ObjectId — a confusing 422 on a request the developer
 *   thought was hitting the collection endpoint. The ordering rule
 *   prevents this class of bug entirely.
 */

import { Router } from 'express';

import { authenticate } from '../../shared/middleware/authenticate';
import { validateBody, validateParams } from '../../shared/middleware/validate';

import * as cartController from './cart.controller';
import {
  addItemSchema,
  itemIdParamSchema,
  updateItemSchema,
} from './cart.controller';

// ─────────────────────────────────────────────────────────────────────────────
// Router
// ─────────────────────────────────────────────────────────────────────────────

export const cartRouter = Router();

// ── Cart root: get (materialize) the cart ───────────────────────────────────

cartRouter.get(
  '/',
  authenticate,
  cartController.getCart,
);

// ── Item collection: add to cart ────────────────────────────────────────────
//
// Static `/items` route must be declared BEFORE the `:itemId` param
// route below — see file header.

cartRouter.post(
  '/items',
  authenticate,
  validateBody(addItemSchema),
  cartController.addItem,
);

// ── Item resource: edit and remove by id ────────────────────────────────────

cartRouter.patch(
  '/items/:itemId',
  authenticate,
  validateBody(updateItemSchema),
  validateParams(itemIdParamSchema),
  cartController.updateItem,
);

cartRouter.delete(
  '/items/:itemId',
  authenticate,
  validateParams(itemIdParamSchema),
  cartController.removeItem,
);

// ── Clear: empty the cart's items, keep the document ────────────────────────
//
// POST (not DELETE) because it is not removing the cart resource — it is
// emptying its contents. A future `DELETE /cart` would be a different
// operation (delete the whole document, release the city lock), used by
// the abandonment sweep, not exposed as a public endpoint.

cartRouter.post(
  '/clear',
  authenticate,
  cartController.clearCart,
);