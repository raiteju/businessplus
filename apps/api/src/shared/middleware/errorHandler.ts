/**
 * @businessplus/api — centralized error middleware
 *
 * The single place in the entire API where an error becomes an HTTP
 * response. Every route, service, and other middleware forwards errors
 * here via `next(err)` (usually automatically, through `asyncHandler`).
 *
 * Responsibilities:
 *   1. Guard against double-response when headers are already sent.
 *   2. Classify raw throws into ApiError (ApiError passthrough,
 *      body-parser detection, DOMAIN-ERROR mapping, generic unknown
 *      wrap).
 *   3. Log at the appropriate level (warn for 4xx, error for 5xx).
 *   4. Apply production masking for non-operational errors.
 *   5. Serialize to the ApiErrorResponse wire shape.
 *
 * Middleware ordering requirement:
 *   This handler MUST be registered LAST in app.ts — after all routes,
 *   and after notFound.ts. Express only enters 4-arg middleware on the
 *   error path, and the last error middleware wins.
 *
 *   requestContext.ts (pino-http) MUST be registered FIRST — before any
 *   route or body parser. This file logs through `req.log`, which
 *   requestContext attaches. If requestContext is not first, body-parser
 *   errors (which fire before route handlers) would have no logger.
 *
 * Contract with shared-types:
 *   The response body is exactly ApiErrorResponse:
 *     { success: false, data: null, message: string, errors?: string[] }
 *   No extra fields. No `code` on the wire (that's server-side only).
 *
 * ---------------------------------------------------------------------
 * MIGRATION IN PROGRESS -- CITIES AND COUNTRIES ARE DONE
 * ---------------------------------------------------------------------
 *
 *   The `DOMAIN_ERROR_STATUS` map below is being retired, one service
 *   at a time, in favor of each service's `Admin*Error` class
 *   extending `ApiError` directly. See "TRACKED FOLLOW-UP" at the
 *   bottom of this header for the full history.
 *
 *   COMPLETED SERVICES:
 *
 *     [x] admin-city.service.ts        -- commit 00e8dc3
 *     [x] admin-country.service.ts     -- this slice
 *
 *   Each completed service now extends `ApiError` and carries its
 *   own status via a local `Record<CodeUnion, number>` map (typed
 *   exhaustively -- adding a code without a status is a COMPILE
 *   error, not a runtime fallback). The codes that used to appear
 *   in the map below have been removed:
 *
 *     -- CITY (five codes, migrated 00e8dc3) --
 *       CITY_NOT_FOUND             (was 404)
 *       CITY_COUNTRY_IMMUTABLE     (was 400)
 *       CITY_SLUG_CONFLICT         (was 409)
 *       PARENT_COUNTRY_NOT_FOUND   (was 404)
 *       PARENT_COUNTRY_NOT_ACTIVE  (was 400)
 *
 *     -- COUNTRY (eight codes, migrated this slice) --
 *       COUNTRY_NOT_FOUND              (was 404)
 *       COUNTRY_CODE_IMMUTABLE         (was 400)
 *       COUNTRY_CURRENCY_IMMUTABLE     (was 400)
 *       COUNTRY_CODE_CONFLICT          (was 409)
 *       COUNTRY_SLUG_CONFLICT          (was 409)
 *       COUNTRY_NOT_IN_ISO_LIST        (was 400)
 *       COUNTRY_CURRENCY_UNSUPPORTED   (was 400)
 *       COUNTRY_ALREADY_ACTIVE         (was 400)
 *
 *   These codes still appear on the wire, at the same statuses, with
 *   the same messages. What changed is the PATH: instead of the
 *   service throwing a bare-Error domain class, this middleware
 *   mapping the code through the table, and re-wrapping as an
 *   ApiError -- the service now throws an ApiError (subclass)
 *   directly, and this middleware's FIRST branch
 *   (`err instanceof ApiError`) passes it through unchanged.
 *
 *   REMAINING: ten services still throw bare-Error domain classes
 *   whose codes appear in the map below. The migration pattern for
 *   each is identical to the city and country slices:
 *
 *     1. Add a local `Record<CodeUnion, number>` map in the service.
 *     2. Change `class Admin*Error extends Error` to
 *        `class Admin*Error extends ApiError`.
 *     3. Pass `{ statusCode, code, isOperational: true }` to `super`.
 *     4. Delete the service's codes from this file's map.
 *
 *   The throw sites do NOT change. The controller does NOT change.
 *   The wire behavior does NOT change.
 *
 * ---------------------------------------------------------------------
 * WHY DOMAIN ERRORS NEED A MAPPING TABLE HERE
 * ---------------------------------------------------------------------
 *
 *   The remaining admin services (`admin-category.service.ts`,
 *   `admin-service.service.ts`, `admin-service-area.service.ts`,
 *   `admin-user.service.ts`, `admin-provider.service.ts`,
 *   `admin-pricing.service.ts`, `admin-media.service.ts`,
 *   `admin-moderation.service.ts`, `admin-platform-config.service.ts`,
 *   `admin-homepage-config.service.ts`) throw DOMAIN ERRORS --
 *   custom classes that extend `Error` and carry a machine-readable
 *   `code` union alongside the human-readable `message`:
 *
 *     export class AdminCategoryError extends Error {
 *       public readonly code: AdminCategoryErrorCode;
 *       constructor(code, message) {
 *         super(message);
 *         this.name = 'AdminCategoryError';
 *         this.code = code;
 *       }
 *     }
 *
 *   These are deliberately NOT `ApiError` subclasses YET -- the
 *   migration in "MIGRATION IN PROGRESS" above is converting them
 *   one service at a time. Until a service is migrated, its domain
 *   errors fall through the `ApiError` branch and land in the
 *   domain-error branch below, which maps the code via
 *   `DOMAIN_ERROR_STATUS`.
 *
 *   Every controller in the admin console relies on this file to
 *   perform that mapping FOR THE UN-MIGRATED SERVICES. Without the
 *   domain-error branch, an `AdminCategoryError` (for example) falls
 *   through to `ApiError.fromUnknown(err)` -- a generic 500 with a
 *   masked message. The operator sees "An unexpected error occurred"
 *   instead of "A category with slug 'x' already exists."
 *
 *   This branch was added after a real bug: a `CITY_SLUG_CONFLICT`
 *   guard fired correctly in the service, but the browser received
 *   a generic 500 with no actionable detail. Every domain error
 *   from every admin service had been silently 500'ing since the
 *   slices shipped. Cities and countries have since been migrated
 *   OUT of this file (see the progress note above); the same bug
 *   class is still fixed here for the ten remaining services.
 *
 *   The map below is the SINGLE SOURCE OF TRUTH for domain error
 *   code -> HTTP status for every UN-MIGRATED service in this API.
 *   Codes from the handoff's wire contract tables for the ten
 *   un-migrated admin surfaces are included. When a service
 *   migrates, its codes move from this map to a local map in the
 *   service file.
 *
 * ---------------------------------------------------------------------
 * MEDIA CODES -- WHY THEY ARE HERE (EVEN THOUGH media.ts ALSO HAS THEM)
 * ---------------------------------------------------------------------
 *
 *   The user-scoped media slice (`media.service.ts`) throws
 *   `INVALID_PAGE` and `INVALID_PAGE_SIZE` via `ApiError` -- those
 *   instances carry `statusCode: 422` directly and never reach the
 *   domain-error branch (see `normalizeToApiError` order: ApiError
 *   passthrough runs first).
 *
 *   The admin media slice (`admin-media.service.ts`) throws the SAME
 *   two code STRINGS via `AdminMediaError` -- a domain error with no
 *   `statusCode` field. Without the entries below, those throws
 *   would fall through to the "unmapped domain error" fallback: 500
 *   with a loud warn. (media.service.ts is not yet migrated; when
 *   it is, this paragraph becomes historical and the entries move
 *   into the service's local map.)
 *
 *   MEDIA_NOT_FOUND is admin-only today. The user-scoped delete
 *   throws `ApiError.notFound('Media asset not found', { code:
 *   'MEDIA_NOT_FOUND' })` -- an `ApiError` instance, which also
 *   bypasses this map. The admin delete throws `AdminMediaError`
 *   with the same code, so it needs the mapping entry.
 *
 * ---------------------------------------------------------------------
 * MODERATION CODES -- WHY THEY ARE ALL NEW
 * ---------------------------------------------------------------------
 *
 *   Unlike media, moderation has NO user-scoped sibling sharing
 *   codes. `AdminModerationError` is the only error class in the
 *   moderation surface, and every code it can emit is emitted ONLY
 *   through that class. Every entry in the "Admin: Moderation"
 *   group below is a fresh code introduced by this slice.
 *
 *   EXCEPT `INVALID_PAGE` / `INVALID_PAGE_SIZE`. Those two are
 *   REUSED from the media group -- the code STRINGS are identical
 *   because the semantics are identical (a valid page number is a
 *   platform rule, not a per-module preference). Adding them a
 *   second time under the moderation group would be a duplicate
 *   key in the object literal -- a compile error, which is the
 *   correct outcome for an attempted duplication. Same reasoning
 *   as `admin-media.service.ts` "PAGINATION -- REUSING THE
 *   USER-SCOPED CODES".
 *
 * ---------------------------------------------------------------------
 * CATEGORY, SERVICE, AND SERVICE-AREA CODES
 * ---------------------------------------------------------------------
 *
 *   These three slices form the catalog-taxonomy sequence and their
 *   codes are grouped together at the top of the map. All are
 *   admin taxonomy surfaces: all small, all using `isActive` as the
 *   soft-hide toggle.
 *
 *   CATEGORY forbids hard-delete when a dependent collection still
 *   references it (`CATEGORY_IN_USE`).
 *
 *   SERVICE allows hard-delete (with a cascade of its subordinate
 *   ServiceArea rows), because nothing structural references a
 *   service -- CartItem and QuoteRequestItem hold SNAPSHOTS that
 *   survive the deletion by design.
 *
 *   SERVICE-AREA (the per-city availability toggle) REUSES
 *   `SERVICE_NOT_FOUND` from the service slice -- same code string,
 *   same HTTP status (404), same semantic ("the service you named
 *   does not exist"). This is the Lesson #435 discipline: reuse
 *   code STRINGS across services even when the error CLASS differs.
 *   The service-area slice adds exactly ONE fresh code,
 *   `SERVICE_AREA_NOT_FOUND`, for the case where the parent service
 *   exists but the specific area row does not (or belongs to a
 *   different service -- indistinguishable by design, matching the
 *   ownership-via-404 rule).
 *
 *   Reading the map top-to-bottom, the eye treats
 *   "Categories / Services" as one editorial cluster -- the
 *   taxonomy admin surface -- before it reaches the user-facing
 *   admin group below. (Countries and Cities used to sit at the top
 *   of the map; both have been migrated out.)
 *
 * ---------------------------------------------------------------------
 * THE SINGLETON CODES -- WHY BOTH ARE 500, NOT 404
 * ---------------------------------------------------------------------
 *
 *   Two admin slices expose a SINGLETON resource:
 *
 *     admin-platform-config.service.ts   -> PLATFORM_CONFIG_NOT_FOUND
 *     admin-homepage-config.service.ts   -> HOMEPAGE_CONFIG_NOT_FOUND
 *
 *   Both codes map to 500, and the reasoning is IDENTICAL:
 *
 *     The singleton is created by its seed script
 *     (`seed-config.ts`, `seed-homepage-config.ts`) and never removed
 *     by any runtime path. Its absence is therefore not "the caller
 *     asked for something that isn't there" -- it is "the platform
 *     is in a state that should be impossible".
 *
 *     Surfacing that as a 404 would tell the operator "the config
 *     doesn't exist" -- technically true, but misleading. The
 *     correct message is "the platform is broken in a specific,
 *     actionable way". A 500 with the service's explicit message
 *     ("Run the homepage-config seed before using the admin
 *     console.") is the honest code.
 *
 *   WHY NOT SHARE ONE CODE STRING. The two singletons are DIFFERENT
 *   documents with DIFFERENT seed scripts and DIFFERENT recovery
 *   steps. A single `SINGLETON_NOT_FOUND` code would force the
 *   operator to read the message to know which seed to re-run.
 *   Two codes, two messages, two clear remediations. Same posture
 *   as every other distinct-resource code in this map.
 *
 * ---------------------------------------------------------------------
 * UNKNOWN-CODES FALLBACK -- 500 + A LOUD WARN
 * ---------------------------------------------------------------------
 *
 *   If a domain error arrives with a code NOT in the map (a service
 *   shipped a new guard and forgot to add its status here, for a
 *   still-un-migrated service), the handler falls back to 500 AND
 *   logs a warning that names the unmapped code:
 *
 *     "Unmapped domain error code 'FOO_BAR' -- falling back to 500.
 *      Add it to DOMAIN_ERROR_STATUS in errorHandler.ts."
 *
 *   This is deliberate. Silently 500'ing is what caused the bug this
 *   branch fixes; the loud warn makes the next omission visible on
 *   the very first request that triggers it, instead of after a
 *   report from an operator.
 *
 *   NOTE: for MIGRATED services, this fallback no longer fires --
 *   their status is baked into the instance at throw time, and the
 *   `Record<CodeUnion, number>` in the service file makes an
 *   incomplete status map a compile error. The fallback remains
 *   relevant only for the un-migrated set.
 *
 * ---------------------------------------------------------------------
 * TRACKED FOLLOW-UP -- MIGRATE REMAINING DOMAIN ERRORS TO EXTEND ApiError
 * ---------------------------------------------------------------------
 *
 *   The cleaner long-term shape is for every `Admin*Error` class to
 *   extend `ApiError` directly -- each instance carrying its own
 *   `statusCode` at throw time, no central map needed.
 *
 *   PROGRESS:
 *
 *     [x] admin-city.service.ts              -- migrated (commit 00e8dc3)
 *     [x] admin-country.service.ts           -- migrated (this slice)
 *     [ ] admin-category.service.ts
 *     [ ] admin-service.service.ts
 *     [ ] admin-service-area.service.ts
 *     [ ] admin-user.service.ts
 *     [ ] admin-provider.service.ts
 *     [ ] admin-pricing.service.ts
 *     [ ] admin-media.service.ts
 *     [ ] admin-moderation.service.ts
 *     [ ] admin-platform-config.service.ts
 *     [ ] admin-homepage-config.service.ts
 *
 *   The migration trigger was "when the count of admin services
 *   grows past eight" (documented when the count was six). The
 *   count is TWELVE -- the trigger has been exceeded twice over.
 *   Migration is now IN PROGRESS, two services down. Each
 *   un-migrated service is its own small slice: it touches one
 *   service file plus a small edit to this file's map. Do not
 *   batch.
 *
 *   WHAT THE MIGRATION DOES NOT DO. It does not touch the service's
 *   throw sites (all keep the `new Admin*Error(code, message)`
 *   shape), the controller (which already `next(err)`s), the wire
 *   response, the status codes, or the messages. It changes ONLY
 *   the class hierarchy and the location of the code->status map.
 *
 *   WHY NOW: adding a code to a migrated service without a status
 *   is a compile error (the local `Record<CodeUnion, number>` won't
 *   accept an incomplete map), instead of a runtime "unmapped
 *   domain code" warn that only fires when a request happens to hit
 *   the new code path. For a surface with twelve services and
 *   dozens of codes, the compile-time guarantee is worth the loss
 *   of a single audit file.
 *
 *   It would also be worth revisiting when a service needs to emit a
 *   status that does not fit the semantic-code model (e.g. 429 with
 *   a `Retry-After` header -- an ApiError feature, not a code).
 *   `ApiError` already supports `tooManyRequests`; a service that
 *   needs it can construct one directly.
 */

