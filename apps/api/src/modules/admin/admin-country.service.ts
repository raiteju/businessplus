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
 *   Six read functions:
 *
 *     listCountries(filter, page, pageSize)
 *     countCountries(filter)
 *     getCountryById(id)
 *     listCountryCodes()          -- DEPRECATED, kept for compatibility
 *     listPickerCatalog()         -- the enable-picker's data source
 *     (see also the two internal composition helpers below)
 *
 *   Three write functions:
 *
 *     createCountry(input)
 *     updateCountry(id, input)
 *     enableCountry(code)         -- the unified "turn this on" action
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
 *   branching on the result. The two cases share one endpoint, one
 *   Server Action, one button.
 *
 *   WHY NOT TWO ENDPOINTS (POST /create and PATCH /activate)? Because
 *   the operator's mental model is one operation: "turn this country
 *   on." Making them choose between two API calls based on a DB
 *   detail they cannot see is the wrong split. The distinction is
 *   an implementation detail of the server.
 *
 * ---------------------------------------------------------------------
 * THE FIVE GUARDS (in order of evaluation)
 * ---------------------------------------------------------------------
 *
 *   CREATE path:
 *
 *     1. COUNTRY_CODE_CONFLICT  (409)
 *     2. COUNTRY_SLUG_CONFLICT  (409)
 *
 *   UPDATE path:
 *
 *     1. COUNTRY_NOT_FOUND      (404)
 *     2. COUNTRY_CODE_IMMUTABLE (400)
 *     3. COUNTRY_SLUG_CONFLICT  (409)
 *
 *   ENABLE path:
 *
 *     1. COUNTRY_NOT_IN_ISO_LIST    (400)
 *        The submitted code is not in `ISO_COUNTRIES`. Defensive --
 *        the picker only shows codes from that list, so a code
 *        arriving here that is NOT in the list indicates a bug
 *        (a hand-crafted request, a stale client, etc).
 *
 *     2. COUNTRY_CURRENCY_UNSUPPORTED (400)
 *        The country's currency is not in the `CurrencyCode` union.
 *        The picker renders these entries DISABLED, but the server
 *        re-validates because clients cannot be trusted to honor
 *        UI state. This is what prevents an operator from enabling
 *        a market the platform cannot actually price.
 *
 *     3. COUNTRY_ALREADY_ACTIVE     (400)
 *        The country is already active in the DB. The picker does
 *        not show active countries, so this is a defensive check --
 *        same class as the provider slice's `ALREADY_VERIFIED`.
 *
 *   The order matters. `COUNTRY_NOT_IN_ISO_LIST` fires before the
 *   currency check because without an ISO entry we have no currency
 *   to check. `COUNTRY_CURRENCY_UNSUPPORTED` fires before the DB
 *   lookup because it is a hard invariant -- an unsupported-currency
 *   country must NEVER be enabled, even if it somehow ended up in
 *   the DB.
 *
 * ---------------------------------------------------------------------
 * THE ERROR CLASS
 * ---------------------------------------------------------------------
 *
 *   `AdminCountryError extends Error` carrying a machine-readable
 *   `code` union. The controller inspects `code` (not the message)
 *   to choose the HTTP status.
 *
 *   Codes this slice introduces:
 *
 *     COUNTRY_NOT_FOUND              -> 404
 *     COUNTRY_CODE_IMMUTABLE         -> 400
 *     COUNTRY_CODE_CONFLICT          -> 409
 *     COUNTRY_SLUG_CONFLICT          -> 409
 *     COUNTRY_NOT_IN_ISO_LIST        -> 400   (enable only)
 *     COUNTRY_CURRENCY_UNSUPPORTED   -> 400   (enable only)
 *     COUNTRY_ALREADY_ACTIVE         -> 400   (enable only)
 *
 *   TRACKED DEPENDENCY: `errorHandler` must map these codes to HTTP
 *   statuses. If it does not know a code, its default behavior
 *   applies. The mapping above is the intent.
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
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - NO schema validation. The routes layer's Zod schemas enforce
 *     shape, format, and length contracts BEFORE the controller
 *     invokes this service. A malformed body never reaches this
 *     file. The service assumes well-typed input and does not
 *     defensively re-validate.
 *
 *   - NO URL parsing. The controller reads `req.params.id` and
 *     passes the string to this file. The service does not know
 *     about HTTP.
 *
 *   - NO notification or cache invalidation. Adding or enabling a
 *     country does not send an email; the Web Server Actions
 *     handle the `revalidateTag('geo', 'default')` call.
 *
 *   - NO cascade to City documents on `isActive` change. The
 *     cascade is a READ-layer concern -- see the shared-types
 *     header "COUNTRY vs CITY -- SOFT CASCADE ON isActive".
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
 * The complete set of error codes this service can emit. Mapped to
 * HTTP status codes by the controller's `errorHandler`. See "THE
 * ERROR CLASS" in the file header for the mapping and the tracked
 * dependency on `errorHandler`.
 */
