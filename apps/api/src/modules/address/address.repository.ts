/**
 * @businessplus/api — address repository (data access)
 *
 * The ONLY module that imports the `Address` Mongoose model. Services
 * call these functions; they never touch Mongoose directly. Mirrors
 * the shape of `auth.repository.ts` and `geo.repository.ts`: lean
 * return types, explicit ObjectId validation, and a strict "one
 * repository per model" boundary.
 *
 * Return type: `LeanAddress` — a plain object, not a Mongoose document.
 * The `geoPoint` field is in STORAGE form (GeoJSON Point) — the service
 * layer (address.service.ts) owns conversion to the wire tuple shape.
 * The repository never knows about the wire contract.
 *
 * SOFT DELETE
 *
 *   Deletes set `deletedAt`. Every read in this file filters on
 *   `deletedAt: null`. There is no `hardDelete` — referential integrity
 *   for quote-requests that reference an address outweighs any storage
 *   savings, and Atlas M0's 512MB can hold a lot of tombstones.
 *
 * THE ONE-DEFAULT INVARIANT
 *
 *   Enforced at the database level by a partial unique index on
 *   `{ userId: 1 }` where `isDefault: true` (see Address.model.ts).
 *   The repository exposes two primitives the service uses to flip
 *   the flag safely:
 *
 *     clearDefaultForUser(userId, exceptId?)   — unset the flag on all
 *                                                 OTHER addresses
 *     setDefaultForUser(id, userId)            — set the flag on ONE
 *
 *   The service always calls clear → set (or clear → create) in that
 *   order. If the process crashes between the two, the user ends up
 *   with zero defaults — recoverable, and the user picks again on the
 *   next visit. The alternative, two concurrent defaults, is prevented
 *   by the index regardless of ordering. We do NOT use a Mongo
 *   transaction: M0 supports them but they add latency and complexity
 *   for a POC, and the index is the actual correctness guarantee.
 *
 * OWNERSHIP SCOPING
 *
 *   Every read/write that serves a user request takes `userId` and
 *   filters on it — never trust an id alone. The auth service layer
 *   can already return the userId from a verified token; this file's
 *   job is to make "user A reads user B's address" impossible by
 *   construction. `findByIdForUser` and `updateForUser` return `null`
 *   when the id exists but belongs to another user, so an existence
 *   leak is not possible from the caller's perspective.
 *
 *   The one deliberate exception is `findDefaultCityIdForUser`, used
 *   by the geo middleware — it takes only `userId` because it is
 *   answering "what city should THIS user's requests be resolved to,"
 *   not "show me a specific address."
 */

import { Types } from 'mongoose';

import { Address } from '../../shared/models/Address.model';

import type { AddressGeoPoint, AddressSchema } from '../../shared/models/Address.model';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export type LeanAddress = AddressSchema;

export interface CreateAddressInput {
  readonly userId: string;
  readonly label: string | null;
  readonly streetAddress: string;
  readonly buildingName: string | null;
  readonly aptNo: string | null;
  readonly cityId: string;
  readonly geoPoint: AddressGeoPoint;
  readonly geocoded: boolean;
  readonly isDefault: boolean;
}

/**
 * Partial update payload. Every field is optional; `undefined` means
 * "leave unchanged." Explicit `null` on nullable fields means "clear."
 *
 * `cityId` may change if the user edits an address and moves it to a
 * different city — rare but legal. `geoPoint` + `geocoded` change
 * together when the service re-geocodes an edited street address.
 */
export interface UpdateAddressPatch {
  readonly label?: string | null;
  readonly streetAddress?: string;
  readonly buildingName?: string | null;
  readonly aptNo?: string | null;
  readonly cityId?: string;
  readonly geoPoint?: AddressGeoPoint;
  readonly geocoded?: boolean;
}

// ─────────────────────────────────────────────────────────────────────────────
// Reads
// ─────────────────────────────────────────────────────────────────────────────

/**
 * List every live address owned by a user.
 *
 * Sort order is `isDefault` descending first (so the default address
 * is always at index 0) then `createdAt` descending (newest first).
 * The UI relies on this — the address book shows "Home" at the top
 * even if it was created a year before "Office."
 */
