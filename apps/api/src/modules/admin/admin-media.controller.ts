/**
 * @businessplus/api -- admin-media.controller (HTTP boundary)
 *
 * Thin HTTP layer over `admin-media.service.ts`. Reads typed values
 * from the request, delegates to the service, writes the response
 * envelope. No business logic, no authorization decisions, no DB.
 *
 * HANDLERS
 *
 *   listMediaHandler     GET    /admin/media       admin only
 *   getMediaHandler      GET    /admin/media/:id   admin only
 *   deleteMediaHandler   DELETE /admin/media/:id   admin only
 *
 * ROLE GATE -- WHY IT'S NOT HERE
 *
 *   Every route in this slice is gated by
 *   `authenticate + authorize('admin')` at the routes layer
 *   (`admin-media.routes.ts`). The controller assumes the caller has
 *   already passed that gate; it does NOT re-check the role. Same
 *   posture as `admin-pricing.controller.ts` and every other admin
 *   controller in this codebase -- a role check in both places is a
 *   duplicated invariant, and the routes layer is the correct owner.
 *
 * QUERY PARSING -- WHY IT'S INLINE, NOT A SHARED MIDDLEWARE
 *
 *   `readQueryString` / `readQueryInt` are local copies of the same
 *   helpers in `media.controller.ts` (which itself copied them from
 *   `review.controller.ts`). This IS the codebase convention:
 *   Express's `req.query` is typed as `string | string[] | ParsedQs`
 *   per slot, and each controller needs a small, self-contained
 *   reader that narrows those shapes to the specific strings its
 *   schema accepts.
 *
 *   A shared `query.ts` util would need to expose every variant
 *   (string, int, comma-list, boolean) and would grow a helper for
 *   every query shape any module ever needs. The controllers stay
 *   self-contained; the duplication is ~30 lines of trivial code
 *   per module.
 *
 * `status` QUERY SEMANTICS -- WHY THREE VALUES, NOT TWO
 *
 *   The wire contract (`AdminMediaStatusFilter`) declares three
 *   states ('live' | 'deleted' | 'all'). The controller reads the
 *   raw string and passes it to `validateQuery` -- the Zod schema
 *   (below) rejects anything outside the union with a 422. The
 *   service independently re-validates against its own
 *   `VALID_STATUS_FILTERS` const -- defense in depth for a caller
 *   that bypassed the route (a script, a test).
 *
 *   Omitted → the service applies the 'live' default. This is
 *   deliberate: the admin list page's first render never shows the
 *   trash. An operator who wants the trash clicks the tab; the tab
 *   sets `?status=deleted`. The default is the ordinary workspace
 *   view, not the audit view.
 *
 * `ownerId` QUERY SEMANTICS
 *
 *   A 24-hex ObjectId, or omitted. Validated at the route layer
 *   (Zod). The service passes it through to the repository, which
 *   applies it as an equality filter on the `ownerId` field. A
 *   well-formed id that matches no User yields an empty list --
 *   the honest answer, not a 404. There is no "owner doesn't exist"
 *   error because the caller asked for a list, not a resource.
 *
 * RESPONSE ENVELOPE
 *
 *   `sendPaginated` for the list, `sendSuccess` for the detail and
 *   delete. No 204 (see `ApiResponse.ts` module header for the
 *   codebase-wide rule). No `sendCreated` -- nothing is created in
 *   this slice.
 */

import type { Request, Response } from 'express';
import { z } from 'zod';

import { requireAuth } from '../../shared/middleware/authenticate';
import {
  sendPaginated,
  sendSuccess,
} from '../../shared/core/ApiResponse';
import { asyncHandler } from '../../shared/core/asyncHandler';

import * as service from './admin-media.service';

import type {
  AdminMediaListQuery,
  AdminMediaStatusFilter,
  MediaResourceType,
} from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────
// Validation schemas
// ─────────────────────────────────────────────────────────────

/**
 * Allowed resource-type tokens. Local const (rather than importing
 * a value) because shared-types ships types only -- same pattern as
 * `ALLOWED_RESOURCE_TYPES` in `media.controller.ts`.
 */
const ALLOWED_RESOURCE_TYPES = [
  'image',
  'video',
  'raw',
] as const satisfies readonly MediaResourceType[];

