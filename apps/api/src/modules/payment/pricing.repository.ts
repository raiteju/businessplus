/**
 * @businessplus/api -- pricing repository (data access)
 *
 * The single boundary between the pricing service and the
 * `pricing_catalogs` MongoDB collection. Same shape as every other
 * repository in the codebase (`payment.repository.ts`,
 * `geo.repository.ts`): no business logic, no `ApiError` throws,
 * plain async functions that return either a document or `null`.
 *
 * ─────────────────────────────────────────────────────────────────
 * SCOPE -- WHAT THIS REPOSITORY DOES AND DOES NOT EXPOSE
 * ─────────────────────────────────────────────────────────────────
 *
 *   Exposes only the two operations the payment slice actually
 *   needs today:
 *
 *     findActiveByCountryId(countryId)   -- the public read
 *     upsertByCountryId(input)           -- the seed write
 *
 *   The admin console (Phase 13c, future slice) will add:
 *
 *     findByCountryId(countryId)          -- read drafts / any state
 *     listAll()                           -- admin list view
 *     setActiveState(countryId, ...)      -- activate / deactivate
 *     bumpVersion(countryId, ...)         -- version management
 *
 *   These are NOT added here speculatively. The discipline: add a
 *   repository method when a caller exists for it. A method with no
 *   caller is dead code that drifts.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY NO `ApiError` THROWS
 * ─────────────────────────────────────────────────────────────────
 *
 *   Repository functions return `null` for "not found" and let the
 *   service layer decide whether that is a 404, a 400, or a normal
 *   business state. The pricing service treats `findActiveByCountryId`
 *   returning `null` as a legitimate business condition (a country
 *   without a live catalog), not an error. Throwing here would force
 *   the service to catch a case that is not exceptional.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY `upsert` INSTEAD OF CREATE + UPDATE
 * ─────────────────────────────────────────────────────────────────
 *
 *   The seed script (`seed-pricing.ts`) must be re-runnable. A
 *   developer who edits a seed price and re-runs the seed expects
 *   the DB to reflect the new value, not to see a duplicate-key
 *   error from the `countryId` unique index.
 *
 *   `findOneAndUpdate({ countryId }, { ... }, { upsert: true, returnDocument: 'after' })`
 *   is a single round-trip that either updates the existing document
 *   or inserts a new one, atomically. The unique index protects
 *   against a concurrent upsert from another process -- if two seeds
 *   run in parallel, one wins and the other gets E11000, which the
 *   seed script can safely ignore (the intended state is already
 *   written).
 *
 *   The repository does NOT decide the `version` bump. That is the
 *   service's or the seed's job. This function writes exactly the
 *   `version` it is handed -- dumb data-layer discipline.
 *
 * ─────────────────────────────────────────────────────────────────
 * LEAN DOCUMENTS -- WHY NOT HYDRATED
 * ─────────────────────────────────────────────────────────────────
 *
 *   Every read here uses `.lean<LeanPricingCatalog>()`. Hydrated
 *   Mongoose documents carry `$set`, `$isNew`, `save()`, and a
 *   prototype chain -- none of which the callers use. The service
 *   reads fields and constructs wire responses. Lean documents are
 *   plain JS objects, roughly 5x cheaper to construct and 3x smaller
 *   in memory.
 *
 *   The rule, applied across every repository in the codebase: reads
 *   are lean; writes return the freshly-written lean doc (via
 *   `returnDocument: 'after'` on `findOneAndUpdate`). No caller of a repository
 *   method should ever receive a hydrated document.
 */

import { Types } from 'mongoose';

import { PricingCatalog } from '../../shared/models/PricingCatalog.model';

import type {
  CreditPackSubdoc,
  PricingCatalogSchema,
  SubscriptionTierSubdoc,
  TaxConfigurationSubdoc,
} from '../../shared/models/PricingCatalog.model';
import type { CurrencyCode } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────
// Lean document type
//
// The shape every read returns. Re-exported so the service layer
// types its variables against this rather than against the model's
// hydrated type.
//
// `_id` is explicitly included because `.lean()` preserves it and
// the service converts it to `id` on the wire (via toString()).
// ─────────────────────────────────────────────────────────────────

export type LeanPricingCatalog = PricingCatalogSchema & {
  readonly _id: Types.ObjectId;
};

// ─────────────────────────────────────────────────────────────────
// Input type for upsert
//
// Deliberately distinct from `LeanPricingCatalog`:
//   - No `_id` (Mongoose generates it on insert)
//   - No `createdAt` / `updatedAt` (Mongoose timestamps manage them)
//   - `countryId` is a string (caller-friendly); the repository
//     converts to ObjectId internally
//
// The service / seed builds this; the repository writes it verbatim.
// ─────────────────────────────────────────────────────────────────

export interface UpsertPricingCatalogInput {
  /** The Country this catalog prices for. Converted to ObjectId. */
  readonly countryId: string;

  /** Denormalized currency. Must match the parent Country's currency. */
  readonly currency: CurrencyCode;

  /** Whether credit purchases are enabled for this country. */
  readonly creditPurchaseEnabled: boolean;

  /** Whether subscriptions are enabled for this country. */
  readonly subscriptionEnabled: boolean;

  /** The credit packs available. Empty when creditPurchaseEnabled is false. */
  readonly creditPacks: readonly CreditPackSubdoc[];

