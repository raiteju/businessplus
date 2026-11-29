/**
 * @businessplus/api -- admin-platform-config.service
 *
 * Business logic for the `/admin/platform-config` slice. Sits
 * between the controller (HTTP parsing) and the repository (data
 * access). Owns:
 *
 *   - The wire-shape mapper (Date -> ISO, `_id` -> `id`).
 *   - The MODE-TO-FLAGS DERIVATION (the core of the slice).
 *   - The `defaultCitySlug` validation + the `defaultCurrency`
 *     re-derivation.
 *   - The "when to stamp the mode-change audit fields" decision.
 *   - The empty-patch filter.
 *
 * ─────────────────────────────────────────────────────────────────
 * THE MODE-TO-FLAGS DERIVATION (the whole point of the slice)
 * ─────────────────────────────────────────────────────────────────
 *
 *   The three derived flags on the config --
 *
 *     isQuoteRequestFree
 *     subscriptionEnabled
 *     creditSystemEnabled
 *
 *   -- are NOT independent knobs. They are the PRESET of
 *   `platformMode`. `PLATFORM_MODE_PRESETS` in
 *   `@businessplus/shared-config` is the single source of truth for
 *   which combination each mode implies. Every read of the three
 *   flags from a downstream service SHOULD ideally consult the
 *   preset, but for historical reasons the flags are also denormalized
 *   onto the document (see `PlatformConfig.model.ts`). The
 *   denormalization is what makes this service's write path
 *   responsible for keeping them in sync.
 *
 *   THE RULE:
 *
 *     - If `platformMode` is in the patch AND `allowFlagOverride`
 *       is NOT true, the three flags are SET to the preset's values
 *       (overriding anything the caller sent for those three
 *       fields, which the Zod schema at the controller layer
 *       already rejects anyway).
 *
 *     - If `platformMode` is in the patch AND `allowFlagOverride`
 *       IS true, the caller's explicit flag values win. This is the
 *       advanced override path documented in the wire contract
 *       ("Should be used only during testing").
 *
 *     - If `platformMode` is NOT in the patch but any of the three
 *       flags IS, that is a contract violation --
 *       `allowFlagOverride` must be true to permit it. Otherwise
 *       the write would create an inconsistent state (mode says X,
 *       flags say Y) without any audit trail explaining how. The
 *       rejection code is `PLATFORM_FLAG_OVERRIDE_NOT_PERMITTED`.
 *
 *   The rejection is DELIBERATE, not defensive. The wire contract
 *   says `allowFlagOverride` gates flag manipulation; a service that
 *   silently accepted the flags anyway would defeat the gate.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHEN THE MODE METADATA IS STAMPED
 * ─────────────────────────────────────────────────────────────────
 *
 *   `lastModeChangeByUserId` and `lastModeChangedAt` are ONLY
 *   updated when `platformMode` actually CHANGES -- not on every
 *   patch that happens to include the same mode.
 *
 *   Consequence: a PATCH that sends `{ platformMode: 'launch' }`
 *   against a document already in 'launch' is a no-op for those two
 *   fields. The admin's `updatedAt` still bumps (Mongoose's
 *   `timestamps: true` always does), but the "last mode change"
 *   audit stays honest.
 *
 *   The actor id comes from the caller (the controller reads it from
 *   `requireAuth(req).userId`). It is passed here as a parameter, not
 *   read from a request object -- the service stays transport-agnostic.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY THE SERVICE VALIDATES defaultCitySlug
 * ─────────────────────────────────────────────────────────────────
 *
 *   `defaultCitySlug` is a soft foreign key -- the model stores a
 *   string, MongoDB enforces nothing. `seed-config.ts` asserts at
 *   seed time that the referenced city exists (see its header
 *   "DEPENDENCIES — RUN seed-geo FIRST"). An admin PATCH that
 *   changed the slug to a nonexistent city would silently break
 *   the invariant.
 *
 *   The service therefore:
 *
 *     1. Looks up the city by `{ slug, isActive: true }`. If no
 *        match, throw `PLATFORM_DEFAULT_CITY_NOT_FOUND` (400).
 *     2. Reads the city's country to DERIVE `defaultCurrency`. The
 *        wire contract does NOT expose `defaultCurrency` as an
 *        input -- it is computed. If the city's country is missing
 *        (corrupted FK), throw `PLATFORM_DEFAULT_CITY_INVALID`
 *        (400) -- a distinct code so the operator sees the real
 *        cause.
 *
 *   The two reads are cross-collection (`cities`, `countries`) and
 *   belong in the service, not the repository. Same posture as
 *   `admin-city.service.ts` validating the parent country before a
 *   create.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY defaultCurrency IS NOT AN INPUT
 * ─────────────────────────────────────────────────────────────────
 *
 *   `UpdatePlatformConfigInput` (the wire DTO) does NOT have a
 *   `defaultCurrency` field. The invariant documented by the seed
 *   ("must match the country of `defaultCitySlug`") would be
 *   impossible to uphold if an admin could set the currency
 *   independently.
 *
 *   This file's input type therefore also omits it. If a direct
 *   caller bypasses Zod and sends one, the field is dropped by the
 *   controller's `validateBody` (Zod strip behavior) before reaching
 *   here. No explicit rejection is needed -- the type system plus
 *   Zod enforce the omission.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY THE EMPTY-PATCH FILTER EXISTS
 * ─────────────────────────────────────────────────────────────────
 *
 *   A PATCH with an empty body `{}` is legal per the wire contract
 *   ("Every field is optional"). But an empty `$set` write would
 *   still bump `updatedAt` (Mongoose's `timestamps: true` fires on
 *   every `findByIdAndUpdate`, even a no-op one). That would:
 *
 *     - Make the audit trail misleading: an admin who sent `{}`
 *       looks like they changed something.
 *     - Serve no purpose: the response is identical to the read.
 *
 *   So the service detects an empty patch AFTER the derivation step
 *   (the derivation may have added the three flags even though the
 *   caller sent only `platformMode`) and skips the write, returning
 *   the unchanged row. The response envelope is identical to what
 *   the caller would see after a real no-op write.
 *
 * ─────────────────────────────────────────────────────────────────
 * THE ERROR CLASS -- NOW AN ApiError SUBCLASS
 * ─────────────────────────────────────────────────────────────────
 *
 *   This file is the ELEVENTH migrated service in the errorHandler
 *   migration tracked in `errorHandler.ts` "TRACKED FOLLOW-UP".
 *   The previous slices were admin-city, admin-country,
 *   admin-category, admin-service, admin-service-area,
 *   admin-user (already using ApiError factories),
 *   admin-provider, admin-pricing, admin-media, and
 *   admin-moderation.
 *
 *   BEFORE: `AdminPlatformConfigError extends Error`, carrying a
 *   machine-readable `code` field but NO `statusCode`. The service
 *   threw these; the controller's errorHandler mapped the code to
 *   a status via the shared `DOMAIN_ERROR_STATUS` table. Adding a
 *   code without adding a status produced a runtime warn and a
 *   500 fallback.
 *
 *   AFTER: `AdminPlatformConfigError extends ApiError`. The status
 *   is baked into the instance at construction via the local
 *   `PLATFORM_ERROR_STATUS` map, typed
 *   `Record<AdminPlatformConfigErrorCode, number>` so an incomplete
 *   map is a COMPILE error rather than a runtime fallback. The
 *   errorHandler's first branch (`err instanceof ApiError`) catches
 *   these instances, so the central `DOMAIN_ERROR_STATUS` table no
 *   longer needs entries for any of the four platform-config codes.
 *
 *   THE CODE UNION IS UNCHANGED. Every throw site still says
 *   `new AdminPlatformConfigError('PLATFORM_CONFIG_NOT_FOUND', msg)`
 *   -- the constructor signature `(code, message)` is preserved.
 *   Only the class's parent and internals changed.
 *
 *   Codes this slice emits (statuses now local to this file):
 *
 *     PLATFORM_CONFIG_NOT_FOUND              -> 500
 *     PLATFORM_FLAG_OVERRIDE_NOT_PERMITTED   -> 400
 *     PLATFORM_DEFAULT_CITY_NOT_FOUND        -> 400
 *     PLATFORM_DEFAULT_CITY_INVALID          -> 400
 *
 *   `PLATFORM_CONFIG_NOT_FOUND` is a 500, not a 404, because the
 *   singleton's absence is a boot-time invariant violation -- not a
 *   "resource was deleted" situation. The seed header calls this out:
 *   the entitlement service treats a missing singleton as a
 *   boot-time problem. The admin console should surface it with the
 *   same severity.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHAT THIS FILE DOES NOT DO
 * ─────────────────────────────────────────────────────────────────
 *
 *   - NO caching. The seed header mentions a Redis cache in the
 *     eventual shape of this slice. Nothing in this file reads or
 *     writes cache. If the cache lands later, it lands HERE (the
 *     service owns orchestration), not in the repository.
 *
 *   - NO notification to other services. If a mode change should
 *     trigger a worker job (e.g. "recompute active lead expiry
 *     windows because the mode just changed"), that call lands
 *     here as an explicit side effect. Not built today because no
 *     consumer needs it.
 *
 *   - NO role re-check. The routes layer gates on
 *     `authenticate + authorize('admin')`. This file assumes the
 *     caller is already an admin.
 *
 *   - NO maintenance-mode guard. The `isPlatformWritable` guard
 *     (from `@businessplus/shared-config`) is applied to WRITE
 *     endpoints of the OTHER modules. The admin console itself must
 *     remain writable during maintenance -- otherwise there would be
 *     no way to LEAVE maintenance mode.
 */

