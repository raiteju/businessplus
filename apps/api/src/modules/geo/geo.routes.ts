/**
 * @businessplus/api — geo routes
 *
 * Express router that binds the geo handlers to their URLs, plus the
 * per-route middleware chain. Mirrors the shape of `auth.routes.ts`:
 * named export, `Router()` from express, inline middleware per route,
 * controller imported as a namespace.
 *
 * Mounting in the app (see routes/index.ts):
 *   router.use('/geo', geoRouter);       // router aggregator
 *   app.use('/api/v1', routes);          // app.ts
 *
 * Final URL layout (with the /api/v1 prefix):
 *
 *   GET    /api/v1/geo/countries                      (public)
 *   GET    /api/v1/geo/cities?countryCode=<ISO-A2>    (public)
 *
 * WHY NO `authenticate` / `optionalAuthenticate` / `geoContext` HERE
 *
 *   These are pre-login endpoints. The city switcher on web and mobile
 *   must render before a user has signed in, and calling `geoContext`
 *   on them would be circular — the client calls `/geo/cities`
 *   precisely BECAUSE it does not yet have a resolved city. Auth and
 *   geo context are attached to feature routers that need them
 *   (addresses, quotes, orders), not to the discovery surface.
 *
 *   This also means `GET /geo/cities` cannot 401 on a stale token —
 *   there is no auth middleware to reject it. A client with an expired
 *   access token can still fetch the city list. That is intentional.
 *
 * MIDDLEWARE ORDER
 *
 *   validateQuery(schema)  →  handler
 *
 *   `validateQuery` runs before the handler and replaces `req.query`
 *   with the parsed value. Without it, `req.query.countryCode` is
 *   `undefined`-typed at runtime for a missing param and the handler's
 *   cast would silently lie. The routes file is the enforcement point
 *   for that coupling; the controller documents it in a comment.
 */

import { Router } from 'express';

import { validateQuery } from '../../shared/middleware/validate';

import * as geoController from './geo.controller';
import { listCitiesQuerySchema } from './geo.controller';

// ─────────────────────────────────────────────────────────────────────────────
// Router
// ─────────────────────────────────────────────────────────────────────────────

export const geoRouter = Router();

// ── Public: country list ────────────────────────────────────────────────────

geoRouter.get('/countries', geoController.listCountries);

// ── Public: cities within a country ─────────────────────────────────────────
//
// The query schema lives next to its handler in geo.controller.ts —
// importing it here keeps the routes file as pure wiring. If the
// schema moves to a dedicated validators/ folder later, only this
// import path changes.

geoRouter.get(
  '/cities',
  validateQuery(listCitiesQuerySchema),
  geoController.listCities,
);