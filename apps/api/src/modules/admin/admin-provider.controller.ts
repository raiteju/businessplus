/**
 * @businessplus/api -- admin provider controller (HTTP layer)
 *
 * Thin HTTP adapter over `admin-provider.service.ts` for the ADMIN
 * provider verification surface. Four endpoints:
 *
 *   GET    /api/v1/admin/providers             -- paginated list
 *   GET    /api/v1/admin/providers/:id         -- detail
 *   POST   /api/v1/admin/providers/:id/verify  -- pending|rejected -> verified
 *   POST   /api/v1/admin/providers/:id/reject  -- pending|verified -> rejected
 *
 * ALL routes authenticated AND restricted to `role: 'admin'`. Role
 * enforcement happens at the route boundary via `authorize('admin')`
 * middleware; this file assumes the caller has already passed that
 * gate. The acting admin's `userId` comes from `requireAuth(req)` --
 * NEVER from the request body. The service uses it for the
 * self-lockout guard (an admin who is also a provider must not be
 * able to verify or reject their own profile).
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE IS SEPARATE FROM `provider.controller.ts`
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as the page split -- see
 *   `admin-page.controller.ts` "WHY THIS FILE IS SEPARATE FROM
 *   `page.controller.ts`". One controller per admin concern keeps
 *   each file's trust boundary reviewable in isolation: every
 *   handler in `provider.controller.ts` is provider-self-scoped;
 *   every handler in THIS file assumes `authorize('admin')` has
 *   already fired.
 *
 *   The naming follows `admin-page.controller.ts` and
 *   `admin-user.controller.ts` (prefix form, not the `.admin.`
 *   infix used by `matching.admin.controller.ts`). The folder has
 *   settled on the prefix form for new files.
 *
 * ---------------------------------------------------------------------
 * WHY VERIFY / REJECT ARE DEDICATED POST ENDPOINTS
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as suspend/reinstate for users and
 *   publish/unpublish for pages.
 *
 *   A generic `PATCH /admin/providers/:id { verificationStatus:
 *   'verified' }` would let a client change verification state as a
 *   side effect of updating an unrelated field, with no way for the
 *   server to distinguish "the operator meant to verify this
 *   provider" from "the operator's form sent a verificationStatus
 *   field by accident". The service would have to guess, the
 *   self-lockout guard would fire on some paths and not others, and
 *   the audit trio (verifiedAt / verifiedByUserId) would be set or
 *   cleared inconsistently.
 *
 *   Explicit endpoints, explicit methods, unambiguous errors.
 *
 *   Verify and reject are BOTH POST, not POST+PATCH. Unlike the
 *   user slice's `PATCH /:id/role` (which had a single scalar field
 *   and no derived side effects), reject accepts a persisted reason
 *   and verify sets an audit trio. Both are state transitions with
 *   derived side effects, and the codebase's convention is POST for
 *   those -- see the admin-user file's "WHY SUSPEND / REINSTATE /
 *   CHANGE-ROLE ARE DEDICATED ENDPOINTS" for the parallel argument.
 *
 * ---------------------------------------------------------------------
 * WHY `PROVIDER_VERIFICATION_STATUSES` / `PROVIDER_STATUSES` ARE
 * RE-DECLARED LOCALLY
 * ---------------------------------------------------------------------
 *
 *   `admin-user.controller.ts` imports `USER_ROLES` and
 *   `USER_STATUSES` directly from its service. That file's service
 *   exports those arrays as runtime values, so the import works.
 *
 *   The provider service does NOT export its two status arrays --
 *   they live as module-private consts in the service and the model.
 *   Re-declaring them here with `satisfies` guards gives the
 *   controller local consts that are structurally identical to the
 *   wire unions; any drift between the wire union and these arrays
 *   becomes a compile error, not a silent filtering bug.
 *
 *   This is deliberately the SECOND-best option. The FIRST-best is
 *   to export the arrays from the service and import them, matching
 *   the admin-user pattern. That refactor is tracked as cleanup
 *   debt -- it costs one line in `admin-provider.service.ts`
 *   (change `const` to `export const`) plus swapping these two
 *   local blocks for imports. It is not done here to keep this
 *   slice's file count bounded; behavior is identical.
 *
 * ---------------------------------------------------------------------
 * WHY THE LIST ENDPOINT PARSES QUERY PARAMS INLINE (NOT VIA ZOD)
 * ---------------------------------------------------------------------
 *
 *   Same pattern as `admin-page.controller.ts`,
 *   `admin-user.controller.ts`, and `payment.controller.ts`. The
 *   codebase has `validateBody` and `validateParams` middleware but
 *   no `validateQuery`. Query parsing is done in the handler with
 *   explicit `typeof x === 'string'` guards.
 *
 *   The tolerant-query policy applies: an unrecognized
 *   `?verificationStatus=` or `?status=` value is silently ignored
 *   (treated as "no filter"), not a 400. Query params are
 *   user-editable URLs; a stray bookmarked character should not
 *   break the page. Request BODIES are the opposite -- a malformed
 *   reject reason is a client bug and is strictly validated.
 *
 * ---------------------------------------------------------------------
 * TWO-AXIS FILTER
 * ---------------------------------------------------------------------
 *
 *   The list endpoint accepts two INDEPENDENT filter axes:
 *
 *     ?verificationStatus=pending|verified|rejected
 *     ?status=active|paused|suspended
 *
 *   They combine with AND. The UI renders them as two separate tab
 *   rows (see handoff v29 lesson 398) and preserves the other axis
 *   when one changes. This controller does not enforce any
 *   cross-axis constraint -- every combination is valid, including
 *   "no filter on either axis" (which returns the full list).
 *
 * ---------------------------------------------------------------------
 * RESPONSE ENVELOPE
 * ---------------------------------------------------------------------
 *
 *   All success responses use `sendSuccess(res, data, message)` --
 *   the confirmed codebase pattern. Error responses are shaped by
 *   `errorHandler`; the `code` field surfaces from every
 *   `AdminProviderError` throw site in `admin-provider.service.ts`.
 *
 *   The `AdminProviderError` class carries a `code` string union
 *   (PROVIDER_NOT_FOUND | CANNOT_ACT_ON_SELF | ALREADY_VERIFIED |
 *   ALREADY_REJECTED). The errorHandler maps these to HTTP status
 *   codes the same way it maps the user slice's codes. This
 *   controller does NOT translate them -- it lets them propagate.
 */