export type AdminCountryErrorCode =
  | 'COUNTRY_NOT_FOUND'
  | 'COUNTRY_CODE_IMMUTABLE'
  | 'COUNTRY_CODE_CONFLICT'
  | 'COUNTRY_SLUG_CONFLICT'
  | 'COUNTRY_NOT_IN_ISO_LIST'
  | 'COUNTRY_CURRENCY_UNSUPPORTED'
  | 'COUNTRY_ALREADY_ACTIVE';

/**
 * Service-layer error. Carries a machine-readable `code` alongside a
 * human-readable `message`. The controller inspects `code` (not the
 * message) to choose the HTTP status.
 */
export class AdminCountryError extends Error {
  public readonly code: AdminCountryErrorCode;

  constructor(code: AdminCountryErrorCode, message: string) {
    super(message);
    this.name = 'AdminCountryError';
    this.code = code;
  }
}

// -----------------------------------------------------------------------
// Wire-shape mapper
// -----------------------------------------------------------------------

/**
 * Map a repository row to the AdminCountryView wire shape.
 *
 * A straight field copy with two type conversions (`ObjectId` and
 * `Date` to their string forms). No null coercion is needed -- every
 * field the Country model declares is required and non-nullable.
 */
function toAdminCountryView(row: AdminCountryRow): AdminCountryView {
  return {
    id: row._id.toString(),
    code: row.code,
    name: row.name,
    currency: row.currency as AdminCountryView['currency'],
    slug: row.slug,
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
 * `updatedAt` are populated by Mongoose's `timestamps: true`, and
 * all business fields are guaranteed present by the schema's
 * `required` constraints.
 */
function toAdminCountryViewFromDoc(doc: {
  _id: unknown;
  code: string;
  name: string;
  currency: string;
  slug: string;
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
 *   the filtered results. Active-first sorting would be confusing
 *   in a list that by definition contains no active entries.
 *
 *   The sort is done in-process (`.sort()` on the composed array)
 *   rather than via a Mongo collation because the source data is
 *   already in memory (`ISO_COUNTRIES` is a static array) -- a
 *   database round-trip to sort 246 rows would be slower and
 *   pointless.
 *
 *   Collation edge case: "Aland Islands" (from "Åland") and other
 *   diacritic names sort by their ASCII form, not their native
 *   character. That's acceptable -- the ISO list already stores
 *   ASCII-normalized names, so the sort matches the display.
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
 * On success, uses `Country.create(...)` (not `insertOne`) so the
 * schema's `default` and `required` validators fire.
 *
 * The `code` and `slug` arguments are normalized (uppercased /
 * lowercased respectively) before probing. The routes layer's Zod
 * schemas require the correct case, so this normalization is
 * defensive.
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
    // isActive not set -- schema default `true`
  });

  return toAdminCountryViewFromDoc(created as unknown as {
    _id: unknown;
    code: string;
    name: string;
    currency: string;
    slug: string;
    isActive: boolean;
    createdAt: Date;
    updatedAt: Date;
  });
}

/**
 * Update a country.
 *
 * GUARDS (in order):
 *   1. COUNTRY_NOT_FOUND      -- id does not resolve (or is malformed)
 *   2. COUNTRY_CODE_IMMUTABLE -- body carries a DIFFERING `code`
 *   3. COUNTRY_SLUG_CONFLICT  -- body carries a DIFFERING `slug` that
 *                                another row already owns
 *
 * An empty body `{}` produces a no-op that re-reads the current row
 * and returns it WITHOUT a write.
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

  const $set: Record<string, unknown> = {};

  if (input.name !== undefined) {
    $set.name = input.name;
  }

  if (input.currency !== undefined) {
    $set.currency = input.currency;
  }

  if (input.isActive !== undefined) {
    $set.isActive = input.isActive;
  }

  if (input.slug !== undefined) {
    const normalizedSlug = input.slug.toLowerCase();

    if (normalizedSlug !== existing.slug) {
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
  }

  if (Object.keys($set).length === 0) {
    return toAdminCountryView(existing);
  }

  const updated = await Country.findByIdAndUpdate(
    id,
    { $set },
    { new: true, runValidators: true },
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
 *     `isActive: true`.
 *
 *   CASE B -- country in the DB as inactive:
 *     Activates it (`isActive: true`).
 *
 * The picker does not distinguish the two cases; the operator just
 * clicks "Enable" on an entry.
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
 * WHY `code` IS NORMALIZED BUT NOT VALIDATED FOR SHAPE
 * ---------------------------------------------------------------------
 *
 *   The controller's Zod schema enforces the `^[A-Z]{2}$` shape
 *   before this function is called. The service uppercases the code
 *   defensively so a direct caller (a future internal job, a test)
 *   cannot bypass the reference lookup by sending lowercase.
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
 *         Both see "not in DB" and both call `Country.create(...)`.
 *         Mongo's `code_unique` index rejects the second insert with
 *         a duplicate-key error. That error propagates and produces
 *         a 500. Ugly, but not corrupt -- the DB ends in a valid
 *         state with exactly one row.
 *
 *     - Case A + concurrent Case B (different code): independent,
 *         no conflict.
 *
 *     - Case B + concurrent Case B (same code, both see inactive):
 *         Both call `updateOne({ isActive: true })`. The second is
 *         an idempotent no-op. The DB ends in the correct state.
 *
 *   The window is small (two round-trips) and the admin console is
 *   single-actor in practice. Accepted for v1 -- the same posture
 *   as the user slice's last-admin guard.
 *
 *   A future hardening (if the race becomes a real problem) is a
 *   `findOneAndUpdate(..., { upsert: true })` with a conditional
 *   `$setOnInsert` / `$set` split that handles both cases in a
 *   single round-trip. Not done today -- the current two-step
 *   shape is more readable and the failure mode is a loud 500, not
 *   silent corruption.
 */
export async function enableCountry(
  code: string,
): Promise<AdminCountryView> {
  const normalizedCode = code.toUpperCase();

  // Guard 1: reference-data check. A code not in the ISO list is a
  // client bug (the picker only shows codes from that list).
  const isoCountry = ISO_COUNTRIES_BY_CODE.get(normalizedCode);
  if (isoCountry === undefined) {
    throw new AdminCountryError(
      'COUNTRY_NOT_IN_ISO_LIST',
      `Code '${normalizedCode}' is not in the ISO 3166-1 reference list.`,
    );
  }

  // Guard 2: currency support. An unsupported-currency country must
  // never be enabled -- it cannot be priced by the platform.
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
    // Case A: not in DB -- create it active.
    //
    // The cast from `isoCountry.currency` (raw string) to
    // `CurrencyCode` is safe: we just verified the string is in the
    // supported set. TypeScript cannot infer that from a
    // Set<string>.has() check, so the cast is required.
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
      isActive: boolean;
      createdAt: Date;
      updatedAt: Date;
    });
  }

  // Guard 3: already-active check. The picker does not show active
  // countries, so this is defensive -- but a loud error is better
  // than a silent no-op for a state-transition endpoint.
  if (existing.isActive) {
    throw new AdminCountryError(
      'COUNTRY_ALREADY_ACTIVE',
      `Country '${normalizedCode}' is already active.`,
    );
  }

  // Case B: in DB as inactive -- activate it.
  const updated = await Country.findByIdAndUpdate(
    existing._id,
    { $set: { isActive: true } },
    { new: true, runValidators: true },
  )
    .lean<AdminCountryRow | null>()
    .exec();

  if (updated === null) {
    // Defensive: we just read this row a moment ago. A null return
    // here means it was deleted between read and update.
    throw new AdminCountryError(
      'COUNTRY_NOT_FOUND',
      `Country '${normalizedCode}' disappeared between read and update.`,
    );
  }

  return toAdminCountryView(updated);
}