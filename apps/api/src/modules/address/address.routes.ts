/**
 * @businessplus/api — address routes
 *
 * Express router binding the address handlers to their URLs, plus the
 * per-route middleware chain. Mirrors the shape of `auth.routes.ts` and
 * `geo.routes.ts`: named export, `Router()` from express, inline
 * middleware per route, controller imported as a namespace.
 *
 * Mounting in the app (see routes/index.ts):
 *   router.use('/addresses', addressRouter);   // router aggregator
 *   app.use('/api/v1', routes);                 // app.ts
 *
 * Final URL layout (with the /api/v1 prefix):
 *
 *   GET    /api/v1/addresses         (authenticated)
 *   POST   /api/v1/addresses         (authenticated, validated body)
 *   GET    /api/v1/addresses/:id     (authenticated)
 *   PATCH  /api/v1/addresses/:id     (authenticated, validated body)
 *   DELETE /api/v1/addresses/:id     (authenticated)
 *
 * EVERY route is behind `authenticate`. There is no public address
 * surface — a user can only ever read/write their own book. Ownership
 * scoping happens in the repository via `userId`; the router just
 * guarantees `req.user` is populated before any handler runs.
 *
 * MIDDLEWARE ORDER (mirrors auth.routes.ts)
 *
 *   authenticate  →  validateBody(schema)  →  handler
 *
 * Order is not arbitrary. `authenticate` runs first so an unauthenticated
 * request is rejected with 401 BEFORE we spend CPU parsing its body with
 * Zod. In real-world APIs, this is the standard convention — reject
 * cheap, reject early. The 401 is also the correct status code: we
 * cannot say "your payload is malformed" if we do not yet know who you
 * are. Auth is a precondition, not a peer check.
 *
 * ROUTE ORDERING (important for future edits)
 *
 *   Express matches routes top-to-bottom, first-match wins. When you
 *   later add a static sub-path (e.g. `/default` to fetch the user's
 *   default address), it MUST be declared BEFORE `/:id`, or `/:id` will
 *   swallow the static segment as an id. This is the single most common
 *   Express routing bug — the current file has no static sub-paths, so
 *   the ordering is currently trivial, but the comment is here as a
 *   pre-emptive warning.
 */

import { Router } from 'express';

import { authenticate } from '../../shared/middleware/authenticate';
import { validateBody } from '../../shared/middleware/validate';

import * as addressController from './address.controller';
import { createAddressSchema, updateAddressSchema } from './address.controller';

// ─────────────────────────────────────────────────────────────────────────────
// Router
// ─────────────────────────────────────────────────────────────────────────────

export const addressRouter = Router();

// ── Collection routes: list and create ──────────────────────────────────────

addressRouter.get('/',
  authenticate,
  addressController.list,
);

addressRouter.post(
  '/',
  authenticate,
  validateBody(createAddressSchema),
  addressController.create,
);

// ── Item routes: read, update, delete by id ─────────────────────────────────
//
// All three share the `/:id` segment. See file header for the ordering
// rule that will matter once static sub-paths are added.

addressRouter.get(
  '/:id',
  authenticate,
  addressController.getOne,
);

addressRouter.patch(
  '/:id',
  authenticate,
  validateBody(updateAddressSchema),
  addressController.update,
);

addressRouter.delete(
  '/:id',
  authenticate,
  addressController.remove,
);