/**
 * @businessplus/api -- media controller (HTTP boundary)
 *
 * Thin HTTP layer over `media.service.ts`. Reads typed values from
 * the request, delegates to the service, and writes the response
 * envelope. No business logic, no authorization decisions, no DB.
 *
 * HANDLERS
 *
 *   recordUploadHandler     POST   /uploads/record    signed-in, any role
 *   listMyUploadsHandler    GET    /uploads/mine      signed-in, any role
 *   deleteUploadHandler     DELETE /uploads/:id       signed-in, any role
 *
 * NO ROLE GATE -- WHY
 *
 *   The registry is a per-user capability, not a per-role one.
 *   Customers upload review photos and (future) cart attachments;
 *   providers upload avatars and quotation attachments. Admin will
 *   need the same registry once the Phase 13c console ships a profile
 *   editor. Every upload is scoped to `req.user.userId`, so the "role
 *   boundary" is enforced by ownership, not by an `authorize(...)`
 *   middleware. Adding a role gate would be a lie: the same endpoint
 *   serves all three roles with the same code path.
 *
 * WHY THIS FILE SITS ALONGSIDE `upload.controller.ts` (NOT IN IT)
 *
 *   `upload.controller.ts` owns ONE handler (`signUploadHandler`) for
 *   ONE endpoint with NO database access. Adding three more handlers
 *   there -- each with its own Zod schema, its own service import, and
 *   its own query-parsing helpers -- would triple the file size and
 *   mix "sign a request" (stateless) with "read/write the registry"
 *   (stateful). Two controllers, each with a coherent responsibility,
 *   is the correct split. Both are mounted by the same router.
 *
 * QUERY PARSING -- WHY IT'S INLINE, NOT IN A SHARED MIDDLEWARE
 *
 *   The codebase does not have a `validateQuery` middleware. The
 *   review controller established the pattern: Express hands us
 *   `req.query` typed as `string | string[] | ParsedQs | ...`, and
 *   the controller parses it with a small set of private helpers
 *   (`readQueryString`, `readQueryInt`). That keeps the "what does
 *   this endpoint accept?" question answerable in one file read, and
 *   makes the wire contract locally obvious. The helpers below are
 *   modelled directly on the review controller's -- same shapes, same
 *   defaults, same drop-on-invalid discipline.
 *
 * `resourceTypes` QUERY SEMANTICS
 *
 *   Comma-separated on the wire: `?resourceTypes=image,raw`. The
 *   parser splits on `,`, trims each token, and validates it against
 *   the `MediaResourceType` union. Unknown tokens are DROPPED, not
 *   422'd. Rationale:
 *
 *     - A typo'd `?resourceTypes=images` returning ALL types is worse
 *       than returning NONE of the wrong type. But "drop the token"
 *       collapses to "no filter" -- which is the same as "give me
 *       everything". That is intentional: the picker at the call site
 *       is asking for a preferred subset, not a strict filter.
 *
 *     - The route-layer Zod schema (in `media.routes.ts`) does NOT
 *       pre-validate this parameter because Express delivers it as a
 *       plain string; splitting + validating lives here, in one
 *       place.
 *
 *   An empty or all-invalid list collapses to `[]`, which the service
 *   treats as "no filter". That collapse is documented on the wire
 *   contract (`MediaAssetListQuery` in `@businessplus/shared-types`).
 *
 * RESPONSE ENVELOPE
 *
 *   `sendSuccess` / `sendCreated` / `sendPaginated` -- no `sendEmpty`
 *   for the DELETE (see below), no 204 (see `ApiResponse.ts` module
 *   header for the codebase-wide rule).
 *
 *   DELETE returns `sendSuccess(res, { id }, ...)` rather than
 *   `sendEmpty`. The service returns a confirmation payload (`{ id }`);
 *   dropping it at the controller would be wasted work, and the client
 *   benefits from an explicit "this specific id is gone" response on
 *   a destructive operation. This is a deliberate divergence from the
 *   review module's DELETE (which used `sendEmpty`) -- defensible
 *   because the media delete returns real confirmation data, not an
 *   empty acknowledgment.
 */

import type { Request, Response } from 'express';
import { z } from 'zod';

import { requireAuth } from '../../shared/middleware/authenticate';
import {
  sendCreated,
  sendPaginated,
  sendSuccess,
} from '../../shared/core/ApiResponse';
import { asyncHandler } from '../../shared/core/asyncHandler';

import * as mediaService from './media.service';

import type {
  MediaAssetListQuery,
  MediaResourceType,
} from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────
// Validation schema
// ─────────────────────────────────────────────────────────────

/**
 * Body schema for `POST /uploads/record`.
 *
 * Every field mirrors a column on the `MediaAsset` model and a field
 * on the `RecordUploadBody` wire contract in
 * `@businessplus/shared-types`. The bounds here MATCH the model's
 * schema-level validators (`maxlength: 400` on `publicId`, etc.) --
 * a body that passes this schema will not be rejected by Mongoose.
 * When one changes, both change together.
 *
 * `secureUrl` is validated as a URL (not just a string) because a
 * malformed URL here would produce a broken `<img src>` on every
 * render path. Catching it at the wire is cheaper than catching it
 * in the browser console weeks later.
 *
 * `bytes` uses `z.number().int().nonnegative()` -- the exact bound
 * the model enforces. Cloudinary reports bytes as an integer; a
 * fractional or negative value is a client bug we want to reject
 * before the DB ever sees it.
 */
