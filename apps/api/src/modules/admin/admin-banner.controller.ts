/**
 * @businessplus/api -- admin banner controller (HTTP layer)
 *
 * Thin HTTP adapter over `admin-banner.service.ts` for the ADMIN
 * banner management surface. Five endpoints:
 *
 *   GET    /api/v1/admin/banners        -- paginated list
 *   GET    /api/v1/admin/banners/:id    -- detail
 *   POST   /api/v1/admin/banners        -- create
 *   PATCH  /api/v1/admin/banners/:id    -- update
 *   DELETE /api/v1/admin/banners/:id    -- delete
 *
 * ALL routes authenticated AND restricted to `role: 'admin'`. The
 * route-level authorization middleware is wired in
 * `admin-banner.routes.ts`.
 *
 * ---------------------------------------------------------------------
 * WHY THE BANNER_SLOT ENUM IS DECLARED LOCALLY
 * ---------------------------------------------------------------------
 *
 *   `BannerSlot` is a TYPE in `@businessplus/shared-types/catalog` --
 *   a union of seven string literals. It is NOT re-exported as a
 *   runtime array.
 *
 *   `z.enum()` needs a runtime tuple. Three options:
 *
 *     1. Import a `BANNER_SLOT_VALUES` array from shared-config,
 *        mirroring how `SUPPORTED_CURRENCY_CODES` backs the country
 *        slice's currency enum. That file does not exist today --
 *        `BannerSlot`'s members live only as a union in shared-types.
 *
 *     2. Import the model's `BANNER_SLOTS` const from
 *        `Banner.model.ts`. That works but creates a
 *        controller -> model import, and every other admin
 *        controller in this codebase keeps model imports out of
 *        the HTTP layer (they reach the model only through the
 *        service).
 *
 *     3. Declare the enum in this file. This is the pattern that
 *        `ModerationFilters.tsx` uses for `SURFACE_VALUES` on the
 *        web side -- the wire contract carries the TYPE; the layer
 *        that renders or validates it carries the array.
 *
 *   Option 3 is correct for this slice. The `satisfies` clause
 *   guarantees the local array stays in lockstep with the union --
 *   removing a member from the type without removing it here fails
 *   compilation, and vice versa.
 *
 * ---------------------------------------------------------------------
 * THE .strict() DECISION -- NOT USED
 * ---------------------------------------------------------------------
 *
 *   Every schema below uses Zod's DEFAULT object behavior, which
 *   strips unknown keys silently rather than rejecting them. Same
 *   discipline as every other admin controller in this codebase.
 *
 *   Rationale: an admin client that sends an extra field -- a
 *   deprecated frontend, a debugging tool, a script -- should not
 *   get a 422 for something the backend did not need to care about.
 *   The wire contract documents the shape; Zod enforces the shape it
 *   knows; unknown keys fall on the floor.
 *
 *   `.strict()` would be correct if the API had a compliance
 *   requirement to reject unknown fields. It does not.
 *
 * ---------------------------------------------------------------------
 * THREE-STATE FIELDS IN THE UPDATE SCHEMA
 * ---------------------------------------------------------------------
 *
 *   `cityId`, `linkUrl`, and `campaignTag` each accept three states
 *   on PATCH:
 *
 *     key absent    -- untouched
 *     key = null    -- clear (global banner / non-clickable / untagged)
 *     key = value   -- set
 *
 *   The Zod pattern is `.nullable().optional()` -- applied AFTER
 *   the string constraints. Reversing the order would feed `null`
 *   into the string constraints and blow up. Same composition rule
 *   as `skylinePublicIdString.nullable().optional()` in
 *   `admin-country.controller.ts`.
 *
 *   The `.min(1)` clauses on the string branches reject empty
 *   strings. Without it, `""` would be a legal payload that stores
 *   an empty value indistinguishable from `null` at the DB layer
 *   but distinct at the type layer -- exactly the ambiguity the
 *   three-state contract exists to prevent.
 *
 * ---------------------------------------------------------------------
 * WINDOW VALIDATION -- SHAPE HERE, SEMANTICS IN THE SERVICE
 * ---------------------------------------------------------------------
 *
 *   The `startsAt` and `endsAt` fields are validated here only as
 *   ISO 8601 datetime strings -- the SHAPE. The service enforces
 *   the SEMANTIC invariant (`startsAt < endsAt`) against the
 *   combined-effective values, because on PATCH only one side may
 *   be present and the other must come from the existing row. See
 *   `admin-banner.service.ts` "WINDOW VALIDATION".
 *
 *   Duplicating the semantic check here would be drift: the service
 *   is the only layer that has the existing row's other window
 *   bound. The controller has the body alone.
 *
 * ---------------------------------------------------------------------
 * RESPONSE ENVELOPE
 * ---------------------------------------------------------------------
 *
 *   All success responses use `sendSuccess` / `sendCreated` /
 *   `sendEmpty`. Error responses are shaped by `errorHandler`; the
 *   `code` field surfaces from every `AdminBannerError` throw site
 *   in `admin-banner.service.ts`.
 *
 *   The list response wraps in a `banners` key (per handoff §6.6
 *   "LIST endpoints wrap in a plural-noun key"). The detail and
 *   write responses do NOT wrap (single-resource convention).
 *   DELETE uses `sendEmpty` (no payload).
 */

