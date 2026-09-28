/**
 * @businessplus/api — upload routes
 *
 * Route table for the upload module. Four endpoints today:
 *
 *   POST   /uploads/sign      signature generation (Cloudinary direct)
 *   POST   /uploads/record    register a completed Cloudinary upload
 *   GET    /uploads/mine      the caller's own asset library (paginated)
 *   DELETE /uploads/:id       destroy bytes + soft-delete the row
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY A SEPARATE ROUTER (NOT A HANDLER IN ANOTHER MODULE)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Uploads are a cross-cutting concern — a customer attaches a photo
 *   to a cart item today; a provider will attach verification
 *   documents in a future slice; an admin may attach a moderation
 *   note in Phase 13. None of those features OWN the upload flow.
 *
 *   Putting the endpoints under `/uploads/*` as its own router means:
 *
 *     - The signature contract has one home. If Cloudinary's signing
 *       requirements change (new required field, a policy change),
 *       only this module moves.
 *
 *     - Every consuming feature references the same endpoint URL.
 *       There is no "the cart module's upload endpoint" and "the
 *       provider module's upload endpoint" — there is ONE upload
 *       module, and N features call it.
 *
 *     - The auth posture is uniform. Every upload is
 *       signed-in-only; role-specific upload flows (if any ever
 *       exist) would add `authorize(...)` per route, not per
 *       feature.
 *
 * ═════════════════════════════════════════════════════════════════════
 * MIDDLEWARE CHAIN — `authenticate` FIRST, THEN `validate*`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Order is deliberate:
 *
 *     1. `authenticate` — rejects a signed-out request with 401
 *        BEFORE we spend any cycles validating the body. A public
 *        attacker who POSTs garbage JSON to `/uploads/sign` gets a
 *        401 in ~1ms (JWT signature check on an absent cookie is
 *        the fastest possible failure). If validation ran first, the
 *        same request would consume a Zod parse before failing.
 *
 *     2. `validate*` — parses and validates the relevant request
 *        slice against a Zod schema. On success, replaces the slice
 *        with the parsed, narrowed object. On failure, throws a 422
 *        with the schema's error messages.
 *
 *     3. The handler — the controller.
 *
 *   No `authorize(...)` gate on any route. Uploads are available to
 *   every signed-in role — the registry is user-scoped, not
 *   role-scoped. Ownership of a row is enforced by the SERVICE, not
 *   by a route-level role gate. See `media.controller.ts` file
 *   header "NO ROLE GATE -- WHY".
 *
 * ═════════════════════════════════════════════════════════════════════
 * NO `optionalAuthenticate` / `geoContext` RE-MOUNT
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Per §5 of the master handoff, cross-cutting middleware
 *   (`optionalAuthenticate`, `geoContext`) is mounted ONCE at the
 *   top-level router aggregator (`routes/index.ts`). Feature routers
 *   MUST NOT re-mount either — that would cause duplicate JWT
 *   verification and duplicate geo lookups on every request.
 *
 *   This module's routes therefore mount ONLY what's feature-
 *   specific: the strict `authenticate` gate and validation.
 *
 * ═════════════════════════════════════════════════════════════════════
 * STATIC PATHS BEFORE PARAM PATHS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   §26 rule: declare static paths before parameterized ones. In this
 *   file:
 *
 *     /sign       static
 *     /record     static
 *     /mine       static
 *     /:id        param (DELETE only) — declared LAST
 *
 *   If `/:id` were declared before `/sign`, a request to
 *   `POST /uploads/sign` would never reach the sign handler — Express
 *   would match the first route whose method+path signature fits, and
 *   `POST /:id` would fire with `id = 'sign'`. The controller's param
 *   validator would then 422 on a legitimate URL. Declaration order is
 *   the fix; no ambiguity remains.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY `POST /sign` IS `POST` AND NOT `GET`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The signature depends on a server-generated `timestamp`. Each
 *   call produces a DIFFERENT result. That's the opposite of what a
 *   GET is supposed to be — GET implies idempotence and cacheability,
 *   neither of which applies here. CDNs and browsers would cache a
 *   GET response and hand the client a stale signature.
 *
 *   POST is correct. The signature is a short-lived, single-use
 *   authorization token, not a representable resource.
 *
 * ═════════════════════════════════════════════════════════════════════
 * THE REGISTRY ENDPOINTS (`/record`, `/mine`, `/:id`)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `/sign` is the ONLY endpoint that talks to Cloudinary on the
 *   WRITE path via the client. The three registry endpoints manage
 *   the MongoDB `media_assets` collection — the query surface that
 *   answers "what has this user uploaded?" without hitting Cloudinary's
 *   Admin API on every picker open.
 *
 *   LIFECYCLE:
 *
 *     1. Client POSTs `/sign` -> gets a signed upload URL.
 *     2. Client POSTs the file DIRECTLY to Cloudinary.
 *     3. Cloudinary returns `{ public_id, secure_url, bytes, ... }`.
 *     4. Client POSTs `/record` with that metadata -> row created.
 *     5. Later: client GETs `/mine` (library / picker) or
 *        DELETEs `/:id` (user-initiated removal).
 *
 *   The `/record` call is the trust boundary: the API does NOT
 *   re-verify with Cloudinary that the asset exists. The signed
 *   upload token is the trust anchor — only a client that held a
 *   valid signature could have produced the publicId in the first
 *   place. Re-verification would add a Cloudinary round-trip to
 *   every record call for zero security gain (an attacker with a
 *   valid signature could just as easily register a real upload).
 *
 * ═════════════════════════════════════════════════════════════════════
 * QUERY SCHEMA — WHY `z.string().regex()` NOT `z.coerce.number()`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Same divergence as `review.routes.ts`. The controller
 *   (`media.controller.ts`) reads query values as strings and does
 *   its own tolerant coercion via `readQueryInt` / `readQueryString`.
 *   If Zod coerced first, the controller's `typeof raw === 'string'`
 *   check would fail and every list request would silently default
 *   to page 1.
 *
 *   Using `z.string().regex(/^\d+$/)` gets strict validation at the
 *   edge (`?page=abc` -> 422) while keeping the value a string the
 *   controller can read. See `review.routes.ts` file header for the
 *   full rationale.
 *
 * ═════════════════════════════════════════════════════════════════════
 * SCHEMA LOCATION — `recordUploadSchema` COMES FROM THE CONTROLLER
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `recordUploadSchema` is defined in and exported from
 *   `media.controller.ts`, not declared inline here. The body schema
 *   is structurally tied to the `RecordUploadBody` wire contract in
 *   `@businessplus/shared-types` — the controller owns the "what does
 *   this endpoint accept?" question because it's the file that maps
 *   the body to the service call.
 *
 *   Query and param schemas ARE declared inline here because they're
 *   route-surface concerns, not service concerns. Same split as
 *   `review.routes.ts`.
 */

