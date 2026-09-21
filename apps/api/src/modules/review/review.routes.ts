/**
 * @businessplus/api — review routes
 *
 * Express router binding the review handlers to their URLs, plus the
 * per-route middleware chain. Same discipline as every other feature
 * router: named export, `Router()` from express, middleware per route.
 *
 * MOUNTING
 *
 *   This router is mounted at `/api/v1/reviews` in `routes/index.ts`:
 *
 *     routes.use('/reviews', reviewRouter);
 *
 *   Final URL layout:
 *
 *     POST   /api/v1/reviews                    (customer)
 *     GET    /api/v1/reviews/me                 (customer)
 *     GET    /api/v1/reviews?providerId=<id>    (public)
 *     GET    /api/v1/reviews/:id                (any auth)
 *     PATCH  /api/v1/reviews/:id                (customer)
 *     DELETE /api/v1/reviews/:id                (customer)
 *     POST   /api/v1/reviews/:id/reply          (provider)
 *     POST   /api/v1/reviews/:id/flag           (provider|admin)
 *
 * ═════════════════════════════════════════════════════════════════════
 * MIDDLEWARE PER ROUTE — FIVE DISTINCT POSTURES
 * ═════════════════════════════════════════════════════════════════════
 *
 *   1. CUSTOMER-ONLY MUTATIONS:
 *        POST /                    (create)
 *        PATCH /:id                (edit)
 *        DELETE /:id               (soft-delete)
 *      Chain: authenticate → authorize('customer') → validate* → handler
 *
 *   2. CUSTOMER-ONLY READS:
 *        GET /me
 *      Chain: authenticate → authorize('customer') → validateQuery → handler
 *
 *   3. PROVIDER-ONLY:
 *        POST /:id/reply
 *      Chain: authenticate → authorize('provider') → validate* → handler
 *
 *   4. PROVIDER-OR-ADMIN (service-enforced):
 *        POST /:id/flag
 *      Chain: authenticate → validate* → handler
 *
 *      No `authorize(...)` here. The rule is "the reviewed provider, or
 *      any admin", which is two roles — `authorize` gates a single role.
 *      Rather than nest two middleware or weaken the factory, we let
 *      `authenticate` gate the route and the SERVICE's ownership check
 *      enforce the actual rule. A customer calling this endpoint hits
 *      the service's `flagReview` which sees `flaggerRole === 'customer'`
 *      and throws a 404 (never 403 — codebase-wide ownership rule).
 *
 *   5. PUBLIC:
 *        GET /?providerId=<id>
 *      Chain: validateQuery → handler
 *
 *      No auth — this is the public provider-review surface rendered
 *      on the provider's profile page. The service forces
 *      `status: 'published'` on the query, so this endpoint has no way
 *      to leak a pending / flagged / rejected / removed review.
 *
 *   6. ANY AUTHENTICATED:
 *        GET /:id
 *      Chain: authenticate → validateParams → handler
 *
 *      Ownership is resolved by the service based on the caller's role
 *      (customer → must own, provider → must be the subject, admin →
 *      always allowed). A foreign review yields 404.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ROUTE ORDERING — STATIC BEFORE PARAM
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `GET /me` MUST be declared BEFORE `GET /:id`. Express matches in
 *   declaration order; if `/` came first, `GET /reviews/me` would land
 *   on `GET /reviews/:id` with `id = 'me'`. The `reviewIdParamSchema`
 *   requires a 24-hex-char ObjectId, so the request would 422 on a
 *   legitimate URL. Declaring `/me` first removes the collision
 *   entirely.
 *
 *   `POST /:id/reply` and `POST /:id/flag` also live under `/:id`, but
 *   their additional path segments (`/reply`, `/flag`) make them
 *   unambiguous against `PATCH /:id`, `DELETE /:id`, and `GET /:id` —
 *   Express's path matcher requires the segment count to match.
 *
 * ═════════════════════════════════════════════════════════════════════
 * QUERY SCHEMA — WHY `z.string().regex()` NOT `z.coerce.number()`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The codebase convention (`shared/middleware/validate.ts` module
 *   header) is `z.coerce.number()` on numeric query params. This file
 *   DELIBERATELY DIVERGES.
 *
 *   Reason: `review.controller.ts` reads query values as strings and
 *   does its own tolerant coercion via the `readQueryInt` /
 *   `readQueryString` helpers. Those helpers check `typeof raw ===
 *   'string'` and reject anything else. If Zod coerced first,
 *   `req.query.page` would arrive as a `number`, the check would fail,
 *   and every list request would silently default to page 1.
 *
 *   Using `z.string().regex(/^\d+$/)` gets us the strict validation we
 *   want (`?page=abc` → 422 with a clean error envelope) while keeping
 *   the value a string the controller can read. When the controller is
 *   refactored to consume Zod-inferred types (a bigger change, worth
 *   doing holistically across all modules), these regexes become
 *   `z.coerce.number().int().min(1).max(...)` and the controller
 *   helpers are retired.
 *
 * ═════════════════════════════════════════════════════════════════════
 * SCHEMA LOCATION — WHY INLINE, NOT IN THE CONTROLLER
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `payment.routes.ts` imports its schemas from `payment.controller.ts`.
 *   This file declares them inline. Both patterns exist in the codebase;
 *   the choice here reflects two facts:
 *
 *     1. The schemas are structurally tied to the ROUTE SURFACE (which
 *        endpoint accepts what), not to business logic. A route that
 *        doesn't exist shouldn't have a schema sitting in the service
 *        layer waiting for it.
 *
 *     2. `review.controller.ts` is already typecheck-green. Adding
 *        schemas there would require a full-file rewrite for zero
 *        correctness benefit.
 *
 *   If a later phase decides all schemas live in their controllers,
 *   this is a mechanical move.
 */