import { z } from 'zod';

import { asyncHandler } from '../../shared/core/asyncHandler';
import {
  sendCreated,
  sendEmpty,
  sendSuccess,
} from '../../shared/core/ApiResponse';
import { requireAuth } from '../../shared/middleware/authenticate';

import * as adminBannerService from './admin-banner.service';

import type { RequestHandler } from 'express';
import type { BannerSlot } from '@businessplus/shared-types';

// ---------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------

/**
 * MongoDB ObjectId format -- 24 hex characters, anchored at both
 * ends. Same regex as the sibling admin controllers.
 */
const objectIdString = z
  .string()
  .trim()
  .regex(/^[a-fA-F0-9]{24}$/, 'must be a 24-character ObjectId');

/**
 * The maximum page size the list endpoint will honour. Matches the
 * sibling controllers' clamp.
 */
const LIST_MAX_PAGE_SIZE = 100;

/**
 * The default page size when the caller does not specify one.
 */
const LIST_DEFAULT_PAGE_SIZE = 20;

/**
 * The seven `BannerSlot` members as a runtime tuple, so `z.enum()`
 * can validate against them. The `satisfies` clause keeps this in
 * lockstep with the wire union -- see "WHY THE BANNER_SLOT ENUM IS
 * DECLARED LOCALLY" in the file header.
 *
 * Order matches the declaration order in `shared-types/catalog.ts`
 * for diffability. This array is never rendered -- the web side has
 * its own `SLOT_VALUES` + `SLOT_LABELS` for display.
 */
const BANNER_SLOT_VALUES = [
  'home_hero',
  'home_row_cta',
  'service_detail_top',
  'service_detail_side',
  'cart_top',
  'cart_bottom',
  'dashboard_banner',
] as const satisfies readonly BannerSlot[];

/**
 * A Cloudinary public ID. Non-empty, trimmed, at most 300 characters.
 * Matches the model's `maxlength` and the sibling `Banner` /
 * `Country.skylinePublicId` limits.
 *
 * `.min(1)` after `.trim()` rejects both `""` and whitespace-only.
 */
const imagePublicIdString = z
  .string()
  .trim()
  .min(1, 'imagePublicId cannot be empty')
  .max(300, 'imagePublicId must be at most 300 characters');

/**
 * Alt text. Required, non-empty, at most 300 characters. The model
 * treats accessibility as non-optional; the schema enforces that
 * before the row hits Mongo.
 */
const altTextString = z
  .string()
  .trim()
  .min(1, 'altText cannot be empty')
  .max(300, 'altText must be at most 300 characters');

/**
 * An optional link URL. Non-empty when present, at most 2000
 * characters. `.url()` is NOT applied -- the field accepts relative
 * links (`/services/foo`) as well as absolute ones, and enforcing
 * `z.string().url()` would reject every internal navigation target.
 *
 * The model itself does not validate the URL shape either; it only
 * caps the length. The wire contract agrees.
 */
const linkUrlString = z
  .string()
  .trim()
  .min(1, 'linkUrl cannot be empty when present')
  .max(2000, 'linkUrl must be at most 2000 characters');

/**
 * An optional campaign tag. Non-empty when present, at most 80
 * characters.
 */
const campaignTagString = z
  .string()
  .trim()
  .min(1, 'campaignTag cannot be empty when present')
  .max(80, 'campaignTag must be at most 80 characters');

