/**
 * @businessplus/api -- admin-country.service
 *
 * Business logic for the /admin/countries slice. Sits between the
 * controller (HTTP parsing) and the repository (data access). Owns
 * the guards, the state transitions, and the wire-shape mapping.
 *
 * ---------------------------------------------------------------------
 * WHAT LIVES HERE
 * ---------------------------------------------------------------------
 *
 *   Four read functions:
 *
 *     listCountries(filter, page, pageSize)
 *       -- delegates to the repository, maps each row to the
 *          AdminCountryView wire shape, returns the paginated
 *          envelope the controller sends.
 *
 *     countCountries(filter)
 *       -- standalone count for future badge-style consumers
 *          (e.g. a "3 active countries" chip on the admin dashboard).
 *
 *     getCountryById(id)
 *       -- single-country read, mapped to AdminCountryView. Throws
 *          COUNTRY_NOT_FOUND if the repository returns null.
 *
 *     listCountryCodes()
 *       -- codes-only read used by the admin enable-picker. Returns
 *          every `code` currently in the collection. See the file
 *          bottom for the full JSDoc.
 *
 *   Two write functions:
 *
 *     createCountry(input)
 *       -- uniqueness probes on code and slug, then insert. Returns
 *          the created view.
 *
 *     updateCountry(id, input)
 *       -- reads the current row, applies the code-immutability
 *          guard and the slug-uniqueness probe, then writes the
 *          provided fields. Returns the updated view.
 *
 *   NO DELETE. See the shared-types file header "NO DELETE ENDPOINT"
 *   for why. Deactivating via `updateCountry(id, { isActive: false })`
 *   is the terminal operation.
 *
 * ---------------------------------------------------------------------
 * THE FOUR GUARDS (in order of evaluation)
 * ---------------------------------------------------------------------
 *
 *   CREATE path:
 *
 *     1. COUNTRY_CODE_CONFLICT  (409)
 *        A country already owns this ISO code. The unique index on
 *        `code` would reject the insert anyway, but probing first
 *        produces a specific error message instead of a raw
 *        Mongo duplicate-key error.
 *
 *     2. COUNTRY_SLUG_CONFLICT  (409)
 *        A country already owns this slug. Same reasoning as code.
 *
 *   UPDATE path:
 *
 *     1. COUNTRY_NOT_FOUND      (404)
 *        The id does not resolve, OR the id string is malformed.
 *        Both are 404 -- see the repository's note on why the two
 *        cases are intentionally indistinguishable to the client.
 *
 *     2. COUNTRY_CODE_IMMUTABLE (400)
 *        The body carries a `code` that DIFFERS from the current
 *        value. Sending a `code` equal to the current value is a
 *        no-op and passes. See "THE `code` FIELD IS IMMUTABLE AFTER
 *        CREATE" in the shared-types header for why.
 *
 *     3. COUNTRY_SLUG_CONFLICT  (409)
 *        The body carries a `slug` that DIFFERS from the current
 *        value AND is already owned by a DIFFERENT row. Renaming a
 *        country's slug to its own current slug is not a conflict.
 *
 *   The order matters: on UPDATE, we read the current row FIRST
 *   (guard 1), then check whether the code change is illegal
 *   (guard 2), then check slug ownership (guard 3). Checking slug
 *   before code would produce a slightly confusing error message
 *   when BOTH are bad -- the operator would fix the slug, re-submit,
 *   and THEN learn about the code. Code first, because it is the
 *   primary identifier and the more fundamental problem.
 *
 * ---------------------------------------------------------------------
 * THE ERROR CLASS
 * ---------------------------------------------------------------------
 *
 *   `AdminCountryError extends Error` carrying a machine-readable
 *   `code` union. The controller inspects `code` (not the message)
 *   to choose the HTTP status. Same shape as `AdminProviderError`
 *   and the (unseen but referenced) `AdminUserError`.
 *
 *   Codes are declared as a string-literal union -- the codebase's
 *   rule. A future consumer can switch exhaustively on the union
 *   without an `as const` dance.
 *
 *   TRACKED DEPENDENCY: the `errorHandler` middleware must map these
 *   codes to HTTP statuses. If it does not know a code, its default
 *   behavior applies (either 400 or 500 depending on the
 *   implementation). The four codes this slice introduces are:
 *
 *     COUNTRY_NOT_FOUND        -> 404
 *     COUNTRY_CODE_IMMUTABLE   -> 400
 *     COUNTRY_CODE_CONFLICT    -> 409
 *     COUNTRY_SLUG_CONFLICT    -> 409
 *
 *   If `errorHandler` needs extending, that happens in the routes
 *   file where the middleware chain is visible, not here.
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
 *   The mapper is a straight field copy -- no name normalization, no
 *   null coercion. Every field the Country model declares is
 *   non-nullable, so there is nothing to coerce.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - NO schema validation. The routes layer's Zod schemas
 *     (`createCountryBodySchema`, `updateCountryBodySchema`) enforce
 *     the shape, format, and length contracts BEFORE the controller
 *     invokes this service. A malformed body never reaches this
 *     file. The service assumes well-typed input and does not
 *     defensively re-validate.
 *
 *   - NO URL parsing. The controller reads `req.params.id` via a
 *     validated param schema and passes the string to this file.
 *     The service does not know about HTTP.
 *
 *   - NO notification or cache invalidation. Adding a country does
 *     not send an email; deactivating one does not purge the
 *     Web app's `next: { revalidate }` cache. Both are future
 *     slices -- the cache-tag (`'geo'`) is already declared in
 *     `apps/web/src/lib/geo.ts` awaiting a `revalidateTag('geo')`
 *     call from a Server Action.
 *
 *   - NO cascade to City documents on `isActive` change. See the
 *     shared-types header "COUNTRY vs CITY -- SOFT CASCADE ON
 *     isActive" for why the cascade is a READ-layer concern.
 */

