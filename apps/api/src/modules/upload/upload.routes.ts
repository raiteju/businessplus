/**
 * @businessplus/api — upload routes
 *
 * Route table for the upload module. One endpoint today — signature
 * generation for direct-to-Cloudinary uploads.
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
 *   Putting the endpoint under `/uploads/*` as its own router means:
 *
 *     - The signature contract has one home. If Cloudinary's signing
 *       requirements change (new required field, a policy change),
 *       only this module moves.
 *
 *     - Every consuming feature references the same endpoint URL.
 *       There is no "the cart module's upload endpoint" and "the
 *       provider module's upload endpoint" — there is ONE upload
 *       endpoint, and N features call it.
 *
 *     - The auth posture is uniform. Every upload is
 *       signed-in-only; role-specific upload flows (if any ever
 *       exist) would add `authorize(...)` per route, not per
 *       feature.
 *
 * ═════════════════════════════════════════════════════════════════════
 * MIDDLEWARE CHAIN — `authenticate` FIRST, THEN `validateBody`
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
 *     2. `validateBody` — parses and validates `req.body` against
 *        `signUploadSchema`. On success, replaces `req.body` with
 *        the parsed, narrowed object. On failure, throws a 422 with
 *        the schema's error messages.
 *
 *     3. `signUploadHandler` — the controller.
 *
 *   No `authorize(...)` gate. Uploads are available to every signed-
 *   in role — see the controller header for the reasoning.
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
 *   specific: the strict `authenticate` gate and body validation.
 *
 * ═════════════════════════════════════════════════════════════════════
 * STATIC PATHS BEFORE PARAM PATHS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   §26 rule: declare static paths before parameterized ones. This
 *   module has no `:id` params today, so the rule is trivially
 *   satisfied. When future endpoints add `/uploads/:id/...`, they
 *   go BELOW this handler — not above — so a request to
 *   `/uploads/sign` doesn't fall through to a param matcher first.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY THE ROUTE IS `POST`, NOT `GET`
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
 */

import { Router } from 'express';

import { authenticate } from '../../shared/middleware/authenticate';
import { validateBody } from '../../shared/middleware/validate';

import { signUploadHandler, signUploadSchema } from './upload.controller';

// ─────────────────────────────────────────────────────────────────────────────
// Router
// ─────────────────────────────────────────────────────────────────────────────

export const uploadRouter = Router();

// ── POST /uploads/sign ──
//
// Generates a signed upload request for the client. The client then
// POSTs the file directly to Cloudinary (not to us), and returns with
// the resulting `public_id` as part of its next mutation payload
// (e.g. `POST /cart/items`).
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