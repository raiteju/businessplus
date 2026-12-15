/**
 * @businessplus/api -- admin-country.service
 *
 * Business logic for the /admin/countries slice. Sits between the
 * controller (HTTP parsing) and the repository (data access). Owns
 * the guards, the state transitions, the wire-shape mapping, and
 * the enable-picker catalog composition.
 *
 * ---------------------------------------------------------------------
 * WHAT LIVES HERE
 * ---------------------------------------------------------------------
 *
 *   Read functions:
 *
 *     listCountries(filter, page, pageSize)
 *     countCountries(filter)
 *     getCountryById(id)
 *     listPickerCatalog()      -- the enable-picker's data source
 *
 *   Write functions:
 *
 *     createCountry(input)
 *     updateCountry(id, input)
 *     enableCountry(code)      -- the unified "turn this on" action
 *
 *   NO DELETE. See the shared-types file header "NO DELETE ENDPOINT"
 *   for why. Deactivating via `updateCountry(id, { isActive: false })`
 *   is the terminal operation.
 *
 * ---------------------------------------------------------------------
 * THE ENABLE ACTION -- WHAT IT DOES AND WHY IT IS ONE ACTION
 * ---------------------------------------------------------------------
 *
 *   `enableCountry(code)` is the server side of the admin
 *   enable-picker. It handles TWO distinct cases transparently:
 *
 *     CASE A: The country is NOT in the DB yet.
 *             -> Create it from canonical ISO reference data
 *                (name, currency, slug pulled from `ISO_COUNTRIES`)
 *                with `isActive: true`.
 *
 *     CASE B: The country IS in the DB as inactive.
 *             -> Activate it (set `isActive: true`).
 *
 *   The client does not know or care which case applies. The server
 *   resolves it by calling `findCountryByCode(code)` once and
 *   branching on the result.
 *
 * ---------------------------------------------------------------------
 * THE SIX GUARDS (in order of evaluation)
 * ---------------------------------------------------------------------
 *
 *   CREATE path:
 *
 *     1. COUNTRY_CODE_CONFLICT  (409)
 *     2. COUNTRY_SLUG_CONFLICT  (409)
 *
 *   UPDATE path:
 *
 *     1. COUNTRY_NOT_FOUND             (404)
 *     2. COUNTRY_CODE_IMMUTABLE        (400)
 *     3. COUNTRY_CURRENCY_IMMUTABLE    (400)
 *     4. COUNTRY_SLUG_CONFLICT         (409)
 *
 *   ENABLE path:
 *
 *     1. COUNTRY_NOT_IN_ISO_LIST       (400)
 *     2. COUNTRY_CURRENCY_UNSUPPORTED  (400)
 *     3. COUNTRY_ALREADY_ACTIVE        (400)
 *
 *   The order matters. In `updateCountry`, the code guard fires
 *   before the currency guard because code is the primary identifier
 *   -- a "you cannot change this AND that" situation should surface
 *   the fundamental problem first. The currency guard fires before
 *   the slug probe for the same reason.
 *
 * ---------------------------------------------------------------------
 * WHY `code` AND `currency` ARE BOTH IMMUTABLE
 * ---------------------------------------------------------------------
 *
 *   -- CODE (ISO 3166-1 alpha-2) --
 *
 *   The code is the lookup key for `?countryCode=AE` and every
 *   cached or bookmarked reference to this country. Changing it
 *   silently breaks every reference.
 *
 *   -- CURRENCY (ISO 4217) --
 *
 *   A country's currency is a FACT, not a policy decision. Aland
 *   Islands uses EUR. Japan uses JPY. There is no business scenario
 *   in which an operator should override the ISO reference.
 *
 *   The reason is not aesthetic. Changing a country's currency
 *   retroactively would break every existing order, quotation,
 *   subscription, and credit-ledger entry -- each of which carries
 *   its own currency snapshot for pricing integrity. A currency
 *   change is a migration, not a form edit.
 *
 *   Both fields are guarded in the service (not just the UI)
 *   because a client that bypasses the console -- a script, a
 *   Postman request, a future integration -- must not be able to
 *   perform a change that the UI prevents. The service is the
 *   authoritative gate.
 *
 * ---------------------------------------------------------------------
 * THE SKYLINE FIELD IS FULLY MUTABLE, THREE-STATE
 * ---------------------------------------------------------------------
 *
 *   `skylinePublicId` does NOT carry a guard. It is a decorative
 *   asset the operator owns end-to-end -- upload, replace, remove --
 *   with no cross-document invariants to protect.
 *
 *   The three-state contract from the wire (`string | null |
 *   undefined`) maps to three write behaviors in `updateCountry`:
 *
 *     undefined  -- key absent from the PATCH body; leave the
 *                   current value untouched
 *     null       -- explicit clear; write `skylinePublicId: null`
 *                   to remove the skyline
 *     string     -- set the value to this Cloudinary public ID
 *
 *   The check is `!== undefined`, NOT a truthiness test. A
 *   truthiness check would silently strip `null` (which is the
 *   "clear" signal) -- exactly the bug class the three-state
 *   contract exists to prevent. The pattern matches the sibling
 *   `startingPrice` / `metaTitle` / `metaDescription` handling on
 *   the admin-service slice.
 *
 *   Schema-level validators (`maxlength: 300`, `trim`) fire on the
 *   new value because `findByIdAndUpdate` is called with
 *   `runValidators: true`. A malformed value is rejected by Mongoose
 *   before the write lands, and the resulting ValidationError is
 *   surfaced by the controller's error path as a 422.
 *
 * ---------------------------------------------------------------------
 * THE ERROR CLASS -- NOW AN ApiError SUBCLASS
 * ---------------------------------------------------------------------
 *
 *   This file is the SECOND migrated service in the errorHandler
 *   migration tracked in `errorHandler.ts` "TRACKED FOLLOW-UP" and
 *   in the master handoff Section 12 Recommendation 4. The FIRST
 *   was `admin-city.service.ts` (commit `00e8dc3`); this slice
 *   follows the identical pattern.
 *
 *   BEFORE: `AdminCountryError extends Error`, carrying a machine-
 *   readable `code` field but NO `statusCode`. The service threw
 *   these; the controller's errorHandler mapped the code to a
 *   status via the shared `DOMAIN_ERROR_STATUS` table. Adding a
 *   code without adding a status produced a runtime warn and a
 *   500 fallback.
 *
 *   AFTER: `AdminCountryError extends ApiError`. The status is
 *   baked into the instance at construction via the local
 *   `COUNTRY_ERROR_STATUS` map, typed `Record<AdminCountryErrorCode,
 *   number>` so an incomplete map is a COMPILE error rather than a
 *   runtime fallback. The errorHandler's first branch
 *   (`err instanceof ApiError`) catches these instances, so the
 *   central `DOMAIN_ERROR_STATUS` table no longer needs entries for
 *   any of the eight country codes.
 *
 *   THE CODE UNION IS UNCHANGED. Every throw site still says
 *   `new AdminCountryError('COUNTRY_NOT_FOUND', msg)` -- the
 *   constructor signature `(code, message)` is preserved. Only the
 *   class's parent and internals changed.
 *
 *   Codes this slice emits (statuses now local to this file):
 *
 *     COUNTRY_NOT_FOUND              -> 404
 *     COUNTRY_CODE_IMMUTABLE         -> 400
 *     COUNTRY_CURRENCY_IMMUTABLE     -> 400
 *     COUNTRY_CODE_CONFLICT          -> 409
 *     COUNTRY_SLUG_CONFLICT          -> 409
 *     COUNTRY_NOT_IN_ISO_LIST        -> 400   (enable only)
 *     COUNTRY_CURRENCY_UNSUPPORTED   -> 400   (enable only)
 *     COUNTRY_ALREADY_ACTIVE         -> 400   (enable only)
 *
 *   ---------------------------------------------------------------------
 *   WHY A SUBCLASS AND NOT A FACTORY FUNCTION
 *   ---------------------------------------------------------------------
 *
 *     Same rationale as `admin-city.service.ts`. `ApiError.ts`'s
 *     "no subclasses" note predates the migration and its stated
 *     reason ("one instanceof check in errorHandler is simpler
 *     than a hierarchy") does not actually apply -- the base
 *     class's own `Object.setPrototypeOf(this, new.target.prototype)`
 *     call exists specifically to make subclassing work under
 *     down-leveling. Keeping the subclass name also carries into
 *     log lines (`err.name === 'AdminCountryError'`).
 *
 * ---------------------------------------------------------------------
 * WIRE SHAPE MAPPING
 * ---------------------------------------------------------------------
 *
 *   The repository returns lean documents with `_id` (ObjectId) and
 *   `createdAt` / `updatedAt` (Date). The mapper converts:
 *
 *     ObjectId -> string   (via `.toString()`)
 *     Date     -> ISO str  (via `.toISOString()`)
 *
 *   Never the other way. Handlers downstream of this file never see
 *   a Mongoose type.
 *
 *   `skylinePublicId` is a plain `string | null` on both sides --
 *   no conversion is needed. The model defaults it to `null`, so
 *   the field is guaranteed present on every document and the wire
 *   contract (`string | null`, never `undefined`) is honored
 *   without a defensive `??` at the mapper.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - NO schema validation. The routes layer's Zod schemas enforce
 *     shape, format, and length contracts BEFORE the controller
 *     invokes this service. A malformed body never reaches this
 *     file.
 *
 *   - NO URL parsing. The controller reads `req.params.id` and
 *     passes the string to this file.
 *
 *   - NO notification or cache invalidation. The Web Server Actions
 *     handle `revalidateTag('geo', 'default')`.
 *
 *   - NO cascade to City documents on `isActive` change. The
 *     cascade is a READ-layer concern.
 *
 *   - NO Cloudinary API calls. The service stores the public ID the
 *     operator uploaded via the media library. The actual file
 *     management (upload, delete) lives in the media slice. This
 *     service never talks to Cloudinary directly.
 *
 *   - NO transaction / locking around the enable action. See
 *     "ACCEPTED TOCTOU RACE" at the bottom of `enableCountry`.
 */

