/**
 * @businessplus/api -- admin-homepage-config.controller (HTTP boundary)
 *
 * Thin HTTP layer over `admin-homepage-config.service.ts`. Reads the
 * request, delegates to the service, writes the response envelope.
 * No business logic, no authorization decisions, no DB.
 *
 * HANDLERS
 *
 *   getHomepageConfigHandler     GET    /admin/homepage-config   admin only
 *   updateHomepageConfigHandler  PATCH  /admin/homepage-config   admin only
 *
 * ---------------------------------------------------------------------
 * WHY NO `:id` PARAM
 * ---------------------------------------------------------------------
 *
 *   Every other admin slice exposes a list route plus a `:id`-rooted
 *   detail route. This slice has neither. There is exactly ONE
 *   homepage-config document (`_id: 'singleton'`), so:
 *
 *     - No list route: listing one thing is not a list.
 *     - No `:id` route: the id is a constant, not a caller choice.
 *
 *   The URL is therefore a bare resource path with two verbs (GET,
 *   PATCH). Same shape as `admin-platform-config.controller.ts`.
 *
 * ---------------------------------------------------------------------
 * WHY THE ROLE GATE IS NOT HERE
 * ---------------------------------------------------------------------
 *
 *   Every route is gated by `authenticate + authorize('admin')` at
 *   the routes layer (`admin-homepage-config.routes.ts`). The
 *   controller assumes the caller has already passed that gate; it
 *   does NOT re-check the role.
 *
 * ---------------------------------------------------------------------
 * WHY THE PATCH BODY SCHEMA MIRRORS THE WIRE DTO EXACTLY
 * ---------------------------------------------------------------------
 *
 *   `updateHomepageConfigBodySchema` mirrors
 *   `UpdateHomepageConfigInput` from
 *   `@businessplus/shared-types/homepage-config.ts` — every field is
 *   optional, no field is required. The schema ADDS three classes of
 *   constraint the wire type expresses only structurally:
 *
 *     1. LENGTH BOUNDS on every string. The wire says `string`; the
 *        schema says `string ≤ 300` (or 120/500/60 depending on the
 *        field family). The model's validators enforce the same
 *        bounds — the schema is the FIRST layer, the model the
 *        backstop.
 *
 *     2. NON-EMPTY on every string. A field sent as `''` or `'   '`
 *        is rejected at the boundary (`.trim().min(1)`).
 *
 *     3. EXACTLY THREE STEPS on `howItWorksSteps`. The homepage
 *        layout has exactly three columns; a fourth step is a
 *        design change, not a content change.
 *
 *   The model carries the same three constraints. The duplication
 *   is deliberate: the schema produces a clean 422 for a
 *   boundary-level violation; the model's validator catches any
 *   write that bypassed the controller.
 *
 * ---------------------------------------------------------------------
 * THE ONE NULLABLE FIELD -- `howItWorksImagePublicId`
 * ---------------------------------------------------------------------
 *
 *   `howItWorksImagePublicId` carries THREE-STATE semantics on the
 *   PATCH body, matching the pattern established by
 *   `Country.skylinePublicId` (`admin-country.controller.ts`) and
 *   the three three-state fields on the banner slice
 *   (`cityId`, `linkUrl`, `campaignTag`):
 *
 *     key absent   -- passes `.optional()`; the service leaves the
 *                     current value untouched
 *     key = null   -- passes `.nullable()`; the service clears the
 *                     value, activating the bundled-image fallback
 *                     in the Web component
 *     key = string -- passes `.trim().min(1).max(300)`; the service
 *                     sets the value to this Cloudinary public ID
 *
 *   THE `.min(1)` IS LOAD-BEARING. It rejects the empty string and
 *   whitespace-only strings, forcing the client to use `null` as
 *   the unambiguous "clear" signal. Without it, `''` would be a
 *   legal payload that stored an empty public ID — a value that is
 *   neither a valid Cloudinary reference nor a clean null, and that
 *   the renderer would have to special-case. Rejecting it at the
 *   boundary is cheaper than defending against it downstream.
 *
 *   `.trim()` runs BEFORE `.min(1)`, so `"   "` trims to `""` and
 *   fails the min check. `null` bypasses both string-only checks
 *   because `.nullable()` is applied AFTER them in the chain.
 *
 *   THE COMPOSITION ORDER IS CANONICAL:
 *
 *     boundedString(N) -> string -> trim -> min(1) -> max(N)
 *     .nullable()      -> adds null as a legal value
 *     .optional()      -> adds undefined as a legal value
 *
 *   Reversing the order (`.nullable()` first) would feed `null` into
 *   the string constraints and blow up at parse time. Same
 *   discipline as `skylinePublicIdString.nullable().optional()` in
 *   `admin-country.controller.ts`.
 *
 * ---------------------------------------------------------------------
 * WHY THE STEPS SUB-SCHEMA IS STRICT AND THE OUTER SCHEMA IS NOT
 * ---------------------------------------------------------------------
 *
 *   The OUTER object uses Zod's default behavior (strip unknown
 *   keys). An operator whose client sends a stale field gets the
 *   field silently dropped rather than a 422.
 *
 *   The INNER step object uses `.strict()`. A step is a small,
 *   well-defined shape (`{ title, body }`); a typo like
 *   `{ titel: '...', body: '...' }` is a mistake the operator wants
 *   to hear about, not a silent drop.
 *
 *   The asymmetry reflects the difference in scope: the outer schema
 *   is a top-level body that may legitimately receive future fields
 *   this version does not know about; the inner schema describes a
 *   fixed structure that has no such forward-compatibility
 *   requirement.
 *
 * ---------------------------------------------------------------------
 * WHY THE BODY TYPE IS CAST (NOT RE-DECLARED)
 * ---------------------------------------------------------------------
 *
 *   Express types `req.body` as `any`. The routes layer's
 *   `validateBody(updateHomepageConfigBodySchema)` has already
 *   enforced the shape at runtime; the controller CASTS to
 *   `UpdateHomepageConfigInput` — the same shape the schema produces
 *   — so the service call is typed.
 *
 * ---------------------------------------------------------------------
 * RESPONSE ENVELOPE
 * ---------------------------------------------------------------------
 *
 *   `sendSuccess` for both handlers — GET returns the config, PATCH
 *   returns the updated config. No `sendPaginated` (no list), no
 *   `sendCreated` (nothing is created; the singleton is seed-owned),
 *   no `sendEmpty` (both responses carry data).
 */