  /** The subscription tiers available. Empty when subscriptionEnabled is false. */
  readonly subscriptions: readonly SubscriptionTierSubdoc[];

  /** The country's tax configuration. */
  readonly tax: TaxConfigurationSubdoc;

  /** Whether this catalog is live. See the model's header for draft vs live. */
  readonly isActive: boolean;

  /**
   * The version number to write. The seed passes `1`; a future admin
   * bump path passes `current + 1`. This function does NOT increment
   * -- it writes exactly what it is given.
   */
  readonly version: number;

  /** When this version went live. Null while in draft. */
  readonly activatedAt: Date | null;

  /** Admin User id (as string) who last edited. Null from seed scripts. */
  readonly updatedBy: string | null;
}

// ─────────────────────────────────────────────────────────────────
// Public reads
// ─────────────────────────────────────────────────────────────────

/**
 * Fetch the ACTIVE pricing catalog for a country. Returns `null`
 * when:
 *
 *   - No catalog document exists for the country (seed never ran, or
 *     admin never created one), OR
 *   - A catalog exists but `isActive: false` (draft state -- admin
 *     is still preparing prices).
 *
 * From the caller's perspective, both cases mean "cannot purchase in
 * this country yet". The service maps `null` to a
 * `PricingUnavailableReason.CATALOG_MISSING` response.
 *
 * The `isActive: true` filter is applied at the DB layer (not in
 * JavaScript) so the query hits the `{ isActive: 1 }` index when
 * the countryId probe misses. In practice the `{ countryId: 1 }`
 * unique index drives the query -- it identifies at most one
 * document, and the isActive check is a cheap post-filter on that
 * single hit.
 *
 * @param countryId - the ObjectId string of the Country. Invalid
 *                    ObjectIds return `null` rather than throwing --
 *                    a malformed ID is indistinguishable from a
 *                    missing catalog from the caller's perspective.
 */
export async function findActiveByCountryId(
  countryId: string,
): Promise<LeanPricingCatalog | null> {
  if (!Types.ObjectId.isValid(countryId)) {
    return null;
  }

  const doc = await PricingCatalog.findOne({
    countryId: new Types.ObjectId(countryId),
    isActive: true,
  })
    .lean<LeanPricingCatalog>()
    .exec();

  return doc;
}

// ─────────────────────────────────────────────────────────────────
// Public writes
// ─────────────────────────────────────────────────────────────────

/**
 * Insert or replace the pricing catalog for a country. Idempotent --
 * running twice with identical input produces the same document (a
 * second write of the same values is a no-op at the DB level; Mongo
 * still records the write, but the resulting state is identical).
 *
 * The `countryId` unique index makes this the ONLY safe write path
 * for a catalog. A raw `insertOne` would throw E11000 on a re-run.
 *
 * Returns the freshly-written lean document. Callers should not
 * assume the returned `_id` matches any prior `_id` -- an upsert
 * that creates a new document gets a new `_id`, an upsert that
 * updates an existing one keeps the original.
 *
 * Concurrency: two simultaneous upserts on the same country race at
 * the unique index. One succeeds, the other throws E11000. Callers
 * that need concurrency safety (the seed script) should catch
 * E11000 and treat it as success -- the intended state is present.
 * This repository deliberately does NOT catch and swallow the
 * error, because swallowing it in the general case would hide a
 * genuinely duplicated write from a buggy caller.
 */
export async function upsertByCountryId(
  input: UpsertPricingCatalogInput,
): Promise<LeanPricingCatalog> {
  const doc = await PricingCatalog.findOneAndUpdate(
    { countryId: new Types.ObjectId(input.countryId) },
    {
      $set: {
        currency: input.currency,
        creditPurchaseEnabled: input.creditPurchaseEnabled,
        subscriptionEnabled: input.subscriptionEnabled,
        creditPacks: input.creditPacks,
        subscriptions: input.subscriptions,
        tax: input.tax,
        isActive: input.isActive,
        version: input.version,
        activatedAt: input.activatedAt,
        updatedBy: input.updatedBy,
      },
      // `$setOnInsert` only applies on the insert branch of the
      // upsert. `countryId` is part of the filter so it is set
      // automatically on insert, but being explicit here documents
      // the shape and makes future readers see the field even when
      // they grep for `$set`.
      $setOnInsert: {
        countryId: new Types.ObjectId(input.countryId),
      },
    },
    {
      upsert: true,
      returnDocument: 'after',      // return the written doc, not the pre-image
      lean: true,     // return a plain object, not a hydrated doc
    },
  ).exec();

  // `findOneAndUpdate` with `upsert: true, returnDocument: 'after'` guarantees a
  // non-null return UNLESS the write was a write-concern rejection
  // (which throws, not returns null). The `!` is safe here -- but
  // we write the check explicitly rather than use `!` so a future
  // refactor that changes the options cannot silently produce
  // `null as LeanPricingCatalog`.
  if (doc === null) {
    // Unreachable with the options above. If it ever runs, the
    // caller sees a clear runtime signal rather than a downstream
    // null-dereference with no context.
    throw new Error(
      'pricing.repository.upsertByCountryId: findOneAndUpdate returned null ' +
        'despite upsert:true, new:true. This indicates a Mongoose version ' +
        'mismatch or a driver-level anomaly -- check the mongoose version ' +
        'in apps/api/package.json against the driver release notes.',
    );
  }

  return doc;
}