import { z } from 'zod';

import { asyncHandler } from '../../shared/core/asyncHandler';
import { sendSuccess } from '../../shared/core/ApiResponse';
import { requireAuth } from '../../shared/middleware/authenticate';

import * as adminProviderService from './admin-provider.service';

import type { RequestHandler } from 'express';
import type {
  ProviderStatus,
  ProviderVerificationStatus,
} from '@businessplus/shared-types';

// ---------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------

/**
 * MongoDB ObjectId format -- 24 hex characters, anchored at both
 * ends. Same regex as `admin-user.controller.ts` and
 * `admin-page.controller.ts`.
 */
const objectIdString = z
  .string()
  .trim()
  .regex(/^[a-fA-F0-9]{24}$/, 'must be a 24-character ObjectId');

/**
 * The maximum page size the list endpoint will honour. Matches the
 * service's `LIST_MAX_PAGE_SIZE` (which mirrors the admin-user
 * slice's clamp).
 */
const LIST_MAX_PAGE_SIZE = 100;

/**
 * The default page size when the caller does not specify one.
 * Matches the service's clamp default.
 */
const LIST_DEFAULT_PAGE_SIZE = 20;

/**
 * Canonical verification-status values, mirroring the wire union.
 * See "WHY `PROVIDER_VERIFICATION_STATUSES` / `PROVIDER_STATUSES`
 * ARE RE-DECLARED LOCALLY" in the file header for why this is not
 * imported from the service.
 */
const PROVIDER_VERIFICATION_STATUSES = [
  'pending',
  'verified',
  'rejected',
] as const satisfies readonly ProviderVerificationStatus[];

/**
 * Canonical availability-status values, mirroring the wire union.
 * Same reasoning as the verification-status array above.
 */
const PROVIDER_STATUSES = [
  'active',
  'paused',
  'suspended',
] as const satisfies readonly ProviderStatus[];

// ---------------------------------------------------------------------
// Schemas -- exported for the routes file to wire into middleware
// ---------------------------------------------------------------------