import type { Request, Response } from 'express';
import { z } from 'zod';

import { requireAuth } from '../../shared/middleware/authenticate';
import { sendSuccess } from '../../shared/core/ApiResponse';
import { asyncHandler } from '../../shared/core/asyncHandler';

import * as service from './admin-homepage-config.service';

import type {
  UpdateHomepageConfigInput,
} from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────
// Field builders
//
// Every text field on this slice validates identically: a trimmed
// string of bounded length, non-empty. Two builders cover the whole
// shape — one for the outer strings, one for the step strings.
//
// The MAX values must MATCH the constants in
// `HomepageConfig.model.ts`. Drift between the two layers would
// produce a field that passes Zod and fails Mongoose (or vice
// versa), which is a confusing debugging experience.
// ─────────────────────────────────────────────────────────────

/**
 * A required-at-write, trimmed, non-empty string with a length cap.
 * Used for every text field on the patch body.
 *
 * `.optional()` is applied at the call site, not here — some fields
 * (all of them, today) are optional on the body, and a future field
 * might be required. Keeping the builder focused on the shape lets
 * the call site decide the required-ness.
 */
function boundedString(maxLength: number): z.ZodString {
  return z.string().trim().min(1).max(maxLength);
}

// ─────────────────────────────────────────────────────────────
// Per-field bounds (must match HomepageConfig.model.ts)
// ─────────────────────────────────────────────────────────────

const MAX_TEMPLATE_LEN = 300;    // heroHeadlineTemplate
const MAX_HEADING_LEN = 120;     // any section heading
const MAX_SUBTITLE_LEN = 500;    // any section subtitle / body
const MAX_LABEL_LEN = 60;        // any CTA button label
const MAX_PLACEHOLDER_LEN = 120; // hero search input placeholder
const MAX_STEP_TITLE_LEN = 120;  // a single step title
const MAX_STEP_BODY_LEN = 500;   // a single step body paragraph
const MAX_IMAGE_ID_LEN = 300;    // Cloudinary public ID cap

/**
 * The exact number of "How BusinessPlus Works?" steps the homepage
 * layout renders. Duplicated from `HOMEPAGE_HOW_IT_WORKS_STEP_COUNT`
 * in the model because importing a Mongoose-adjacent file into the
 * HTTP layer would cross a boundary the codebase keeps clean.
 */
const STEP_COUNT = 3;

// ─────────────────────────────────────────────────────────────
// Validation schemas
// ─────────────────────────────────────────────────────────────

/**
 * A single "How BusinessPlus Works?" step.
 *
 * `.strict()` — see "WHY THE STEPS SUB-SCHEMA IS STRICT AND THE
 * OUTER SCHEMA IS NOT" in the file header.
 */
const stepSchema = z
  .object({
    title: boundedString(MAX_STEP_TITLE_LEN),
    body: boundedString(MAX_STEP_BODY_LEN),
  })
  .strict();

