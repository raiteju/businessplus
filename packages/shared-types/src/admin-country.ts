/**
 * @businessplus/shared-types -- Admin Country wire contracts
 *
 * DTOs exchanged between the API's `/api/v1/admin/countries/*`
 * surface and the admin Web console. The admin console is the only
 * intended consumer today; the contracts live here (rather than
 * inline in the API or the Web app) because the codebase's locked
 * rule is that NO local interface may shape an API response. Every
 * wire shape lives in this package.
 *
 * ---------------------------------------------------------------------
 * THE PUBLIC Country TYPE IS REUSED, NOT REDEFINED
 * ---------------------------------------------------------------------
 *
 *   `./geo.ts` already declares the `Country` interface as the public
 *   wire shape for `GET /geo/countries`. That type carries every
 *   business field the admin console needs:
 *
 *     id, code, name, currency, slug, skylinePublicId, isActive
 *
 *   This file does NOT redefine it. A second definition would drift,
 *   and drift between an admin view and a public view of the SAME
 *   entity is exactly the bug class that costs an afternoon to find.
 *
 *   What the admin view ADDS is the audit pair:
 *
 *     createdAt, updatedAt
 *
 *   These are deliberately NOT on the public `Country` type -- the
 *   geo-selector endpoint has no reason to ship timestamps, and
 *   widening a public contract for an admin-only need is the wrong
 *   direction. So the admin view is declared as an INTERSECTION:
 *   every public field, plus the audit pair.
 *
 *   The `skylinePublicId` field therefore flows to the admin view
 *   AUTOMATICALLY through the intersection -- no edit to
 *   `AdminCountryView` is required to add it, and none was made. That
 *   is the correct shape: the field is a public asset URL, not an
 *   admin-only field, and both surfaces should render the same value.
 *
 * ---------------------------------------------------------------------
 * WHY THERE IS NO AdminCountrySummary / AdminCountryView SPLIT
 * ---------------------------------------------------------------------
 *
 *   Country has no such split. A country is a flat record with six
 *   business fields (now seven with `skylinePublicId`). The list row
 *   and the detail view render the same columns. Inventing a split
 *   now would produce two identical types and a mapper that does
 *   nothing.
 *
 *   When the field count grows -- e.g. a future `localizedNames` map
 *   -- split then. The extraction is mechanical.
 *
 * ---------------------------------------------------------------------
 * COUNTRY vs CITY -- SOFT CASCADE ON isActive
 * ---------------------------------------------------------------------
 *
 *   `Country.isActive` and `City.isActive` are independent fields.
 *   Setting `Country.isActive: false` does NOT write to any City
 *   document. The cascade is enforced at the READ layer via
 *   `fetchAllCitiesGrouped`. Deactivating a country removes the
 *   whole market from every public surface WITHOUT touching a single
 *   city document. Re-activating restores it, byte-identical.
 *
 * ---------------------------------------------------------------------
 * THE `code` FIELD IS IMMUTABLE AFTER CREATE
 * ---------------------------------------------------------------------
 *
 *   `code` (ISO 3166-1 alpha-2, uppercase) is the lookup key for
 *   `GET /geo/cities?countryCode=AE` and every URL or cached value
 *   that references a country. The admin update endpoint REJECTS any
 *   attempt to change it with `COUNTRY_CODE_IMMUTABLE`.
 *
 * ---------------------------------------------------------------------
 * THE `skylinePublicId` FIELD IS SET POST-CREATE, AND MUTABLE
 * ---------------------------------------------------------------------
 *
 *   `CreateCountryInput` does NOT carry `skylinePublicId`. Countries
 *   are created from the ISO reference list (via the enable-picker
 *   or the manual create form), and the ISO list has no knowledge of
 *   our Cloudinary asset library. Requiring a skyline at create time
 *   would force every create flow to first upload an image, turning
 *   a one-click enable into a two-step chore for a field that is
 *   purely decorative.
 *
 *   Instead: create without a skyline (`null` on the model), then
 *   PATCH one in via `UpdateCountryInput` once the art is ready.
 *   Countries backfilled before this field existed follow the same
 *   path -- their value is `null` until an operator edits them.
 *
 *   THE THREE-STATE CONTRACT on `UpdateCountryInput.skylinePublicId`:
 *
 *     absent       -- leave the existing value untouched
 *     `null`       -- clear the value (remove the skyline)
 *     a value      -- set the value to this Cloudinary public ID
 *
 *   This is the SAME contract as `UpdateServiceInput.startingPrice` /
 *   `metaTitle` / `metaDescription` and the three-state fields on
 *   `UpdateBannerInput` (tracked for the upcoming banner slice). The
 *   API's Zod schema accepts `z.string().nullable().optional()` and
 *   the service layer translates `undefined` -> skip, `null` -> set
 *   null, value -> set value.
 *
 *   Note that `AdminCountryView` DOES carry `skylinePublicId`
 *   (inherited from `Country`). The asymmetry is deliberate: reads
 *   surface everything the entity carries, writes carry only the
 *   fields the operator can change through this surface, and the
 *   create/update split is "what you can say when you create" vs
 *   "what you can change after". A country's name, currency, and
 *   slug have the same shape (present on Create AND Update); the
 *   skyline is in the narrower club of "post-create only", alongside
 *   nothing else today.
 *
 * ---------------------------------------------------------------------
 * NO DELETE ENDPOINT
 * ---------------------------------------------------------------------
 *
 *   This slice has no `DELETE /admin/countries/:id`. Deactivating
 *   (`PATCH { isActive: false }`) is the terminal operation -- a
 *   hard delete orphans the country's cities, and the `isActive`
 *   flag already serves the market-retirement use case.
 *
 * ---------------------------------------------------------------------
 * THE ENABLE-PICKER (added in v30)
 * ---------------------------------------------------------------------
 *
 *   `AdminCountryPickerEntry` and `EnableCountryInput` support the
 *   admin enable-picker at `/admin/countries/new`. The picker shows
 *   every ISO country that is not currently active -- whether it
 *   exists in the DB yet or not -- and lets the operator enable it
 *   with one click.
 *
 *   The server distinguishes the two cases transparently:
 *
 *     - Country NOT in the DB  -> created with canonical data
 *                                 (from the ISO reference list),
 *                                 `isActive: true`
 *     - Country IN the DB      -> activated (`isActive: true`)
 *
 *   The client does not know or care which case applies. The server
 *   picks the right path based on `findCountryByCode(code)`.
 *
 *   The `currency` field on a picker entry is a RAW ISO 4217 string,
 *   not the `CurrencyCode` union. Reason: the picker shows countries
 *   whose currency the platform does not yet support (~141 of 249
 *   today) so the operator can see what is coming. Those entries are
 *   rendered DISABLED; the `currencySupported` flag drives that
 *   decision. If `currency` were typed as `CurrencyCode`, the type
 *   would fail to compile on unsupported entries.
 */