/**
 * `:id` path param for every `/admin/providers/:id` route. Same shape
 * as the sibling files' `adminUserIdParamSchema` -- the field name is
 * `id` because the routes declare `:id`, not `:providerId`. The
 * service converts to ObjectId internally.
 */
export const adminProviderIdParamSchema = z.object({
  id: objectIdString,
});

export type AdminProviderIdParam = z.infer<
  typeof adminProviderIdParamSchema
>;

/**
 * `POST /admin/providers/:id/reject` body. Mirrors the wire
 * contract's `RejectVerificationInput`.
 *
 * The `reason` field is required and length-bounded:
 *
 *   - min 5: a one-word rejection ("no", "nope") is not actionable
 *     feedback and would produce a support ticket the operator then
 *     has to answer. The 5-char floor is the smallest meaningful
 *     sentence fragment.
 *
 *   - max 500: matches the model's `maxlength` validator on
 *     `verificationRejectedReason`. A longer string would be
 *     truncated by Mongoose at write time and the response would
 *     then disagree with what the operator typed.
 *
 * Whitespace is trimmed before validation -- a body of
 * `{ "reason": "     " }` fails the min-length check after
 * `.trim()`, which is the correct behavior (a whitespace-only
 * rejection is equivalent to no reason).
 *
 * NOTE: `admin-provider.service.ts` does NOT re-validate the reason.
 * This schema is the single source of truth for the length
 * contract; if it changes, update the model's `maxlength` in step.
 */
export const rejectVerificationBodySchema = z.object({
  reason: z
    .string()
    .trim()
    .min(5, 'reason must be at least 5 characters')
    .max(500, 'reason must be at most 500 characters'),
});

export type RejectVerificationBody = z.infer<
  typeof rejectVerificationBodySchema
>;

// ---------------------------------------------------------------------
// Param and body readers -- single localized casts
// ---------------------------------------------------------------------

/**
 * Read the validated `:id` path param. Safe cast because the routes
 * file wires `adminProviderIdParamSchema` through `validateParams` --
 * by the time a request reaches a handler, the param has already
 * passed validation and has the exact inferred shape.
 */
function readIdParam(req: { params: unknown }): AdminProviderIdParam {
  return req.params as AdminProviderIdParam;
}

/**
 * Read the validated reject body. Safe cast for the same reason as
 * `readIdParam` -- the routes file wires
 * `rejectVerificationBodySchema` through `validateBody` on the
 * reject route.
 */
function readRejectBody(req: { body: unknown }): RejectVerificationBody {
  return req.body as RejectVerificationBody;
}

