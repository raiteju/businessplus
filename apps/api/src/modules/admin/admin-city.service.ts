/**
 * @businessplus/api -- admin-city.service
 *
 * Business logic for the /admin/cities slice. Sits between the
 * controller (HTTP parsing) and the repository (data access). Owns
 * the guards, the state transitions, and the wire-shape mapping.
 *
 * ---------------------------------------------------------------------
 * WHAT LIVES HERE
 * ---------------------------------------------------------------------
 *
 *   Read functions:
 *
 *     listCities(filter, page, pageSize)
 *     countCities(filter)
 *     getCityById(id)
 *
 *   Write functions:
 *
 *     createCity(input)
 *     updateCity(id, input)
 *
 *   NO DELETE. See the shared-types file header "NO DELETE ENDPOINT"
 *   for why. Deactivating via `updateCity(id, { isActive: false })`
 *   is the terminal operation.
 *
 * ---------------------------------------------------------------------
 * THE FIVE GUARDS (in order of evaluation)
 * ---------------------------------------------------------------------
 *
 *   CREATE path:
 *
 *     1. PARENT_COUNTRY_NOT_FOUND    (404)
 *     2. PARENT_COUNTRY_NOT_ACTIVE   (400)
 *     3. CITY_SLUG_CONFLICT          (409)
 *
 *   UPDATE path:
 *
 *     1. CITY_NOT_FOUND              (404)
 *     2. CITY_COUNTRY_IMMUTABLE      (400)
 *     3. CITY_SLUG_CONFLICT          (409)
 *
 *   Order matters. On CREATE, the parent lookup fires first because
 *   every other guard depends on the parent existing and being
 *   active -- a slug probe against a non-existent parent is a query
 *   that cannot be meaningfully evaluated. On UPDATE, the existence
 *   check fires first, then immutability, then slug.
 *
 * ---------------------------------------------------------------------
 * WHY countryId IS IMMUTABLE (mirrors COUNTRY_CODE_IMMUTABLE)
 * ---------------------------------------------------------------------
 *
 *   Re-parenting a city would orphan every provider profile whose
 *   `cityId` points at the city (the provider's service area is
 *   scoped by city, not by country), and it would silently change
 *   every historical price snapshot that resolved through the old
 *   country's currency. That is a migration, not a form edit.
 *
 *   The guard fires on a DIFFERING `countryId` only. A matching
 *   value is a no-op, so a client that always sends a full payload
 *   is not punished for it. This is the same "no-op rename-to-self"
 *   pattern used by `COUNTRY_CODE_IMMUTABLE` and
 *   `COUNTRY_CURRENCY_IMMUTABLE` -- see the country service header.
 *
 * ---------------------------------------------------------------------
 * WHY CREATE REQUIRES AN ACTIVE PARENT
 * ---------------------------------------------------------------------
 *
 *   Creating a city under an inactive country produces an orphan:
 *   the country is invisible to the public picker (see
 *   `fetchAllCitiesGrouped`), so its cities are invisible regardless
 *   of the city's own `isActive` flag. The guard here makes the
 *   create path reject that state at the API boundary. The admin
 *   Web form filters the country picker to `?isActive=true` so the
 *   failure is unreachable in the happy path -- the server guard
 *   exists for the API-direct caller.
 *
 *   The UPDATE path does NOT re-validate the parent's isActive flag,
 *   because `countryId` is immutable and cannot change. If the
 *   parent country is deactivated AFTER the city was created, the
 *   operator can still edit the city's name / radius / timezone --
 *   the read-layer cascade is what hides the market, not a write
 *   guard.
 *
 * ---------------------------------------------------------------------
 * SLUG UNIQUENESS IS PER COUNTRY, NOT GLOBAL
 * ---------------------------------------------------------------------
 *
 *   The City model's unique index is `{ countryId, slug }`. Two
 *   cities in DIFFERENT countries may legitimately share a slug
 *   ("springfield" in the US and in some future country that also
 *   has one). The conflict probe is therefore scoped by countryId.
 *
 *   On UPDATE, the probe only runs when the slug is actually
 *   changing, and only rejects a match against a DIFFERENT row.
 *   Same pattern as `COUNTRY_SLUG_CONFLICT`.
 *
 * ---------------------------------------------------------------------
 * WHY THE CITY_SLUG_CONFLICT MESSAGE IS ACTIONABLE
 * ---------------------------------------------------------------------
 *
 *   The form (see `CityForm.tsx` "SLUG DISAMBIGUATION FROM
 *   admin1Code") auto-suffixes the generated slug with the picked
 *   catalog entry's alphabetic admin1Code. That prevents the common
 *   collision -- two Springfields in the US -- BEFORE the request
 *   ever reaches this service.
 *
 *   When this guard fires now, the operator is in one of two rare
 *   situations:
 *
 *     (a) They manually typed or edited a slug that collides with
 *         an existing city in the same country.
 *
 *     (b) Two catalog entries with the same name AND no useful
 *         admin1Code (or a numeric one) were both adopted, and the
 *         form produced the same base slug for both.
 *
 *   In both cases, the operator's fix is the same: pick a more
 *   specific slug. The message therefore names the collision and
 *   suggests the fix, rather than just asserting the rule. Same
 *   posture as `COUNTRY_SLUG_CONFLICT`.
 *
 * ---------------------------------------------------------------------
 * WRITE-TIME DENORMALIZATION OF countryCode AND countryName
 * ---------------------------------------------------------------------
 *
 *   `createCity` writes BOTH fields on every new City document,
 *   sourced from the parent Country lookup that Guard 1 already
 *   performs. They are captured at creation and NEVER updated
 *   afterward -- they do not need to be, because `countryId` is
 *   immutable (see the guard above), so the parent cannot change.
 *
 *   WHY THEY EXIST:
 *
 *     The admin list at `/admin/cities` groups cities by country
 *     and sorts the groups ALPHABETICALLY BY NAME. Sorting by
 *     `countryId` clusters cities correctly but orders the groups
 *     by ObjectId -- effectively random. A sort key derived
 *     per-query would need a join before the sort, which Mongo
 *     cannot express in a single `.find()`. Denormalizing at write
 *     time makes the sort a plain field sort on an indexed column.
 *
 *     See `packages/shared-types/src/admin-city.ts` for the wire
 *     contract, and `City.model.ts` "countryCode AND countryName
 *     -- WRITE-TIME DENORMALIZATION" for the storage schema.
 *
 *   WHY THEY ARE SAFE:
 *
 *     `Country.code` is IMMUTABLE (guarded by
 *     `COUNTRY_CODE_IMMUTABLE` in `admin-country.service.ts`). The
 *     code snapshot on a child cannot go stale.
 *
 *     `Country.name` IS EDITABLE. This is the one trade-off: a
 *     country rename leaves every child city displaying and sorting
 *     by the OLD name until `backfill-city-country-fields.ts`
 *     re-runs. Acceptable because country renames are a
 *     once-per-decade event, the fix is one command, and the
 *     alternative -- a read-time join -- cannot be sorted by.
 *
 *   WHY THE UPDATE PATH DOES NOT TOUCH THEM:
 *
 *     `UpdateCityInput` carries neither field. A differing
 *     `countryId` is rejected by the immutability guard; a matching
 *     one is a no-op. Either way, the denormalized fields cannot
 *     change during an update -- there is nothing to write and
 *     nothing to guard.
 *
 *   TRANSITION WINDOW:
 *
 *     Both fields are currently OPTIONAL on the schema. Rows created
 *     before this slice are populated by
 *     `backfill-city-country-fields.ts`. Rows created after this
 *     slice are populated by this function. A follow-up slice flips
 *     the schema to `required: true` once both populations are
 *     verified.
 *
 * ---------------------------------------------------------------------
 * THE ERROR CLASS -- NOW AN ApiError SUBCLASS
 * ---------------------------------------------------------------------
 *
 *   This file is the FIRST migrated service in the errorHandler
 *   migration tracked in `errorHandler.ts` "TRACKED FOLLOW-UP" and
 *   in the master handoff Section 12 Recommendation 4.
 *
 *   BEFORE: `AdminCityError extends Error`, carrying a machine-
 *   readable `code` field but NO `statusCode`. The service threw
 *   these; the controller's errorHandler mapped the code to a
 *   status via the shared `DOMAIN_ERROR_STATUS` table. Adding a
 *   code without adding a status produced a runtime warn and a
 *   500 fallback.
 *
 *   AFTER: `AdminCityError extends ApiError`. The status is baked
 *   into the instance at construction via the local
 *   `CITY_ERROR_STATUS` map, typed `Record<AdminCityErrorCode,
 *   number>` so an incomplete map is a COMPILE error rather than a
 *   runtime fallback. The errorHandler's first branch
 *   (`err instanceof ApiError`) catches these instances, so the
 *   central `DOMAIN_ERROR_STATUS` table no longer needs entries for
 *   any of the five city codes.
 *
 *   THE CODE UNION IS UNCHANGED. Every throw site still says
 *   `new AdminCityError('CITY_NOT_FOUND', msg)` -- the constructor
 *   signature `(code, message)` is preserved. Only the class's
 *   parent and internals changed.
 *
 *   Codes this slice emits (statuses now local to this file):
 *
 *     CITY_NOT_FOUND                 -> 404
 *     CITY_COUNTRY_IMMUTABLE         -> 400
 *     CITY_SLUG_CONFLICT             -> 409
 *     PARENT_COUNTRY_NOT_FOUND       -> 404
 *     PARENT_COUNTRY_NOT_ACTIVE      -> 400
 *
 *   ---------------------------------------------------------------------
 *   WHY "PARENT_COUNTRY_*" AND NOT "COUNTRY_*"
 *   ---------------------------------------------------------------------
 *
 *     `AdminCountryError` already owns the `COUNTRY_NOT_FOUND` name.
 *     If this service emitted a code with the same spelling, the
 *     errorHandler would have to disambiguate by error class rather
 *     than by code -- a fragile coupling. Prefixing with PARENT_
 *     makes the code self-documenting ("the parent country of the
 *     city being created") and keeps the two services' code unions
 *     disjoint.
 *
 *   ---------------------------------------------------------------------
 *   WHY A SUBCLASS AND NOT A FACTORY FUNCTION
 *   ---------------------------------------------------------------------
 *
 *     `ApiError.ts`'s design note says "no subclasses". That note
 *     predates this migration; its stated reason ("one instanceof
 *     check in errorHandler is simpler than a hierarchy") does not
 *     actually apply, because `err instanceof ApiError` is TRUE for
 *     every subclass. The base class even calls
 *     `Object.setPrototypeOf(this, new.target.prototype)` -- a line
 *     that exists SPECIFICALLY to make subclassing work correctly
 *     under down-leveling. The subclass name also carries into log
 *     lines (`err.name === 'AdminCityError'`), which is useful for
 *     filtering.
 *
 *     If a future maintainer prefers a factory function
 *     (`function cityError(code, message): ApiError`) instead, the
 *     wire behavior is identical -- the ONLY change is whether the
 *     throw sites read `new AdminCityError(...)` or
 *     `cityError(...)`. Both honor the compile-time exhaustiveness
 *     guarantee of `CITY_ERROR_STATUS`.
 *
 * ---------------------------------------------------------------------
 * WIRE SHAPE MAPPING
 * ---------------------------------------------------------------------
 *
 *   The repository returns lean rows with `_id` (ObjectId),
 *   `countryId` (ObjectId), `createdAt` / `updatedAt` (Date), and
 *   the GeoJSON `center: { type, coordinates }` subdoc. The mapper
 *   converts:
 *
 *     ObjectId          -> string   (via `.toString()`)
 *     Date              -> ISO str  (via `.toISOString()`)
 *     { type, coords }  -> bare tuple `[lng, lat]`
 *
 *   `countryCode` and `countryName` pass through as-is -- they are
 *   already strings on the row, sourced from the City document
 *   (write-time) with a read-time fallback for un-backfilled rows.
 *   See `admin-city.repository.ts` "READ-PATH FALLBACK FOR
 *   countryCode".
 *
 *   Never the other way. Handlers downstream of this file never see
 *   a Mongoose type or a GeoJSON subdoc.
 *
 * ---------------------------------------------------------------------
 * WHY CREATE AND UPDATE RE-FETCH AFTER WRITING
 * ---------------------------------------------------------------------
 *
 *   `City.create(...)` returns a hydrated doc WITHOUT the parent
 *   denormalization for `countryName`'s read-time fallback path.
 *   `City.findByIdAndUpdate(...).lean()` returns a raw lean doc
 *   without it either. Both paths therefore issue one follow-up
 *   `findAdminCityById(_id)` call to retrieve the enriched
 *   `AdminCityRow`.
 *
 *   The alternative -- inline-construct the `AdminCityRow` in the
 *   service from the raw doc plus parent fields we happen to have
 *   in hand -- saves one query on a rare write path but couples the
 *   service to the repository's internal denormalization logic.
 *   Re-fetching keeps the boundary clean. The write path is not hot
 *   (an admin creates a city once), so the extra read is free in
 *   practice.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - NO Zod schema validation. The routes layer enforces shape,
 *     format, and length contracts BEFORE the controller invokes
 *     this service. A malformed body never reaches this file.
 *
 *   - NO URL parsing. The controller reads `req.params.id` and
 *     passes the string to this file.
 *
 *   - NO notification or cache invalidation. The Web Server Actions
 *     handle `revalidateTag('geo', 'default')`.
 *
 *   - NO cascade to provider profiles on `isActive` change. The
 *     cascade is a read-layer concern.
 *
 *   - NO transaction / locking around the create path. See
 *     "ACCEPTED TOCTOU RACE" at the bottom of `createCity`.
 */