/**
 * An ISO 8601 datetime string. Zod's `.datetime()` validates the
 * format and rejects `'yesterday'` / `''` / `'2026-13-40'`. The
 * service converts to `Date` on the write path.
 *
 * `{ offset: true }` accepts both `Z` and `+HH:MM` suffixes so
 * clients sending local-time-with-offset payloads do not need to
 * normalize to UTC first. The stored value is always UTC.
 */
const isoDateString = z
  .string()
  .trim()
  .datetime({ offset: true, message: 'must be an ISO 8601 datetime' });

// ---------------------------------------------------------------------
// Schemas -- exported for the routes file to wire into middleware
// ---------------------------------------------------------------------

/**
 * `:id` path param for every `/admin/banners/:id` route.
 */
export const adminBannerIdParamSchema = z.object({
  id: objectIdString,
});

export type AdminBannerIdParam = z.infer<typeof adminBannerIdParamSchema>;

/**
 * `POST /admin/banners` body. Mirrors the wire contract's
 * `CreateBannerInput`.
 *
 * `isActive` is NOT accepted here -- new banners are created active.
 * See `admin-banner.ts` "WHY CreateBannerInput OMITS isActive".
 *
 * Three-state fields (`cityId`, `linkUrl`, `campaignTag`) accept
 * absent, `null`, or a value. On CREATE, absent and `null` are
 * equivalent -- both produce the null-coalesced value.
 */
export const createBannerBodySchema = z.object({
  slot: z.enum(BANNER_SLOT_VALUES),
  cityId: objectIdString.nullable().optional(),
  imagePublicId: imagePublicIdString,
  linkUrl: linkUrlString.nullable().optional(),
  openInNewTab: z.boolean().optional(),
  altText: altTextString,
  campaignTag: campaignTagString.nullable().optional(),
  startsAt: isoDateString,
  endsAt: isoDateString,
  priority: z.number().int('priority must be an integer').optional(),
});

export type CreateBannerBody = z.infer<typeof createBannerBodySchema>;

/**
 * `PATCH /admin/banners/:id` body. Every field optional -- an empty
 * body is a legal no-op.
 *
 * `isActive` IS accepted here (unlike Create) -- this is the kill
 * switch.
 *
 * The three-state fields keep `.nullable().optional()` -- see "THREE-
 * STATE FIELDS IN THE UPDATE SCHEMA" in the file header.
 */
export const updateBannerBodySchema = z.object({
  slot: z.enum(BANNER_SLOT_VALUES).optional(),
  cityId: objectIdString.nullable().optional(),
  imagePublicId: imagePublicIdString.optional(),
  linkUrl: linkUrlString.nullable().optional(),
  openInNewTab: z.boolean().optional(),
  altText: altTextString.optional(),
  campaignTag: campaignTagString.nullable().optional(),
  startsAt: isoDateString.optional(),
  endsAt: isoDateString.optional(),
  priority: z.number().int('priority must be an integer').optional(),
  isActive: z.boolean().optional(),
});

export type UpdateBannerBody = z.infer<typeof updateBannerBodySchema>;

// ---------------------------------------------------------------------
// Param and body readers -- single localized casts
// ---------------------------------------------------------------------

/**
 * Read the validated `:id` path param. Safe cast because the routes
 * file wires `adminBannerIdParamSchema` through `validateParams`.
 */
function readIdParam(req: { params: unknown }): AdminBannerIdParam {
  return req.params as AdminBannerIdParam;
}

/**
 * Read the validated create body.
 */
function readCreateBody(req: { body: unknown }): CreateBannerBody {
  return req.body as CreateBannerBody;
}

/**
 * Read the validated update body.
 */
function readUpdateBody(req: { body: unknown }): UpdateBannerBody {
  return req.body as UpdateBannerBody;
}