import type {
  AdminCountryView,
  CreateCountryInput,
  UpdateCountryInput,
} from '@businessplus/shared-types';

import {
  countAdminCountries,
  findAdminCountryById,
  findCountryByCode,
  findCountryBySlug,
  listAdminCountries,
  listAllCountryCodes,
  type AdminCountryFilter,
  type AdminCountryRow,
} from './admin-country.repository';

import { Country } from '../../shared/models/Country.model';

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
  | 'COUNTRY_SLUG_CONFLICT';

/**
 * Service-layer error. Carries a machine-readable `code` alongside a
 * human-readable `message`. The controller inspects `code` (not the
 * message) to choose the HTTP status.
 *
 * Shape mirrors `AdminProviderError` -- a future refactor could
 * extract both (and the user-slice error) to a shared
 * `AdminServiceError` base, but three instances do not yet justify
 * the abstraction.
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
 * wire shape. Used only by `createCountry`, which uses `create()`
 * rather than `insertOne` so that schema defaults and validators
 * fire.
 *
 * The `as unknown as AdminCountryRow` cast is safe: the created
 * document's `_id`, `createdAt`, and `updatedAt` are populated by
 * Mongoose's `timestamps: true`, and all business fields are
 * guaranteed present by the schema's `required` constraints. The
 * cast is a TypeScript narrowing, not a runtime assertion.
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
 * a "3 active markets" badge on the dashboard) that want the count
 * without the rows.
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
 * schema's `default` and `required` validators fire. Returns the
 * created view.
 *
 * The `code` and `slug` arguments are normalized (uppercased /
 * lowercased respectively) before probing. The routes layer's Zod
 * schemas require the correct case, so this normalization is
 * defensive -- but it is the difference between `findCountryByCode('ae')`
 * correctly finding an existing 'AE' and incorrectly creating a
 * second doc with code 'AE' that Mongo's unique index then rejects
 * with an unhelpful duplicate-key error.
 *
 * `isActive` is NOT set here. The schema defaults it to `true`. A
 * country is created live; deactivating is a separate PATCH. Same
 * pattern as the Provider model's `status` field.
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

  // `toAdminCountryViewFromDoc` accepts the hydrated document directly;
  // Mongoose guarantees `_id`, `createdAt`, and `updatedAt` are
  // populated by `timestamps: true` and the model's `_id` default.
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
 * The `slug` guard is only evaluated when the body attempts a slug
 * CHANGE. Sending the current slug is a no-op and skips the probe --
 * same reasoning as the code guard, and the same reasoning for
 * having a `code?` field on `UpdateCountryInput` at all (the service
 * needs to SEE the client's intent to produce a specific error).
 *
 * Field-by-field application: only the fields present in the body
 * are written. An empty body `{}` produces a no-op that re-reads
 * the current row and returns it WITHOUT a write -- skipping the
 * write avoids a pointless `updatedAt` bump when nothing changed.
 *
 * The write uses `Country.findByIdAndUpdate(..., { new: true })` in
 * a single round-trip, unlike the provider service which re-reads
 * after a write. The provider service re-reads because its joins
 * (verifier name) need to reflect the new `verifiedByUserId`. The
 * Country model has no joins, so the return value of
 * `findByIdAndUpdate` is the authoritative post-write state.
 *
 * `runValidators: true` is set so the schema's field-level
 * validators (`slug` regex, `name` length, `currency` enum) fire on
 * the updated values. This is belt-and-braces with the routes
 * layer's Zod schema -- Zod catches malformed input from well-
 * behaved clients; `runValidators` catches anything that slips
 * through.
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
  // DIFFERING code is a hard error. See the file header.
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

  // Build the $set payload field by field. Only fields present on
  // the body are written.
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
      // Guard 3: slug uniqueness. Only probe when the slug is
      // actually changing -- a rename-to-self is a no-op that skips
      // the probe entirely.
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
  // idempotent. See the JSDoc above.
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

  // Defensive: the row existed a moment ago and we just wrote to it
  // by the same id. A null return here would mean the row was
  // deleted between the read and the write -- impossible today
  // (there is no delete endpoint) but cheap to check.
  if (updated === null) {
    throw new AdminCountryError(
      'COUNTRY_NOT_FOUND',
      `Country '${id}' disappeared between read and update.`,
    );
  }

  return toAdminCountryView(updated);
}

// -----------------------------------------------------------------------
// Codes-only read (used by the admin enable-picker)
// -----------------------------------------------------------------------

/**
 * Return every country `code` currently in the collection.
 *
 * Used by the admin enable-picker to filter the canonical ISO list
 * down to "countries not yet enabled". See the repository's
 * `listAllCountryCodes` for the full reasoning behind the codes-only
 * read (covering-index behavior, no pagination, no hydration).
 *
 * The service layer exists here purely for symmetry with every other
 * read on this surface: the repository is an implementation detail,
 * the service is the module the controller imports. A future
 * transformation (deduplication, sorting, filtering by a
 * permissions rule) would have an obvious home.
 *
 * Returns the codes in the order the repository provides them --
 * currently unsorted. The admin enable-picker sorts them client-side
 * by name, because the picker has the country names available from
 * the static `ISO_COUNTRIES` reference and can present them in the
 * order the operator expects (alphabetical by name). Sorting here
 * would require the service to know about the ISO reference, which
 * is out of its remit.
 */
export async function listCountryCodes(): Promise<readonly string[]> {
  return listAllCountryCodes();
}