import { z } from 'zod';
import { Router } from 'express';

import { authenticate } from '../../shared/middleware/authenticate';
import {
  validateBody,
  validateParams,
  validateQuery,
} from '../../shared/middleware/validate';

import {
  signUploadHandler,
  signUploadSchema,
} from './upload.controller';

import {
  deleteUploadHandler,
  listMyUploadsHandler,
  recordUploadHandler,
  recordUploadSchema,
} from './media.controller';

// ─────────────────────────────────────────────────────────────────────────────
// Schemas — primitives
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A 24-char hexadecimal MongoDB ObjectId. Validated at the edge so a
 * malformed `:id` (e.g. `/uploads/not-an-id`) rejects with a clean 422
 * rather than reaching Mongoose and producing a `CastError` -> 500.
 *
 * Same pattern as `objectIdString` in `review.routes.ts`.
 */
const objectIdString = z
  .string()
  .regex(/^[a-f0-9]{24}$/i, 'Invalid id format');

/**
 * A numeric query value as a string. See file header "QUERY SCHEMA".
 */
const numericQueryString = z.string().regex(/^\d+$/, 'Must be a number');

// ─────────────────────────────────────────────────────────────────────────────
// Schemas — query
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Query schema for `GET /uploads/mine`.
 *
 * `resourceTypes` is the comma-separated form documented on the
 * `MediaAssetListQuery` wire contract. The schema accepts any string
 * up to 100 chars; token splitting and validation-against-the-union
 * happens in the controller (`readResourceTypes`). Unknown tokens are
 * dropped there, not rejected here — see `media.controller.ts` file
 * header "`resourceTypes` QUERY SEMANTICS".
 *
 * The length cap is a DoS guard: an attacker appending a 10 MB
 * `?resourceTypes=...` param would otherwise burn memory in the split
 * loop. 100 chars is generous for `image,video,raw` (16 chars).
 */