import {
  ISO_COUNTRIES,
  SUPPORTED_CURRENCY_CODES,
} from '@businessplus/shared-config';

import type {
  AdminCountryPickerEntry,
  AdminCountryView,
  CreateCountryInput,
  UpdateCountryInput,
} from '@businessplus/shared-types';

import { ApiError } from '../../shared/core/ApiError';

import {
  countAdminCountries,
  findAdminCountryById,
  findCountryByCode,
  findCountryBySlug,
  listActiveCountryCodes,
  listAdminCountries,
  type AdminCountryFilter,
  type AdminCountryRow,
} from './admin-country.repository';

import { Country } from '../../shared/models/Country.model';

// -----------------------------------------------------------------------
// Runtime lookup sets (built once at module load)
// -----------------------------------------------------------------------

/**
 * Set of every supported currency code. Used by the picker catalog
 * to mark entries as clickable vs disabled, and by `enableCountry`
 * as the authoritative gate before any write.
 */
const SUPPORTED_CURRENCIES: ReadonlySet<string> = new Set(
  SUPPORTED_CURRENCY_CODES,
);

/**
 * Map from ISO alpha-2 code to the full `IsoCountry` reference entry.
 * Built once from `ISO_COUNTRIES`. Used by both `listPickerCatalog`
 * (to render each entry) and `enableCountry` (to look up the
 * canonical name / currency / slug when creating a not-yet-in-DB
 * country).
 */