import type { CurrencyCode } from './currency';
import type { Country } from './geo';

// -----------------------------------------------------------------------
// Read view
// -----------------------------------------------------------------------

/**
 * A country as rendered on `/admin/countries` and
 * `/admin/countries/[id]`.
 *
 * Built as an intersection of the public wire `Country` type with
 * the two audit fields the admin console needs.
 *
 * The intersection means `skylinePublicId` is ALREADY on this type
 * -- it was added to `Country` in the skyline slice and flows
 * through here without a second declaration. The list row can render
 * a thumbnail of the skyline; the detail page can render the full
 * skyline; both read the same field.
 */
export type AdminCountryView = Country & {
  /** ISO 8601. When the country row was created. */
  readonly createdAt: string;

  /**
   * ISO 8601. When the country row was last modified.
   */
  readonly updatedAt: string;
};

// -----------------------------------------------------------------------
// Mutation inputs
// -----------------------------------------------------------------------

/**
 * Body for `POST /admin/countries`.
 *
 * `code` IS required at create time. `isActive` is DELIBERATELY
 * ABSENT -- new countries are created active (matching the model's
 * default). To stage a market as inactive, create it active, then
 * PATCH `{ isActive: false }`.
 *
 * `skylinePublicId` is DELIBERATELY ABSENT -- see the file header
 * "THE `skylinePublicId` FIELD IS SET POST-CREATE, AND MUTABLE".
 * The create flow never blocks on an image upload; the operator
 * uploads the skyline via a subsequent PATCH once the art is ready.
 */