/**
 * Allowed status values. Mirrors `AdminMediaStatusFilter` in
 * `@businessplus/shared-types`. Local const for the same reason as
 * `ALLOWED_RESOURCE_TYPES`.
 */
const ALLOWED_STATUSES = [
  'live',
  'deleted',
  'all',
] as const satisfies readonly AdminMediaStatusFilter[];

/**
 * 24-char hexadecimal MongoDB ObjectId. Validated at the edge so a
 * malformed value (e.g. `?ownerId=not-an-id`) rejects with a clean
 * 422 rather than reaching the repository and producing an empty
 * list for the wrong reason. Same pattern as `objectIdString` in
 * `media.routes.ts` / `review.routes.ts`.
 */
const objectIdString = z
  .string()
  .regex(/^[a-f0-9]{24}$/i, 'Invalid id format');

/**
 * A numeric query value as a string. See the file header "QUERY
 * PARSING" -- the controller reads query values as strings and does
 * its own tolerant coercion, so the schema keeps them strings.
 * Same pattern as `media.routes.ts`.
 */
const numericQueryString = z.string().regex(/^\d+$/, 'Must be a number');

/**
 * Query schema for `GET /admin/media`.
 *
 * `resourceTypes` is the comma-separated wire form (see
 * `AdminMediaListQuery`). The length cap is a DoS guard -- same
 * rationale as `myUploadsQuerySchema` in `media.routes.ts`.
 *
 * `status` is a closed enum, validated here so an unrecognized value
 * rejects at the edge with a specific message rather than being
 * silently coerced to a default. The service still re-validates
 * (defense in depth), but the client sees the boundary rejection.
 */
export const adminMediaListQuerySchema = z.object({
  page: numericQueryString.optional(),
  pageSize: numericQueryString.optional(),
  resourceTypes: z.string().min(1).max(100).optional(),
  ownerId: objectIdString.optional(),
  status: z.enum(ALLOWED_STATUSES).optional(),
});

// ─────────────────────────────────────────────────────────────
// Query parsing helpers
// ─────────────────────────────────────────────────────────────

/**
 * Read a single string from a query value. Express types the value
 * as `string | string[] | ParsedQs | ParsedQs[] | undefined`; we
 * accept only the scalar-string form. Anything else (array, nested
 * object, missing) resolves to `null`.
 */