import { ApiError } from '../../shared/core/ApiError';

import {
  PLATFORM_MODE_PRESETS,
  getPlatformModePreset,
} from '@businessplus/shared-config';

import { City } from '../../shared/models/City.model';
import { Country } from '../../shared/models/Country.model';

import * as repo from './admin-platform-config.repository';

import type {
  CurrencyCode,
  PlatformConfig,
  UpdatePlatformConfigInput,
} from '@businessplus/shared-types';
import type { PlatformConfigRow } from './admin-platform-config.repository';

// -----------------------------------------------------------------------
// Error class and codes
// -----------------------------------------------------------------------

/**
 * The complete set of error codes this service can emit. Every code
 * must have an entry in `PLATFORM_ERROR_STATUS` below -- the map is
 * a total `Record<AdminPlatformConfigErrorCode, number>`, so an
 * incomplete map is a compile error.
 */
export type AdminPlatformConfigErrorCode =
  | 'PLATFORM_CONFIG_NOT_FOUND'
  | 'PLATFORM_FLAG_OVERRIDE_NOT_PERMITTED'
  | 'PLATFORM_DEFAULT_CITY_NOT_FOUND'
  | 'PLATFORM_DEFAULT_CITY_INVALID';

/**
 * Code -> HTTP status. Exhaustive by type: adding a code to the
 * union without adding a status here fails to compile. This is the
 * local replacement for the central `DOMAIN_ERROR_STATUS` table
 * previously consulted by `errorHandler.ts` for these four codes.
 *
 * `PLATFORM_CONFIG_NOT_FOUND` is a 500, not a 404 -- see "THE ERROR
 * CLASS" in the file header. The other three are 400-class because
 * they are input-validation failures.
 */