export interface CreateCountryInput {
  readonly code: string;
  readonly name: string;
  readonly currency: CurrencyCode;
  readonly slug: string;
}

/**
 * Body for `PATCH /admin/countries/:id`. Every field is optional.
 *
 * `code` is present as OPTIONAL for a specific reason: the service
 * accepts it only when it equals the current value (a no-op
 * rename-to-self); a DIFFERING code produces `COUNTRY_CODE_IMMUTABLE`.
 * If we simply omitted `code`, a client that tried to rename a
 * country would silently succeed with no visible change.
 *
 * `skylinePublicId` carries THREE-STATE semantics -- see the file
 * header "THE `skylinePublicId` FIELD IS SET POST-CREATE, AND
 * MUTABLE":
 *
 *   absent    -- leave the current skyline as-is
 *   `null`    -- clear the skyline (remove the image)
 *   a value   -- set the skyline to this Cloudinary public ID
 *
 * A consumer building a PATCH body by spreading a form state object
 * must be careful to OMIT the key (rather than pass `undefined`
 * explicitly) when it means "untouched". Under `exactOptionalProperty
 * Types`, `undefined` is not assignable to `string | null`, so the
 * compiler catches the mistake at the call site.
 */
export interface UpdateCountryInput {
  readonly code?: string;
  readonly name?: string;
  readonly currency?: CurrencyCode;
  readonly slug?: string;
  readonly skylinePublicId?: string | null;
  readonly isActive?: boolean;
}

// -----------------------------------------------------------------------
// Enable-picker contracts
// -----------------------------------------------------------------------

/**
 * One entry in the admin enable-picker's catalog.
 *
 * Represents a country that is EITHER in the DB as inactive OR in
 * the ISO reference list but not yet in the DB. The picker shows
 * every such entry and lets the operator enable any of them with a
 * single click.
 *
 * Entries whose currency is not yet supported (`currencySupported:
 * false`) are rendered DISABLED -- the operator sees them for
 * context but cannot attempt an enable that would fail at the
 * pricing layer.
 *
 * ---------------------------------------------------------------------
 * WHY `currency` IS A RAW STRING, NOT `CurrencyCode`
 * ---------------------------------------------------------------------
 *
 *   The picker intentionally shows countries with unsupported
 *   currencies. If `currency` were typed as `CurrencyCode`, this
 *   type would fail to compile on those entries (~141 of the 246
 *   entries today). The type must describe ALL entries, including
 *   the disabled ones.
 *
 *   The `currencySupported` boolean is the flag that distinguishes
 *   "clickable" from "disabled" in the UI. The enable action
 *   re-validates server-side, so a client that ignores this flag
 *   still cannot enable an unsupported-currency country.
 */
export interface AdminCountryPickerEntry {
  /** ISO 3166-1 alpha-2 code, uppercase. */
  readonly code: string;

  /** Common English name. */
  readonly name: string;

  /**
   * ISO 4217 code, raw string. May be a code not in the
   * `CurrencyCode` union -- see the type header.
   */
  readonly currency: string;

  /**
   * Whether the platform currently supports pricing in this
   * country's currency. `false` entries are rendered disabled in the
   * picker and rejected server-side by the enable action.
   */
  readonly currencySupported: boolean;
}

/**
 * Body for `POST /admin/countries/enable`.
 *
 * A single field: the ISO alpha-2 code of the country to enable.
 * The server resolves everything else from the ISO reference list
 * and the current DB state.
 *
 * The code is sent as a body field rather than as a URL segment
 * (`POST /admin/countries/:code/enable`) because the code is
 * NOT a resource identifier in the DB sense -- the operation is
 * "enable this well-known country", not "act on this resource". The
 * distinction matches the user-slice's `POST /:id/suspend`, which
 * sends the transition as an action, not a field update.
 */
export interface EnableCountryInput {
  /** ISO 3166-1 alpha-2 code, uppercase. */
  readonly code: string;
}