import type { ErrorRequestHandler } from 'express';

import { ApiError } from '../core/ApiError';
import { isProduction } from '../../config/env';

import type { ApiErrorResponse } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Body-parser error detection
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Shape of errors thrown by express.json() / express.urlencoded().
 * They carry a `type` discriminator, an HTTP status, and a message.
 * The base `Error` shape is preserved so downstream wrappers can still
 * read `.stack` and `.message`.
 */
interface BodyParserErrorLike extends Error {
  readonly type: string;
  readonly status?: number;
  readonly statusCode?: number;
}

function isBodyParserError(err: unknown): err is BodyParserErrorLike {
  if (err === null || typeof err !== 'object') {
    return false;
  }
  const candidate = err as { type?: unknown };
  return typeof candidate.type === 'string' && candidate.type.startsWith('entity.');
}

function bodyParserToApiError(err: BodyParserErrorLike): ApiError {
  const metadata = Object.freeze({
    parserType: err.type,
    ...(err.status !== undefined ? { parserStatus: err.status } : {}),
  });

  if (err.type === 'entity.parse.failed') {
    return ApiError.badRequest('Invalid JSON in request body', { metadata });
  }
  if (err.type === 'entity.too.large') {
    return new ApiError('Request body too large', {
      statusCode: 413,
      code: 'REQUEST_BODY_TOO_LARGE',
      metadata,
    });
  }
  if (err.type === 'entity.verify.failed') {
    return ApiError.badRequest('Request body failed verification', { metadata });
  }
  return ApiError.badRequest('Malformed request body', { metadata });
}