import type {
  AdminCityView,
  CreateCityInput,
  UpdateCityInput,
} from '@businessplus/shared-types';

import { ApiError } from '../../shared/core/ApiError';
import { City } from '../../shared/models/City.model';

import {
  countAdminCities,
  findAdminCityById,
  findCityByCountryAndSlug,
  findCountryParentById,
  listAdminCities,
  type AdminCityFilter,
  type AdminCityRow,
} from './admin-city.repository';

// -----------------------------------------------------------------------
// Error class and codes
// -----------------------------------------------------------------------

/**
 * The complete set of error codes this service can emit. Every code
 * must have an entry in `CITY_ERROR_STATUS` below -- the map is a
 * total `Record<AdminCityErrorCode, number>`, so an incomplete map
 * is a compile error.
 */
export type AdminCityErrorCode =
  | 'CITY_NOT_FOUND'
  | 'CITY_COUNTRY_IMMUTABLE'
  | 'CITY_SLUG_CONFLICT'
  | 'PARENT_COUNTRY_NOT_FOUND'
  | 'PARENT_COUNTRY_NOT_ACTIVE';

/**
 * Code -> HTTP status. Exhaustive by type: adding a code to the
 * union without adding a status here fails to compile. This is the
 * local replacement for the central `DOMAIN_ERROR_STATUS` table
 * previously consulted by `errorHandler.ts` for these five codes.
 */
