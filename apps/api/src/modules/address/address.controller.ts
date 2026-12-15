/**
 * @businessplus/api — address controller (HTTP layer)
 *
 * Thin HTTP adapters over `address.service.ts`. Every route is behind
 * `authenticate` (wired in address.routes.ts) — a user can only ever
 * see or modify their own addresses, enforced by threading
 * `req.user.userId` through every service call.
 *
 * ROUTES
 *
 *   GET    /api/v1/addresses       — list own addresses (default first)
 *   GET    /api/v1/addresses/:id   — read one own address
 *   POST   /api/v1/addresses       — create address
 *   PATCH  /api/v1/addresses/:id   — partial update own address
 *   DELETE /api/v1/addresses/:id   — soft-delete own address
 *
 * RESPONSE ENVELOPES
 *
 *   Every payload is wrapped in an object key (`{ addresses }`,
 *   `{ address }`) rather than returned as bare arrays/objects. Same
 *   rationale as geo.controller.ts: adding metadata later is a
 *   non-breaking change with a wrapper, impossible without.
 *
 * VALIDATION
 *
 *   Two Zod schemas — one for POST, one for PATCH — declare the exact
 *   client input contract. The PATCH schema enforces "at least one
 *   field" via `.refine()`, so an empty body fails fast with a clear
 *   422 rather than round-tripping to the DB for a no-op write.
 *
 *   `geoPoint` is deliberately absent from BOTH schemas — the client
 *   must not be able to spoof coordinates. See shared-types/src/geo.ts
 *   and address.service.ts for the server-side resolution.
 *
 * CAST DISCIPLINE
 *
 *   Two categories of cast, each localized and commented at the call
 *   site:
 *
 *   1. req.body -> parsed shape. `validateBody` replaces req.body at
 *      runtime, but TS cannot carry that through the middleware
 *      signature. We cast once per handler, right after destructure.
 *
 *   2. req.params.id -> string. Express guarantees the param exists
 *      because the route pattern declares it, but with
 *      `noUncheckedIndexedAccess` enabled the type is `string | undefined`.
 *      A single cast documents the guarantee without silencing the
 *      rest of the codebase.
 *
 * WHAT THIS FILE DOES NOT DO
 *
 *   - No DB access. Reaches the DB only through `address.service`.
 *   - No async try/catch. `asyncHandler` forwards rejections to the
 *     centralized error middleware.
 *   - No ownership checks. The service + repository own that; the
 *     controller just passes `userId` through.
 *   - No manual 404s. Service throws `ApiError.notFound(...)`; the
 *     error middleware renders the envelope.
 */

import { z } from 'zod';

import { asyncHandler } from '../../shared/core/asyncHandler';
import { requireAuth } from '../../shared/middleware/authenticate';
import { sendCreated, sendEmpty, sendSuccess } from '../../shared/core/ApiResponse';

import * as addressService from './address.service';

import type { RequestHandler } from 'express';

// ─────────────────────────────────────────────────────────────────────────────
// Shared field validators
//
// Extracted so the two schemas (create, update) cannot drift on field
// limits. If a max length ever changes, it changes in exactly one place.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * MongoDB ObjectId format — 24 lowercase hex chars. Validated at the
 * schema layer so a malformed client id fails with "must be a 24-char
 * ObjectId" instead of a generic "city not found" from the service.
 * Format check only — a well-formed but nonexistent id still hits the
 * service's 422 path.
 */
const objectIdString = z
  .string()
  .trim()
  .regex(/^[a-fA-F0-9]{24}$/, 'must be a 24-character ObjectId');

// ─────────────────────────────────────────────────────────────────────────────
// Create schema — mirrors AddressInput from @businessplus/shared-types
// ─────────────────────────────────────────────────────────────────────────────

export const createAddressSchema = z.object({
  label: z
    .string()
    .trim()
    .max(60, 'label must be at most 60 characters')
    .optional(),
  streetAddress: z
    .string({
      error: (issue) =>
        issue.input === undefined ? 'streetAddress is required' : undefined,
    })
    .trim()
    .min(1, 'streetAddress cannot be empty')
    .max(240, 'streetAddress must be at most 240 characters'),
  buildingName: z
    .string()
    .trim()
    .max(120, 'buildingName must be at most 120 characters')
    .optional(),
  aptNo: z
    .string()
    .trim()
    .max(40, 'aptNo must be at most 40 characters')
    .optional(),
  cityId: objectIdString,
  isDefault: z.boolean().optional(),
});