// ─────────────────────────────────────────────────────────────────────────────
// Domain-error detection + code -> status mapping
//
// This branch serves ONLY the un-migrated services. Migrated services
// (see "MIGRATION IN PROGRESS" in the file header) throw ApiError
// subclasses, which the passthrough branch above handles first.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The mapping from a service-layer error code to the HTTP status the
 * client receives, for every UN-MIGRATED admin service.
 *
 * When a service migrates to `Admin*Error extends ApiError`, its
 * codes are removed from this map and moved into a local
 * `Record<CodeUnion, number>` in the service file. See "MIGRATION
 * IN PROGRESS" in the file header for the pattern.
 *
 * Ordering within the map is grouped by feature so a reader can
 * confirm coverage by scanning a section. The map is `Record<string,
 * number>` rather than a union-typed key set because the code unions
 * live in each service's source file, and this middleware cannot
 * import them without creating a circular dependency (services
 * import ApiError; ApiError's middleware would import services).
 * Adding a code to the wrong service without adding it here is
 * caught by the fallback warning.
 */
const DOMAIN_ERROR_STATUS: Readonly<Record<string, number>> = {
  // ── Admin: Countries (admin-country.service.ts) ─────────────────
  //
  // MIGRATED -- see "MIGRATION IN PROGRESS" in the file header.
  // AdminCountryError now extends ApiError; its eight codes carry
  // their own status via COUNTRY_ERROR_STATUS in the service file.
  // The previous entries (COUNTRY_NOT_FOUND 404, COUNTRY_CODE_IMMUTABLE
  // 400, COUNTRY_CURRENCY_IMMUTABLE 400, COUNTRY_CODE_CONFLICT 409,
  // COUNTRY_SLUG_CONFLICT 409, COUNTRY_NOT_IN_ISO_LIST 400,
  // COUNTRY_CURRENCY_UNSUPPORTED 400, COUNTRY_ALREADY_ACTIVE 400)
  // have been removed.

  // ── Admin: Cities (admin-city.service.ts) ───────────────────────
  //
  // MIGRATED -- see "MIGRATION IN PROGRESS" in the file header.
  // AdminCityError now extends ApiError; its five codes carry their
  // own status via CITY_ERROR_STATUS in the service file. The
  // previous entries (CITY_NOT_FOUND 404, CITY_COUNTRY_IMMUTABLE
  // 400, CITY_SLUG_CONFLICT 409, PARENT_COUNTRY_NOT_FOUND 404,
  // PARENT_COUNTRY_NOT_ACTIVE 400) have been removed.

  // ── Admin: Categories (admin-category.service.ts) ───────────────
  //
  // See "CATEGORY, SERVICE, AND SERVICE-AREA CODES" in the file
  // header. All three are fresh; nothing is reused.
  //
  // `CATEGORY_IN_USE` is 409 (Conflict), not 400. The request is
  // well-formed and semantically valid -- the category exists and
  // the caller has permission to delete it. What blocks the
  // operation is the CURRENT STATE of the `services` collection,
  // which the caller did not and could not control from the delete
  // request alone. Conflict is the honest code for "your request
  // is fine; the world is in the way".
  CATEGORY_NOT_FOUND: 404,
  CATEGORY_SLUG_CONFLICT: 409,
  CATEGORY_IN_USE: 409,

  // ── Admin: Services (admin-service.service.ts) ──────────────────
  //
  // See "CATEGORY, SERVICE, AND SERVICE-AREA CODES" in the file
  // header. All four are fresh in the service slice; the
  // service-area slice below reuses `SERVICE_NOT_FOUND`.
  //
  // `SERVICE_CATEGORY_INACTIVE` is CREATE-ONLY. A service cannot be
  // created under an inactive category (it would be invisible to
  // the public catalog regardless of its own `isActive` flag). But
  // an UPDATE is allowed to leave a service under a category that
  // LATER became inactive -- the operator needs to be able to fix
  // typos, adjust descriptions, or deactivate the service without
  // first reactivating the category. Blocking UPDATE here would
  // trap the operator. Same posture as `PARENT_COUNTRY_NOT_ACTIVE`
  // on the city slice.
  //
  // There is NO `SERVICE_IN_USE` counterpart to `CATEGORY_IN_USE`.
  // A Service has no structural dependents -- CartItem and
  // QuoteRequestItem hold SNAPSHOTS that survive the deletion by
  // design. Hard-delete is therefore allowed (with a cascade of the
  // service's own subordinate ServiceArea rows).
  SERVICE_NOT_FOUND: 404,
  SERVICE_SLUG_CONFLICT: 409,
  SERVICE_CATEGORY_NOT_FOUND: 404,
  SERVICE_CATEGORY_INACTIVE: 400,

  // ── Admin: Service Areas (admin-service-area.service.ts) ────────
  //
  // See "CATEGORY, SERVICE, AND SERVICE-AREA CODES" in the file
  // header for the reuse rationale.
  //
  // ONLY ONE FRESH CODE. `SERVICE_NOT_FOUND` (mapped above, in the
  // Services group) is reused by `AdminServiceAreaError` when the
  // parent service is missing -- same code string, same 404, same
  // semantic. The error CLASS differs (AdminServiceAreaError vs
  // AdminServiceError); the map keys on the STRING, so one entry
  // covers both (Lesson #435).
  //
  // `SERVICE_AREA_NOT_FOUND` covers three indistinguishable cases:
  // no such area id, the area belongs to a different service, or
  // the area id is malformed. All three are 404 by design -- the
  // ownership-via-404 discipline every scoped admin resource
  // follows.
  SERVICE_AREA_NOT_FOUND: 404,

  // ── Admin: Users (admin-user.service.ts) ────────────────────────
  USER_NOT_FOUND: 404,
  USER_DELETED: 400,
  ALREADY_SUSPENDED: 400,
  NOT_SUSPENDED: 400,
  ROLE_UNCHANGED: 400,
  CANNOT_SUSPEND_SELF: 400,
  CANNOT_CHANGE_OWN_ROLE: 400,
  LAST_ADMIN: 400,

  // ── Admin: Providers (admin-provider.service.ts) ────────────────
  PROVIDER_NOT_FOUND: 404,
  CANNOT_ACT_ON_SELF: 400,
  ALREADY_VERIFIED: 400,
  ALREADY_REJECTED: 400,

  // ── Admin: Pricing (admin-pricing.service.ts) ───────────────────
  PRICING_COUNTRY_NOT_FOUND: 404,
  PRICING_CATALOG_NOT_FOUND: 404,
  PRICING_CATALOG_ALREADY_EXISTS: 409,
  PRICING_CATALOG_NOT_DRAFT: 400,
  PRICING_CATALOG_ALREADY_ACTIVE: 400,
  PRICING_CATALOG_NOT_ACTIVE: 400,
  PRICING_VALIDATION_ERROR: 400,

  // ── Admin: Media (admin-media.service.ts) ───────────────────────
  //
  // See "MEDIA CODES -- WHY THEY ARE HERE" in the file header.
  // `INVALID_PAGE` and `INVALID_PAGE_SIZE` reuse the code strings
  // the user-scoped `media.service.ts` throws via `ApiError` -- the
  // two paths agree on the wire, they just arrive via different
  // branches of `normalizeToApiError`.
  MEDIA_NOT_FOUND: 404,
  INVALID_PAGE: 422,
  INVALID_PAGE_SIZE: 422,

  // ── Admin: Moderation (admin-moderation.service.ts) ─────────────
  //
  // See "MODERATION CODES -- WHY THEY ARE ALL NEW" in the file
  // header. Every code here is introduced by the moderation slice
  // EXCEPT `INVALID_PAGE` / `INVALID_PAGE_SIZE`, which are reused
  // from the Media group above -- identical strings, identical
  // semantics. They are NOT repeated here (a duplicate key in this
  // object literal would be a compile error, which is the correct
  // outcome for an attempted duplication).
  MODERATION_LOG_NOT_FOUND: 404,
  MODERATION_ALREADY_REVIEWED: 409,
  MODERATION_INVALID_STATUS: 422,

  // ── Admin: Platform Config (admin-platform-config.service.ts) ───
  //
  // See "THE SINGLETON CODES -- WHY BOTH ARE 500, NOT 404" in the
  // file header for the reasoning shared by the two singleton codes.
  PLATFORM_CONFIG_NOT_FOUND: 500,
  PLATFORM_FLAG_OVERRIDE_NOT_PERMITTED: 400,
  PLATFORM_DEFAULT_CITY_NOT_FOUND: 400,
  PLATFORM_DEFAULT_CITY_INVALID: 400,

  // ── Admin: Homepage Config (admin-homepage-config.service.ts) ───
  //
  // See "THE SINGLETON CODES -- WHY BOTH ARE 500, NOT 404" in the
  // file header for the reasoning shared by the two singleton codes.
  //
  // The homepage-config slice has ONLY this one error code -- every
  // input-shape violation is caught by the controller's Zod schema
  // (422) before reaching the service, and every semantic violation
  // (empty required field, wrong step count) is caught by the
  // model's field validators (500 via the errorHandler's generic
  // ValidationError path). The service itself only ever throws when
  // the singleton is missing.
  HOMEPAGE_CONFIG_NOT_FOUND: 500,
};

/**
 * Narrow type guard: does this error look like a domain error?
 *
 * The check is deliberately structural rather than `instanceof`. The
 * un-migrated services' error classes (`AdminCategoryError`,
 * `AdminServiceError`, etc.) do not share a base class today --
 * they extend `Error` directly. Importing each one here would
 * couple this middleware to every service. A class instance with a
 * string `code` property that is NOT an ApiError is the contract.
 *
 * NOTE: migrated services' error classes extend `ApiError`, which
 * ALSO has a string `code` property. Those instances are caught by
 * the earlier `err instanceof ApiError` branch and never reach this
 * guard. If a future service is migrated but somehow reaches here,
 * `domainErrorToApiError` would look up its code in the map, miss,
 * and fall back to 500 -- the correct defensive outcome.
 */
function isDomainError(
  err: unknown,
): err is { readonly code: string; readonly message: string } & Error {
  if (err === null || typeof err !== 'object') {
    return false;
  }
  const candidate = err as { code?: unknown; message?: unknown };
  return (
    typeof candidate.code === 'string' &&
    candidate.code.length > 0 &&
    typeof candidate.message === 'string'
  );
}

/**
 * Convert a domain error into an `ApiError`. The original error is
 * preserved as `cause` so `logError` below surfaces its stack rather
 * than this wrapper's.
 *
 * An unmapped code produces a 500 with a warn log naming the code --
 * see "UNKNOWN-CODES FALLBACK" in the file header.
 */
function domainErrorToApiError(
  err: { readonly code: string; readonly message: string } & Error,
  req: { log: { warn: Function } },
): ApiError {
  const mappedStatus = DOMAIN_ERROR_STATUS[err.code];

  if (mappedStatus === undefined) {
    req.log.warn(
      { code: err.code, name: err.name },
      `Unmapped domain error code '${err.code}' -- falling back to 500. ` +
        `Add it to DOMAIN_ERROR_STATUS in errorHandler.ts, or migrate ` +
        `the emitting service to extend ApiError.`,
    );
    return new ApiError(err.message, {
      statusCode: 500,
      code: err.code,
      cause: err,
      // A domain error is always raised deliberately -- it is
      // operational by definition. The 500 here is a CODE MAPPING
      // failure, not a bug in the request path. Production masking
      // would strip the message, which is exactly what the fallback
      // warning above exists to avoid -- so we mark it operational
      // and let the message through.
      isOperational: true,
    });
  }

  return new ApiError(err.message, {
    statusCode: mappedStatus,
    code: err.code,
    cause: err,
    // Domain errors are business-rule violations. They are always
    // operational and their messages are safe to ship to clients.
    // Same posture as `ApiError.badRequest` and friends.
    isOperational: true,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Classification
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Convert any thrown value into an ApiError. This is the ONLY place
 * in the API where `unknown` throws are classified.
 *
 * Order matters:
 *   1. `ApiError` passthrough -- already transport-shaped. Migrated
 *      services (admin-city, admin-country) hit this branch.
 *   2. Body-parser detection -- needs its own status/message shaping.
 *   3. Domain-error mapping -- un-migrated services with a `code`
 *      property but no `statusCode`.
 *   4. Generic unknown -- everything else, wrapped as a 500.
 */
function normalizeToApiError(
  err: unknown,
  req: { log: { warn: Function } },
): ApiError {
  if (err instanceof ApiError) {
    return err;
  }
  if (isBodyParserError(err)) {
    return bodyParserToApiError(err);
  }
  if (isDomainError(err)) {
    return domainErrorToApiError(err, req);
  }
  return ApiError.fromUnknown(err);
}

// ─────────────────────────────────────────────────────────────────────────────
// Logging
// ─────────────────────────────────────────────────────────────────────────────

function logError(
  req: { log: { warn: Function; error: Function } },
  apiError: ApiError,
): void {
  // Prefer the original throw (`.cause`) for stack traces — it holds the
  // real call site. Fall back to the ApiError itself when there is no cause.
  const originalError: Error =
    apiError.cause instanceof Error ? apiError.cause : apiError;

  const logData: Record<string, unknown> = {
    err: originalError,
    statusCode: apiError.statusCode,
    code: apiError.code,
    isOperational: apiError.isOperational,
  };

  if (Object.keys(apiError.metadata).length > 0) {
    logData.metadata = apiError.metadata;
  }

  // 4xx → warn (expected client failures, don't pollute error dashboards)
  // 5xx → error (unexpected or upstream failures, needs attention)
  if (apiError.statusCode >= 500) {
    req.log.error(logData, apiError.message);
  } else {
    req.log.warn(logData, apiError.message);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Response serialization with production masking
// ─────────────────────────────────────────────────────────────────────────────

function buildClientResponse(apiError: ApiError): ApiErrorResponse {
  // Non-operational errors carry internal detail (stack context, upstream
  // messages, DB errors). In production, replace the message with a generic
  // one and drop the errors[] array entirely. The full detail is available
  // in the server logs via the log line above.
  //
  // Domain-error conversions (see domainErrorToApiError) and the
  // migrated services' error classes explicitly set `isOperational:
  // true`, so their messages reach the client unmasked — which is
  // exactly the point of the mapping branch and the migration.
  if (isProduction && !apiError.isOperational) {
    return {
      success: false,
      data: null,
      message: 'Internal server error',
    };
  }
  return apiError.toResponse();
}

// ─────────────────────────────────────────────────────────────────────────────
// The middleware
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Express error middleware. Four parameters are required — Express
 * detects error handlers by arity. TypeScript enforces the arity via
 * ErrorRequestHandler.
 *
 * `err` is typed `unknown` (not `any`) so classification is forced
 * through the narrow helpers above. This is assignable to Express's
 * `any` because `unknown` is a supertype of `any` in parameter position.
 */
export const errorHandler: ErrorRequestHandler = (
  err: unknown,
  req,
  res,
  next,
): void => {
  // Headers already sent → response is partially written. We cannot send
  // a fresh JSON body without triggering ERR_HTTP_HEADERS_SENT. Delegate
  // to Express's default handler, which will close the connection.
  if (res.headersSent) {
    next(err);
    return;
  }

  const apiError = normalizeToApiError(err, req);

  logError(req, apiError);

  const body = buildClientResponse(apiError);
  res.status(apiError.statusCode).json(body);
};