const CITY_ERROR_STATUS: Readonly<Record<AdminCityErrorCode, number>> = {
  CITY_NOT_FOUND: 404,
  CITY_COUNTRY_IMMUTABLE: 400,
  CITY_SLUG_CONFLICT: 409,
  PARENT_COUNTRY_NOT_FOUND: 404,
  PARENT_COUNTRY_NOT_ACTIVE: 400,
};

/**
 * Service-layer error. Extends `ApiError` so it carries its own
 * `statusCode` at construction -- `errorHandler`'s
 * `err instanceof ApiError` branch catches it, and the central
 * `DOMAIN_ERROR_STATUS` table no longer needs entries for these
 * codes.
 *
 * The constructor signature is deliberately preserved from the
 * pre-migration shape: `(code, message)`. Every throw site in this
 * file is byte-identical to before the migration. Only the class's
 * parent and internals changed -- see "THE ERROR CLASS" in the
 * file header.
 */
export class AdminCityError extends ApiError {
  constructor(code: AdminCityErrorCode, message: string) {
    super(message, {
      statusCode: CITY_ERROR_STATUS[code],
      code,
      // Domain errors are business-rule violations, always raised
      // deliberately. Same posture as the `DOMAIN_ERROR_STATUS`
      // branch's `isOperational: true` in the pre-migration
      // errorHandler.
      isOperational: true,
    });
    this.name = 'AdminCityError';
  }
}