// ---------------------------------------------------------------------
// Handlers -- list
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/banners`
 *
 * Paginated list of banners. Sorted by `isActive` descending, then
 * `createdAt` descending (newest-first within each active/inactive
 * group). See `admin-banner.repository.ts` "SORT ORDER" for the
 * rationale.
 *
 * Query axes:
 *
 *   page       -- 1-based page number (default 1)
 *   pageSize   -- rows per page (default 20, max 100)
 *   isActive   -- 'true' | 'false' (omitted = no filter)
 *   slot       -- one of the seven BannerSlot values (omitted = no filter)
 *   cityId     -- a Mongo ObjectId string (omitted = no filter)
 *
 * Response:
 *   { success: true, data: { banners: [...], total, page, pageSize } }
 */
export const listAdminBanners: RequestHandler = asyncHandler(
  async (req, res) => {
    requireAuth(req);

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

    // isActive parses from a query string -- 'true' / 'false' are the
    // only recognized values. Any other string (including absent) is
    // treated as "no filter on this axis".
    const rawIsActive = req.query.isActive;
    let isActive: boolean | undefined;
    if (rawIsActive === 'true') {
      isActive = true;
    } else if (rawIsActive === 'false') {
      isActive = false;
    }

    // slot is passed through as-is. The service / repository compares
    // it against the stored string; an unrecognized value simply
    // matches nothing. Same posture as `userId` in the moderation
    // filter panel -- the API does not re-validate on the read path.
    const rawSlot =
      typeof req.query.slot === 'string' ? req.query.slot : undefined;

    // cityId is also passed through. An unparseable id produces zero
    // matches rather than a 422 -- a filter that matches nothing is
    // the correct behavior for a filter axis.
    const rawCityId =
      typeof req.query.cityId === 'string' ? req.query.cityId : undefined;

    const filter: {
      isActive?: boolean;
      slot?: string;
      cityId?: string;
    } = {};
    if (isActive !== undefined) {
      filter.isActive = isActive;
    }
    if (rawSlot !== undefined && rawSlot.length > 0) {
      filter.slot = rawSlot;
    }
    if (rawCityId !== undefined && rawCityId.length > 0) {
      filter.cityId = rawCityId;
    }

    const result = await adminBannerService.listBanners(
      filter,
      page,
      pageSize,
    );

    sendSuccess(
      res,
      {
        banners: result.items,
        total: result.total,
        page,
        pageSize,
      },
      'Banners fetched',
    );
  },
);

// ---------------------------------------------------------------------
// Handlers -- detail
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/banners/:id`
 *
 * Response: `{ success: true, data: AdminBannerView }` -- UNWRAPPED.
 * Single-resource convention per handoff §6.6.
 */
export const getAdminBanner: RequestHandler = asyncHandler(
  async (req, res) => {
    requireAuth(req);
    const { id } = readIdParam(req);
    const banner = await adminBannerService.getBannerById(id);
    sendSuccess(res, banner, 'Banner fetched');
  },
);

// ---------------------------------------------------------------------
// Handlers -- create
// ---------------------------------------------------------------------

/**
 * `POST /api/v1/admin/banners`
 *
 * Body validated by `createBannerBodySchema`. On success, responds
 * with 201 Created and the created `AdminBannerView` -- UNWRAPPED.
 */
export const createAdminBanner: RequestHandler = asyncHandler(
  async (req, res) => {
    requireAuth(req);
    const body = readCreateBody(req);
    const banner = await adminBannerService.createBanner(body);
    sendCreated(res, banner, 'Banner created');
  },
);

// ---------------------------------------------------------------------
// Handlers -- update
// ---------------------------------------------------------------------

/**
 * `PATCH /api/v1/admin/banners/:id`
 *
 * Body validated by `updateBannerBodySchema`. On success, responds
 * with the updated `AdminBannerView` -- UNWRAPPED.
 */
export const updateAdminBanner: RequestHandler = asyncHandler(
  async (req, res) => {
    requireAuth(req);
    const { id } = readIdParam(req);
    const body = readUpdateBody(req);
    const banner = await adminBannerService.updateBanner(id, body);
    sendSuccess(res, banner, 'Banner updated');
  },
);

// ---------------------------------------------------------------------
// Handlers -- delete
// ---------------------------------------------------------------------

/**
 * `DELETE /api/v1/admin/banners/:id`
 *
 * No response payload -- `sendEmpty` on success. The resource no
 * longer exists to hand back. Same discipline as `deleteService` in
 * `admin-service.action.ts` and every sibling delete endpoint.
 */
export const deleteAdminBanner: RequestHandler = asyncHandler(
  async (req, res) => {
    requireAuth(req);
    const { id } = readIdParam(req);
    await adminBannerService.deleteBanner(id);
    sendEmpty(res, 'Banner deleted');
  },
);