import { z } from 'zod';
import { Router } from 'express';

import { authenticate } from '../../shared/middleware/authenticate';
import { authorize } from '../../shared/middleware/authorize';
import {
  validateBody,
  validateParams,
  validateQuery,
} from '../../shared/middleware/validate';

import * as reviewController from './review.controller';

// ─────────────────────────────────────────────────────────────────────────────
// Schemas — primitives
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A 24-char hexadecimal MongoDB ObjectId. Validated at the edge so a
 * malformed `:id` (e.g. `/reviews/not-an-id`) rejects with a clean 422
 * rather than reaching Mongoose and producing a `CastError` → 500.
 *
 * This mirrors `Types.ObjectId.isValid` for the common case. Mongoose
 * also accepts 12-byte strings, but nothing in our wire contract emits
 * those — rejecting them here is correct.
 */
const objectIdString = z
  .string()
  .regex(/^[a-f0-9]{24}$/i, 'Invalid id format');

/**
 * A numeric query value as a string. See the file header section
 * "QUERY SCHEMA — WHY `z.string().regex()` NOT `z.coerce.number()`".
 */
const numericQueryString = z.string().regex(/^\d+$/, 'Must be a number');

/**
 * A rating query value: an integer in [1, 5] as a string. Same
 * string-vs-number reasoning as `numericQueryString`.
 */
const ratingQueryString = z
  .string()
  .regex(/^[1-5]$/, 'Must be an integer between 1 and 5');

/**
 * The closed `ReviewSortField` union. Redeclared at the consumer as a
 * Zod enum — Zod cannot import a TS-only union as a value, and the
 * codebase convention is a local redeclare with a `satisfies` guard at
 * the type level (this is the runtime equivalent).
 */
const reviewSortFieldEnum = z.enum([
  'recent',
  'rating_high',
  'rating_low',
  'helpful',
]);

// ─────────────────────────────────────────────────────────────────────────────
// Schemas — query
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Query schema for the customer's own review history
 * (`GET /reviews/me`). No `providerId` — the provider is implicitly
 * the caller.
 */
const myReviewListQuerySchema = z.object({
  page: numericQueryString.optional(),
  pageSize: numericQueryString.optional(),
  sort: reviewSortFieldEnum.optional(),
  minRating: ratingQueryString.optional(),
  maxRating: ratingQueryString.optional(),
  serviceSlug: z.string().min(1).max(120).optional(),
});

/**
 * Query schema for the public provider-scoped list
 * (`GET /reviews?providerId=<id>`). `providerId` is REQUIRED here —
 * a public list without a provider is meaningless.
 */
const publicReviewListQuerySchema = z.object({
  providerId: objectIdString,
  page: numericQueryString.optional(),
  pageSize: numericQueryString.optional(),
  sort: reviewSortFieldEnum.optional(),
  minRating: ratingQueryString.optional(),
  maxRating: ratingQueryString.optional(),
  serviceSlug: z.string().min(1).max(120).optional(),
});

// ─────────────────────────────────────────────────────────────────────────────
// Schemas — params
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The `:id` on every `/reviews/:id*` route. Same 24-hex-char
 * validation as `providerId` above.
 */
const reviewIdParamSchema = z.object({
  id: objectIdString,
});

// ─────────────────────────────────────────────────────────────────────────────
// Schemas — body
// ─────────────────────────────────────────────────────────────────────────────

/**
 * `POST /reviews`
 *
 * `rating` is a bare `z.number()` (not `.coerce`). The body arrives as
 * JSON, not as a query string, so the numeric type survives the
 * `express.json()` parse. Only query params need coercion.
 */
const createReviewBodySchema = z.object({
  quotationId: objectIdString,
  rating: z
    .number()
    .int('Rating must be a whole number')
    .min(1, 'Rating must be at least 1')
    .max(5, 'Rating must be at most 5'),
  body: z.string().min(1).max(4000).optional(),
  photoPublicIds: z
    .array(z.string().min(1).max(300))
    .max(6, 'At most 6 photos per review')
    .optional(),
});