const ISO_COUNTRIES_BY_CODE: ReadonlyMap<
  string,
  (typeof ISO_COUNTRIES)[number]
> = new Map(ISO_COUNTRIES.map((c) => [c.code, c]));

// -----------------------------------------------------------------------
// Error class and codes
// -----------------------------------------------------------------------

/**
 * The complete set of error codes this service can emit. Every code
 * must have an entry in `COUNTRY_ERROR_STATUS` below -- the map is a
 * total `Record<AdminCountryErrorCode, number>`, so an incomplete
 * map is a compile error.
 */
export type AdminCountryErrorCode =
  | 'COUNTRY_NOT_FOUND'
  | 'COUNTRY_CODE_IMMUTABLE'
  | 'COUNTRY_CURRENCY_IMMUTABLE'
  | 'COUNTRY_CODE_CONFLICT'
  | 'COUNTRY_SLUG_CONFLICT'
  | 'COUNTRY_NOT_IN_ISO_LIST'
  | 'COUNTRY_CURRENCY_UNSUPPORTED'
  | 'COUNTRY_ALREADY_ACTIVE';

/**
 * Code -> HTTP status. Exhaustive by type: adding a code to the
 * union without adding a status here fails to compile. This is the
 * local replacement for the central `DOMAIN_ERROR_STATUS` table
 * previously consulted by `errorHandler.ts` for these eight codes.
 */