export async function listByUserId(userId: string): Promise<LeanAddress[]> {
  if (!Types.ObjectId.isValid(userId)) {
    return [];
  }
  return Address.find({ userId, deletedAt: null })
    .sort({ isDefault: -1, createdAt: -1 })
    .lean<LeanAddress[]>()
    .exec();
}

/**
 * Read one live address, scoped to its owner.
 *
 * Returns `null` for: malformed ObjectId, nonexistent id, soft-deleted
 * id, OR id owned by a different user. The caller cannot distinguish
 * these cases — which is the point. "Address not found" is the only
 * message a client ever sees, so enumerating other users' address ids
 * reveals nothing.
 */
export async function findByIdForUser(
  id: string,
  userId: string,
): Promise<LeanAddress | null> {
  if (!Types.ObjectId.isValid(id) || !Types.ObjectId.isValid(userId)) {
    return null;
  }
  return Address.findOne({ _id: id, userId, deletedAt: null })
    .lean<LeanAddress>()
    .exec();
}

/**
 * The default city for a user, derived from their default saved
 * address. Backs step 3 of the geo resolution chain (see
 * geoContext.ts and geo.service.ts).
 *
 * Returns the cityId as a STRING (not an ObjectId) because the geo
 * service only needs to pass it to `loadCityById`, which takes a
 * string. Keeping the boundary at "string in, string out" avoids
 * leaking Mongoose types into the geo module.
 *
 * Returns `null` — never throws — when:
 *   - userId is malformed,
 *   - the user has no addresses,
 *   - the user's addresses are all soft-deleted,
 *   - or none of them is flagged default.
 *
 * The geo resolver treats `null` as "fall through to the next step,"
 * so a user who has never saved an address simply gets the platform
 * default — same behavior as an anonymous visitor.
 */