/**
 * `PATCH /reviews/:id`
 *
 * Every field optional, BUT at least one must be present. `.refine()`
 * enforces the "no-op patch is a 422" rule — a client sending `{}` is
 * making a mistake, not asking for a no-op.
 *
 * `body` on update allows an EMPTY string (unlike create), because
 * sending `body: ""` is the customer's way of clearing the text while
 * keeping their star rating. The service maps `""` → `null` in
 * storage.
 */
const updateReviewBodySchema = z
  .object({
    rating: z
      .number()
      .int('Rating must be a whole number')
      .min(1, 'Rating must be at least 1')
      .max(5, 'Rating must be at most 5')
      .optional(),
    body: z.string().max(4000).optional(),
    photoPublicIds: z
      .array(z.string().min(1).max(300))
      .max(6, 'At most 6 photos per review')
      .optional(),
  })
  .refine(
    (data) =>
      data.rating !== undefined ||
      data.body !== undefined ||
      data.photoPublicIds !== undefined,
    { message: 'At least one field must be provided' },
  );

/**
 * `POST /reviews/:id/reply`
 *
 * Non-empty body, max 2000 chars — matches the subdoc's schema cap.
 */
const createReviewReplyBodySchema = z.object({
  body: z.string().min(1).max(2000),
});

/**
 * `POST /reviews/:id/flag`
 *
 * `reason` is the closed `ReviewFlagReason` union. `note` is required
 * when `reason === 'other'` — the flagged-in-File-1 contract: the
 * "other" bucket forces an explanation so admin triage has something
 * to act on. For every other reason, `note` is optional context.
 */
const flagReviewBodySchema = z
  .object({
    reason: z.enum([
      'spam',
      'abuse',
      'off_topic',
      'false_information',
      'conflict_of_interest',
      'other',
    ]),
    note: z.string().min(1).max(1000).optional(),
  })
  .refine(
    (data) =>
      data.reason !== 'other' ||
      (data.note !== undefined && data.note.length > 0),
    {
      message: 'A note is required when reason is "other"',
      path: ['note'],
    },
  );

// ─────────────────────────────────────────────────────────────────────────────
// Router
// ─────────────────────────────────────────────────────────────────────────────

export const reviewRouter = Router();

// ── Customer-only mutations ─────────────────────────────────────────────────
//
// Create, edit, delete. All gated by authenticate + authorize('customer').
// A provider or admin calling these hits a 403 from the authorize factory
// (that is the correct behaviour here — the endpoint is not merely
// unavailable to them, it is forbidden by policy).

reviewRouter.post(
  '/',
  authenticate,
  authorize('customer'),
  validateBody(createReviewBodySchema),
  reviewController.createReviewHandler,
);

reviewRouter.patch(
  '/:id',
  authenticate,
  authorize('customer'),
  validateParams(reviewIdParamSchema),
  validateBody(updateReviewBodySchema),
  reviewController.updateReviewHandler,
);

reviewRouter.delete(
  '/:id',
  authenticate,
  authorize('customer'),
  validateParams(reviewIdParamSchema),
  reviewController.deleteReviewHandler,
);

// ── Customer-only reads ─────────────────────────────────────────────────────
//
// `GET /me` MUST be declared before `GET /:id` — see file header
// "ROUTE ORDERING — STATIC BEFORE PARAM".

reviewRouter.get(
  '/me',
  authenticate,
  authorize('customer'),
  validateQuery(myReviewListQuerySchema),
  reviewController.listMyReviewsHandler,
);

// ── Public read ─────────────────────────────────────────────────────────────
//
// Provider profile review list. No auth. Service forces
// `status: 'published'`.

reviewRouter.get(
  '/',
  validateQuery(publicReviewListQuerySchema),
  reviewController.listProviderReviewsHandler,
);

// ── Any authenticated read ──────────────────────────────────────────────────
//
// Declared AFTER `GET /me` and `GET /` — see file header.

reviewRouter.get(
  '/:id',
  authenticate,
  validateParams(reviewIdParamSchema),
  reviewController.getReviewHandler,
);

// ── Provider-only ───────────────────────────────────────────────────────────
//
// Reply endpoint. Service enforces "one reply per review" and
// "cannot reply to a non-published review".

reviewRouter.post(
  '/:id/reply',
  authenticate,
  authorize('provider'),
  validateParams(reviewIdParamSchema),
  validateBody(createReviewReplyBodySchema),
  reviewController.replyToReviewHandler,
);

// ── Provider OR admin (service-enforced) ────────────────────────────────────
//
// See file header "PROVIDER-OR-ADMIN (service-enforced)" for why there
// is no `authorize(...)` here. The service's ownership check rejects a
// customer with a clean 404.

reviewRouter.post(
  '/:id/flag',
  authenticate,
  validateParams(reviewIdParamSchema),
  validateBody(flagReviewBodySchema),
  reviewController.flagReviewHandler,
);