/**
 * @businessplus/api -- admin-homepage-config repository
 *
 * Data-access layer for the homepage-config singleton. Two functions,
 * both keyed by the well-known `_id: 'singleton'`:
 *
 *   findSingleton()          -- the read
 *   updateSingleton(patch)   -- the write
 *
 * Plus the two types the service consumes:
 *
 *   HomepageConfigRow        -- the shape the repository returns
 *   HomepageConfigPatch      -- the shape the service builds
 *
 * ---------------------------------------------------------------------
 * WHY THIS REPOSITORY IS SO SMALL
 * ---------------------------------------------------------------------
 *
 *   Every other admin repository in this codebase carries the weight
 *   of list queries, filter builders, pagination math, or
 *   aggregation pipelines. This one has none of those:
 *
 *     - There is exactly ONE document. No list, no filter, no
 *       pagination.
 *
 *     - The document is addressed by a CONSTANT id (`'singleton'`),
 *       not a caller-supplied one. No `Types.ObjectId.isValid` guard
 *       is needed.
 *
 *     - Every field is a scalar, a nullable scalar, or an embedded
 *       array. No cross-collection joins, no `$lookup`, no `$unwind`.
 *
 *   The file is small because the problem is small.
 *
 * ---------------------------------------------------------------------
 * WHY NO UPSERT ON THE WRITE PATH
 * ---------------------------------------------------------------------
 *
 *   `updateSingleton` uses `findByIdAndUpdate` WITHOUT `upsert: true`.
 *   If the singleton does not exist, the write returns `null` and the
 *   service translates that to `HOMEPAGE_CONFIG_NOT_FOUND` (500).
 *
 *   This is deliberate. The singleton's lifecycle is:
 *
 *     1. `seed-homepage-config.ts` creates it once, at deploy time.
 *     2. Every subsequent write is a PATCH to the existing row.
 *
 *   An upsert would mean a write against a missing singleton CREATES
 *   a new document with MongoDB's schema defaults — which, for this
 *   model, are all the required strings with NO values (they have no
 *   `default:` declarations; every field is `required: true`). The
 *   insert would fail with a Mongoose validation error surfaced as a
 *   confusing 500 rather than the honest "the seed did not run" the
 *   service already throws.
 *
 *   Same discipline as `admin-platform-config.repository.ts`.
 *
 * ---------------------------------------------------------------------
 * WHY THE PATCH TYPE HAS MUTABLE FIELDS
 * ---------------------------------------------------------------------
 *
 *   `HomepageConfigPatch` is a WRITE shape. It is built incrementally
 *   by `admin-homepage-config.service.ts`'s `buildPatch` function:
 *
 *     const patch: HomepageConfigPatch = {};
 *     if (input.heroHeadlineTemplate !== undefined) {
 *       patch.heroHeadlineTemplate = input.heroHeadlineTemplate;
 *     }
 *     // ... 19 more
 *
 *   Every field on this type is therefore MUTABLE (`?: string`, NOT
 *   `readonly field?: string`). Marking them `readonly` — the correct
 *   choice for a READ shape like `HomepageConfigRow` — would produce
 *   TS2540 on every assignment inside the service.
 *
 *   Same discipline as every other `*Patch` / `*Write` shape in this
 *   codebase (see `admin-platform-config.repository.ts`'s
 *   `PlatformConfigPatch`). Read shapes are readonly; write shapes
 *   are mutable; the distinction is not decorative.
 *
 * ---------------------------------------------------------------------
 * THE NULLABLE FIELD ON BOTH SHAPES -- `howItWorksImagePublicId`
 * ---------------------------------------------------------------------
 *
 *   `howItWorksImagePublicId` is the ONE field on either shape whose
 *   type includes `| null`:
 *
 *     - On `HomepageConfigRow` (read shape): `readonly
 *       howItWorksImagePublicId: string | null`. `null` means "no
 *       custom image uploaded; the component falls back to the
 *       bundled `/brand/how-it-works-devices.webp`". The model's
 *       `default: null` guarantees this is never `undefined`.
 *
 *     - On `HomepageConfigPatch` (write shape):
 *       `howItWorksImagePublicId?: string | null`. The `?:` marks
 *       it as OPTIONAL (absent = untouched); the `| null` marks it
 *       as NULLABLE (explicit `null` = clear). Three states, not
 *       two.
 *
 *   THE SERVICE'S buildPatch FUNCTION MUST CHECK `!== undefined`,
 *   NOT TRUTHINESS. A truthiness test on the patch branch would
 *   silently drop `null` — the "clear the image" signal — because
 *   `null` is falsy. The three-state contract would collapse to
 *   two-state and the operator's "revert to default" action would
 *   become a no-op.
 *
 *   The repository does NOT enforce this — the type permits `null`.
 *   The discipline lives in the service. This header documents the
 *   contract so a future reader of either file knows what the
 *   `| null` on the patch type is for.
 *
 *   Same pattern as `Country.skylinePublicId` (nullable, three-state
 *   on update) and the three three-state fields on the banner slice
 *   (`cityId`, `linkUrl`, `campaignTag`).
 *
 * ---------------------------------------------------------------------
 * WHY NO `_id` AND NO TIMESTAMP FIELDS ON THE PATCH
 * ---------------------------------------------------------------------
 *
 *   `_id`: immutable. It is the constant `'singleton'` — no
 *   legitimate update changes it. Including it in the patch type
 *   would invite a caller to send a different value; excluding it
 *   makes the attempt a compile error.
 *
 *   `createdAt`: immutable. Mongoose's `timestamps: true` sets it on
 *   insert and never touches it again.
 *
 *   `updatedAt`: server-owned. Mongoose's `timestamps: true` bumps it
 *   on every `findByIdAndUpdate` regardless of what the patch
 *   contains. Including it in the patch would let a caller set an
 *   arbitrary value and corrupt the audit.
 *
 *   The `runValidators: true` option on the write still fires the
 *   model's field-level validators on the patched fields — the
 *   absence of `updatedAt` from the patch type does NOT disable
 *   Mongoose's timestamp handling.
 *
 * ---------------------------------------------------------------------
 * WHY `.lean<T>()` AND NOT HYDRATED DOCUMENTS
 * ---------------------------------------------------------------------
 *
 *   Every read returns a plain object — no Mongoose document, no
 *   prototype chain, no hydration cost. The `.lean<T>()` call is the
 *   type assertion about the runtime shape, NOT a projection; the
 *   document's fields are all present.
 *
 *   Same discipline as every other admin repository in this codebase.
 *   The generic parameter `T` is the wire-adjacent shape the mapper
 *   in the service consumes.
 *
 *   THE ONE THING `.lean()` CHANGES: `lean` returns the raw document
 *   with `_id` as a string (because the schema declares it as a
 *   string) and `createdAt`/`updatedAt` as `Date` instances (Mongoose
 *   stores timestamps as Date regardless of schema type). The service
 *   mapper converts the Dates to ISO strings; the `_id` is already
 *   the wire's `id` field, verbatim.
 *
 * ---------------------------------------------------------------------
 * WHY NO CUSTOM INDEXES
 * ---------------------------------------------------------------------
 *
 *   Every query is by `_id: 'singleton'` — the primary key. The
 *   default `_id_` index covers it.
 *
 * ---------------------------------------------------------------------
 * ESM import note
 * ---------------------------------------------------------------------
 *
 *   See User.model.ts. The named `models` export from Mongoose is
 *   type-only; the runtime access goes through the default import.
 *   The model file handles this internally — this file just consumes
 *   the named exports.
 */