// -----------------------------------------------------------------------
// Wire-shape mapper
// -----------------------------------------------------------------------

/**
 * Map a repository row to the AdminCityView wire shape.
 *
 * Three conversions:
 *   - `_id.toString()`          -> `id`
 *   - `countryId.toString()`    -> `countryId`
 *   - `createdAt.toISOString()` -> `createdAt`
 *   - `updatedAt.toISOString()` -> `updatedAt`
 *
 * Plus the GeoJSON-to-tuple unwrap on `center`. See "WIRE SHAPE
 * MAPPING" in the file header.
 */
function toAdminCityView(row: AdminCityRow): AdminCityView {
  return {
    id: row._id.toString(),
    countryId: row.countryId.toString(),
    countryName: row.countryName,
    countryCode: row.countryCode,
    name: row.name,
    slug: row.slug,
    center: row.center.coordinates,
    serviceRadiusKm: row.serviceRadiusKm,
    timezone: row.timezone,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

// -----------------------------------------------------------------------
// Read operations
// -----------------------------------------------------------------------

/**
 * Paginated list read. Returns the wire-shape items and the total
 * count in one call.
 */
export async function listCities(
  filter: AdminCityFilter,
  page: number,
  pageSize: number,
): Promise<{ items: readonly AdminCityView[]; total: number }> {
  const result = await listAdminCities(filter, page, pageSize);
  const items = result.items.map(toAdminCityView);
  return { items, total: result.total };
}

/**
 * Standalone count. Exposed for future admin-console summaries (e.g.
 * a "4 active markets" badge on the dashboard).
 */
export async function countCities(
  filter: AdminCityFilter,
): Promise<number> {
  return countAdminCities(filter);
}

/**
 * Single-city read. Throws CITY_NOT_FOUND (not returns null) so the
 * controller's error path is uniform across read and write
 * operations -- the "found" check is a business rule, not an HTTP
 * concern. Same pattern as `getCountryById`.
 */
export async function getCityById(id: string): Promise<AdminCityView> {
  const row = await findAdminCityById(id);
  if (row === null) {
    throw new AdminCityError(
      'CITY_NOT_FOUND',
      `No city found with id '${id}'.`,
    );
  }
  return toAdminCityView(row);
}

// -----------------------------------------------------------------------
// Write operations
// -----------------------------------------------------------------------

/**
 * Create a new city.
 *
 * GUARDS (in order):
 *   1. PARENT_COUNTRY_NOT_FOUND   -- the parent id does not resolve
 *   2. PARENT_COUNTRY_NOT_ACTIVE  -- the parent exists but is inactive
 *   3. CITY_SLUG_CONFLICT         -- a city in the same country
 *                                    already owns the slug
 *
 * On success, re-fetches the created row with denormalized parent
 * fields and returns the wire view. See "WHY CREATE AND UPDATE
 * RE-FETCH AFTER WRITING" in the file header.
 *
 * Sets `countryCode` AND `countryName` from the parent lookup
 * performed by Guard 1 -- see "WRITE-TIME DENORMALIZATION OF
 * countryCode AND countryName" in the file header.
 *
 * ---------------------------------------------------------------------
 * ACCEPTED TOCTOU RACE (same class as COUNTRY_CODE_CONFLICT)
 * ---------------------------------------------------------------------
 *
 *   The slug probe and the subsequent `City.create` are two
 *   round-trips. Between them, another admin could create a city
 *   with the same `(countryId, slug)` pair. The consequences are
 *   bounded: Mongo's `country_slug_unique` index rejects the second
 *   insert with a duplicate-key error. Ugly but not corrupt.
 *
 *   Accepted for v1 -- same posture as the country slice's
 *   `COUNTRY_CODE_CONFLICT` and the user slice's `LAST_ADMIN`.
 */
export async function createCity(
  input: CreateCityInput,
): Promise<AdminCityView> {
  const normalizedSlug = input.slug.toLowerCase();

  // Guard 1: parent exists.
  //
  // The `parent` value returned here is reused below to set BOTH
  // denormalized fields -- `countryCode` and `countryName`. No
  // second parent lookup is needed. See "WRITE-TIME
  // DENORMALIZATION OF countryCode AND countryName" in the file
  // header.
  const parent = await findCountryParentById(input.countryId);
  if (parent === null) {
    throw new AdminCityError(
      'PARENT_COUNTRY_NOT_FOUND',
      `No country found with id '${input.countryId}'.`,
    );
  }

  // Guard 2: parent is active.
  if (!parent.isActive) {
    throw new AdminCityError(
      'PARENT_COUNTRY_NOT_ACTIVE',
      `Country '${parent.code}' (${parent.name}) is inactive. ` +
        `Activate it before creating cities under it.`,
    );
  }

  // Guard 3: slug uniqueness within the parent country.
  //
  // The message is ACTIONABLE -- it names the collision and suggests
  // a fix. See "WHY THE CITY_SLUG_CONFLICT MESSAGE IS ACTIONABLE"
  // in the file header.
  const slugOwner = await findCityByCountryAndSlug(
    input.countryId,
    normalizedSlug,
  );
  if (slugOwner !== null) {
    throw new AdminCityError(
      'CITY_SLUG_CONFLICT',
      `A city with slug '${normalizedSlug}' already exists in this ` +
        `country (currently used by '${slugOwner.name}'). Try a more ` +
        `specific slug, such as '${normalizedSlug}-${deriveSuggestedSuffix(parent.code)}'.`,
    );
  }

  // Build the GeoJSON subdoc from the bare tuple. See "WIRE SHAPE
  // MAPPING" in the file header for why the input is a tuple and
  // the storage form is an object.
  //
  // `countryCode` and `countryName` are both set from the parent
  // lookup -- see "WRITE-TIME DENORMALIZATION OF countryCode AND
  // countryName" in the file header. Both values are guaranteed
  // present: `findCountryParentById` selects them, and the Country
  // schema makes them `required`.
  const created = await City.create({
    countryId: input.countryId,
    countryCode: parent.code,
    countryName: parent.name,
    name: input.name,
    slug: normalizedSlug,
    center: {
      type: 'Point',
      coordinates: [input.center[0], input.center[1]],
    },
    serviceRadiusKm: input.serviceRadiusKm,
    timezone: input.timezone,
    // isActive not set -- schema default `true`
  });

  // Re-fetch with denormalized parent context. See "WHY CREATE AND
  // UPDATE RE-FETCH AFTER WRITING" in the file header.
  const enriched = await findAdminCityById(created._id.toString());
  if (enriched === null) {
    // Unreachable in practice -- we just created the document. If
    // it ever fires, the DB is misbehaving in a way that should
    // surface loudly rather than silently return a partial view.
    throw new AdminCityError(
      'CITY_NOT_FOUND',
      `City '${created._id.toString()}' disappeared between create and read-back.`,
    );
  }

  return toAdminCityView(enriched);
}

/**
 * Update a city.
 *
 * GUARDS (in order):
 *   1. CITY_NOT_FOUND           -- id does not resolve
 *   2. CITY_COUNTRY_IMMUTABLE   -- body carries a DIFFERING countryId
 *   3. CITY_SLUG_CONFLICT       -- body carries a DIFFERING slug that
 *                                  another city in the SAME country
 *                                  already owns
 *
 * ---------------------------------------------------------------------
 * WHY THE countryId GUARD FIRES ON "DIFFERING" ONLY
 * ---------------------------------------------------------------------
 *
 *   Same rationale as `COUNTRY_CODE_IMMUTABLE` in the country
 *   service: the wire shape keeps `countryId?` as optional on
 *   `UpdateCityInput`, so the service sees the client's INTENT
 *   (a rename-to-self versus a real re-parent attempt) and can
 *   reject the latter with a specific message. If the schema
 *   silently stripped the field instead, a client that mistakenly
 *   tried to re-parent would see a 200 with no visible change --
 *   worse than a loud 400.
 *
 * ---------------------------------------------------------------------
 * WHY THE DENORMALIZED FIELDS ARE NOT WRITTEN HERE
 * ---------------------------------------------------------------------
 *
 *   `UpdateCityInput` carries neither `countryCode` nor
 *   `countryName`, and this function does not set them. Both are
 *   derived from `countryId`, which is immutable (Guard 2) -- so
 *   the denormalized values are immutable too. There is nothing to
 *   update.
 *
 *   If a future client tries to send either field on the body, the
 *   Zod schema at the routes layer rejects it as an unknown field
 *   (Zod's default `.strict()` behavior). See the shared-types
 *   file header.
 *
 * ---------------------------------------------------------------------
 * FIELD-BY-FIELD APPLICATION
 * ---------------------------------------------------------------------
 *
 *   Only the fields present in the body are written. An empty body
 *   `{}` produces a no-op that re-reads the current row and returns
 *   it WITHOUT a write -- skipping the write avoids a pointless
 *   `updatedAt` bump when nothing changed.
 *
 * `runValidators: true` is set so the schema's field-level
 * validators (slug regex, name length, serviceRadiusKm bounds) fire
 * on the updated values.
 */
export async function updateCity(
  id: string,
  input: UpdateCityInput,
): Promise<AdminCityView> {
  const existing = await findAdminCityById(id);
  if (existing === null) {
    throw new AdminCityError(
      'CITY_NOT_FOUND',
      `No city found with id '${id}'.`,
    );
  }

  // Guard 2: countryId immutability. A matching value is a no-op; a
  // DIFFERING value is a hard error.
  if (input.countryId !== undefined) {
    if (input.countryId !== existing.countryId.toString()) {
      throw new AdminCityError(
        'CITY_COUNTRY_IMMUTABLE',
        `City's parent country cannot be changed after creation. ` +
          `Current countryId is '${existing.countryId.toString()}'; ` +
          `received '${input.countryId}'.`,
      );
    }
  }

  // Build the $set payload field by field. Only fields present on
  // the body are written.
  //
  // `countryCode` and `countryName` are intentionally absent from
  // the writable set -- see "WHY THE DENORMALIZED FIELDS ARE NOT
  // WRITTEN HERE" above.
  const $set: Record<string, unknown> = {};

  if (input.name !== undefined) {
    $set.name = input.name;
  }

  if (input.center !== undefined) {
    // Same tuple-to-GeoJSON conversion as the create path.
    $set.center = {
      type: 'Point',
      coordinates: [input.center[0], input.center[1]],
    };
  }

  if (input.serviceRadiusKm !== undefined) {
    $set.serviceRadiusKm = input.serviceRadiusKm;
  }

  if (input.timezone !== undefined) {
    $set.timezone = input.timezone;
  }

  if (input.isActive !== undefined) {
    $set.isActive = input.isActive;
  }

  if (input.slug !== undefined) {
    const normalizedSlug = input.slug.toLowerCase();

    if (normalizedSlug !== existing.slug) {
      // Guard 3: slug uniqueness within the SAME country. Only
      // probe when the slug is actually changing. The parent
      // country cannot have changed (Guard 2), so the probe can
      // safely reuse `existing.countryId`.
      //
      // The message is ACTIONABLE -- it names the collision and
      // suggests a fix. Same posture as the create path.
      const slugOwner = await findCityByCountryAndSlug(
        existing.countryId.toString(),
        normalizedSlug,
      );
      if (slugOwner !== null && slugOwner._id.toString() !== id) {
        throw new AdminCityError(
          'CITY_SLUG_CONFLICT',
          `A city with slug '${normalizedSlug}' already exists in this ` +
            `country (currently used by '${slugOwner.name}'). Try a more ` +
            `specific slug, such as '${normalizedSlug}-${deriveSuggestedSuffix(existing.countryCode)}'.`,
        );
      }
      $set.slug = normalizedSlug;
    }
    // slug === existing.slug: fall through, no write for this field.
  }

  // No-op short-circuit: if nothing actually changed, return the
  // current row without a write. Same pattern as `updateCountry`.
  if (Object.keys($set).length === 0) {
    return toAdminCityView(existing);
  }

  const updated = await City.findByIdAndUpdate(
    id,
    { $set },
    { returnDocument: 'after', runValidators: true },
  )
    .lean()
    .exec();

  if (updated === null) {
    throw new AdminCityError(
      'CITY_NOT_FOUND',
      `City '${id}' disappeared between read and update.`,
    );
  }

  // Re-fetch with denormalized parent context. The parent is
  // guaranteed unchanged (countryId is immutable), but re-fetching
  // is the same one-line read as on the create path and keeps the
  // boundary clean.
  const enriched = await findAdminCityById(id);
  if (enriched === null) {
    throw new AdminCityError(
      'CITY_NOT_FOUND',
      `City '${id}' disappeared between update and read-back.`,
    );
  }

  return toAdminCityView(enriched);
}

// -----------------------------------------------------------------------
// Message helpers (module-private)
// -----------------------------------------------------------------------

/**
 * Produce a plausible suffix the operator could use to disambiguate
 * a colliding slug. The suffix is only used in the error message --
 * this function does not generate or write a slug.
 *
 * The heuristic: lowercase the parent country's alpha-2 code. That
 * produces a stable, well-formed slug segment (`springfield-ae`,
 * `springfield-us`, `springfield-np`) which, while not perfectly
 * memorable, is at least consistent and valid.
 *
 * The better suffix is the admin1Code (the form generates it
 * automatically -- see `CityForm.tsx` "SLUG DISAMBIGUATION FROM
 * admin1Code"). But the service does not have access to the
 * colliding row's admin1Code without a second query, and the
 * message is a suggestion, not a mandatory fix. The country code is
 * good enough for a hint.
 *
 * If the parent country code is shorter than 2 chars (malformed --
 * should not happen given the schema's `minlength: 2`), the function
 * returns a bare "alt" suffix so the message still reads sensibly.
 */
function deriveSuggestedSuffix(countryCode: string): string {
  if (countryCode.length < 2) {
    return 'alt';
  }
  return countryCode.toLowerCase();
}