const PLATFORM_ERROR_STATUS: Readonly<
  Record<AdminPlatformConfigErrorCode, number>
> = {
  PLATFORM_CONFIG_NOT_FOUND: 500,
  PLATFORM_FLAG_OVERRIDE_NOT_PERMITTED: 400,
  PLATFORM_DEFAULT_CITY_NOT_FOUND: 400,
  PLATFORM_DEFAULT_CITY_INVALID: 400,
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
 * parent and internals changed -- see "THE ERROR CLASS" in the file
 * header.
 */
export class AdminPlatformConfigError extends ApiError {
  constructor(code: AdminPlatformConfigErrorCode, message: string) {
    super(message, {
      statusCode: PLATFORM_ERROR_STATUS[code],
      code,
      // Domain errors are business-rule violations, always raised
      // deliberately. Same posture as the `DOMAIN_ERROR_STATUS`
      // branch's `isOperational: true` in the pre-migration
      // errorHandler.
      isOperational: true,
    });
    this.name = 'AdminPlatformConfigError';
  }
}

// -----------------------------------------------------------------------
// Internal types
// -----------------------------------------------------------------------

/**
 * The three flag keys, as a `readonly` array so iterating them is
 * type-safe. Declared as a local const rather than inlined in the
 * derivation logic because both the derivation check and the
 * "override required" check iterate the same set.
 */
const DERIVED_FLAG_KEYS = [
  'isQuoteRequestFree',
  'subscriptionEnabled',
  'creditSystemEnabled',
] as const;

/**
 * The subset of the patch that this service may construct. Matches
 * `repo.PlatformConfigPatch` exactly -- declared locally so the
 * service's builder functions produce the right shape without
 * importing the repository's type as the return annotation
 * everywhere.
 */
type ConfigPatch = repo.PlatformConfigPatch;

// -----------------------------------------------------------------------
// Wire-shape mapper
// -----------------------------------------------------------------------

/**
 * Map a repository row to the wire `PlatformConfig` shape.
 *
 * The wire contract (`@businessplus/shared-types/platform-config.ts`)
 * differs from the storage shape in two ways:
 *
 *   1. `_id: 'singleton'` (storage) -> `id: 'singleton'` (wire).
 *   2. `Date` (storage) -> ISO 8601 string (wire) for `updatedAt`,
 *      `lastModeChangedAt`.
 *
 * The mapper performs both conversions. No other transformation --
 * every other field passes through verbatim.
 *
 * NOTE: the wire type does NOT include `createdAt`. The storage
 * model has it; the mapper drops it. If a future wire contract wants
 * it, it lands here.
 */
function toWireConfig(row: PlatformConfigRow): PlatformConfig {
  return {
    id: row._id,
    platformMode: row.platformMode,
    isQuoteRequestFree: row.isQuoteRequestFree,
    subscriptionEnabled: row.subscriptionEnabled,
    creditSystemEnabled: row.creditSystemEnabled,
    defaultCitySlug: row.defaultCitySlug,
    defaultCurrency: row.defaultCurrency,
    expectedQuoteCount: row.expectedQuoteCount,
    leadExpiryHours: row.leadExpiryHours,
    quotationValidityDays: row.quotationValidityDays,
    matchingWeights: row.matchingWeights,
    enableOcrScan: row.enableOcrScan,
    enableGuestQuoteRequests: row.enableGuestQuoteRequests,
    autoApproveProviders: row.autoApproveProviders,
    lastModeChangeByUserId: row.lastModeChangeByUserId,
    lastModeChangedAt: row.lastModeChangedAt?.toISOString() ?? null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

// -----------------------------------------------------------------------
// defaultCitySlug validation + currency derivation
// -----------------------------------------------------------------------

/**
 * Look up an active city by slug, then derive its country's currency.
 *
 * Returns the resolved currency code. Throws:
 *
 *   - `PLATFORM_DEFAULT_CITY_NOT_FOUND` when no active city matches
 *     the slug. The operator's fix is to pick a different slug or
 *     activate the city first.
 *
 *   - `PLATFORM_DEFAULT_CITY_INVALID` when the city exists but its
 *     country is missing. That is a cross-collection integrity
 *     violation -- either a deleted parent or a corrupted FK --
 *     distinct from "you gave us a bad slug", so it gets its own
 *     code.
 *
 * The `CurrencyCode` return type is a lie of convenience: the
 * Country model's `currency` is typed as a `CurrencyCode` union
 * member in the wire contract, but the storage layer stores a plain
 * string (see `Country.model.ts`). We cast at the boundary -- the
 * same discipline the read path uses when it maps a Country row to
 * the wire `Country` shape.
 */
async function resolveDefaultCurrency(
  citySlug: string,
): Promise<CurrencyCode> {
  const city = await City.findOne({ slug: citySlug, isActive: true })
    .select('_id countryId')
    .lean<{ _id: unknown; countryId: unknown } | null>()
    .exec();

  if (city === null) {
    throw new AdminPlatformConfigError(
      'PLATFORM_DEFAULT_CITY_NOT_FOUND',
      `No active city found with slug '${citySlug}'. The default city must reference a live market.`,
    );
  }

  const country = await Country.findById(city.countryId)
    .select('currency')
    .lean<{ currency: string } | null>()
    .exec();

  if (country === null) {
    throw new AdminPlatformConfigError(
      'PLATFORM_DEFAULT_CITY_INVALID',
      `City '${citySlug}' references a country that no longer exists. Fix the city's parent country before setting it as the platform default.`,
    );
  }

  return country.currency as CurrencyCode;
}

// -----------------------------------------------------------------------
// Patch builder (the derivation)
// -----------------------------------------------------------------------

/**
 * Build the patch object from the wire input + the current row.
 *
 * See the file header "THE MODE-TO-FLAGS DERIVATION" for the rules
 * this function implements. The function is PURE with respect to the
 * row and the input EXCEPT for the `defaultCitySlug` branch, which
 * performs a cross-collection read to derive the currency.
 */
async function buildPatch(
  current: PlatformConfigRow,
  input: UpdatePlatformConfigInput,
  actorUserId: string,
): Promise<ConfigPatch> {
  const patch: ConfigPatch = {};

  // ── platformMode + derived flags ──

  const modeChanged =
    input.platformMode !== undefined &&
    input.platformMode !== current.platformMode;

  // The three flag keys, as they appear on the wire input.
  const flagKeysOnInput = DERIVED_FLAG_KEYS.filter(
    (key) => input[key] !== undefined,
  );

  // Contract check: flags without the override flag are illegal.
  // This fires BEFORE any state mutation so a mixed-validity patch
  // is rejected atomically -- the caller does not get half-applied.
  if (flagKeysOnInput.length > 0 && input.allowFlagOverride !== true) {
    throw new AdminPlatformConfigError(
      'PLATFORM_FLAG_OVERRIDE_NOT_PERMITTED',
      `Setting ${flagKeysOnInput.join(', ')} requires allowFlagOverride: true. Flag manipulation bypasses the mode preset and should be reserved for testing.`,
    );
  }

  if (input.platformMode !== undefined) {
    patch.platformMode = input.platformMode;

    // Derive the three flags from the preset. Under allowFlagOverride,
    // an explicitly-sent flag value overrides the preset's value for
    // that specific key.
    const preset = getPlatformModePreset(input.platformMode);

    patch.isQuoteRequestFree =
      input.isQuoteRequestFree ?? preset.isQuoteRequestFree;
    patch.subscriptionEnabled =
      input.subscriptionEnabled ?? preset.subscriptionEnabled;
    patch.creditSystemEnabled =
      input.creditSystemEnabled ?? preset.creditSystemEnabled;
  } else if (flagKeysOnInput.length > 0) {
    // No mode change, but flags were explicitly overridden. The
    // allowFlagOverride check above already passed -- apply them.
    if (input.isQuoteRequestFree !== undefined) {
      patch.isQuoteRequestFree = input.isQuoteRequestFree;
    }
    if (input.subscriptionEnabled !== undefined) {
      patch.subscriptionEnabled = input.subscriptionEnabled;
    }
    if (input.creditSystemEnabled !== undefined) {
      patch.creditSystemEnabled = input.creditSystemEnabled;
    }
  }

  // ── defaultCitySlug + derived defaultCurrency ──

  if (input.defaultCitySlug !== undefined) {
    // Only validate/derive when the value actually changes. A
    // same-value PATCH is a no-op for these two fields, so paying
    // for the cross-collection read would be wasteful.
    if (input.defaultCitySlug !== current.defaultCitySlug) {
      const derivedCurrency = await resolveDefaultCurrency(
        input.defaultCitySlug,
      );
      patch.defaultCitySlug = input.defaultCitySlug;
      patch.defaultCurrency = derivedCurrency;
    }
  }

  // ── Straight passthrough fields ──
  //
  // Every field below is a plain scalar the wire contract exposes
  // and the schema validates. No derivation, no cross-field rules.

  if (input.expectedQuoteCount !== undefined) {
    patch.expectedQuoteCount = input.expectedQuoteCount;
  }
  if (input.leadExpiryHours !== undefined) {
    patch.leadExpiryHours = input.leadExpiryHours;
  }
  if (input.quotationValidityDays !== undefined) {
    patch.quotationValidityDays = input.quotationValidityDays;
  }
  if (input.matchingWeights !== undefined) {
    patch.matchingWeights = input.matchingWeights;
  }
  if (input.enableOcrScan !== undefined) {
    patch.enableOcrScan = input.enableOcrScan;
  }
  if (input.enableGuestQuoteRequests !== undefined) {
    patch.enableGuestQuoteRequests = input.enableGuestQuoteRequests;
  }
  if (input.autoApproveProviders !== undefined) {
    patch.autoApproveProviders = input.autoApproveProviders;
  }

  // ── Mode-change audit stamping ──
  //
  // Only stamp when the mode actually changed. See the file header
  // "WHEN THE MODE METADATA IS STAMPED".

  if (modeChanged) {
    patch.lastModeChangeByUserId = actorUserId;
    patch.lastModeChangedAt = new Date();
  }

  return patch;
}

// -----------------------------------------------------------------------
// Read
// -----------------------------------------------------------------------

/**
 * Fetch the singleton config.
 *
 * Throws `PLATFORM_CONFIG_NOT_FOUND` (500) when the singleton is
 * missing. See the file header "THE ERROR CLASS" for why this is a
 * 500 rather than a 404.
 */
export async function getPlatformConfig(): Promise<PlatformConfig> {
  const row = await repo.findSingleton();

  if (row === null) {
    throw new AdminPlatformConfigError(
      'PLATFORM_CONFIG_NOT_FOUND',
      'The platform configuration singleton is missing. Run the platform config seed before using the admin console.',
    );
  }

  return toWireConfig(row);
}

// -----------------------------------------------------------------------
// Write
// -----------------------------------------------------------------------

/**
 * Apply a partial update to the singleton config.
 *
 * Reads the current row first so the derivation can decide what
 * actually needs to change (a same-value PATCH is a no-op for the
 * fields that would have been re-derived). This is a read-then-write
 * sequence, NOT atomic across the two operations -- but the
 * derivation is deterministic and idempotent, so a concurrent
 * mutation between the read and the write results in a last-writer-
 * wins outcome that is still internally consistent. Same posture as
 * every other admin write in the codebase.
 *
 * @param input       - the patch, as validated by the controller's
 *                      Zod schema. Fields are all optional.
 * @param actorUserId - the calling admin's user id. Only stamped on
 *                      the row when `platformMode` actually changes.
 */
export async function updatePlatformConfig(
  input: UpdatePlatformConfigInput,
  actorUserId: string,
): Promise<PlatformConfig> {
  const current = await repo.findSingleton();

  if (current === null) {
    throw new AdminPlatformConfigError(
      'PLATFORM_CONFIG_NOT_FOUND',
      'The platform configuration singleton is missing. Run the platform config seed before using the admin console.',
    );
  }

  const patch = await buildPatch(current, input, actorUserId);

  // Empty-patch filter. See the file header "WHY THE EMPTY-PATCH
  // FILTER EXISTS". An empty patch is not an error -- it is a legal
  // no-op -- so the response is the unchanged row rather than a
  // 4xx.
  if (Object.keys(patch).length === 0) {
    return toWireConfig(current);
  }

  const written = await repo.updateSingleton(patch);

  // Race window: the singleton was deleted between our read and our
  // write. Same boot-time problem as the read path; same error.
  if (written === null) {
    throw new AdminPlatformConfigError(
      'PLATFORM_CONFIG_NOT_FOUND',
      'The platform configuration singleton was removed during this request. Run the platform config seed to restore it.',
    );
  }

  return toWireConfig(written);
}

// -----------------------------------------------------------------------
// Re-exports
// -----------------------------------------------------------------------

// The repository row type -- a controller that catches and inspects
// may need it. Same discipline as `admin-media.service.ts` and
// `admin-moderation.service.ts`.
export type { PlatformConfigRow } from './admin-platform-config.repository';

// `PLATFORM_MODE_PRESETS` is re-exported so a future controller (or a
// Web-side preview) can render the mode dropdown's labels +
// descriptions without reaching into `@businessplus/shared-config`
// directly. Same value, one import path. This is a passthrough, not
// a redeclaration.
export { PLATFORM_MODE_PRESETS };