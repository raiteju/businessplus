/**
 * @businessplus/api -- admin-platform-config.controller (HTTP boundary)
 *
 * Thin HTTP layer over `admin-platform-config.service.ts`. Reads the
 * request, delegates to the service, writes the response envelope.
 * No business logic, no authorization decisions, no DB.
 *
 * HANDLERS
 *
 *   getPlatformConfigHandler     GET    /admin/platform-config   admin only
 *   updatePlatformConfigHandler  PATCH  /admin/platform-config   admin only
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY NO `:id` PARAM
 * ─────────────────────────────────────────────────────────────────
 *
 *   Every other admin slice exposes a list route plus a `:id`-rooted
 *   detail route. This slice has neither. There is exactly ONE
 *   config document (`_id: 'singleton'`), so:
 *
 *     - No list route: listing one thing is not a list.
 *     - No `:id` route: the id is a constant, not a caller choice.
 *
 *   The URL is therefore a bare resource path with two verbs (GET,
 *   PATCH). Same shape as a singleton REST resource.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY THE ROLE GATE IS NOT HERE
 * ─────────────────────────────────────────────────────────────────
 *
 *   Every route is gated by `authenticate + authorize('admin')` at
 *   the routes layer (`admin-platform-config.routes.ts`). The
 *   controller assumes the caller has already passed that gate; it
 *   does NOT re-check the role. Same posture as every other admin
 *   controller in this codebase.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY THE PATCH BODY SCHEMA MIRRORS THE WIRE DTO EXACTLY
 * ─────────────────────────────────────────────────────────────────
 *
 *   `updatePlatformConfigBodySchema` mirrors
 *   `UpdatePlatformConfigInput` from
 *   `@businessplus/shared-types/platform-config.ts` — every field is
 *   optional, no field is required. The schema ADDS constraint
 *   bounds that the wire type expresses only structurally (e.g.
 *   `expectedQuoteCount: number` on the wire; `int 1..20` in Zod).
 *   The model's schema validators are the third layer of defense;
 *   this schema is the FIRST one the request hits.
 *
 *   `defaultCurrency` is DELIBERATELY absent from this schema. The
 *   wire DTO does not expose it, and the service derives it from the
 *   city's country on every write that changes `defaultCitySlug`.
 *   Zod's default behavior of stripping unknown keys means a caller
 *   that tries to smuggle `defaultCurrency` through gets it silently
 *   dropped — the field never reaches the service, never reaches the
 *   repository, and cannot break the invariant documented in
 *   `seed-config.ts`.
 *
 *   `allowFlagOverride` IS in the schema. Its job is to gate the
 *   three derived flags (`isQuoteRequestFree`, `subscriptionEnabled`,
 *   `creditSystemEnabled`): the service rejects a patch that sets any
 *   of those three without it. The gate is enforced in the SERVICE,
 *   not in Zod — Zod validates shape, the service validates policy.
 *   That separation is deliberate: the error code
 *   (`PLATFORM_FLAG_OVERRIDE_NOT_PERMITTED`) needs to be specific,
 *   and a Zod refinement would surface as a generic
 *   `VALIDATION_ERROR`.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY THE BODY TYPE IS CAST (NOT RE-DECLARED)
 * ─────────────────────────────────────────────────────────────────
 *
 *   Express types `req.body` as `any`. The routes layer's
 *   `validateBody(updatePlatformConfigBodySchema)` has already
 *   enforced the shape at runtime; the controller CASTS to
 *   `UpdatePlatformConfigInput` — the same shape the schema produces
 *   — so the service call is typed. Same pattern as
 *   `admin-moderation.controller.ts`'s
 *   `reviewModerationHandler`.
 *
 *   The cast is not a lie: the schema's `.strict()`-adjacent
 *   behavior (default Zod strip) guarantees that any key present on
 *   `req.body` after validation is a key the DTO declares. Unknown
 *   keys have already been removed.
 *
 * ─────────────────────────────────────────────────────────────────
 * RESPONSE ENVELOPE
 * ─────────────────────────────────────────────────────────────────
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

import * as service from './admin-platform-config.service';

import type {
  PlatformMode,
  UpdatePlatformConfigInput,
} from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────
// Local enum literals
//
// Local consts (rather than importing runtime values) because
// shared-types ships types only -- same pattern as
// `admin-moderation.controller.ts`. The `satisfies` guard makes
// drift a compile error at the point of declaration.
// ─────────────────────────────────────────────────────────────

const ALLOWED_MODES = [
  'launch',
  'soft_launch',
  'monetized',
  'maintenance',
] as const satisfies readonly PlatformMode[];

// ─────────────────────────────────────────────────────────────
// Validation schemas
// ─────────────────────────────────────────────────────────────

/**
 * The five matching-weight components, each a non-negative number.
 * No upper bound on the wire (weights are relative importance, not
 * probabilities — see `matching-weights.ts`). The model enforces
 * `min: 0` on each; this schema catches negatives at the boundary
 * so the operator gets a clean 422 rather than a Mongoose error.
 *
 * `.strict()` is applied: an unrecognized weight key is a typo the
 * operator wants to hear about, not a silent drop.
 */
