/**
 * @businessplus/api -- admin-platform-config.repository
 *
 * Data access for the admin `/admin/platform-config` slice. ONE
 * collection (`platform_config`), ONE document (the singleton keyed
 * by `_id: 'singleton'`). Two operations: read the row, write a
 * patch to it.
 *
 * ─────────────────────────────────────────────────────────────────
 * THE SINGLETON IS SEED-OWNED
 * ─────────────────────────────────────────────────────────────────
 *
 *   `seed-config.ts` creates the singleton with launch-mode defaults
 *   and NEVER overwrites it on re-run (see that file's header
 *   "IDEMPOTENT — CREATE-ONLY"). That means:
 *
 *     - The repository never CREATES the singleton. There is no
 *       upsert-with-defaults path here. If the row is missing, that
 *       is a boot-time problem, and the SERVICE maps the null
 *       return to a specific domain error.
 *
 *     - The repository never assumes a default value for any field.
 *       Every column the service reads is a column the seed wrote
 *       (or a previous admin write updated). The model's schema
 *       defaults fill the flags on INSERT only; they do not apply
 *       to reads of a row that already exists.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY findById, NOT findOne({})
 * ─────────────────────────────────────────────────────────────────
 *
 *   The model doc-comments this as a design decision (see
 *   `PlatformConfig.model.ts` "WHY A SINGLETON WITH A STRING
 *   `_id`"). Short version: `findById('singleton')` is a single
 *   primary-key probe on the default `_id_` index — the fastest
 *   read MongoDB offers. `findOne({})` would be a collection scan
 *   whose result would require a "there had better be exactly one"
 *   assumption the caller has no way to enforce.
 *
 *   Same discipline as `Counter.model.ts` (Locked Decision #25).
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY THE WRITE IS A SINGLE findByIdAndUpdate
 * ─────────────────────────────────────────────────────────────────
 *
 *   The service computes a complete patch object (see
 *   `admin-platform-config.service.ts` for what it computes and
 *   why) and hands it here as `$set` fields. The repository does
 *   NOT:
 *
 *     - Compute the mode-to-flags preset. That is business logic.
 *     - Stamp `lastModeChangeByUserId` / `lastModeChangedAt`. The
 *       service controls the clock AND the "did the mode actually
 *       change?" decision — same discipline as
 *       `softDeleteMediaAsset` accepting `deletedAt` and
 *       `setActiveState` accepting `activatedAt`.
 *     - Validate the city slug. That requires a lookup into `cities`
 *       (see `admin-platform-config.service.ts` "WHY THE SERVICE
 *       VALIDATES defaultCitySlug") — a cross-collection read, not
 *       a write. The repository's job is one document.
 *
 *   The single `findByIdAndUpdate` call is atomic on the `_id:
 *   'singleton'` row. Two concurrent admin PATCHes are
 *   last-writer-wins — that is acceptable for a singleton config,
 *   and matches the "no optimistic concurrency" posture of every
 *   other admin write in the codebase.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY THE RETURN IS LEAN AND UNMAPPED
 * ─────────────────────────────────────────────────────────────────
 *
 *   Both functions return the raw document shape (`_id: string`,
 *   `Date` fields, etc.). The SERVICE is responsible for:
 *
 *     - Mapping `Date` -> ISO 8601 on the wire.
 *     - Mapping `_id: 'singleton'` -> `id: 'singleton'`.
 *     - Structuring the response into the `PlatformConfig` wire
 *       shape from `@businessplus/shared-types`.
 *
 *   Same separation as `admin-moderation.repository.ts` and every
 *   other admin repository in the codebase.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY PlatformConfigPatch IS NOT DERIVED FROM PlatformConfigRow
 * ─────────────────────────────────────────────────────────────────
 *
 *   The obvious shape would be:
 *
 *     type PlatformConfigPatch =
 *       Partial<Omit<PlatformConfigRow, '_id' | 'createdAt' | 'updatedAt'>>;
 *
 *   That DOES NOT WORK. `PlatformConfigRow` marks every field
 *   `readonly` (the codebase convention for read shapes — see
 *   handoff section 6.2). `Partial<T>` makes properties OPTIONAL,
 *   but it does NOT strip the `readonly` modifier. And `Omit<T, K>`
 *   preserves the modifiers of the keys it keeps. So a patch derived
 *   that way would inherit `readonly` on every field — and the
 *   service's `patch.platformMode = ...` assignments would all fail
 *   with TS2540 "Cannot assign to ... because it is a read-only
 *   property".
 *
 *   The correct fix is to write the patch type EXPLICITLY, with no
 *   `readonly`. The read shape stays readonly (correct for reads);
 *   the write shape is mutable (correct for what the service builds
 *   incrementally). The two shapes describe the same fields, but
 *   they describe them at different lifecycle stages — and the type
 *   system captures that difference.
 *
 *   If a field is added to `PlatformConfigRow`, it must ALSO be
 *   added here. The duplication is deliberate: it keeps the read
 *   shape's `readonly` guarantee separate from the write shape's
 *   mutability. A `-readonly` mapped type was considered and
 *   rejected — the explicit list is more readable, and the compiler
 *   catches a drifted key because the service's assignments would
 *   fail.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHAT THIS FILE DOES NOT DO
 * ─────────────────────────────────────────────────────────────────
 *
 *   - No caching. The service layer owns whatever caching it needs
 *     (the seed header mentions Redis; that is not this file's
 *     concern). A repository that caches would be a second source
 *     of truth for the row's freshness.
 *
 *   - No actor audit. Every other admin write in this codebase
 *     takes an `actorUserId` and currently discards it (see
 *     `admin-media.service.deleteMediaById` and
 *     `admin-moderation.service.reviewModeration`). The platform
 *     config write is DIFFERENT — it has a DEDICATED audit field
 *     (`lastModeChangeByUserId`) that is set ONLY when the mode
 *     changes, not on every patch. That distinction lives in the
 *     service, not here.
 *
 *   - No validation. Zod (controller) and the service's domain
 *     checks own validation. This file executes a write the caller
 *     has already vetted.
 */