// ---------------------------------------------------------------------
// Handlers -- list
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/providers`
 *
 * Paginated list of ALL providers, newest-registered first. Query
 * params:
 *
 *   ?page=N               1-indexed page number (default 1)
 *   ?pageSize=N           items per page, clamped to [1, 100]
 *                         (default 20)
 *   ?verificationStatus=X 'pending' | 'verified' | 'rejected'
 *                         (default: no filter)
 *   ?status=X             'active' | 'paused' | 'suspended'
 *                         (default: no filter)
 *
 * Returns `{ providers, total, page, pageSize }` inside the
 * standard envelope. The `page` and `pageSize` echo back the
 * EFFECTIVE values (after clamping) so the admin console can render
 * its pagination footer without duplicating the clamping logic.
 *
 * Query parsing is inline -- see the file header.
 */
export const listAdminProviders: RequestHandler = asyncHandler(
  async (req, res) => {
    // Same discipline as `listAdminUsers`: `requireAuth` is called
    // for symmetry with every other handler even though the list
    // endpoint does not use the userId. The admin gate runs at the
    // routes layer regardless.
    requireAuth(req);

    // -- Parse and clamp pagination --
    const rawPage =
      typeof req.query.page === 'string' ? Number(req.query.page) : NaN;
    const rawPageSize =
      typeof req.query.pageSize === 'string'
        ? Number(req.query.pageSize)
        : NaN;
    const page =
      Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
    const pageSize =
      Number.isFinite(rawPageSize) && rawPageSize >= 1
        ? Math.min(Math.floor(rawPageSize), LIST_MAX_PAGE_SIZE)
        : LIST_DEFAULT_PAGE_SIZE;

    // -- Parse verification-status filter (tolerant -- unrecognized
    //    values ignored, treated as "no filter") --
    const rawVerificationStatus = req.query.verificationStatus;
    let verificationStatus: ProviderVerificationStatus | undefined;
    if (typeof rawVerificationStatus === 'string') {
      const matched = PROVIDER_VERIFICATION_STATUSES.find(
        (s) => s === rawVerificationStatus,
      );
      if (matched !== undefined) {
        verificationStatus = matched;
      }
    }

    // -- Parse availability-status filter (tolerant -- same policy) --
    const rawStatus = req.query.status;
    let status: ProviderStatus | undefined;
    if (typeof rawStatus === 'string') {
      const matched = PROVIDER_STATUSES.find((s) => s === rawStatus);
      if (matched !== undefined) {
        status = matched;
      }
    }

    // -- Build the filter conditionally so we never pass
    //    `{ status: undefined }` into the repository -- the
    //    repository's `buildAdminProviderFilter` ignores undefined
    //    axes anyway, but omitting them here keeps the intent
    //    obvious. --
    const filter: {
      verificationStatus?: ProviderVerificationStatus;
      status?: ProviderStatus;
    } = {};
    if (verificationStatus !== undefined) {
      filter.verificationStatus = verificationStatus;
    }
    if (status !== undefined) {
      filter.status = status;
    }

    // -- Delegate to the service --
    const result = await adminProviderService.listProviders(
      filter,
      page,
      pageSize,
    );

    sendSuccess(
      res,
      {
        providers: result.items,
        total: result.total,
        page,
        pageSize,
      },
      'Providers fetched',
    );
  },
);

// ---------------------------------------------------------------------
// Handlers -- detail
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/providers/:id`
 *
 * Detail read for any provider. The service throws
 * `AdminProviderError` with code `PROVIDER_NOT_FOUND` when no
 * provider exists with the given id (including malformed ObjectId --
 * the repository returns null for both, and the service maps null to
 * 404, not 400). The error propagates to `errorHandler`, which
 * inspects `.code` to select the HTTP status.
 */
export const getAdminProvider: RequestHandler = asyncHandler(
  async (req, res) => {
    requireAuth(req);
    const { id } = readIdParam(req);
    const provider = await adminProviderService.getProviderById(id);
    sendSuccess(res, provider, 'Provider fetched');
  },
);

// ---------------------------------------------------------------------
// Handlers -- verify / reject
// ---------------------------------------------------------------------

/**
 * `POST /api/v1/admin/providers/:id/verify`
 *
 * Transition a provider to `verificationStatus: 'verified'`. No
 * request body -- the `:id` is the entire input. Sets the audit trio
 * (verifiedAt, verifiedByUserId) and clears any prior rejection
 * reason.
 *
 * Errors thrown by the service (shaped by `errorHandler`):
 *   - 400 `CANNOT_ACT_ON_SELF` -- actor is the provider
 *   - 400 `ALREADY_VERIFIED`   -- target is already verified
 *   - 404 `PROVIDER_NOT_FOUND` -- no provider with that id
 */
export const verifyAdminProvider: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const { id } = readIdParam(req);
    const provider = await adminProviderService.verifyProvider(id, userId);
    sendSuccess(res, provider, 'Provider verified');
  },
);

/**
 * `POST /api/v1/admin/providers/:id/reject`
 *
 * Transition a provider to `verificationStatus: 'rejected'` with a
 * persisted reason. Clears the audit trio -- a rejected provider is
 * not "currently verified", and leaving stale audit fields set would
 * make the model's invariant ("verified iff audit trio set") a lie.
 *
 * Body is `{ reason: string }` (5-500 chars after trim) -- the only
 * writable field on this route. Validated by
 * `rejectVerificationBodySchema` at the routes layer.
 *
 * Errors:
 *   - 400 `CANNOT_ACT_ON_SELF` -- actor is the provider
 *   - 400 `ALREADY_REJECTED`   -- target is already rejected
 *   - 404 `PROVIDER_NOT_FOUND` -- no provider with that id
 */
export const rejectAdminProviderVerification: RequestHandler =
  asyncHandler(async (req, res) => {
    const { userId } = requireAuth(req);
    const { id } = readIdParam(req);
    const body = readRejectBody(req);
    const provider = await adminProviderService.rejectVerification(
      id,
      body,
      userId,
    );
    sendSuccess(res, provider, 'Provider verification rejected');
  });