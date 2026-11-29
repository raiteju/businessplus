/**
 * @businessplus/api -- admin-homepage-config.service
 *
 * Business logic for the `/admin/homepage-config` slice. Sits between
 * the controller (HTTP parsing) and the repository (data access).
 * Owns:
 *
 *   - The wire-shape mapper (Date -> ISO, `_id` -> `id`).
 *   - The patch builder (input -> repository patch).
 *   - The empty-patch filter.
 *   - The `HOMEPAGE_CONFIG_NOT_FOUND` boot-time diagnosis.
 *
 * ---------------------------------------------------------------------
 * WHY THIS SERVICE IS SIMPLER THAN admin-platform-config.service.ts
 * ---------------------------------------------------------------------
 *
 *   The platform-config service carries three concerns this slice
 *   does not have:
 *
 *     1. THE MODE-TO-FLAGS DERIVATION. `platformMode` implies three
 *        derived flags via a preset table. None of that logic exists
 *        here — every homepage-config field is an independent
 *        scalar with no cross-field rules.
 *
 *     2. CROSS-COLLECTION VALIDATION. `defaultCitySlug` is a soft
 *        FK into `cities`. None of the homepage-config fields
 *        reference another collection.
 *
 *     3. A DERIVED FIELD ON THE WIRE. `defaultCurrency` is computed
 *        from the referenced city's country. Every field on the
 *        homepage-config wire shape comes from the document
 *        verbatim.
 *
 *   What remains is a READ-MAP-WRITE service. That is the entire
 *   file.
 *
 * ---------------------------------------------------------------------
 * THE PATCH BUILDER — WHY EVERY FIELD IS LISTED EXPLICITLY
 * ---------------------------------------------------------------------
 *
 *   `buildPatch` walks the input field by field:
 *
 *     if (input.heroHeadlineTemplate !== undefined) {
 *       patch.heroHeadlineTemplate = input.heroHeadlineTemplate;
 *     }
 *     // ... 19 more
 *
 *   The alternative is a generic loop:
 *
 *     const FIELDS = ['heroHeadlineTemplate', ...] as const;
 *     for (const key of FIELDS) {
 *       if (input[key] !== undefined) {
 *         patch[key] = input[key];
 *       }
 *     }
 *
 *   THE LOOP WAS REJECTED. TypeScript's index-access narrowing across
 *   a heterogeneous key union (`keyof UpdateHomepageConfigInput`)
 *   produces a value type of `string | readonly HomepageConfigStep[]
 *   | null | undefined` — a union so wide that every assignment to
 *   `patch[key]` requires a cast. The cast would defeat the point:
 *   the reason to enumerate fields is that the compiler then verifies
 *   each assignment's type is exactly right.
 *
 *   THE EXPLICIT FORM ALSO SELF-DOCUMENTS. A reader can diff the
 *   wire DTO's field list against this function's if-blocks and see
 *   immediately which fields the service handles.
 *
 *   Cost of the explicit form: ~4 lines per field × 20 fields = ~80
 *   lines. Cost of the loop form: one cast per assignment, no
 *   compile-time type-checking on the value side, and a separate
 *   list to keep in sync. The explicit form wins.
 *
 * ---------------------------------------------------------------------
 * THE ONE THREE-STATE FIELD -- `howItWorksImagePublicId`
 * ---------------------------------------------------------------------
 *
 *   Every text field on the input is TWO-STATE: absent (leave
 *   untouched) or a string (set). `howItWorksImagePublicId` is the
 *   SOLE exception — it accepts THREE states:
 *
 *     absent   -- leave the current image untouched
 *     `null`   -- CLEAR the image; the component falls back to the
 *                 bundled default at
 *                 `/brand/how-it-works-devices.webp`
 *     a string -- set the image to this Cloudinary public ID
 *
 *   THE CHECK IS `!== undefined`, NOT A TRUTHINESS TEST.
 *
 *   A truthiness test would silently strip `null` — the "clear"
 *   signal — because `null` is falsy. The three-state contract
 *   would collapse to two-state and the operator's "revert to
 *   default" action would become a no-op instead of clearing the
 *   field. Exactly the bug class the three-state pattern exists to
 *   prevent.
 *
 *   Same discipline as `admin-country.service.ts`'s
 *   `skylinePublicId` handling and the three-state fields on
 *   `admin-banner.service.ts` (`cityId`, `linkUrl`, `campaignTag`).
 *
 *   The model's `maxlength: 300` validator fires on any non-null
 *   value; the controller's Zod schema rejects empty strings and
 *   over-length values before the service is called.
 *
 * ---------------------------------------------------------------------
 * WHY THE EMPTY-PATCH FILTER EXISTS
 * ---------------------------------------------------------------------
 *
 *   A PATCH with an empty body `{}` is legal per the wire contract
 *   ("Every field is optional"). But an empty `$set` write would
 *   still bump `updatedAt` (Mongoose's `timestamps: true` fires on
 *   every `findByIdAndUpdate`, even a no-op one). That would:
 *
 *     - Make the audit trail misleading: an admin who sent `{}` looks
 *       like they changed something.
 *     - Serve no purpose: the response is identical to the read.
 *
 *   So the service detects an empty patch AFTER the build step and
 *   skips the write, returning the unchanged row. Same posture as
 *   `admin-platform-config.service.ts`.
 *
 * ---------------------------------------------------------------------
 * THE ERROR CLASS -- NOW AN ApiError SUBCLASS
 * ---------------------------------------------------------------------
 *
 *   This file is the TWELFTH and FINAL migrated service in the
 *   errorHandler migration tracked in `errorHandler.ts` "TRACKED
 *   FOLLOW-UP". The previous slices were admin-city, admin-country,
 *   admin-category, admin-service, admin-service-area,
 *   admin-user (already using ApiError factories),
 *   admin-provider, admin-pricing, admin-media, admin-moderation,
 *   and admin-platform-config.
 *
 *   BEFORE: `AdminHomepageConfigError extends Error`, carrying a
 *   machine-readable `code` field but NO `statusCode`. The service
 *   threw these; the controller's errorHandler mapped the code to
 *   a status via the shared `DOMAIN_ERROR_STATUS` table. Adding a
 *   code without adding a status produced a runtime warn and a
 *   500 fallback.
 *
 *   AFTER: `AdminHomepageConfigError extends ApiError`. The status
 *   is baked into the instance at construction via the local
 *   `HOMEPAGE_ERROR_STATUS` map, typed
 *   `Record<AdminHomepageConfigErrorCode, number>` so an incomplete
 *   map is a COMPILE error rather than a runtime fallback. The
 *   errorHandler's first branch (`err instanceof ApiError`) catches
 *   these instances, so the central `DOMAIN_ERROR_STATUS` table is
 *   now EMPTY.
 *
 *   THE CODE UNION IS UNCHANGED. Every throw site still says
 *   `new AdminHomepageConfigError('HOMEPAGE_CONFIG_NOT_FOUND', msg)`
 *   -- the constructor signature `(code, message)` is preserved.
 *   Only the class's parent and internals changed.
 *
 *   Codes this slice emits (statuses now local to this file):
 *
 *     HOMEPAGE_CONFIG_NOT_FOUND  -> 500
 *
 *   `HOMEPAGE_CONFIG_NOT_FOUND` is a 500, not a 404, because the
 *   singleton's absence is a boot-time invariant violation — the
 *   seed script did not run. Not a "resource was deleted" situation.
 *
 *   ONE ERROR CODE. The slice has no validation-level error codes
 *   of its own — every input-shape violation is caught by the
 *   controller's Zod schema (422) before reaching here, and every
 *   semantic violation is caught by the model's field validators.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - NO caching. Reads are cheap (`findById('singleton')` on the
 *     primary key). If a cache is ever warranted, it lands HERE —
 *     the service owns orchestration — not in the repository.
 *
 *   - NO cross-collection reads. Every field on this shape is
 *     self-contained.
 *
 *   - NO field derivation. The wire shape carries every field
 *     verbatim (modulo the `_id`/`id` rename and the Date/ISO
 *     conversion).
 *
 *   - NO notification to other services.
 *
 *   - NO role re-check. The routes layer gates on
 *     `authenticate + authorize('admin')`.
 *
 *   - NO maintenance-mode guard. Same exemption as the
 *     platform-config slice — the admin console must remain
 *     writable during maintenance, or there would be no way to
 *     leave it.
 */

