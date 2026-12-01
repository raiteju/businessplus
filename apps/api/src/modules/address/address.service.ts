/**
 * @businessplus/api — address service (business logic)
 *
 * Orchestrates the address module: reads through `address.repository`,
 * enforces the one-default invariant, derives `geoPoint` from the city
 * (until the Phase 6 geocoder lands), and maps storage → wire form.
 *
 * RESPONSIBILITIES
 *
 *   1. WIRE MAPPING — `LeanAddress` (storage) → `Address` (shared-types).
 *      The GeoJSON Point `{ type: 'Point', coordinates: [lng, lat] }`
 *      becomes a plain `[lng, lat]` tuple. The reverse never happens:
 *      `AddressInput` from the client intentionally has NO geoPoint
 *      field (see the contract comment in shared-types/src/geo.ts) so
 *      a client cannot spoof coordinates and game the 3-Match algorithm.
 *
 *   2. GEO RESOLUTION (placeholder) — since no geocoder exists yet, we
 *      fall back to the city's center point and set `geocoded: false`.
 *      The flag is honest: downstream matching can deprioritize jobs
 *      whose location is only known at city precision. When the Phase 6
 *      geocoder lands, only `resolveGeoPointForCity` changes.
 *
 *   3. ONE-DEFAULT INVARIANT — enforced in coordination with the partial
 *      unique index on the model. Two rules:
 *
 *        a) The user's FIRST address is always the default, even if the
 *           client did not send `isDefault: true`. An address book with
 *           zero defaults is unusable — the geo resolver step 3 would
 *           fall through on every request — and it is not what any user
 *           means by "add my home address."
 *
 *        b) Setting a new default clears the old one first. Order is
 *           `clearDefaultForUser(exceptId?)` → `setDefaultForUser(id)`,
 *           never the reverse. A crash between the two leaves the user
 *           with ZERO defaults (recoverable — next visit re-establishes
 *           one), never with two (impossible anyway thanks to the index).
 *
 *   4. SOFT DELETE — DELETE flips `deletedAt`; no hard delete. If the
 *      deleted address was the default, the user is left with zero
 *      defaults on purpose. Auto-promoting another address would be a
 *      surprising silent write that a user never asked for.
 *
 * WHAT THIS FILE DOES NOT DO
 *
 *   - No HTTP concerns. No `req`/`res`. The controller (File 12) owns
 *     that boundary.
 *   - No Mongoose. Every DB call goes through `address.repository`.
 *   - No transactions. Atlas M0 supports them but they add latency and
 *     complexity for a POC, and the partial unique index is the actual
 *     correctness guarantee for the one-default rule.
 */

import { ApiError } from '../../shared/core/ApiError';

import * as geoRepo from '../geo/geo.repository';
import * as repo from './address.repository';

import type { Address, AddressInput } from '@businessplus/shared-types';
import type { AddressGeoPoint } from '../../shared/models/Address.model';
import type { LeanAddress, UpdateAddressPatch } from './address.repository';

// ─────────────────────────────────────────────────────────────────────────────
// Input types
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Partial update payload for PATCH /addresses/:id.
 *
 * Mirrors `AddressInput` but with every field optional and nullable
 * fields allowed to be explicitly `null` ("clear this value"). The
 * distinction matters for label/buildingName/aptNo:
 *
 *   field omitted        → leave unchanged
 *   field === null       → clear
 *   field === 'string'   → set
 *
 * `streetAddress`, `cityId`, and `isDefault` do NOT accept `null` — the
 * first two are required on the wire, and the third is a boolean flag
 * where `null` has no meaning.
 */
export interface AddressPatchInput {
  readonly label?: string | null;
  readonly streetAddress?: string;
  readonly buildingName?: string | null;
  readonly aptNo?: string | null;
  readonly cityId?: string;
  readonly isDefault?: boolean;
}

// ─────────────────────────────────────────────────────────────────────────────
// Wire mapper
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Storage → wire. The single place that knows both shapes.
 *
 * The tuple cast on `coordinates` is safe because the model schema
 * validates `coordinates.length === 2` on write, and the LeanAddress
 * interface declares the tuple type. There is no path through the
 * repository that can produce a non-2-element array.
 */
function toWireAddress(lean: LeanAddress, cityName: string): Address {
  const [longitude, latitude] = lean.geoPoint.coordinates;
  return {
    id: lean._id.toString(),
    userId: lean.userId.toString(),
    label: lean.label,
    streetAddress: lean.streetAddress,
    buildingName: lean.buildingName,
    aptNo: lean.aptNo,
    cityId: lean.cityId.toString(),
    cityName,
    geoPoint: [longitude, latitude] as const,
    geocoded: lean.geocoded,
    isDefault: lean.isDefault,
    createdAt: lean.createdAt.toISOString(),
    updatedAt: lean.updatedAt.toISOString(),
  };
}