function readQueryString(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/**
 * Read an integer from a query value. Returns `null` on any
 * non-numeric input -- the caller decides whether to substitute a
 * default.
 */
function readQueryInt(raw: unknown): number | null {
  const s = readQueryString(raw);
  if (s === null) {
    return null;
  }
  const n = Number(s);
  if (!Number.isFinite(n) || !Number.isInteger(n)) {
    return null;
  }
  return n;
}

/**
 * Parse the comma-separated `resourceTypes` query parameter.
 *
 * `?resourceTypes=image,raw` -> `['image', 'raw']`.
 *
 * Unknown tokens are DROPPED -- same discipline as
 * `media.controller.ts:readResourceTypes`. A typo'd
 * `?resourceTypes=images` collapses to `[]`, which the service
 * treats as "no filter". See that file's header for the full
 * rationale.
 */
function readResourceTypes(raw: unknown): readonly MediaResourceType[] {
  const s = readQueryString(raw);
  if (s === null) {
    return [];
  }

  const seen = new Set<MediaResourceType>();
  for (const token of s.split(',')) {
    const trimmed = token.trim();
    if (trimmed.length === 0) {
      continue;
    }
    for (const allowed of ALLOWED_RESOURCE_TYPES) {
      if (allowed === trimmed) {
        seen.add(allowed);
        break;
      }
    }
  }
  return [...seen];
}

/**
 * Parse the `status` query parameter. Returns null when absent or
 * unrecognized -- the service applies the 'live' default.
 *
 * The route-layer Zod schema already rejects unrecognized values
 * with a 422. This parser's drop-on-invalid behavior is defense in
 * depth for a direct caller that bypassed the route (a test, a
 * script). Falling back to the default 'live' (rather than erroring
 * here) matches the "no filter means show live" contract of the
 * wire type.
 */
function readStatus(raw: unknown): AdminMediaStatusFilter | null {
  const s = readQueryString(raw);
  if (s === null) {
    return null;
  }
  for (const allowed of ALLOWED_STATUSES) {
    if (allowed === s) {
      return allowed;
    }
  }
  return null;
}

/**
 * Parse `req.query` into the shared `AdminMediaListQuery` shape.
 *
 * Defaults are applied by the SERVICE (see `admin-media.service.ts`
 * "listMedia"), not here. The controller's job is to produce a query
 * object as close to what the caller wrote as possible; the service
 * is the layer that owns the "what does an omitted value mean?"
 * decision. This split keeps the wire contract and the runtime
 * default in one file each.
 */
function parseListQuery(req: Request): AdminMediaListQuery {
  const page = readQueryInt(req.query.page);
  const pageSize = readQueryInt(req.query.pageSize);
  const ownerId = readQueryString(req.query.ownerId);
  const status = readStatus(req.query.status);
  const resourceTypes = readResourceTypes(req.query.resourceTypes);

  // Build the shape with only the fields the caller supplied --
  // omitted values stay omitted so the service applies its own
  // defaults. An empty `resourceTypes` array is the ONE exception:
  // the wire type declares it as `readonly MediaResourceType[]`
  // (not optional-and-may-be-empty), so we materialize `[]` when no
  // tokens parsed. Semantically `[]` and "omitted" mean the same to
  // the service -- no type filter -- so this is safe.
  return {
    ...(page !== null ? { page } : {}),
    ...(pageSize !== null ? { pageSize } : {}),
    ...(status !== null ? { status } : {}),
    ...(ownerId !== null ? { ownerId } : {}),
    resourceTypes,
  };
}

// ─────────────────────────────────────────────────────────────
// Handlers
// ─────────────────────────────────────────────────────────────

/**
 * GET /admin/media
 *
 * Platform-wide paginated list of media assets. Owner identity is
 * joined into each row; the caller can filter by `status`,
 * `resourceTypes`, and `ownerId` (see the query schema above).
 *
 * Auth: admin only (enforced at the routes layer).
 * Query: `?page=&pageSize=&status=live|deleted|all&resourceTypes=image,raw&ownerId=<24-hex>`
 * Response: `Paginated<AdminMediaAssetSummary>` in the success envelope.
 * Errors: 401 unauthenticated, 403 non-admin, 422 invalid query.
 */
export const listMediaHandler = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    // Call requireAuth even though we do not use `user` directly --
    // it validates the session is present and returns the typed
    // auth context. The routes layer already gates on role; this
    // call is the "assert authenticated" checkpoint that every
    // authenticated handler in the codebase opens with.
    requireAuth(req);

    const query = parseListQuery(req);
    const page = await service.listMedia(query);

    sendPaginated(res, page, 'Media assets retrieved');
  },
);

/**
 * GET /admin/media/:id
 *
 * One asset (live OR soft-deleted) for the detail view.
 *
 * Auth: admin only (enforced at the routes layer).
 * Params: `:id` -- 24-hex ObjectId.
 * Response: `AdminMediaAssetView` in the success envelope.
 * Errors: 401 unauthenticated, 403 non-admin, 404 not found,
 *         422 invalid id.
 */
export const getMediaHandler = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    requireAuth(req);

    const id = req.params.id ?? '';
    const view = await service.getMediaById(id);

    sendSuccess(res, view, 'Media asset retrieved');
  },
);

/**
 * DELETE /admin/media/:id
 *
 * Destroy the bytes on Cloudinary and soft-delete the registry row.
 * See `admin-media.service.ts` "deleteMediaById" for the full
 * ordering and failure-mode reasoning.
 *
 * Returns the confirmed id + timestamp so the frontend can render
 * the "deleted at HH:MM" toast without a re-fetch.
 *
 * Auth: admin only (enforced at the routes layer).
 * Params: `:id` -- 24-hex ObjectId.
 * Response: `AdminMediaDeleteResult` in the success envelope.
 * Errors: 401 unauthenticated, 403 non-admin, 404 not found,
 *         422 invalid id, 502 Cloudinary failure.
 */
export const deleteMediaHandler = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const user = requireAuth(req);

    const id = req.params.id ?? '';
    const result = await service.deleteMediaById(id, user.userId);

    sendSuccess(res, result, 'Media asset deleted');
  },
);