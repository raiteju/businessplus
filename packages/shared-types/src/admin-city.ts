/**
 * @businessplus/shared-types -- Admin City wire contracts
 *
 * DTOs exchanged between the API's `/api/v1/admin/cities/*` surface
 * and the admin Web console. Lives here rather than inline in the API
 * or the Web app because the codebase's locked rule is that NO local
 * interface may shape an API response. Every wire shape lives in this
 * package.
 *
 * ---------------------------------------------------------------------
 * THE PUBLIC City TYPE IS REUSED, NOT REDEFINED
 * ---------------------------------------------------------------------
 *
 *   `./geo.ts` already declares the `City` interface as the public
 *   wire shape for `GET /geo/cities?countryCode=X`. That type carries
 *   every business field the admin console needs:
 *
 *     id, countryId, name, slug, center, serviceRadiusKm, timezone,
 *     isActive
 *
 *   This file does NOT redefine it. A second definition would drift,
 *   and drift between an admin view and a public view of the SAME
 *   entity is exactly the bug class that costs an afternoon to find.
 *   Same decision as `./admin-country`.
 *
 * ---------------------------------------------------------------------
 * WHAT THE ADMIN VIEW ADDS -- AND WHY
 * ---------------------------------------------------------------------
 *
 *   Four fields are added on top of the public `City`:
 *
 *     countryName, countryCode  -- denormalized display context
 *     createdAt, updatedAt      -- audit pair
 *
 *   `countryName` / `countryCode` are NOT on the public `City` type
 *   because the public read path always scopes by country: the picker
 *   fetches cities grouped under their parent country and renders the
 *   country header exactly once. The admin list shows a FLAT table
 *   across every country, so each row must carry its own country
 *   context. The alternative -- a client-side join against a second
 *   fetch -- duplicates a foreign-key resolution the server already
 *   has in hand. This mirrors the precedent set by
 *   `AdminProviderSummary`, which carries `cityName` for the same
 *   reason.
 *
 *   `createdAt` / `updatedAt` are on no public view. Admin audit is
 *   an admin-only need, and widening a public contract for it is the
 *   wrong direction. Same decision as `AdminCountryView`.
 *
 * ---------------------------------------------------------------------
 * WHY THERE IS NO AdminCitySummary / AdminCityView SPLIT
 * ---------------------------------------------------------------------
 *
 *   The admin list renders every column the detail page does, minus
 *   only the coordinate pair on `center` -- and the coordinate pair
 *   is a two-number tuple, not a joined entity. A summary type that
 *   dropped `center` would save zero bytes of rendered data and cost
 *   a mapper that does nothing on the detail fetch. The split earns
 *   its keep at a field count and join cost that City does not have.
 *
 *   When `center` becomes expensive (reverse-geocoded address blocks,
 *   per-city polygon boundaries), split then. The extraction is
 *   mechanical. Same reasoning as the country slice's "no split"
 *   decision -- see `./admin-country`.
 *
 * ---------------------------------------------------------------------
 * countryId IS IMMUTABLE AFTER CREATE
 * ---------------------------------------------------------------------
 *
 *   A city belongs to exactly one country. Re-parenting a city is
 *   NOT a supported operation -- it would orphan every provider
 *   profile whose `cityId` points at the city (the provider's
 *   service area is scoped by city, not by country), and it would
 *   silently change every historical price snapshot that resolved
 *   through the old country's currency. The `UpdateCityInput` type
 *   therefore carries `countryId` as OPTIONAL-FOR-NO-OP only,
 *   exactly like `UpdateCountryInput` carries `code`. The service
 *   accepts it only when it equals the current value; a DIFFERING
 *   `countryId` produces `CITY_COUNTRY_IMMUTABLE`.
 *
 *   If a city's market genuinely needs to move countries, the
 *   correct operation is: deactivate the old city, create a new one
 *   under the target country, and (out of band) migrate the provider
 *   profiles. There is no one-click path, and there should not be.
 *
 * ---------------------------------------------------------------------
 * slug IS UNIQUE PER COUNTRY, NOT GLOBALLY
 * ---------------------------------------------------------------------
 *
 *   `City.slug` is scoped by `{ countryId, slug }`. Two cities in
 *   DIFFERENT countries may legitimately share a slug ("springfield"
 *   in the US and in some future country that also has one). The
 *   admin create path therefore checks uniqueness within the target
 *   country, not globally. See the City model header for the full
 *   rationale and the compound index that enforces it.
 *
 * ---------------------------------------------------------------------
 * NO DELETE ENDPOINT
 * ---------------------------------------------------------------------
 *
 *   This slice has no `DELETE /admin/cities/:id`. Deactivating
 *   (`PATCH { isActive: false }`) is the terminal operation. A hard
 *   delete orphans provider profiles, breaks historical quote
 *   requests, and removes a market from every public surface without
 *   leaving a recoverable record. The `isActive` flag already serves
 *   the market-retirement use case, and the read-layer cascade in
 *   `fetchAllCitiesGrouped` extends the country slice's soft-cascade
 *   semantics to cities.
 *
 * ---------------------------------------------------------------------
 * center IS [longitude, latitude] -- NOT [latitude, longitude]
 * ---------------------------------------------------------------------
 *
 *   GeoJSON Point ordering. Dubai is `[55.2708, 25.2048]`. Getting
 *   this backwards silently puts the city in the ocean and produces
 *   nonsense distance queries. The City model header documents the
 *   trap; this file repeats the warning because the admin form is
 *   where a human first types the pair. See `./geo.ts` for the
 *   `GeoPoint` tuple type -- this file imports it rather than
 *   re-declaring it.
 *
 * ---------------------------------------------------------------------
 * timezone IS A STRING, NOT AN ENUM
 * ---------------------------------------------------------------------
 *
 *   IANA identifiers are version-dependent. Pinning the list in code
 *   means a zone rename becomes a schema migration. The City model
 *   header documents the decision. The admin form MAY offer a
 *   curated autocomplete derived from the parent country's canonical
 *   timezone(s), but the WIRE type is a plain `string` -- the server
 *   validates shape (length, non-empty), not membership.
 *
 * ---------------------------------------------------------------------
 * countryId AT CREATE MUST POINT AT AN ACTIVE COUNTRY
 * ---------------------------------------------------------------------
 *
 *   Creating a city under an inactive country produces an orphan:
 *   the country is invisible to the public picker, so its cities are
 *   invisible regardless of the city's own `isActive` flag. The
 *   service enforces this with `COUNTRY_NOT_ACTIVE` (400) on the
 *   create path. The admin UI filters the country picker to
 *   `?isActive=true` so the failure is unreachable in the happy path
 *   -- the server guard exists for the API-direct caller.
 */