export async function findDefaultCityIdForUser(
  userId: string,
): Promise<string | null> {
  if (!Types.ObjectId.isValid(userId)) {
    return null;
  }
  const doc = await Address.findOne({
    userId,
    deletedAt: null,
    isDefault: true,
  })
    .select('cityId')
    .lean<{ cityId: Types.ObjectId } | null>()
    .exec();

  return doc ? doc.cityId.toString() : null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Writes
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Insert a new address. Returns the created document in lean form so
 * the service can map to the wire shape without a second read.
 *
 * The caller is responsible for the one-default invariant — see the
 * file header. If `isDefault: true` is passed and the user already has
 * a default, the partial unique index will reject this insert with a
 * duplicate-key error. The service avoids that by calling
 * `clearDefaultForUser` first.
 */
export async function create(input: CreateAddressInput): Promise<LeanAddress> {
  const doc = await Address.create({
    userId: new Types.ObjectId(input.userId),
    label: input.label,
    streetAddress: input.streetAddress,
    buildingName: input.buildingName,
    aptNo: input.aptNo,
    cityId: new Types.ObjectId(input.cityId),
    geoPoint: input.geoPoint,
    geocoded: input.geocoded,
    isDefault: input.isDefault,
    deletedAt: null,
  });

  return doc.toObject() as LeanAddress;
}

/**
 * Apply a partial update to an address the user owns.
 *
 * Returns the updated lean document, or `null` if the (id, userId)
 * pair does not resolve to a live address. The service uses `null` to
 * throw a 404 without a second existence check.
 *
 * The patch is built by hand rather than spread — an `Object.assign`
 * would let a stray key in a caller's object overwrite `userId`,
 * `deletedAt`, or `_id`. Enumerating the legal fields here is the
 * only way to keep the schema's mutability contract airtight.
 */
export async function updateForUser(
  id: string,
  userId: string,
  patch: UpdateAddressPatch,
): Promise<LeanAddress | null> {
  if (!Types.ObjectId.isValid(id) || !Types.ObjectId.isValid(userId)) {
    return null;
  }

  const $set: Record<string, unknown> = {};

  if (patch.label !== undefined) {
    $set.label = patch.label;
  }
  if (patch.streetAddress !== undefined) {
    $set.streetAddress = patch.streetAddress;
  }
  if (patch.buildingName !== undefined) {
    $set.buildingName = patch.buildingName;
  }
  if (patch.aptNo !== undefined) {
    $set.aptNo = patch.aptNo;
  }
  if (patch.cityId !== undefined) {
    $set.cityId = new Types.ObjectId(patch.cityId);
  }
  if (patch.geoPoint !== undefined) {
    $set.geoPoint = patch.geoPoint;
  }
  if (patch.geocoded !== undefined) {
    $set.geocoded = patch.geocoded;
  }

  // No-op patch — return the current doc rather than issuing a write
  // that changes nothing. Mongo would still bump `updatedAt` via the
  // schema's timestamps option, which is a lie about what happened.
  if (Object.keys($set).length === 0) {
    return findByIdForUser(id, userId);
  }

  return Address.findOneAndUpdate(
    { _id: id, userId, deletedAt: null },
    { $set },
    { returnDocument: 'after' },
  )
    .lean<LeanAddress>()
    .exec();
}

/**
 * Soft-delete an address the user owns.
 *
 * Returns `true` if a live document was flipped to deleted, `false`
 * otherwise. The caller maps `false` to a 404 — same semantics as a
 * hard delete that matched zero rows.
 *
 * If the deleted address was the user's default, the user simply ends
 * up with zero defaults. The next time they visit the address book
 * they will be prompted to pick one. Auto-promoting another address
 * to default would be a surprising silent write — we deliberately do
 * NOT do that here.
 */
export async function softDeleteForUser(
  id: string,
  userId: string,
): Promise<boolean> {
  if (!Types.ObjectId.isValid(id) || !Types.ObjectId.isValid(userId)) {
    return false;
  }
  const result = await Address.updateOne(
    { _id: id, userId, deletedAt: null },
    { $set: { deletedAt: new Date(), isDefault: false } },
  ).exec();

  return result.modifiedCount === 1;
}

/**
 * Clear the default flag on all of a user's addresses.
 *
 * @param exceptId — optional. When provided, the address with this id
 *   is excluded from the clear. Used by the service when flipping the
 *   default to an existing address: we clear everything else, then
 *   set the flag on the target in a single follow-up write.
 *
 *   Without `exceptId`, ALL of the user's addresses are cleared. Used
 *   when creating a brand-new default address.
 *
 * Both addresses and `isDefault` are matched, so this function is a
 * no-op if the user currently has no default. Cheap, safe to call
 * unconditionally before any "set new default" operation.
 */
export async function clearDefaultForUser(
  userId: string,
  exceptId?: string,
): Promise<void> {
  if (!Types.ObjectId.isValid(userId)) {
    return;
  }

  const filter: Record<string, unknown> = {
    userId,
    deletedAt: null,
    isDefault: true,
  };

  if (exceptId !== undefined && Types.ObjectId.isValid(exceptId)) {
    filter._id = { $ne: new Types.ObjectId(exceptId) };
  }

  await Address.updateMany(filter, { $set: { isDefault: false } }).exec();
}

/**
 * Flip the default flag on one address the user owns.
 *
 * Precondition: the caller has already run `clearDefaultForUser` (or
 * this is a fresh account with no existing default). If the partial
 * unique index detects a second default, this call throws the raw
 * duplicate-key error and the caller's transaction-free sequence
 * aborts — the safer failure mode than silently having two defaults.
 *
 * Returns `true` if the flag was actually flipped (was `false`, now
 * `true`), `false` otherwise. A caller setting an already-default
 * address is a no-op success rather than an error — idempotent.
 */
export async function setDefaultForUser(
  id: string,
  userId: string,
): Promise<boolean> {
  if (!Types.ObjectId.isValid(id) || !Types.ObjectId.isValid(userId)) {
    return false;
  }
  const result = await Address.updateOne(
    { _id: id, userId, deletedAt: null },
    { $set: { isDefault: true } },
  ).exec();

  return result.matchedCount === 1;
}