import {
  PLATFORM_CONFIG_SINGLETON_ID,
  PlatformConfig,
} from '../../shared/models/PlatformConfig.model';

import type { MatchingWeights, PlatformMode } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────
// Public read shape
// ─────────────────────────────────────────────────────────────────

/**
 * The raw lean shape of the singleton document, as MongoDB stores
 * it. Date fields are `Date`, `_id` is the literal `'singleton'`
 * string. The SERVICE maps this to the wire `PlatformConfig` shape
 * (ISO strings, `id` field name).
 *
 * Field order matches the schema definition so a reader can diff
 * this interface against `PlatformConfigSchema` without scrolling.
 *
 * Every field is `readonly` — the codebase convention for shapes
 * that describe what a read returns. The corresponding WRITE shape
 * (`PlatformConfigPatch` below) is mutable; see the file header
 * "WHY PlatformConfigPatch IS NOT DERIVED FROM PlatformConfigRow".
 */
export interface PlatformConfigRow {
  readonly _id: string;

  readonly platformMode: PlatformMode;

  readonly isQuoteRequestFree: boolean;
  readonly subscriptionEnabled: boolean;
  readonly creditSystemEnabled: boolean;

  readonly defaultCitySlug: string;
  readonly defaultCurrency: string;
  readonly expectedQuoteCount: number;
  readonly leadExpiryHours: number;
  readonly quotationValidityDays: number;

  readonly matchingWeights: MatchingWeights;

  readonly enableOcrScan: boolean;
  readonly enableGuestQuoteRequests: boolean;
  readonly autoApproveProviders: boolean;

  readonly lastModeChangeByUserId: string | null;
  readonly lastModeChangedAt: Date | null;

  readonly createdAt: Date;
  readonly updatedAt: Date;
}

// ─────────────────────────────────────────────────────────────────
// Public write shape
// ─────────────────────────────────────────────────────────────────