import type { City, GeoPoint } from './geo';

// -----------------------------------------------------------------------
// Read view
// -----------------------------------------------------------------------

/**
 * A city as rendered on `/admin/cities` and `/admin/cities/[id]`.
 *
 * Built as an intersection of the public wire `City` type with the
 * denormalized country context and the two audit fields the admin
 * console needs. See the file header for why these four fields are
 * added and why the type is not split into a Summary / View pair.
 */
export type AdminCityView = City & {
  /**
   * Display name of the parent country, denormalized at read time.
   * Sourced from the joined `Country` document; NOT stored on the
   * `City` document itself.
   */
  readonly countryName: string;

  /**
   * ISO 3166-1 alpha-2 code of the parent country, uppercase.
   * Denormalized at read time. Useful for the list row's country
   * chip and for building the `?countryId=` filter link from the
   * country detail page.
   */
  readonly countryCode: string;

  /** ISO 8601. When the city row was created. */
  readonly createdAt: string;

  /** ISO 8601. When the city row was last modified. */
  readonly updatedAt: string;
};

// -----------------------------------------------------------------------
// Mutation inputs
// -----------------------------------------------------------------------

/**
 * Body for `POST /admin/cities`.
 *
 * `countryId` is required at create time and immutable thereafter --
 * see the file header for why. `isActive` is DELIBERATELY ABSENT:
 * new cities are created active (matching the model's default). To
 * stage a city as hidden, create it active, then PATCH
 * `{ isActive: false }`. Same discipline as `CreateCountryInput`.
 *
 * `center` is a `GeoPoint` -- `[longitude, latitude]` in that order.
 * See the file header for the ordering trap.
 */
export interface CreateCityInput {
  /**
   * Mongo ObjectId string of the parent country. The target country
   * MUST be active -- see the file header for the `COUNTRY_NOT_ACTIVE`
   * guard.
   */
  readonly countryId: string;

  /** Display name: 'Dubai', 'Abu Dhabi', 'New York City'. */
  readonly name: string;

  /**
   * URL-safe identifier, lowercase, hyphen-separated. Unique per
   * country, NOT globally. See the file header.
   */
  readonly slug: string;

  /** `[longitude, latitude]`. See the file header for the ordering trap. */
  readonly center: GeoPoint;

  /**
   * Service radius in kilometers. Bounds enforced by the model:
   * `[1, 500]`. See the City model header for the 500km sanity cap.
   */
  readonly serviceRadiusKm: number;

  /**
   * IANA timezone identifier ('Asia/Dubai', 'America/New_York').
   * Validated for shape, not membership -- see the file header.
   */
  readonly timezone: string;
}

/**
 * Body for `PATCH /admin/cities/:id`. Every field is optional.
 *
 * `countryId` is present as OPTIONAL for a specific reason, matching
 * the pattern used by `UpdateCountryInput.code`: the service accepts
 * it only when it equals the current value (a no-op re-send); a
 * DIFFERING `countryId` produces `CITY_COUNTRY_IMMUTABLE`. If we
 * simply omitted `countryId`, a client that tried to re-parent a
 * city would silently succeed with no visible change.
 */
export interface UpdateCityInput {
  /**
   * Immutable. Sent only as a no-op re-send; a differing value is
   * rejected with `CITY_COUNTRY_IMMUTABLE`. See the file header.
   */
  readonly countryId?: string;

  readonly name?: string;

  /**
   * Uniqueness is re-checked within the SAME country. Changing the
   * slug is allowed; moving the city to a different country is not.
   */
  readonly slug?: string;

  readonly center?: GeoPoint;
  readonly serviceRadiusKm?: number;
  readonly timezone?: string;
  readonly isActive?: boolean;
}