const matchingWeightsSchema = z
  .object({
    proximity: z.number().nonnegative(),
    rating: z.number().nonnegative(),
    experience: z.number().nonnegative(),
    freshness: z.number().nonnegative(),
    activePenalty: z.number().nonnegative(),
  })
  .strict();

/**
 * Body schema for `PATCH /admin/platform-config`.
 *
 * Every field optional. Constraint bounds mirror the model's schema
 * validators so the boundary catches the same failures the DB would
 * — one layer earlier, with a friendlier error.
 *
 * Unknown keys are STRIPPED (Zod's default). That is the mechanism
 * that silently drops an attempted `defaultCurrency` override. See
 * the file header.
 */
export const updatePlatformConfigBodySchema = z.object({
  platformMode: z.enum(ALLOWED_MODES).optional(),

  defaultCitySlug: z.string().trim().min(2).max(80).optional(),

  expectedQuoteCount: z.number().int().min(1).max(20).optional(),
  leadExpiryHours: z.number().int().min(1).max(24 * 30).optional(),
  quotationValidityDays: z.number().int().min(1).max(365).optional(),

  matchingWeights: matchingWeightsSchema.optional(),

  enableOcrScan: z.boolean().optional(),
  enableGuestQuoteRequests: z.boolean().optional(),
  autoApproveProviders: z.boolean().optional(),

  // ── Advanced override gate ──
  //
  // `allowFlagOverride` opens the three flags below. Its policy
  // enforcement (reject flags-without-override) lives in the
  // service, not here. See the file header.
  allowFlagOverride: z.boolean().optional(),
  isQuoteRequestFree: z.boolean().optional(),
  subscriptionEnabled: z.boolean().optional(),
  creditSystemEnabled: z.boolean().optional(),
});

// ─────────────────────────────────────────────────────────────
// Handlers
// ─────────────────────────────────────────────────────────────

/**
 * GET /admin/platform-config
 *
 * Return the singleton config.
 *
 * Auth: admin only (enforced at the routes layer).
 * Response: `PlatformConfig` in the success envelope.
 * Errors: 401 unauthenticated, 403 non-admin, 500 missing singleton.
 */
export const getPlatformConfigHandler = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    // Assert authenticated (routes layer gated on role; this call
    // is the "session is present" checkpoint every authenticated
    // handler in the codebase opens with).
    requireAuth(req);

    const config = await service.getPlatformConfig();

    sendSuccess(res, config, 'Platform config retrieved');
  },
);

/**
 * PATCH /admin/platform-config
 *
 * Apply a partial update to the singleton config.
 *
 * The service derives the three flags when `platformMode` changes,
 * validates and re-derives `defaultCurrency` when `defaultCitySlug`
 * changes, stamps the mode-change audit fields only when the mode
 * ACTUALLY changes, and no-ops on an empty patch. See
 * `admin-platform-config.service.ts` for the full derivation rules.
 *
 * Auth: admin only (enforced at the routes layer).
 * Body: `UpdatePlatformConfigInput` — every field optional.
 * Response: the updated `PlatformConfig` in the success envelope.
 * Errors: 401 unauthenticated, 403 non-admin, 400 flag override
 *         missing, 400 city not found, 400 city country invalid,
 *         422 invalid body, 500 missing singleton.
 */
export const updatePlatformConfigHandler = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    // Capture the actor id — the service stamps it on the row ONLY
    // when `platformMode` actually changes. See the service header
    // "WHEN THE MODE METADATA IS STAMPED".
    const user = requireAuth(req);

    // The body has been validated by
    // `validateBody(updatePlatformConfigBodySchema)` at the routes
    // layer, so the shape is guaranteed. The cast narrows Express's
    // `req.body: any` to the schema's inferred type -- same pattern
    // as `reviewModerationHandler` in admin-moderation.controller.
    const input = req.body as UpdatePlatformConfigInput;

    const updated = await service.updatePlatformConfig(
      input,
      user.userId,
    );

    sendSuccess(res, updated, 'Platform config updated');
  },
);