const COUNTRY_ERROR_STATUS: Readonly<
  Record<AdminCountryErrorCode, number>
> = {
  COUNTRY_NOT_FOUND: 404,
  COUNTRY_CODE_IMMUTABLE: 400,
  COUNTRY_CURRENCY_IMMUTABLE: 400,
  COUNTRY_CODE_CONFLICT: 409,
  COUNTRY_SLUG_CONFLICT: 409,
  COUNTRY_NOT_IN_ISO_LIST: 400,
  COUNTRY_CURRENCY_UNSUPPORTED: 400,
  COUNTRY_ALREADY_ACTIVE: 400,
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
export class AdminCountryError extends ApiError {
  constructor(code: AdminCountryErrorCode, message: string) {
    super(message, {
      statusCode: COUNTRY_ERROR_STATUS[code],
      code,
      // Domain errors are business-rule violations, always raised
      // deliberately. Same posture as the `DOMAIN_ERROR_STATUS`
      // branch's `isOperational: true` in the pre-migration
      // errorHandler.
      isOperational: true,
    });
    this.name = 'AdminCountryError';
  }
}

// -----------------------------------------------------------------------
// Wire-shape mapper
// -----------------------------------------------------------------------

/**
 * Map a repository row to the AdminCountryView wire shape.
 *
 * A straight field copy with two type conversions (`ObjectId` and
 * `Date` to their string forms). No null coercion is needed --
 * `skylinePublicId` is the only nullable field and the model's
 * `default: null` guarantees it is always present as either a
 * string or an explicit null.
 */
function toAdminCountryView(row: AdminCountryRow): AdminCountryView {
  return {
    id: row._id.toString(),
    code: row.code,
    name: row.name,
    currency: row.currency as AdminCountryView['currency'],
    slug: row.slug,
    skylinePublicId: row.skylinePublicId,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Map a hydrated Mongoose document (from `Country.create`) to the
 * wire shape. Used only by `createCountry` and `enableCountry` when
 * they take the "insert" path.
 *
 * The cast is safe: the created document's `_id`, `createdAt`, and
 * `updatedAt` are populated by Mongoose's `timestamps: true`, all
 * business fields are guaranteed present by the schema's `required`
 * constraints, and `skylinePublicId` is populated by the schema's
 * `default: null` even when the caller does not supply it.
 */
function toAdminCountryViewFromDoc(doc: {
  _id: unknown;
  code: string;
  name: string;
  currency: string;
  slug: string;
  skylinePublicId: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}): AdminCountryView {
  return {
    id: String(doc._id),
    code: doc.code,
    name: doc.name,
    currency: doc.currency as AdminCountryView['currency'],
    slug: doc.slug,
    skylinePublicId: doc.skylinePublicId,
    isActive: doc.isActive,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

// -----------------------------------------------------------------------
// Read operations
// -----------------------------------------------------------------------

/**
 * Paginated list read. Returns the wire-shape items and the total
 * count in one call.
 */
export async function listCountries(
  filter: AdminCountryFilter,
  page: number,
  pageSize: number,
): Promise<{ items: readonly AdminCountryView[]; total: number }> {
  const result = await listAdminCountries(filter, page, pageSize);
  const items = result.items.map(toAdminCountryView);
  return { items, total: result.total };
}

/**
 * Standalone count. Exposed for future admin-console summaries (e.g.
 * a "3 active markets" badge on the dashboard).
 */
export async function countCountries(
  filter: AdminCountryFilter,
): Promise<number> {
  return countAdminCountries(filter);
}

/**
 * Single-country read. Throws COUNTRY_NOT_FOUND (not returns null)
 * so the controller's error path is uniform across read and write
 * operations -- the "found" check is a business rule, not an HTTP
 * concern.
 */
export async function getCountryById(
  id: string,
): Promise<AdminCountryView> {
  const row = await findAdminCountryById(id);
  if (row === null) {
    throw new AdminCountryError(
      'COUNTRY_NOT_FOUND',
      `No country found with id '${id}'.`,
    );
  }
  return toAdminCountryView(row);
}

// -----------------------------------------------------------------------
// Enable-picker catalog
// -----------------------------------------------------------------------

/**
 * Build the enable-picker's catalog: every ISO country that is NOT
 * currently active, annotated with whether its currency is
 * supported.
 *
 * This is the DATA for the `/admin/countries/new` picker screen.
 * The picker renders each entry as a selectable row (or a disabled
 * row if `currencySupported === false`), and the operator's click
 * calls `enableCountry(code)` on the server.
 *
 * ---------------------------------------------------------------------
 * COMPOSITION -- TWO SOURCES, ONE LIST
 * ---------------------------------------------------------------------
 *
 *   The list merges two independent data sources:
 *
 *     1. `ISO_COUNTRIES` (from `@businessplus/shared-config`) --
 *        the canonical world list. 249 entries.
 *
 *     2. `listActiveCountryCodes()` (from the repository) -- the
 *        codes of countries currently marked ACTIVE in the DB.
 *
 *   An entry appears in the picker iff its code is NOT in the active
 *   set. This includes both:
 *
 *     - Countries in the DB but INACTIVE (candidates for activation)
 *     - Countries not yet in the DB at all (candidates for creation)
 *
 *   Both cases are the same to the operator: "this country can be
 *   turned on." The server-side `enableCountry` handles the
 *   distinction transparently.
 *
 * ---------------------------------------------------------------------
 * SORT -- ALPHABETICAL BY NAME
 * ---------------------------------------------------------------------
 *
 *   The picker sorts by `name`, ascending. Unlike the admin LIST
 *   page (which sorts active-first to prioritize the operator's
 *   live markets), the picker is a lookup tool -- the operator
 *   types "germ" and expects "Germany" to appear near the top of
 *   the filtered results.
 */
export async function listPickerCatalog(): Promise<
  readonly AdminCountryPickerEntry[]
> {
  const activeCodes = new Set(await listActiveCountryCodes());

  const entries: AdminCountryPickerEntry[] = [];

  for (const isoCountry of ISO_COUNTRIES) {
    if (activeCodes.has(isoCountry.code)) {
      continue;
    }
    entries.push({
      code: isoCountry.code,
      name: isoCountry.name,
      currency: isoCountry.currency,
      currencySupported: SUPPORTED_CURRENCIES.has(isoCountry.currency),
    });
  }

  entries.sort((a, b) => a.name.localeCompare(b.name, 'en'));

  return entries;
}

// -----------------------------------------------------------------------
// Write operations
// -----------------------------------------------------------------------

/**
 * Create a new country.
 *
 * GUARDS (in order):
 *   1. COUNTRY_CODE_CONFLICT -- a country already owns the code
 *   2. COUNTRY_SLUG_CONFLICT -- a country already owns the slug
 *
 * `skylinePublicId` is NOT settable on create -- see the shared-types
 * file header "THE `skylinePublicId` FIELD IS SET POST-CREATE, AND
 * MUTABLE". New countries land with the model's `default: null` and
 * the operator attaches the skyline via a subsequent PATCH once the
 * art is ready.
 *
 * On success, uses `Country.create(...)` (not `insertOne`) so the
 * schema's `default` and `required` validators fire.
 */
export async function createCountry(
  input: CreateCountryInput,
): Promise<AdminCountryView> {
  const normalizedCode = input.code.toUpperCase();
  const normalizedSlug = input.slug.toLowerCase();

  const codeOwner = await findCountryByCode(normalizedCode);
  if (codeOwner !== null) {
    throw new AdminCountryError(
      'COUNTRY_CODE_CONFLICT',
      `A country with code '${normalizedCode}' already exists.`,
    );
  }

  const slugOwner = await findCountryBySlug(normalizedSlug);
  if (slugOwner !== null) {
    throw new AdminCountryError(
      'COUNTRY_SLUG_CONFLICT',
      `A country with slug '${normalizedSlug}' already exists.`,
    );
  }

  const created = await Country.create({
    code: normalizedCode,
    name: input.name,
    currency: input.currency,
    slug: normalizedSlug,
    // isActive and skylinePublicId not set -- schema defaults apply
    // (`true` and `null` respectively).
  });

  return toAdminCountryViewFromDoc(created as unknown as {
    _id: unknown;
    code: string;
    name: string;
    currency: string;
    slug: string;
    skylinePublicId: string | null;
    isActive: boolean;
    createdAt: Date;
    updatedAt: Date;
  });
}

/**
 * Update a country.
 *
 * GUARDS (in order):
 *   1. COUNTRY_NOT_FOUND            -- id does not resolve
 *   2. COUNTRY_CODE_IMMUTABLE       -- body carries a DIFFERING code
 *   3. COUNTRY_CURRENCY_IMMUTABLE   -- body carries a DIFFERING
 *                                      currency
 *   4. COUNTRY_SLUG_CONFLICT        -- body carries a DIFFERING slug
 *                                      that another row already owns
 *
 * ---------------------------------------------------------------------
 * WHY THE CODE AND CURRENCY GUARDS FIRE ON "DIFFERING" ONLY
 * ---------------------------------------------------------------------
 *
 *   Both guards are no-ops when the submitted value equals the
 *   stored value. That allows a caller to send the current value as
 *   a "no-op rename-to-self" -- useful for clients that always send
 *   a full payload rather than a partial one.
 *
 *   A DIFFERING value is the error condition. The service sees the
 *   client's INTENT (which the wire shape preserves by keeping
 *   `code?` and `currency?` as optional on `UpdateCountryInput`) and
 *   rejects it with a specific message. If the schema silently
 *   stripped these fields instead, a client that mistakenly tried
 *   to rename would see a 200 with no visible change -- worse than
 *   a loud 400.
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
 *   `skylinePublicId` uses the `!== undefined` check (not a
 *   truthiness test) so that an explicit `null` is treated as
 *   "clear the value" rather than "skip". See the file header "THE
 *   SKYLINE FIELD IS FULLY MUTABLE, THREE-STATE" for the full
 *   contract.
 *
 * `runValidators: true` is set so the schema's field-level
 * validators (`slug` regex, `name` length, `skylinePublicId`
 * maxlength) fire on the updated values.
 */
export async function updateCountry(
  id: string,
  input: UpdateCountryInput,
): Promise<AdminCountryView> {
  const existing = await findAdminCountryById(id);
  if (existing === null) {
    throw new AdminCountryError(
      'COUNTRY_NOT_FOUND',
      `No country found with id '${id}'.`,
    );
  }

  // Guard 2: code immutability. A matching code is a no-op; a
  // DIFFERING code is a hard error.
  if (input.code !== undefined) {
    const normalizedCode = input.code.toUpperCase();
    if (normalizedCode !== existing.code) {
      throw new AdminCountryError(
        'COUNTRY_CODE_IMMUTABLE',
        `Country code cannot be changed after creation. ` +
          `Current code is '${existing.code}'; received '${normalizedCode}'.`,
      );
    }
  }

  // Guard 3: currency immutability. Same pattern as the code guard.
  // See "WHY `code` AND `currency` ARE BOTH IMMUTABLE" in the file
  // header for the reasoning -- the short version is that currency
  // is defined by the ISO reference, not by an operator, and
  // changing it retroactively would break every existing order,
  // quotation, and subscription tied to the market.
  if (input.currency !== undefined) {
    if (input.currency !== existing.currency) {
      throw new AdminCountryError(
        'COUNTRY_CURRENCY_IMMUTABLE',
        `Country currency cannot be changed after creation. ` +
          `Current currency is '${existing.currency}'; received '${input.currency}'.`,
      );
    }
  }

  // Build the $set payload field by field. Only fields present on
  // the body are written.
  const $set: Record<string, unknown> = {};

  if (input.name !== undefined) {
    $set.name = input.name;
  }

  if (input.isActive !== undefined) {
    $set.isActive = input.isActive;
  }

  // Three-state: absent (undefined) -> skip, null -> clear,
  // string -> set. The `!== undefined` check is what preserves
  // `null` as a first-class "clear" signal -- a truthiness check
  // would silently drop the null and leave the old value in place.
  if (input.skylinePublicId !== undefined) {
    $set.skylinePublicId = input.skylinePublicId;
  }

  if (input.slug !== undefined) {
    const normalizedSlug = input.slug.toLowerCase();

    if (normalizedSlug !== existing.slug) {
      // Guard 4: slug uniqueness. Only probe when the slug is
      // actually changing.
      const slugOwner = await findCountryBySlug(normalizedSlug);
      if (
        slugOwner !== null &&
        slugOwner._id.toString() !== id
      ) {
        throw new AdminCountryError(
          'COUNTRY_SLUG_CONFLICT',
          `A country with slug '${normalizedSlug}' already exists.`,
        );
      }
      $set.slug = normalizedSlug;
    }
    // slug === existing.slug: fall through, no write for this field.
  }

  // No-op short-circuit: if nothing actually changed, return the
  // current row without a write. This avoids a pointless
  // `updatedAt` bump on an empty PATCH and keeps the read path
  // idempotent.
  //
  // Note that setting `skylinePublicId: null` when the value was
  // already null DOES count as a change here (the key is in $set),
  // and the write proceeds. That is intentional: the operator's
  // intent was "clear the skyline", and a re-clear that bumps
  // `updatedAt` is a costless confirmation that the write landed.
  // Detecting the "was already null" case would require a
  // client-side comparison the caller may not have made; simpler
  // and honest to just let the write happen.
  if (Object.keys($set).length === 0) {
    return toAdminCountryView(existing);
  }

  const updated = await Country.findByIdAndUpdate(
    id,
    { $set },
    { returnDocument: 'after', runValidators: true },
  )
    .lean<AdminCountryRow | null>()
    .exec();

  if (updated === null) {
    throw new AdminCountryError(
      'COUNTRY_NOT_FOUND',
      `Country '${id}' disappeared between read and update.`,
    );
  }

  return toAdminCountryView(updated);
}

// -----------------------------------------------------------------------
// Enable action -- the server side of the enable-picker
// -----------------------------------------------------------------------

/**
 * Enable a country by its ISO alpha-2 code.
 *
 * This is the unified "turn this country on" action. It handles two
 * cases transparently:
 *
 *   CASE A -- country not in the DB:
 *     Creates the country from canonical ISO reference data
 *     (`name`, `currency`, `slug` from `ISO_COUNTRIES`) with
 *     `isActive: true`. `skylinePublicId` lands as the schema
 *     default (`null`) -- the operator attaches art via a
 *     subsequent PATCH once the skyline is uploaded.
 *
 *   CASE B -- country in the DB as inactive:
 *     Activates it (`isActive: true`). The `skylinePublicId` value
 *     is preserved byte-identical -- reactivating a market does NOT
 *     clear its skyline.
 *
 * GUARDS (in order):
 *   1. COUNTRY_NOT_IN_ISO_LIST     -- the code is not in the reference
 *   2. COUNTRY_CURRENCY_UNSUPPORTED -- currency not in the union
 *   3. COUNTRY_ALREADY_ACTIVE      -- target is already active
 *
 * On success, returns the enabled AdminCountryView (regardless of
 * which case was hit).
 *
 * ---------------------------------------------------------------------
 * ACCEPTED TOCTOU RACE (same class as admin-user's LAST_ADMIN)
 * ---------------------------------------------------------------------
 *
 *   The check `findCountryByCode(code)` and the subsequent write are
 *   two round-trips. Between them, another admin could enable the
 *   same country. The consequences are bounded:
 *
 *     - Case A + concurrent Case A:
 *         Mongo's `code_unique` index rejects the second insert with
 *         a duplicate-key error. Ugly, but not corrupt.
 *
 *     - Case B + concurrent Case B (same code):
 *         Idempotent no-op.
 *
 *   Accepted for v1 -- same posture as the user slice's last-admin
 *   guard.
 */
export async function enableCountry(
  code: string,
): Promise<AdminCountryView> {
  const normalizedCode = code.toUpperCase();

  // Guard 1: reference-data check.
  const isoCountry = ISO_COUNTRIES_BY_CODE.get(normalizedCode);
  if (isoCountry === undefined) {
    throw new AdminCountryError(
      'COUNTRY_NOT_IN_ISO_LIST',
      `Code '${normalizedCode}' is not in the ISO 3166-1 reference list.`,
    );
  }

  // Guard 2: currency support.
  if (!SUPPORTED_CURRENCIES.has(isoCountry.currency)) {
    throw new AdminCountryError(
      'COUNTRY_CURRENCY_UNSUPPORTED',
      `Country '${normalizedCode}' uses currency '${isoCountry.currency}', ` +
        `which the platform does not yet support.`,
    );
  }

  // Look up existing DB state. This is the branch point between
  // Case A (create) and Case B (activate).
  const existing = await findCountryByCode(normalizedCode);

  if (existing === null) {
    // Case A: not in DB -- create it active. skylinePublicId is
    // left unset so the schema default `null` applies.
    const created = await Country.create({
      code: isoCountry.code,
      name: isoCountry.name,
      currency: isoCountry.currency as AdminCountryView['currency'],
      slug: isoCountry.slug,
      isActive: true,
    });
    return toAdminCountryViewFromDoc(created as unknown as {
      _id: unknown;
      code: string;
      name: string;
      currency: string;
      slug: string;
      skylinePublicId: string | null;
      isActive: boolean;
      createdAt: Date;
      updatedAt: Date;
    });
  }

  // Guard 3: already-active check.
  if (existing.isActive) {
    throw new AdminCountryError(
      'COUNTRY_ALREADY_ACTIVE',
      `Country '${normalizedCode}' is already active.`,
    );
  }

  // Case B: in DB as inactive -- activate it. The $set only touches
  // `isActive`; `skylinePublicId` is preserved byte-identical so
  // reactivating a market does not lose its uploaded art.
  const updated = await Country.findByIdAndUpdate(
    existing._id,
    { $set: { isActive: true } },
    { returnDocument: 'after', runValidators: true },
  )
    .lean<AdminCountryRow | null>()
    .exec();

  if (updated === null) {
    throw new AdminCountryError(
      'COUNTRY_NOT_FOUND',
      `Country '${normalizedCode}' disappeared between read and update.`,
    );
  }

  return toAdminCountryView(updated);
}