import {
  HOMEPAGE_CONFIG_SINGLETON_ID,
  HomepageConfig,
} from '../../shared/models/HomepageConfig.model';

import type { HomepageConfigStep } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Read shape
// -----------------------------------------------------------------------------

/**
 * The shape the repository returns from every read. Consumed by
 * `admin-homepage-config.service.ts`, which maps it to the wire
 * `HomepageConfig` (dates -> ISO strings, `_id` -> `id`, `createdAt`
 * dropped).
 *
 * Every field is `readonly` — this is a read shape; nothing mutates
 * it after construction. The distinction from the patch shape below
 * is not decorative (see "WHY THE PATCH TYPE HAS MUTABLE FIELDS" in
 * the file header).
 *
 * `howItWorksSteps` is `readonly HomepageConfigStep[]`. The array
 * itself is immutable; the elements inside are `HomepageConfigStep`
 * (whose fields are already `readonly` on the shared-types side).
 *
 * `howItWorksImagePublicId` is `string | null` — never `undefined`.
 * The model's `default: null` guarantees the key is present on every
 * document. See "THE NULLABLE FIELD ON BOTH SHAPES" in the file
 * header.
 */
export interface HomepageConfigRow {
  readonly _id: string;

  readonly heroHeadlineTemplate: string;
  readonly heroSearchPlaceholder: string;
  readonly heroCtaLabel: string;

  readonly signupBandText: string;
  readonly signupBandCtaLabel: string;

  readonly howItWorksHeading: string;
  readonly howItWorksSubtitle: string;
  readonly howItWorksSteps: readonly HomepageConfigStep[];
  readonly howItWorksImagePublicId: string | null;

  readonly getStartedHeading: string;
  readonly getStartedSubtitle: string;
  readonly getStartedCustomerTitle: string;
  readonly getStartedCustomerBody: string;
  readonly getStartedCustomerCtaLabel: string;
  readonly getStartedProviderTitle: string;
  readonly getStartedProviderBody: string;
  readonly getStartedProviderCtaLabel: string;