const recordUploadSchema = z.object({
  publicId: z
    .string()
    .min(1, 'publicId is required')
    .max(400, 'publicId is too long'),
  secureUrl: z
    .string()
    .url('secureUrl must be a valid URL')
    .max(2000, 'secureUrl is too long'),
  resourceType: z.enum(['image', 'video', 'raw'], {
    errorMap: () => ({
      message: 'resourceType must be one of: image, video, raw',
    }),
  }),
  bytes: z
    .number()
    .int('bytes must be an integer')
    .nonnegative('bytes must be non-negative'),
  format: z
    .string()
    .min(1, 'format is required')
    .max(32, 'format is too long'),
  originalName: z
    .string()
    .min(1, 'originalName is required')
    .max(255, 'originalName is too long'),
});

type RecordUploadBody = z.infer<typeof recordUploadSchema>;

// ─────────────────────────────────────────────────────────────
// Query parsing helpers
// ─────────────────────────────────────────────────────────────

/**
 * Allowed resource-type tokens, in the same order as the union in
 * `@businessplus/shared-types`. Local constant (rather than importing
 * a value) because shared-types ships types only -- same pattern as
 * `REVIEW_SORT_FIELDS` in `review.controller.ts` and the runtime
 * enums in the Mongoose models.
 */
const ALLOWED_RESOURCE_TYPES = [
  'image',
  'video',
  'raw',
] as const satisfies readonly MediaResourceType[];

/**
 * Page-size bounds. `MAX_PAGE_SIZE` must match the constant in
 * `media.service.ts` -- the service validates independently as a
 * second line of defense against a caller that bypassed this
 * controller, but a divergence here would mean the controller accepts
 * a value the service rejects. When one changes, both change together.
 */
const DEFAULT_PAGE_SIZE = 24;
const MAX_PAGE_SIZE = 100;

/**
 * Read a single string from a query value. Express types the value as
 * `string | string[] | ParsedQs | ParsedQs[] | undefined`; we accept
 * only the scalar-string form. Anything else (array, nested object,
 * missing) resolves to `null`.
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
 * Unknown tokens are DROPPED (see file header). Duplicate tokens are
 * collapsed. An empty or all-invalid list returns `[]`, which the
 * service treats as "no filter".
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
 * Parse `req.query` into the shared `MediaAssetListQuery` shape.
 *
 * Defaults:
 *   - `page = 1` (never less than 1)
 *   - `pageSize = 24` (clamped to [1, 100])
 *   - `resourceTypes` omitted (no filter)
 */
function parseListQuery(req: Request): MediaAssetListQuery {
  const rawPage = readQueryInt(req.query.page);
  const rawPageSize = readQueryInt(req.query.pageSize);

  const page = rawPage !== null && rawPage > 0 ? rawPage : 1;
  const pageSize =
    rawPageSize !== null && rawPageSize > 0
      ? Math.min(MAX_PAGE_SIZE, rawPageSize)
      : DEFAULT_PAGE_SIZE;

  const resourceTypes = readResourceTypes(req.query.resourceTypes);

  return { page, pageSize, resourceTypes };
}

// ─────────────────────────────────────────────────────────────
// Handlers
// ─────────────────────────────────────────────────────────────

/**
 * POST /uploads/record
 *
 * Registers a freshly-uploaded Cloudinary asset against the caller's
 * user id. The browser has already uploaded the bytes directly to
 * Cloudinary and received the `publicId` / `secureUrl` / etc. from
 * its response; this endpoint persists those values so the asset
 * appears in the user's library.
 *
 * 201 because a new `MediaAsset` row is created. The response body is
 * the created resource in wire shape -- same posture as
 * `createReviewHandler`.
 */
export const recordUploadHandler = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const user = requireAuth(req);
    const body = req.body as RecordUploadBody;

    const asset = await mediaService.recordUpload(user.userId, body);

    sendCreated(res, asset, 'Upload registered');
  },
);

/**
 * GET /uploads/mine
 *
 * The caller's own asset library, paginated and optionally filtered
 * by resource type. `sendPaginated` wraps the service's
 * `MediaAssetPage` in the standard `Paginated<MediaAsset>` envelope.
 */
export const listMyUploadsHandler = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const user = requireAuth(req);
    const query = parseListQuery(req);

    const page = await mediaService.listForOwner(user.userId, query);

    sendPaginated(res, page, 'Uploads retrieved');
  },
);

/**
 * DELETE /uploads/:id
 *
 * Destroys the bytes on Cloudinary and soft-deletes the registry row.
 * Ownership is enforced by the service's owner-scoped read; a foreign
 * or already-deleted id yields 404 (never 403) -- the codebase-wide
 * ownership rule.
 *
 * Returns the deleted id in the success envelope. See the file header
 * for why this is `sendSuccess` and not `sendEmpty`.
 */
export const deleteUploadHandler = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const user = requireAuth(req);
    const id = req.params.id ?? '';

    const result = await mediaService.deleteUpload(user.userId, id);

    sendSuccess(res, result, 'Upload deleted');
  },
);

// ─────────────────────────────────────────────────────────────
// Exports for the route layer
// ─────────────────────────────────────────────────────────────

/**
 * The validation schema, exported so `media.routes.ts` can pass it
 * to `validateBody`. The controller owns the schema, the route
 * consumes it -- same wiring as `signUploadSchema` in
 * `upload.controller.ts`.
 *
 * Not the default export because the routes file also needs the
 * handlers -- four named exports keep the wiring explicit.
 */
export { recordUploadSchema };