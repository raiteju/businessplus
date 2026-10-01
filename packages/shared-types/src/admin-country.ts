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
 *     id, code, name, currency, slug, isActive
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
 * ---------------------------------------------------------------------
 * WHY THERE IS NO AdminCountrySummary / AdminCountryView SPLIT
 * ---------------------------------------------------------------------
 *
 *   Every prior admin slice has had a `...Summary` (list row) and a
 *   `...View` (detail) because the two carried different field sets.
 *   `AdminUserSummary` omitted `emailVerified` / `linkedProviders`
 *   / `updatedAt`; `AdminProviderSummary` omitted the services array
 *   and the geo location.
 *
 *   Country has no such split. A country is a flat record with six
 *   business fields. The list row and the detail view render the
 *   same columns. Inventing a split now would produce two identical
 *   types and a mapper that does nothing.
 *
 *   When the field count grows -- e.g. a future `localizedNames` map,
 *   or a `regulatoryNotes` free-text field that only the detail page
 *   renders -- split then. The extraction is mechanical: rename this
 *   type to `AdminCountrySummary`, drop the detail-only fields from
 *   it, declare `AdminCountryView = AdminCountrySummary & {...}`.
 *
 * ---------------------------------------------------------------------
 * COUNTRY vs CITY -- SOFT CASCADE ON isActive
 * ---------------------------------------------------------------------
 *
 *   `Country.isActive` and `City.isActive` are independent fields.
 *   Setting `Country.isActive: false` does NOT write to any City
 *   document. The cascade is enforced at the READ layer:
 *
 *     - `fetchCountries()` in the Web app hits `GET /geo/countries`,
 *       which the API scopes to `isActive: true`.
 *     - `fetchAllCitiesGrouped()` calls `fetchCountries()` FIRST,
 *       then fans out per-country city fetches. An inactive country
 *       never appears in the countries list, so its cities are
 *       never fetched.
 *
 *   The effective behavior: deactivating a country removes the whole
 *   market from every public surface WITHOUT touching a single city
 *   document. Re-activating the country restores it, byte-identical.
 *
 *   This is deliberate. A "hard cascade" (write-time propagation to
 *   cities) would be a distributed write with no reconciliation path
 *   if it failed partway. The read-layer cascade is atomic (one
 *   field on one document), reversible (flip it back), and obvious
 *   to anyone who reads `lib/geo.ts`.
 *
 *   The admin console should surface this in the UI copy: "Deactivating
 *   a country hides it and all of its cities from public surfaces.
 *   City records are not modified." See the admin list page header
 *   for where that copy lives.
 *
 *   Per-city `isActive` remains independently writable even when the
 *   parent country is active. Both fields can be toggled by an admin
 *   without coordination.
 *
 * ---------------------------------------------------------------------
 * THE `code` FIELD IS IMMUTABLE AFTER CREATE
 * ---------------------------------------------------------------------
 *
 *   `code` (ISO 3166-1 alpha-2, uppercase) is the lookup key for
 *   `GET /geo/cities?countryCode=AE` and every URL or cached value
 *   that references a country. Changing it silently breaks:
 *
 *     - Every bookmarked deep-link that carries a country code
 *     - Every `next: { revalidate }` cache entry keyed on the code
 *     - Every SEO route under `/services/...in-{country-slug}`
 *
 *   So the admin update endpoint REJECTS any attempt to change it.
 *   The `UpdateCountryInput` type below still carries `code?` as an
 *   OPTIONAL field -- not because the write is legal, but because the
 *   service needs to SEE the client's attempt in order to produce a
 *   specific `COUNTRY_CODE_IMMUTABLE` error.
 *
 *   If we simply omitted `code` from the input, the Zod schema would
 *   silently strip it, and a client that thought it renamed 'AE' to
 *   'AE2' would see a 200 with no visible change. That is worse than
 *   a loud 400.
 *
 *   Sending `code` equal to the CURRENT value is a harmless no-op --
 *   the service compares and passes. Only a DIFFERING code trips the
 *   guard.
 *
 * ---------------------------------------------------------------------
 * NO DELETE ENDPOINT
 * ---------------------------------------------------------------------
 *
 *   This slice has no `DELETE /admin/countries/:id`. Deactivating
 *   (`PATCH { isActive: false }`) is the terminal operation.
 *
 *   Reason: a hard delete on a Country orphans its Cities -- their
 *   `countryId` refs become dangling ObjectIds, `findActiveCityBySlug`
 *   can no longer resolve a parent, and every downstream view that
 *   denormalizes country info (City wire shape includes `countryId`
 *   only today, but future surfaces will denormalize the country
 *   `name`) silently renders a blank. The schema already has
 *   `isActive` precisely so a market can be retired without
 *   destroying its history.
 *
 *   A real delete only earns its keep the day we ship a "purge market
 *   with cascade" flow -- which itself needs to decide what happens
 *   to historical quote requests, quotations, orders, and reviews
 *   from that market. That is a separate feature, not a CRUD slice.
 *
 * ---------------------------------------------------------------------
 * CURRENCY IS CONSTRAINED TO `CurrencyCode`
 * ---------------------------------------------------------------------
 *
 *   The `currency` field is typed as `CurrencyCode` (imported from
 *   `./currency`), not `string`. The country model's schema enum
 *   (`CURRENCY_CODES = ['AED', 'USD', 'NPR']`) is a compile-time
 *   `satisfies` guard against that union, so the wire contract, the
 *   model, and the Zod validator at the routes layer all agree on the
 *   permitted values. Adding a new currency means editing the union
 *   in `./currency` -- one place, three consumers.
 *
 *   A free-text currency field would let an admin typo `'AER'` and
 *   ship a country whose cities cannot price their orders. The union
 *   exists to make that typo a 422, not a support ticket.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - NO `CountryListResult` type. The paginated list result shape
 *     (`{ countries, total, page, pageSize }`) is LOCAL to the Web
 *     fetcher file `apps/web/src/lib/admin-countries.ts`. Same
 *     discipline as `AdminUsersListResult` in `admin-users.ts` and
 *     `AdminProvidersListResult` in `admin-providers.ts` -- a list
 *     result shape that only the admin console consumes stays out
 *     of shared-types.
 *
 *   - NO error code union. The error codes the admin service emits
 *     (`COUNTRY_NOT_FOUND`, `COUNTRY_CODE_IMMUTABLE`,
 *     `COUNTRY_CODE_CONFLICT`, `COUNTRY_SLUG_CONFLICT`) live on the
 *     service error class in `admin-country.service.ts`. Same
 *     pattern as every prior admin slice.
 *
 *   - NO `CountryDeleteInput`. There is no delete endpoint. See the
 *     section above.
 *
 *   - NO City types. Cities are a separate slice, shipped after
 *     Country. When they ship, their admin contracts go in a sibling
 *     file (`admin-city.ts`), not here.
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
 * the two audit fields the admin console needs. See "THE PUBLIC
 * Country TYPE IS REUSED, NOT REDEFINED" and "WHY THERE IS NO
 * AdminCountrySummary / AdminCountryView SPLIT" in the file header.
 *
 * Every field on `Country` is present unchanged:
 *
 *   id        -- string, MongoDB `_id` serialized via the id virtual
 *   code      -- ISO 3166-1 alpha-2, uppercase, immutable after create
 *   name      -- canonical English display name
 *   currency  -- CurrencyCode union from `./currency`
 *   slug      -- URL-safe identifier, lowercase, hyphenated
 *   isActive  -- market-level kill switch (see the header's cascade note)
 *
 * The two audit fields are ISO 8601 strings -- every `*At` field on
 * every wire contract in this codebase is a string, never a Date.
 * The service's mapper converts `Date` to `.toISOString()`; the Web
 * app's `formatDateTime` parses it back. There is no intermediate
 * `Date` in the wire shape.
 */
export type AdminCountryView = Country & {
  /** ISO 8601. When the country row was created. */
  readonly createdAt: string;

  /**
   * ISO 8601. When the country row was last modified. Changes on any
   * successful PATCH -- including a no-op write that only touches
   * `updatedAt` (Mongoose's `timestamps: true` behavior). The admin
   * list renders this column as "Last updated".
   */
  readonly updatedAt: string;
};

// -----------------------------------------------------------------------
// Mutation inputs
// -----------------------------------------------------------------------

/**
 * Body for `POST /admin/countries`.
 *
 * `code` IS required at create time -- a country cannot exist
 * without its lookup key. The service validates the format
 * (`/^[A-Z]{2}$/`, uppercase) and throws `COUNTRY_CODE_CONFLICT`
 * if a country with that code already exists.
 *
 * `isActive` is DELIBERATELY ABSENT. A country is created active
 * (matching the model's default). To stage a market as inactive,
 * create it active, then PATCH `{ isActive: false }`. This is the
 * same pattern the Provider model uses for `status` -- the default
 * is the safe state, and a two-step create+update is the explicit
 * way to reach a non-default state.
 *
 * `slug` is validated by the routes layer against
 * `/^[a-z0-9]+(?:-[a-z0-9]+)*$/` (matching the model's schema
 * validator). The service throws `COUNTRY_SLUG_CONFLICT` if the
 * slug is already taken.
 */
export interface CreateCountryInput {
  /**
   * ISO 3166-1 alpha-2 country code, uppercase. 'AE', 'US', 'NP'.
   * Format-validated at the routes layer; uniqueness enforced by
   * the service.
   */
  readonly code: string;

  /**
   * Canonical English display name. 'United Arab Emirates',
   * 'United States', 'Nepal'. Localized names are a future layer,
   * not a field today.
   */
  readonly name: string;

  /**
   * Default currency for every city in this country. Constrained to
   * the `CurrencyCode` union -- see "CURRENCY IS CONSTRAINED TO
   * CurrencyCode" in the file header for why this is not `string`.
   */
  readonly currency: CurrencyCode;

  /**
   * URL-safe identifier. 'united-arab-emirates',
   * 'united-states', 'nepal'. Format-validated at the routes layer;
   * uniqueness enforced by the service.
   */
  readonly slug: string;
}

/**
 * Body for `PATCH /admin/countries/:id`. Every field is optional --
 * a PATCH may touch any subset.
 *
 * An empty body `{}` is legal and produces a 200 no-op (well -- a
 * 200 that only bumps `updatedAt`, because Mongoose's `timestamps`
 * option fires on any successful update). The service does NOT
 * reject empty bodies; there is no `COUNTRY_UNCHANGED` error,
 * unlike the user slice's `ROLE_UNCHANGED`. Reason: role change
 * has a visible UX consequence when nothing changed (the select
 * looks broken), whereas a country PATCH that touches nothing is
 * harmless. If the console later needs to disable the submit
 * button when nothing's dirty, that's a client-side check, not an
 * API error.
 *
 * `code` is present as OPTIONAL for a specific reason -- see "THE
 * `code` FIELD IS IMMUTABLE AFTER CREATE" in the file header. The
 * service accepts it only when it equals the current value; a
 * DIFFERING code produces `COUNTRY_CODE_IMMUTABLE`.
 */
export interface UpdateCountryInput {
  /**
   * ISO 3166-1 alpha-2 country code. May be PRESENT in the body
   * but MUST equal the current value -- the service rejects a
   * differing code with `COUNTRY_CODE_IMMUTABLE`.
   *
   * Included in the type (rather than omitted) so the service can
   * distinguish "client did not send a code" from "client sent a
   * DIFFERENT code". The two cases need different handling: the
   * first is a no-op, the second is a loud error. See the file
   * header.
   */
  readonly code?: string;

  /** Display name. Any non-empty string up to 120 chars. */
  readonly name?: string;

  /**
   * Default currency. Changing this does NOT retroactively
   * re-price existing orders or subscriptions -- those carry
   * their own currency snapshots at creation time. Only affects
   * future pricing decisions and the admin console's currency
   * display.
   */
  readonly currency?: CurrencyCode;

  /**
   * URL-safe identifier. Changing this 404s the old URL -- the
   * codebase does not do slug redirects pre-launch. Choose
   * carefully; the operator's UI should warn before submit if
   * the slug differs from the current value.
   */
  readonly slug?: string;

  /**
   * Market-level kill switch. Setting `false` hides the country
   * and (via the read-layer cascade described in the file header)
   * all of its cities from every public surface. Setting `true`
   * restores them. City documents are never modified by this
   * field.
   */
  readonly isActive?: boolean;
}