import { ApiError } from '../../shared/core/ApiError';

import * as repo from './admin-homepage-config.repository';

import type {
  HomepageConfig,
  UpdateHomepageConfigInput,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------
// Error class and code
// -----------------------------------------------------------------------

/**
 * The complete set of error codes this service can emit. Every code
 * must have an entry in `HOMEPAGE_ERROR_STATUS` below -- the map is
 * a total `Record<AdminHomepageConfigErrorCode, number>`, so an
 * incomplete map is a compile error.
 */
export type AdminHomepageConfigErrorCode = 'HOMEPAGE_CONFIG_NOT_FOUND';

/**
 * Code -> HTTP status. Exhaustive by type: adding a code to the
 * union without adding a status here fails to compile. This is the
 * local replacement for the central `DOMAIN_ERROR_STATUS` table
 * previously consulted by `errorHandler.ts` for this code.
 */
const HOMEPAGE_ERROR_STATUS: Readonly<
  Record<AdminHomepageConfigErrorCode, number>
> = {
  HOMEPAGE_CONFIG_NOT_FOUND: 500,
};

/**
 * Service-layer error. Extends `ApiError` so it carries its own
 * `statusCode` at construction -- `errorHandler`'s
 * `err instanceof ApiError` branch catches it, and the central
 * `DOMAIN_ERROR_STATUS` table no longer needs an entry for this
 * code.
 *
 * The constructor signature is deliberately preserved from the
 * pre-migration shape: `(code, message)`. Every throw site in this
 * file is byte-identical to before the migration. Only the class's
 * parent and internals changed -- see "THE ERROR CLASS" in the file
 * header.
 */
export class AdminHomepageConfigError extends ApiError {
  constructor(code: AdminHomepageConfigErrorCode, message: string) {
    super(message, {
      statusCode: HOMEPAGE_ERROR_STATUS[code],
      code,
      // Domain errors are business-rule violations, always raised
      // deliberately. Same posture as the `DOMAIN_ERROR_STATUS`
      // branch's `isOperational: true` in the pre-migration
      // errorHandler.
      isOperational: true,
    });
    this.name = 'AdminHomepageConfigError';
  }
}

// -----------------------------------------------------------------------
// Wire-shape mapper
// -----------------------------------------------------------------------

/**
 * Map a repository row to the wire `HomepageConfig` shape.
 *
 * The wire contract differs from the storage shape in three ways:
 *
 *   1. `_id: 'singleton'` (storage) -> `id: 'singleton'` (wire).
 *   2. `Date` (storage) -> ISO 8601 string (wire) for `updatedAt`.
 *   3. `createdAt` (storage) is DROPPED — the wire contract does
 *      not carry it. The admin form wants "when was this last
 *      touched", not "when was this first written".
 *
 * Every other field passes through verbatim — including
 * `howItWorksSteps` (element shape identical on both sides) and
 * `howItWorksImagePublicId` (a plain `string | null` on both sides
 * — no conversion, no default substitution; the `null` case is the
 * component's cue to render the bundled fallback).
 */
function toWireConfig(row: repo.HomepageConfigRow): HomepageConfig {
  return {
    id: row._id,

    heroHeadlineTemplate: row.heroHeadlineTemplate,
    heroSearchPlaceholder: row.heroSearchPlaceholder,
    heroCtaLabel: row.heroCtaLabel,

    signupBandText: row.signupBandText,
    signupBandCtaLabel: row.signupBandCtaLabel,

    howItWorksHeading: row.howItWorksHeading,
    howItWorksSubtitle: row.howItWorksSubtitle,
    howItWorksSteps: row.howItWorksSteps,
    howItWorksImagePublicId: row.howItWorksImagePublicId,

    getStartedHeading: row.getStartedHeading,
    getStartedSubtitle: row.getStartedSubtitle,
    getStartedCustomerTitle: row.getStartedCustomerTitle,
    getStartedCustomerBody: row.getStartedCustomerBody,
    getStartedCustomerCtaLabel: row.getStartedCustomerCtaLabel,
    getStartedProviderTitle: row.getStartedProviderTitle,
    getStartedProviderBody: row.getStartedProviderBody,
    getStartedProviderCtaLabel: row.getStartedProviderCtaLabel,

    partnerCtaHeading: row.partnerCtaHeading,
    partnerCtaSubtitle: row.partnerCtaSubtitle,
    partnerCtaCtaLabel: row.partnerCtaCtaLabel,

    updatedAt: row.updatedAt.toISOString(),
  };
}

// -----------------------------------------------------------------------
// Patch builder
// -----------------------------------------------------------------------

/**
 * Build the repository patch from the wire input.
 *
 * Every field is copied conditionally — only fields the caller
 * explicitly sent (non-`undefined`) make it into the patch. A field
 * omitted from the body is left untouched in the document.
 *
 * See "THE PATCH BUILDER — WHY EVERY FIELD IS LISTED EXPLICITLY" in
 * the file header for why this is written as 20 if-blocks rather
 * than a generic loop.
 *
 * See "THE ONE THREE-STATE FIELD" for the special handling on
 * `howItWorksImagePublicId` — its `!== undefined` check is what
 * makes `null` (clear) work correctly.
 *
 * Pure function — no I/O, no side effects.
 */
function buildPatch(
  input: UpdateHomepageConfigInput,
): repo.HomepageConfigPatch {
  const patch: repo.HomepageConfigPatch = {};

  // ── Hero band ──
  if (input.heroHeadlineTemplate !== undefined) {
    patch.heroHeadlineTemplate = input.heroHeadlineTemplate;
  }
  if (input.heroSearchPlaceholder !== undefined) {
    patch.heroSearchPlaceholder = input.heroSearchPlaceholder;
  }
  if (input.heroCtaLabel !== undefined) {
    patch.heroCtaLabel = input.heroCtaLabel;
  }

  // ── Signup band ──
  if (input.signupBandText !== undefined) {
    patch.signupBandText = input.signupBandText;
  }
  if (input.signupBandCtaLabel !== undefined) {
    patch.signupBandCtaLabel = input.signupBandCtaLabel;
  }

  // ── How BusinessPlus Works ──
  if (input.howItWorksHeading !== undefined) {
    patch.howItWorksHeading = input.howItWorksHeading;
  }
  if (input.howItWorksSubtitle !== undefined) {
    patch.howItWorksSubtitle = input.howItWorksSubtitle;
  }
  if (input.howItWorksSteps !== undefined) {
    // The array is copied by reference. The input's elements are
    // `readonly HomepageConfigStep[]`, structurally assignable to
    // the patch's `readonly HomepageConfigStep[]`. Mongoose stores
    // them as a new sub-document array on write (no aliasing into
    // the caller's memory), so no defensive copy is needed.
    patch.howItWorksSteps = input.howItWorksSteps;
  }

  // ── The ONE three-state field on this slice. ──
  //
  // `!== undefined` is load-bearing: a truthiness test would drop
  // `null` (the "clear" signal) silently. See "THE ONE THREE-STATE
  // FIELD" in the file header for the full contract and the
  // cross-reference to the sibling three-state patterns.
  if (input.howItWorksImagePublicId !== undefined) {
    patch.howItWorksImagePublicId = input.howItWorksImagePublicId;
  }

  // ── Let's Get Started ──
  if (input.getStartedHeading !== undefined) {
    patch.getStartedHeading = input.getStartedHeading;
  }
  if (input.getStartedSubtitle !== undefined) {
    patch.getStartedSubtitle = input.getStartedSubtitle;
  }
  if (input.getStartedCustomerTitle !== undefined) {
    patch.getStartedCustomerTitle = input.getStartedCustomerTitle;
  }
  if (input.getStartedCustomerBody !== undefined) {
    patch.getStartedCustomerBody = input.getStartedCustomerBody;
  }
  if (input.getStartedCustomerCtaLabel !== undefined) {
    patch.getStartedCustomerCtaLabel = input.getStartedCustomerCtaLabel;
  }
  if (input.getStartedProviderTitle !== undefined) {
    patch.getStartedProviderTitle = input.getStartedProviderTitle;
  }
  if (input.getStartedProviderBody !== undefined) {
    patch.getStartedProviderBody = input.getStartedProviderBody;
  }
  if (input.getStartedProviderCtaLabel !== undefined) {
    patch.getStartedProviderCtaLabel = input.getStartedProviderCtaLabel;
  }

  // ── Partner CTA ──
  if (input.partnerCtaHeading !== undefined) {
    patch.partnerCtaHeading = input.partnerCtaHeading;
  }
  if (input.partnerCtaSubtitle !== undefined) {
    patch.partnerCtaSubtitle = input.partnerCtaSubtitle;
  }
  if (input.partnerCtaCtaLabel !== undefined) {
    patch.partnerCtaCtaLabel = input.partnerCtaCtaLabel;
  }

  return patch;
}

// -----------------------------------------------------------------------
// Read
// -----------------------------------------------------------------------

/**
 * Fetch the singleton config.
 *
 * Throws `HOMEPAGE_CONFIG_NOT_FOUND` (500) when the singleton is
 * missing.
 */
export async function getHomepageConfig(): Promise<HomepageConfig> {
  const row = await repo.findSingleton();

  if (row === null) {
    throw new AdminHomepageConfigError(
      'HOMEPAGE_CONFIG_NOT_FOUND',
      'The homepage configuration singleton is missing. Run the ' +
        'homepage-config seed before using the admin console.',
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
 * Reads the current row first so the empty-patch filter can decide
 * whether to skip the write. This is a read-then-write sequence,
 * NOT atomic — but the write is a plain last-writer-wins `$set`
 * with no cross-field derivation.
 *
 * NO AUDIT FIELDS. This slice's wire contract carries no
 * `lastUpdatedByUserId` / `lastUpdatedAt`.
 *
 * @param input - the patch, as validated by the controller's Zod
 *                schema. Every field is optional.
 */
export async function updateHomepageConfig(
  input: UpdateHomepageConfigInput,
): Promise<HomepageConfig> {
  const current = await repo.findSingleton();

  if (current === null) {
    throw new AdminHomepageConfigError(
      'HOMEPAGE_CONFIG_NOT_FOUND',
      'The homepage configuration singleton is missing. Run the ' +
        'homepage-config seed before using the admin console.',
    );
  }

  const patch = buildPatch(input);

  // Empty-patch filter. See the file header "WHY THE EMPTY-PATCH
  // FILTER EXISTS". An empty patch is a legal no-op.
  if (Object.keys(patch).length === 0) {
    return toWireConfig(current);
  }

  const written = await repo.updateSingleton(patch);

  if (written === null) {
    throw new AdminHomepageConfigError(
      'HOMEPAGE_CONFIG_NOT_FOUND',
      'The homepage configuration singleton was removed during ' +
        'this request. Run the homepage-config seed to restore it.',
    );
  }

  return toWireConfig(written);
}

// -----------------------------------------------------------------------
// Re-exports
// -----------------------------------------------------------------------

// The repository row type — a controller that catches and inspects
// may need it.
export type { HomepageConfigRow } from './admin-homepage-config.repository';