const myUploadsQuerySchema = z.object({
  page: numericQueryString.optional(),
  pageSize: numericQueryString.optional(),
  resourceTypes: z.string().min(1).max(100).optional(),
});

// ─────────────────────────────────────────────────────────────────────────────
// Schemas — params
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The `:id` on `DELETE /uploads/:id`. Same 24-hex-char validation as
 * `objectIdString` above.
 */
const mediaIdParamSchema = z.object({
  id: objectIdString,
});

// ─────────────────────────────────────────────────────────────────────────────
// Router
// ─────────────────────────────────────────────────────────────────────────────

export const uploadRouter = Router();

// ── POST /uploads/sign ──────────────────────────────────────────────────────
//
// Generates a signed upload request for the client. The client then
// POSTs the file directly to Cloudinary (not to us), and returns with
// the resulting `public_id` as part of its next mutation payload
// (see `POST /uploads/record` below).
//
// Auth:      signed-in, any role.
// Body:      `{ resourceType: 'image' | 'video' | 'raw' }`
// Response:  200 with `SignUploadResult` in the success envelope.
// Errors:    401 unauthenticated, 422 invalid body, 500 Cloudinary
//            credentials missing.

uploadRouter.post(
  '/sign',
  authenticate,
  validateBody(signUploadSchema),
  signUploadHandler,
);

// ── POST /uploads/record ────────────────────────────────────────────────────
//
// Register a completed Cloudinary upload against the caller's user id.
// Called by the browser AFTER a direct-to-Cloudinary upload succeeds.
//
// Auth:      signed-in, any role.
// Body:      `RecordUploadBody` (see `@businessplus/shared-types`).
// Response:  201 with the created `MediaAsset`.
// Errors:    401 unauthenticated, 409 publicId already registered,
//            422 invalid body.

uploadRouter.post(
  '/record',
  authenticate,
  validateBody(recordUploadSchema),
  recordUploadHandler,
);

// ── GET /uploads/mine ───────────────────────────────────────────────────────
//
// The caller's own asset library — paginated, newest first, optionally
// filtered by resource type. Used by `<MediaPicker>` and the
// `/account/media` page.
//
// Auth:      signed-in, any role.
// Query:     `?page=&pageSize=&resourceTypes=image,raw`
// Response:  200 with `Paginated<MediaAsset>`.
// Errors:    401 unauthenticated, 422 invalid query.

uploadRouter.get(
  '/mine',
  authenticate,
  validateQuery(myUploadsQuerySchema),
  listMyUploadsHandler,
);

// ── DELETE /uploads/:id ─────────────────────────────────────────────────────
//
// Destroy the bytes on Cloudinary and soft-delete the registry row.
// Ownership is enforced by the service's owner-scoped read; a foreign
// or already-deleted id yields 404 (never 403).
//
// DECLARED LAST — see file header "STATIC PATHS BEFORE PARAM PATHS".
// The three static routes above must be reachable before this route's
// `/:id` matcher runs.
//
// Auth:      signed-in, any role.
// Params:    `:id` — 24-hex ObjectId.
// Response:  200 with `{ id }` in the success envelope.
// Errors:    401 unauthenticated, 404 not found, 422 invalid id,
//            502 Cloudinary failure.

uploadRouter.delete(
  '/:id',
  authenticate,
  validateParams(mediaIdParamSchema),
  deleteUploadHandler,
);