/**
 * Map rows to the wire shape with `cityName` joined in ONE query for
 * the whole batch (no per-row lookups).
 */
async function toWireAddresses(rows: readonly LeanAddress[]): Promise<Address[]> {
  const names = await geoRepo.findCityNamesByIds(rows.map((row) => row.cityId));
  return rows.map((row) =>
    toWireAddress(row, names.get(row.cityId.toString()) ?? ''),
  );
}

async function toWireOne(row: LeanAddress): Promise<Address> {
  const [address] = await toWireAddresses([row]);
  if (address === undefined) {
    throw ApiError.internal('Address mapping produced no result');
  }
  return address;
}

// ─────────────────────────────────────────────────────────────────────────────
// Geo resolution (placeholder)
// ─────────────────────────────────────────────────────────────────────────────

interface ResolvedGeoPoint {
  readonly geoPoint: AddressGeoPoint;
  readonly geocoded: boolean;
}

/**
 * Derive a GeoJSON Point for an address given its city.
 *
 * PHASE 3 PLACEHOLDER — no geocoder exists yet. We use the city's
 * center point and mark `geocoded: false`. The flag is a first-class
 * part of the Address contract precisely so that downstream matching
 * can apply a penalty to city-precision locations; we must not lie
 * about it.
 *
 * When the Phase 6 geocoder lands, this function becomes:
 *   1. Call geocoder(streetAddress + ', ' + city.name)
 *   2. On success → return { geoPoint: result, geocoded: true }
 *   3. On failure → fall through to city center, geocoded: false
 *
 * Throws 422 if the city does not exist or is not active. A client
 * that sends an inactive cityId has a stale UI; the correct response
 * is "fix your city selection," not "we silently saved an address in
 * a market we no longer serve."
 */