/**
 * The patch the service hands the repository. Every field is
 * OPTIONAL; the service computes exactly the fields that should
 * change (including the three derived flags when the mode changes)
 * and passes them here.
 *
 * DELIBERATELY MUTABLE — every field is assignable. This is the
 * shape the service builds INCREMENTALLY (`patch.foo = ...`) inside
 * `buildPatch`. See the file header "WHY PlatformConfigPatch IS NOT
 * DERIVED FROM PlatformConfigRow" for why this is written out
 * explicitly rather than derived from the readonly row shape.
 *
 * `_id`, `createdAt`, and `updatedAt` are omitted:
 *
 *   - `_id` is the singleton key; it never changes.
 *   - `createdAt` is write-once; Mongoose's `timestamps: true`
 *     would reject an explicit set anyway.
 *   - `updatedAt` is auto-bumped by `timestamps: true` on every
 *     `findByIdAndUpdate`. Setting it here would fight the
 *     framework and produce a value that could differ from what
 *     the driver actually wrote.
 *
 * The service may include `lastModeChangeByUserId` and
 * `lastModeChangedAt` — but ONLY when the mode actually changes.
 * See `admin-platform-config.service.ts` "WHEN THE MODE METADATA
 * IS STAMPED".
 */
export interface PlatformConfigPatch {
  platformMode?: PlatformMode;

  isQuoteRequestFree?: boolean;
  subscriptionEnabled?: boolean;
  creditSystemEnabled?: boolean;

  defaultCitySlug?: string;
  defaultCurrency?: string;
  expectedQuoteCount?: number;
  leadExpiryHours?: number;
  quotationValidityDays?: number;

  matchingWeights?: MatchingWeights;

  enableOcrScan?: boolean;
  enableGuestQuoteRequests?: boolean;
  autoApproveProviders?: boolean;

  lastModeChangeByUserId?: string | null;
  lastModeChangedAt?: Date;
}

// ─────────────────────────────────────────────────────────────────
// Read
// ─────────────────────────────────────────────────────────────────

/**
 * Fetch the singleton row.
 *
 * Returns null when the document does not exist. That is a
 * boot-time problem, not a normal runtime state — the service maps
 * it to a specific domain error so the failure is loud rather than
 * silent.
 *
 * `.lean()` returns a plain object rather than a hydrated Mongoose
 * document. The service does not need virtuals, getters, or the
 * `save()` method; lean is faster and the shape is narrower.
 */
export async function findSingleton(): Promise<PlatformConfigRow | null> {
  const doc = await PlatformConfig.findById(PLATFORM_CONFIG_SINGLETON_ID)
    .lean<PlatformConfigRow | null>()
    .exec();

  return doc ?? null;
}

// ─────────────────────────────────────────────────────────────────
// Write
// ─────────────────────────────────────────────────────────────────

/**
 * Apply a patch to the singleton.
 *
 * Returns the updated row on success, or null when the document
 * does not exist (same "boot-time problem" as `findSingleton`; the
 * service maps it).
 *
 * `findByIdAndUpdate` is atomic on the singleton `_id` row: two
 * concurrent PATCHes serialize at the storage engine, and the
 * second sees the first's write. Last-writer-wins is the accepted
 * posture for this config (see the file header).
 *
 * `updatedAt` is bumped by Mongoose's `timestamps: true` — do NOT
 * include it in the patch. `returnDocument: 'after'` returns the post-write
 * document; the service maps it to the wire shape.
 *
 * An empty patch is legal and results in a no-op write (only
 * `updatedAt` bumps). The service filters empty patches before
 * calling here — see "WHY THE SERVICE FILTERS EMPTY PATCHES" in the
 * service file — but the repository does not reject one, because
 * "no fields changed" is a valid (if rare) outcome.
 */
export async function updateSingleton(
  patch: PlatformConfigPatch,
): Promise<PlatformConfigRow | null> {
  const doc = await PlatformConfig.findByIdAndUpdate(
    PLATFORM_CONFIG_SINGLETON_ID,
    { $set: patch },
    { returnDocument: 'after', lean: true, runValidators: true },
  ).exec();

  return (doc as PlatformConfigRow | null) ?? null;
}