  readonly partnerCtaHeading: string;
  readonly partnerCtaSubtitle: string;
  readonly partnerCtaCtaLabel: string;

  readonly createdAt: Date;
  readonly updatedAt: Date;
}

// -----------------------------------------------------------------------------
// Patch shape (write)
// -----------------------------------------------------------------------------

/**
 * The subset of the document a caller may update. Every field is
 * optional AND MUTABLE — see "WHY THE PATCH TYPE HAS MUTABLE FIELDS"
 * in the file header.
 *
 * The service's `buildPatch` function constructs this object field by
 * field, conditional on `input.field !== undefined`. Each
 * assignment is `patch.field = value`; making the fields `readonly`
 * would produce TS2540 on every line.
 *
 * `_id`, `createdAt`, and `updatedAt` are deliberately absent — see
 * "WHY NO `_id` AND NO TIMESTAMP FIELDS ON THE PATCH".
 *
 * `howItWorksImagePublicId` carries THREE-STATE semantics:
 *
 *   absent        -- leave the current value untouched
 *   `undefined`   -- the same as absent (TypeScript cannot
 *                    distinguish the two on an optional property)
 *   `null`        -- CLEAR the value (revert to the bundled default)
 *   a string      -- set the value to this Cloudinary public ID
 *
 * The service's `buildPatch` MUST check `!== undefined` (not
 * truthiness) so the `null` case survives into the patch. See "THE
 * NULLABLE FIELD ON BOTH SHAPES" in the file header.
 */
export interface HomepageConfigPatch {
  heroHeadlineTemplate?: string;
  heroSearchPlaceholder?: string;
  heroCtaLabel?: string;

  signupBandText?: string;
  signupBandCtaLabel?: string;

  howItWorksHeading?: string;
  howItWorksSubtitle?: string;
  howItWorksSteps?: readonly HomepageConfigStep[];
  howItWorksImagePublicId?: string | null;

  getStartedHeading?: string;
  getStartedSubtitle?: string;
  getStartedCustomerTitle?: string;
  getStartedCustomerBody?: string;
  getStartedCustomerCtaLabel?: string;
  getStartedProviderTitle?: string;
  getStartedProviderBody?: string;
  getStartedProviderCtaLabel?: string;

  partnerCtaHeading?: string;
  partnerCtaSubtitle?: string;
  partnerCtaCtaLabel?: string;
}

// -----------------------------------------------------------------------------
// Read
// -----------------------------------------------------------------------------

/**
 * Fetch the singleton document by its well-known id.
 *
 * Returns `null` when the singleton does not exist. The service
 * translates that to `HOMEPAGE_CONFIG_NOT_FOUND` (500) — a missing
 * singleton is a boot-time problem (the seed did not run), not a
 * runtime "not found" the caller can recover from.
 *
 * The `.lean<HomepageConfigRow | null>()` call is a type assertion,
 * not a projection — every field on the document is present in the
 * returned object.
 */
export async function findSingleton(): Promise<HomepageConfigRow | null> {
  const row = await HomepageConfig.findById(HOMEPAGE_CONFIG_SINGLETON_ID)
    .lean<HomepageConfigRow | null>()
    .exec();

  return row ?? null;
}

// -----------------------------------------------------------------------------
// Write
// -----------------------------------------------------------------------------

/**
 * Apply a partial update to the singleton document.
 *
 * Returns the updated row, or `null` if the singleton does not exist.
 * The service translates `null` to `HOMEPAGE_CONFIG_NOT_FOUND` (500)
 * — same diagnosis as the read path.
 *
 * `runValidators: true` fires the model's field-level validators on
 * the patched fields:
 *
 *   - `required` on every text field (a patch cannot clear a required
 *     field by setting it to `undefined`; the service's `buildPatch`
 *     already filters out `undefined` values, so this is a backstop
 *     for a direct repository caller).
 *
 *   - `minlength` / `maxlength` on every text field, including the
 *     `maxlength: 300` cap on `howItWorksImagePublicId`.
 *
 *   - The custom length-3 validator on `howItWorksSteps`.
 *
 *   - The `default: null` on `howItWorksImagePublicId` — NOT fired
 *     here (defaults apply on insert, not update), but the field
 *     accepts explicit `null` from the patch without complaint.
 *
 * NO `upsert: true`. See "WHY NO UPSERT ON THE WRITE PATH" in the
 * file header.
 */
export async function updateSingleton(
  patch: HomepageConfigPatch,
): Promise<HomepageConfigRow | null> {
  const updated = await HomepageConfig.findByIdAndUpdate(
    HOMEPAGE_CONFIG_SINGLETON_ID,
    { $set: patch },
    { returnDocument: 'after', runValidators: true },
  )
    .lean<HomepageConfigRow | null>()
    .exec();

  return updated ?? null;
}