/**
 * Body schema for `PATCH /admin/homepage-config`.
 *
 * Every field optional. Length bounds mirror the model's schema
 * validators so the boundary catches the same failures the DB would
 * — one layer earlier, with a friendlier error.
 *
 * Unknown keys are STRIPPED (Zod's default). That is the mechanism
 * that lets a stale client send a deprecated field without a 422.
 *
 * `howItWorksImagePublicId` is the ONE three-state field — see
 * "THE ONE NULLABLE FIELD" in the file header for the composition
 * order and the `.min(1)` rationale.
 */
export const updateHomepageConfigBodySchema = z.object({
  // ── Hero band ──
  heroHeadlineTemplate: boundedString(MAX_TEMPLATE_LEN).optional(),
  heroSearchPlaceholder: boundedString(MAX_PLACEHOLDER_LEN).optional(),
  heroCtaLabel: boundedString(MAX_LABEL_LEN).optional(),

  // ── Signup band ──
  signupBandText: boundedString(MAX_SUBTITLE_LEN).optional(),
  signupBandCtaLabel: boundedString(MAX_LABEL_LEN).optional(),

  // ── How BusinessPlus Works ──
  howItWorksHeading: boundedString(MAX_HEADING_LEN).optional(),
  howItWorksSubtitle: boundedString(MAX_SUBTITLE_LEN).optional(),
  howItWorksSteps: z.array(stepSchema).length(STEP_COUNT).optional(),

  // The ONE three-state field. `.nullable()` must be applied AFTER
  // the string constraints — reversing the order would feed `null`
  // into `.trim()` and blow up at parse time. See "THE ONE NULLABLE
  // FIELD" in the file header.
  howItWorksImagePublicId: boundedString(MAX_IMAGE_ID_LEN)
    .nullable()
    .optional(),

  // ── Let's Get Started ──
  getStartedHeading: boundedString(MAX_HEADING_LEN).optional(),
  getStartedSubtitle: boundedString(MAX_SUBTITLE_LEN).optional(),
  getStartedCustomerTitle: boundedString(MAX_HEADING_LEN).optional(),
  getStartedCustomerBody: boundedString(MAX_SUBTITLE_LEN).optional(),
  getStartedCustomerCtaLabel: boundedString(MAX_LABEL_LEN).optional(),
  getStartedProviderTitle: boundedString(MAX_HEADING_LEN).optional(),
  getStartedProviderBody: boundedString(MAX_SUBTITLE_LEN).optional(),
  getStartedProviderCtaLabel: boundedString(MAX_LABEL_LEN).optional(),

  // ── Partner CTA ──
  partnerCtaHeading: boundedString(MAX_HEADING_LEN).optional(),
  partnerCtaSubtitle: boundedString(MAX_SUBTITLE_LEN).optional(),
  partnerCtaCtaLabel: boundedString(MAX_LABEL_LEN).optional(),
});

// ─────────────────────────────────────────────────────────────
// Handlers
// ─────────────────────────────────────────────────────────────

/**
 * GET /admin/homepage-config
 *
 * Return the singleton config.
 *
 * Auth: admin only (enforced at the routes layer).
 * Response: `HomepageConfig` in the success envelope.
 * Errors: 401 unauthenticated, 403 non-admin, 500 missing singleton.
 */
export const getHomepageConfigHandler = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    requireAuth(req);

    const config = await service.getHomepageConfig();

    sendSuccess(res, config, 'Homepage config retrieved');
  },
);

/**
 * PATCH /admin/homepage-config
 *
 * Apply a partial update to the singleton config.
 *
 * The service applies only the fields present on the body, filters
 * an empty patch to a no-op, and returns the updated document. The
 * `howItWorksImagePublicId` field accepts three states on the
 * body — absent, `null`, or a string.
 *
 * Auth: admin only (enforced at the routes layer).
 * Body: `UpdateHomepageConfigInput` — every field optional.
 * Response: the updated `HomepageConfig` in the success envelope.
 * Errors: 401 unauthenticated, 403 non-admin, 422 invalid body,
 *         500 missing singleton.
 */
export const updateHomepageConfigHandler = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    // Assert authenticated. The return value is discarded — this
    // slice has no audit fields to stamp, so the actor id is not
    // threaded into the service.
    requireAuth(req);

    // The body has been validated by
    // `validateBody(updateHomepageConfigBodySchema)` at the routes
    // layer, so the shape is guaranteed.
    const input = req.body as UpdateHomepageConfigInput;

    const updated = await service.updateHomepageConfig(input);

    sendSuccess(res, updated, 'Homepage config updated');
  },
);