export type CreateAddressBody = z.infer<typeof createAddressSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Update schema — every field optional; nullable where the wire allows clear
//
// The nullable/optional distinction encodes three distinct intents:
//
//   field omitted             -> leave unchanged
//   field === null            -> clear (only for nullable fields)
//   field === <value>         -> set
//
// `streetAddress`, `cityId`, and `isDefault` are NOT nullable — the
// first two are required on the wire, and the third is a boolean flag
// where `null` has no meaning.
//
// The `.refine()` rejects `{}` (empty body) with a 422. A PATCH that
// changes nothing is a client bug, not a valid request — better to
// surface it than to silently bump `updatedAt` via a no-op write.
// ─────────────────────────────────────────────────────────────────────────────

export const updateAddressSchema = z
  .object({
    label: z
      .string()
      .trim()
      .max(60, 'label must be at most 60 characters')
      .nullable()
      .optional(),
    streetAddress: z
      .string()
      .trim()
      .min(1, 'streetAddress cannot be empty')
      .max(240, 'streetAddress must be at most 240 characters')
      .optional(),
    buildingName: z
      .string()
      .trim()
      .max(120, 'buildingName must be at most 120 characters')
      .nullable()
      .optional(),
    aptNo: z
      .string()
      .trim()
      .max(40, 'aptNo must be at most 40 characters')
      .nullable()
      .optional(),
    cityId: objectIdString.optional(),
    isDefault: z.boolean().optional(),
  })
  .refine(
    (obj) => Object.values(obj).some((v) => v !== undefined),
    { message: 'At least one field is required' },
  );

export type UpdateAddressBody = z.infer<typeof updateAddressSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Param shape
//
// `:id` is declared on every route that uses it (see address.routes.ts),
// so the cast in each handler is a documentation of an Express guarantee,
// not a workaround. Centralized here to keep the cast text identical.
// ─────────────────────────────────────────────────────────────────────────────

interface AddressIdParam {
  readonly id: string;
}

function readIdParam(req: { params: unknown }): string {
  // Single, local, verifiable cast. The route pattern guarantees `id`.
  // If a future route forgets the `:id` segment, the repo's
  // Types.ObjectId.isValid() guard still returns a safe 404 — no crash.
  const { id } = req.params as AddressIdParam;
  return id;
}

// ─────────────────────────────────────────────────────────────────────────────
// Handlers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * `GET /api/v1/addresses`
 * Authenticated. Returns the caller's live addresses, default first
 * then newest.
 */
export const list: RequestHandler = asyncHandler(async (req, res) => {
  const { userId } = requireAuth(req);
  const addresses = await addressService.listAddresses(userId);
  sendSuccess(res, { addresses }, 'Addresses fetched');
});

/**
 * `GET /api/v1/addresses/:id`
 * Authenticated. 404 on foreign or missing id (indistinguishable).
 */
export const getOne: RequestHandler = asyncHandler(async (req, res) => {
  const { userId } = requireAuth(req);
  const address = await addressService.getAddress(readIdParam(req), userId);
  sendSuccess(res, { address }, 'Address fetched');
});

/**
 * `POST /api/v1/addresses`
 * Authenticated. 201 with the created address. The user's first address
 * is auto-promoted to default by the service regardless of the payload.
 */
export const create: RequestHandler = asyncHandler(async (req, res) => {
  const { userId } = requireAuth(req);
  const body = req.body as CreateAddressBody;
  const address = await addressService.createAddress(userId, {
    label: body.label,
    streetAddress: body.streetAddress,
    buildingName: body.buildingName,
    aptNo: body.aptNo,
    cityId: body.cityId,
    isDefault: body.isDefault,
  });
  sendCreated(res, { address }, 'Address created');
});

/**
 * `PATCH /api/v1/addresses/:id`
 * Authenticated. Partial update. Empty body rejected by the schema
 * (see updateAddressSchema.refine). 404 on foreign or missing id.
 */
export const update: RequestHandler = asyncHandler(async (req, res) => {
  const { userId } = requireAuth(req);
  const body = req.body as UpdateAddressBody;
  const address = await addressService.updateAddress(readIdParam(req), userId, {
    label: body.label,
    streetAddress: body.streetAddress,
    buildingName: body.buildingName,
    aptNo: body.aptNo,
    cityId: body.cityId,
    isDefault: body.isDefault,
  });
  sendSuccess(res, { address }, 'Address updated');
});

/**
 * `DELETE /api/v1/addresses/:id`
 * Authenticated. Soft delete (sets deletedAt). Returns the standard
 * empty envelope — no 204, per the ApiResponse contract.
 *
 * If the deleted address was the default, the user ends up with zero
 * defaults by design. See address.service.ts for reasoning.
 */
export const remove: RequestHandler = asyncHandler(async (req, res) => {
  const { userId } = requireAuth(req);
  await addressService.deleteAddress(readIdParam(req), userId);
  sendEmpty(res, 'Address deleted');
});