async function resolveGeoPointForCity(cityId: string): Promise<ResolvedGeoPoint> {
  const city = await geoRepo.findActiveCityById(cityId);
  if (!city) {
    throw ApiError.unprocessableEntity('City not found or inactive', [
      `cityId: no active city with id '${cityId}'`,
    ]);
  }

  return {
    geoPoint: {
      type: 'Point',
      coordinates: city.center.coordinates,
    },
    geocoded: false,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Reads
// ─────────────────────────────────────────────────────────────────────────────

/**
 * List every live address owned by the user. Order (default first,
 * then newest) is guaranteed by the repository.
 */
export async function listAddresses(userId: string): Promise<Address[]> {
  const rows = await repo.listByUserId(userId);
  return toWireAddresses(rows);
}

/**
 * Fetch a single address by id, scoped to its owner.
 *
 * Throws 404 (not 403) on a foreign id — see the repository header
 * for the reasoning. A caller cannot distinguish "doesn't exist" from
 * "belongs to someone else," which is intentional.
 */
export async function getAddress(id: string, userId: string): Promise<Address> {
  const row = await repo.findByIdForUser(id, userId);
  if (!row) {
    throw ApiError.notFound('Address not found');
  }
  return toWireOne(row);
}

// ─────────────────────────────────────────────────────────────────────────────
// Writes
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Create a new address for the user.
 *
 * Implements the "first address is default" rule (see file header).
 * The clear-then-create sequence is ordered so that a partial failure
 * cannot produce two defaults:
 *
 *   1. If the caller asked for default, or this is the user's first
 *      address → clear ALL existing defaults for this user.
 *   2. Insert the new address with the computed `isDefault`.
 *
 * Between (1) and (2) the user has zero defaults — recoverable. Two
 * defaults is impossible thanks to the partial unique index, but the
 * ordering means we never even attempt the write that would trigger it.
 */
export async function createAddress(
  userId: string,
  input: AddressInput,
): Promise<Address> {
  const existing = await repo.listByUserId(userId);
  const isFirstAddress = existing.length === 0;
  const shouldBeDefault = input.isDefault === true || isFirstAddress;

  if (shouldBeDefault) {
    await repo.clearDefaultForUser(userId);
  }

  const { geoPoint, geocoded } = await resolveGeoPointForCity(input.cityId);

  const created = await repo.create({
    userId,
    label: input.label ?? null,
    streetAddress: input.streetAddress,
    buildingName: input.buildingName ?? null,
    aptNo: input.aptNo ?? null,
    cityId: input.cityId,
    geoPoint,
    geocoded,
    isDefault: shouldBeDefault,
  });

  return toWireOne(created);
}

/**
 * Apply a partial update to an address the user owns.
 *
 * Orchestration order matters here. The sequence is:
 *
 *   1. If the patch flips the default to true, clear the OTHER
 *      defaults first. (If it flips to false, we handle it after the
 *      main update — see step 3.)
 *   2. Apply the non-default field changes through the repository.
 *   3. Reconcile the default flag:
 *        - true  → set on this address (already cleared in step 1)
 *        - false → clear this address's default (if it was set)
 *        - absent → no change
 *
 * Returning the freshly-mapped document: `updateForUser` already
 * returns the post-update lean row, so we only refetch if step 3
 * wrote again.
 */
export async function updateAddress(
  id: string,
  userId: string,
  patch: AddressPatchInput,
): Promise<Address> {
  // Step 1: pre-clear if we are about to become the default.
  const becomingDefault = patch.isDefault === true;
  if (becomingDefault) {
    await repo.clearDefaultForUser(userId, id);
  }

  // Step 2: build the repository patch. `isDefault` is deliberately
  // excluded — it does not belong in `UpdateAddressPatch`, and the
  // repository should never flip the flag directly (that would risk
  // the partial unique index firing mid-write if `clearDefaultForUser`
  // had been skipped by a future caller).
  const repoPatch: UpdateAddressPatch = {};

  // Reassigning to a `let` with spread-style accumulation. Using an
  // intermediate mutable object because TS narrows `repoPatch` at
  // declaration; individual optional assignments are cleanest here.
  const mutablePatch: {
    label?: string | null;
    streetAddress?: string;
    buildingName?: string | null;
    aptNo?: string | null;
    cityId?: string;
    geoPoint?: AddressGeoPoint;
    geocoded?: boolean;
  } = {};

  if (patch.label !== undefined) {
    mutablePatch.label = patch.label;
  }
  if (patch.streetAddress !== undefined) {
    mutablePatch.streetAddress = patch.streetAddress;
  }
  if (patch.buildingName !== undefined) {
    mutablePatch.buildingName = patch.buildingName;
  }
  if (patch.aptNo !== undefined) {
    mutablePatch.aptNo = patch.aptNo;
  }
  if (patch.cityId !== undefined) {
    mutablePatch.cityId = patch.cityId;
    const resolved = await resolveGeoPointForCity(patch.cityId);
    mutablePatch.geoPoint = resolved.geoPoint;
    mutablePatch.geocoded = resolved.geocoded;
  }

  // Silence unused-var checker for the intermediate typed shape.
  void repoPatch;

  const updated = await repo.updateForUser(id, userId, mutablePatch);
  if (!updated) {
    throw ApiError.notFound('Address not found');
  }

  // Step 3: reconcile the default flag. Only refetch if we actually
  // performed a second write.
  if (becomingDefault) {
    await repo.setDefaultForUser(id, userId);
    const refreshed = await repo.findByIdForUser(id, userId);
    if (!refreshed) {
      throw ApiError.notFound('Address not found');
    }
    return toWireOne(refreshed);
  }

  if (patch.isDefault === false) {
    // Clear defaults for this user. The partial unique index guarantees
    // at most one, so clearing all == clearing this one if it was set.
    // A no-op if this address was not the default.
    await repo.clearDefaultForUser(userId);
    const refreshed = await repo.findByIdForUser(id, userId);
    if (!refreshed) {
      throw ApiError.notFound('Address not found');
    }
    return toWireOne(refreshed);
  }

  return toWireOne(updated);
}

/**
 * Soft-delete an address the user owns.
 *
 * Does NOT auto-promote another address to default. A user with zero
 * defaults sees a "pick a default" prompt on their next visit — a
 * clear, actionable state, versus a silent write that promotes
 * whichever address happens to be next in the sort order.
 *
 * Throws 404 if the (id, userId) pair does not resolve to a live row.
 */
export async function deleteAddress(id: string, userId: string): Promise<void> {
  const removed = await repo.softDeleteForUser(id, userId);
  if (!removed) {
    throw ApiError.notFound('Address not found');
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Geo integration
//
// Re-exported so `routes/index.ts` (Phase 3 File 14) can wire the geo
// context resolver without reaching into `address.repository` directly.
// The service is the public entry point for the address module; the
// repository stays module-private from the router aggregator's view.
//
// The type matches `FindDefaultCityIdForUser` in geo.service.ts —
// `(userId: string) => Promise<string | null>` — so no wrapper is
// needed; the repository function is a structural fit.
// ─────────────────────────────────────────────────────────────────────────────

export { findDefaultCityIdForUser } from './address.repository';