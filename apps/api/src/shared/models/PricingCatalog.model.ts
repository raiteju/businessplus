/**
 * @businessplus/api -- PricingCatalog model
 *
 * Mongoose schema and model for the `pricing_catalogs` collection.
 * ONE document per Country. Holds that country's complete price
 * book: credit pack sizes and prices, subscription tier prices per
 * billing period, tax configuration, and the activation state that
 * gates whether the country's providers can purchase at all.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY ONE DOCUMENT PER COUNTRY
 * ─────────────────────────────────────────────────────────────────
 *
 *   Pricing is a country-level decision -- see the wire contract in
 *   `packages/shared-types/src/pricing.ts` for the full rationale.
 *   The natural home for a country's price book is a document keyed
 *   by that country, exactly parallel to how `City` is keyed by
 *   `countryId` and how `PlatformConfig` is a singleton keyed by a
 *   well-known ID.
 *
 *   The unique index on `countryId` enforces at the database level
 *   what the application layer assumes: two PricingCatalog documents
 *   for the same country is a data-integrity error, not a state the
 *   code should defensively handle.
 *
 *   Unlike `PlatformConfig` (which uses a STRING `_id` because there
 *   is exactly one document ever), this collection uses a normal
 *   ObjectId `_id`. The `countryId` reference is what identifies the
 *   document semantically; the `_id` is just the primary key.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY PRICES ARE EMBEDDED ARRAYS (NOT SEPARATE COLLECTIONS)
 * ─────────────────────────────────────────────────────────────────
 *
 *   `creditPacks` and `subscriptions` are value objects that live
 *   and die with the catalog. They have:
 *
 *     - No identity of their own (a "25-credit pack" has no _id)
 *     - No lifecycle independent of the parent (editing a price is
 *       editing the catalog, not "updating a pack document")
 *     - No cross-references from other collections
 *
 *   The universal rule: embed when the child cannot meaningfully
 *   exist without the parent. A `PricingCatalog` without packs is
 *   not a catalog. A `CreditPack` without a catalog is meaningless.
 *   Embedding is correct.
 *
 *   The alternative -- a `credit_packs` collection with a `countryId`
 *   foreign key -- would:
 *
 *     1. Require two reads to render the provider credits page
 *        (catalog + packs) instead of one.
 *     2. Allow a state where a catalog exists with zero packs,
 *        which is never a valid business configuration.
 *     3. Add a migration risk: renaming a pack field means touching
 *        a whole collection, not one document per country.
 *
 *   The `_id: false` on both sub-schemas matches the pattern in
 *   `money.schema.ts` -- value objects do not get their own `_id`.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY `currency` IS DENORMALIZED FROM Country
 * ─────────────────────────────────────────────────────────────────
 *
 *   The authoritative currency lives on `Country.currency` (per the
 *   Country model's own header: "currency lives on Country, not
 *   City"). This schema duplicates it.
 *
 *   The duplication is deliberate:
 *
 *     1. The provider credits page does `findOne({ countryId })` and
 *        immediately has `currency` for rendering prices. Without
 *        the field, every render would need a second read of the
 *        Country collection -- a JOIN that MongoDB does not do
 *        cheaply.
 *
 *     2. `currency` is a snapshot. If an admin accidentally changes
 *        `Country.currency`, existing catalogs continue to show the
 *        currency they were priced in until the admin explicitly
 *        re-prices. This is the correct behavior: changing a
 *        country's currency is not a silent operation, it invalidates
 *        every number in the catalog.
 *
 *     3. The wire contract (`PricingCatalogResponse.currency`) reads
 *        from this field, not from Country. If they ever diverge,
 *        the catalog wins because it is what the customer was
 *        actually charged in.
 *
 *   The service layer is responsible for keeping the two in sync on
 *   initial insert: `currency` must match the parent `Country`'s
 *   currency at creation time. A future admin console may allow
 *   them to diverge (a currency migration is a legitimate operation)
 *   -- this schema allows that without a migration.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY `version` IS A MONOTONIC INTEGER, AND WHY HISTORY IS EMBEDDED
 * ─────────────────────────────────────────────────────────────────
 *
 *   When an admin changes Full tier from AED 99 to AED 129, existing
 *   subscribers must keep paying AED 99 until their next renewal.
 *   New subscribers pay AED 129.
 *
 *   The mechanism: every `Order` snapshots the catalog's `version` at
 *   CHECKOUT time (`Order.pricingCatalogVersion`). When support asks
 *   "what price did this customer agree to?", the version number is
 *   the reference that answers the question.
 *
 *   A version NUMBER alone is useless without a version STORE. If
 *   the catalog only ever held the current price book, an order at
 *   v3 could not be reconstructed once v4 shipped. So this schema
 *   carries BOTH:
 *
 *     - `version` -- the current version, a monotonic counter
 *     - `versions[]` -- the complete history, one entry per
 *                       activation, indexed by the `version` field
 *                       inside each entry
 *
 *   The invariant the service layer maintains:
 *
 *     - `versions[]` contains exactly one entry per version number
 *       that has ever been ACTIVE for this catalog.
 *     - The entry with `version === this.version` (i.e. the last
 *       element of the array, by construction) has contents that
 *       MATCH the current top-level fields while the catalog is
 *       active.
 *     - Draft edits do NOT touch `versions[]`. A draft is an
 *       uncommitted proposal; only ACTIVATION writes a new entry.
 *       Deactivate-edit-reactivate therefore produces exactly one
 *       new entry per activation -- which is the whole point of the
 *       PATCH-draft-only restriction documented in
 *       `admin-pricing.service.ts`.
 *
 *   WHY EMBEDDED (NOT A SEPARATE `pricing_catalog_versions` COLLECTION)
 *
 *     Every historical version is read TOGETHER with its parent
 *     catalog. The only query is "give me version N of catalog X" --
 *     and X is already loaded because the caller found the catalog by
 *     countryId first. Embedding collapses that to zero extra reads.
 *
 *     A separate collection would add:
 *
 *       1. A cross-collection consistency invariant: the parent's
 *          `version` field and the child's max `version` must agree,
 *          forever, across every code path that touches either.
 *       2. A two-document write on every activation (parent updated +
 *          child inserted), which cannot be atomic without a
 *          transaction and would introduce a window where the parent
 *          points at a version the child does not yet have.
 *       3. A new collection to migrate, index, seed, and monitor for
 *          a shape that will accumulate at most a few dozen rows per
 *          country over the platform's lifetime.
 *
 *     The size argument (16 MB document cap) is not a real
 *     constraint at this scale: each version sub-document is roughly
 *     400 bytes, so a country would need tens of thousands of
 *     activations to approach the limit. If that ever became true
 *     (it will not), older versions could be pruned to a cold
 *     collection without changing the wire contract -- the contract
 *     promises only that a version NUMBER exists, not where history
 *     is stored.
 *
 *     This matches the industry pattern (Stripe Prices, Shopify
 *     Markets): history lives attached to the current record because
 *     the two are always read together and always changed together.
 *
 *   NULLABILITY / LEGACY ROWS
 *
 *     Catalogs created before `versions[]` shipped will have an
 *     empty array. A one-shot backfill script
 *     (`backfill-pricing-catalog-versions.ts`) seeds each existing
 *     catalog with a single entry representing its current state at
 *     its current version. After the backfill, the invariant holds
 *     for every document.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY `isActive` AND `activatedAt` (DRAFT VS LIVE)
 * ─────────────────────────────────────────────────────────────────
 *
 *   Admin workflow for adding a new country:
 *
 *     1. Create the Country document (isActive: false on Country).
 *     2. Create the City documents under it.
 *     3. Create the PricingCatalog document. `isActive: false`,
 *        `activatedAt: null`, `version: 1`. Fill in prices.
 *     4. Review prices. Adjust if needed. Still `isActive: false`.
 *     5. Flip `isActive: true` on the catalog AND on the Country in
 *        one atomic operation (via the admin console).
 *
 *   During steps 3-4, providers in that country see "Pricing coming
 *   soon" -- the catalog exists but is not live. This is the DRAFT
 *   state.
 *
 *   After step 5, providers see the full purchase flow.
 *
 *   Why a boolean AND a timestamp (not just a timestamp)?
 *   Because "is this catalog live?" must be answerable without
 *   timestamp arithmetic. `isActive` is a direct field read;
 *   `activatedAt !== null` requires checking a nullable Date. The
 *   redundant fields are the standard pattern for a state that is
 *   queried on every public read.
 *
 *   `activatedAt` is required when `isActive: true` -- enforced by
 *   the service layer, not by schema-level validators (cross-field
 *   validation via `schema.pre('validate')` would add complexity for
 *   a rule the service already owns).
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY FEATURE TOGGLES ARE PER-COUNTRY
 * ─────────────────────────────────────────────────────────────────
 *
 *   `creditPurchaseEnabled` and `subscriptionEnabled` are booleans
 *   on this document, NOT on `PlatformConfig`.
 *
 *   The reason is market-by-market rollout:
 *
 *     - UAE launches with both credits and subscriptions enabled.
 *     - Nepal launches with credits enabled, subscriptions disabled
 *       (we want to validate credit demand before committing to a
 *       monthly billing relationship in an unproven market).
 *     - When Nepal's subscription pricing is validated, admin flips
 *       the toggle and existing providers immediately see the
 *       subscription page.
 *
 *   A single platform-wide toggle would force all markets to
 *   progress in lockstep -- which is exactly what a multi-market
 *   product must avoid. Each market's rollout pace is independent.
 *
 *   The service layer enforces the cross-field rules:
 *
 *     - `creditPurchaseEnabled: true` requires `creditPacks.length > 0`.
 *     - `subscriptionEnabled: true` requires `subscriptions.length === 2`
 *       (both 'limited' and 'full' tiers present).
 *
 *   These are business rules, not data-shape rules, so they live in
 *   the service, not in `schema.pre('validate')` hooks. The schema
 *   validates each field in isolation; the service validates the
 *   combinations.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY TAX IS EMBEDDED
 * ─────────────────────────────────────────────────────────────────
 *
 *   Tax treatment varies by country (UAE 5% VAT, Nepal 13% VAT,
 *   India 18% GST, Germany 19% MwSt, US sales tax varies by state).
 *   It is a property OF a country's catalog, not a global setting.
 *
 *   See `packages/shared-types/src/pricing.ts` for the full rationale
 *   on tax-as-first-class. This schema embeds the three fields
 *   (`mode`, `rateBasisPoints`, `label`) as a single sub-document
 *   with `_id: false`.
 *
 *   The rate is stored in BASIS POINTS (100 = 1%) to keep money math
 *   in exact integers. `(amountMinor * rateBps) / 10000` is exact
 *   arithmetic with no floating-point error.
 *
 * ─────────────────────────────────────────────────────────────────
 * INDEXES
 * ─────────────────────────────────────────────────────────────────
 *
 *   - { countryId: 1 } unique -- enforces one catalog per country.
 *                               This is the primary lookup: every
 *                               provider credits / subscription
 *                               page read starts with this probe.
 *
 *   - { isActive: 1 }        -- admin console lists "which countries
 *                               have an active catalog?"; also used
 *                               by any batch operation that iterates
 *                               live catalogs.
 *
 *   NO INDEX on `versions[]`. Historical lookups are sub-array scans
 *   on an already-loaded document, not cross-document queries. The
 *   array is bounded by activation count (single digits per year for
 *   a mature market) so a linear scan is faster than an index seek.
 *
 *   Built explicitly by `seed-pricing.ts` via
 *   `PricingCatalog.createIndexes()`. With `autoIndex: false` in
 *   production, Mongoose does NOT build them at boot.
 *
 * ─────────────────────────────────────────────────────────────────
 * ESM IMPORT NOTE
 * ─────────────────────────────────────────────────────────────────
 *
 *   See User.model.ts. Access `models` via the default mongoose
 *   import; named `models` export is type-only in Mongoose 8.
 */

import mongoose, {
  model,
  Schema,
  type HydratedDocument,
  type Model,
  type Types,
} from 'mongoose';

import type {
  CurrencyCode,
  PayableSubscriptionTier,
  TaxMode,
} from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────
// Enumerations
//
// Declared as literals so runtime validation works even if
// shared-types is mid-refactor. `satisfies` catches typos against
// the canonical unions at compile time.
// ─────────────────────────────────────────────────────────────────

const TAX_MODES = ['inclusive', 'exclusive'] as const satisfies readonly TaxMode[];

const PAYABLE_TIERS = ['limited', 'full'] as const satisfies readonly PayableSubscriptionTier[];

// ─────────────────────────────────────────────────────────────────
// Sub-schema: CreditPack
//
// Value object -- no identity. `_id: false`.
//
// `size` is the number of credits granted on successful payment.
// `amountMinor` is the price in the catalog's currency, in minor
// units. `popular` drives a "Most popular" badge on the frontend;
// at most one pack per catalog should be marked.
// ─────────────────────────────────────────────────────────────────

export interface CreditPackSubdoc {
  readonly size: number;
  readonly amountMinor: number;
  readonly popular: boolean;
}

const creditPackSchema = new Schema<CreditPackSubdoc>(
  {
    size: {
      type: Number,
      required: [true, 'credit pack size is required'],
      min: [1, 'credit pack size must be at least 1'],
      validate: {
        validator: (v: number): boolean => Number.isInteger(v),
        message: 'credit pack size must be an integer',
      },
    },
    amountMinor: {
      type: Number,
      required: [true, 'credit pack amountMinor is required'],
      min: [0, 'credit pack amountMinor must be >= 0'],
      validate: {
        validator: (v: number): boolean => Number.isInteger(v),
        message: 'credit pack amountMinor must be an integer (minor units)',
      },
    },
    popular: {
      type: Boolean,
      required: true,
      default: false,
    },
  },
  { _id: false },
);

// ─────────────────────────────────────────────────────────────────
// Sub-schema: SubscriptionTier
//
// Value object -- no identity. `_id: false`.
//
// One entry per purchasable tier ('limited' | 'full'). All three
// billing periods are required -- see the wire contract for why we
// do not support partial period availability yet (YAGNI).
// ─────────────────────────────────────────────────────────────────

export interface SubscriptionTierSubdoc {
  readonly tier: PayableSubscriptionTier;
  readonly monthly: number;
  readonly quarterly: number;
  readonly yearly: number;
}

const subscriptionTierSchema = new Schema<SubscriptionTierSubdoc>(
  {
    tier: {
      type: String,
      required: [true, 'subscription tier is required'],
      enum: {
        values: PAYABLE_TIERS,
        message: 'subscription tier must be one of: {VALUES}',
      },
    },
    monthly: {
      type: Number,
      required: [true, 'monthly price is required'],
      min: [0, 'monthly price must be >= 0'],
      validate: {
        validator: (v: number): boolean => Number.isInteger(v),
        message: 'monthly price must be an integer (minor units)',
      },
    },
    quarterly: {
      type: Number,
      required: [true, 'quarterly price is required'],
      min: [0, 'quarterly price must be >= 0'],
      validate: {
        validator: (v: number): boolean => Number.isInteger(v),
        message: 'quarterly price must be an integer (minor units)',
      },
    },
    yearly: {
      type: Number,
      required: [true, 'yearly price is required'],
      min: [0, 'yearly price must be >= 0'],
      validate: {
        validator: (v: number): boolean => Number.isInteger(v),
        message: 'yearly price must be an integer (minor units)',
      },
    },
  },
  { _id: false },
);

// ─────────────────────────────────────────────────────────────────
// Sub-schema: TaxConfiguration
//
// Value object -- no identity. `_id: false`.
//
// `rateBasisPoints` is the rate in BASIS POINTS (100 = 1%). See the
// file header "WHY TAX IS EMBEDDED" section for the full rationale
// on integer arithmetic for money.
// ─────────────────────────────────────────────────────────────────

export interface TaxConfigurationSubdoc {
  readonly mode: TaxMode;
  readonly rateBasisPoints: number;
  readonly label: string;
}

const taxConfigurationSchema = new Schema<TaxConfigurationSubdoc>(
  {
    mode: {
      type: String,
      required: [true, 'tax mode is required'],
      enum: {
        values: TAX_MODES,
        message: 'tax mode must be one of: {VALUES}',
      },
    },
    rateBasisPoints: {
      type: Number,
      required: [true, 'tax rateBasisPoints is required'],
      min: [0, 'tax rateBasisPoints must be >= 0'],
      // 10000 bp = 100%. Anything higher is a data-entry error (a
      // 1000% tax rate is not a real thing). Upper bound guards
      // against a mis-typed decimal (e.g. entering 5000 meaning 5%
      // but the field expects basis points, so 50% would be entered
      // as 5000 -- this catches the 100x case at 100%+).
      max: [10000, 'tax rateBasisPoints must be <= 10000 (100%)'],
      validate: {
        validator: (v: number): boolean => Number.isInteger(v),
        message: 'tax rateBasisPoints must be an integer',
      },
    },
    label: {
      type: String,
      required: [true, 'tax label is required'],
      trim: true,
      minlength: [1, 'tax label cannot be empty'],
      maxlength: [40, 'tax label must be at most 40 characters'],
    },
  },
  { _id: false },
);

// ─────────────────────────────────────────────────────────────────
// Sub-schema: PricingCatalogVersion
//
// Value object -- no identity. `_id: false`.
//
// One entry per ACTIVATION. Written by the service layer in
// `admin-pricing.service.activateCatalog`, immediately before the
// top-level `version` is bumped and `isActive` is flipped to true.
//
// WHY THIS EXISTS
//
//   `Order.pricingCatalogVersion` is a reference, not a source of
//   truth. Without a stored snapshot per version, the reference
//   points at nothing once the catalog has moved on. This
//   sub-schema is what makes the reference resolvable, forever.
//
// WHY THE CONTENTS ARE A FULL COPY (not a diff)
//
//   A diff would require replaying every prior version to
//   reconstruct version N, which is brittle (a corrupted middle
//   version breaks every later lookup) and slow (N reads to answer
//   one question). A full snapshot is a self-contained record: the
//   entry with `version === N` fully describes the price book at
//   version N, with no dependency on any other entry.
//
// WHY `activatedAt` IS REQUIRED HERE (not nullable like the parent's)
//
//   The parent's `activatedAt` is null while the catalog is in
//   DRAFT. But a version entry only ever exists for a version that
//   WAS active -- if it was never activated, there is nothing to
//   snapshot. So by construction, every entry in this array has a
//   real activation timestamp.
// ─────────────────────────────────────────────────────────────────

export interface PricingCatalogVersionSubdoc {
  /** The version number this snapshot represents. Starts at 1. */
  readonly version: number;

  /**
   * When this version went live. Non-null by construction -- see the
   * sub-schema header "WHY `activatedAt` IS REQUIRED HERE".
   */
  readonly activatedAt: Date;

  /** Snapshot of `creditPurchaseEnabled` as of this activation. */
  readonly creditPurchaseEnabled: boolean;

  /** Snapshot of `subscriptionEnabled` as of this activation. */
  readonly subscriptionEnabled: boolean;

  /**
   * Full copy of the credit packs as of this activation. Uses the
   * same `creditPackSchema` as the parent so a pack definition can
   * never drift between "current" and "historical" shapes.
   */
  readonly creditPacks: CreditPackSubdoc[];

  /**
   * Full copy of the subscription tiers as of this activation. Same
   * schema-sharing rationale as `creditPacks`.
   */
  readonly subscriptions: SubscriptionTierSubdoc[];

  /**
   * Snapshot of the tax configuration as of this activation. Tax
   * rates are legally part of what the customer agreed to pay, so
   * historical accuracy matters here as much as for prices.
   */
  readonly tax: TaxConfigurationSubdoc;
}

const pricingCatalogVersionSchema = new Schema<PricingCatalogVersionSubdoc>(
  {
    version: {
      type: Number,
      required: [true, 'version entry must carry its version number'],
      min: [1, 'version entry must be >= 1'],
      validate: {
        validator: (v: number): boolean => Number.isInteger(v),
        message: 'version entry must be an integer',
      },
    },
    activatedAt: {
      type: Date,
      required: [true, 'version entry must carry its activation date'],
    },
    creditPurchaseEnabled: {
      type: Boolean,
      required: true,
    },
    subscriptionEnabled: {
      type: Boolean,
      required: true,
    },
    creditPacks: {
      type: [creditPackSchema],
      default: [],
    },
    subscriptions: {
      type: [subscriptionTierSchema],
      default: [],
    },
    tax: {
      type: taxConfigurationSchema,
      required: true,
    },
  },
  { _id: false },
);

// ─────────────────────────────────────────────────────────────────
// Document interface
// ─────────────────────────────────────────────────────────────────

export interface PricingCatalogSchema {
  /** MongoDB primary key. Serialized to `id` via the id virtual. */
  _id: Types.ObjectId;

  /**
   * The country this catalog prices for. Unique -- see the file
   * header "WHY ONE DOCUMENT PER COUNTRY".
   */
  countryId: Types.ObjectId;

  /**
   * The currency every `amountMinor` in this document is expressed
   * in. Denormalized from `Country.currency` -- see the file header
   * "WHY `currency` IS DENORMALIZED FROM Country".
   */
  currency: CurrencyCode;

  /**
   * Whether providers in this country can buy credit packs today.
   *
   * When `false`, the credits page shows a "coming soon" state with
   * `PricingUnavailableReason.FEATURE_DISABLED`. See the file header
   * "WHY FEATURE TOGGLES ARE PER-COUNTRY".
   */
  creditPurchaseEnabled: boolean;

  /**
   * Whether providers in this country can subscribe today. Independent
   * of `creditPurchaseEnabled` -- a country can offer one and not
   * the other during staged rollout. See the file header.
   */
  subscriptionEnabled: boolean;

  /**
   * The credit packs available for purchase in this country, in
   * display order. Empty when `creditPurchaseEnabled: false`; must
   * be non-empty when it is `true` (enforced by the service layer,
   * not by schema-level cross-field validation).
   */
  creditPacks: CreditPackSubdoc[];

  /**
   * The subscription tiers available in this country, in display
   * order. Empty when `subscriptionEnabled: false`; must contain
   * BOTH 'limited' and 'full' when it is `true` (enforced by the
   * service layer).
   */
  subscriptions: SubscriptionTierSubdoc[];

  /**
   * Tax configuration for this country. See the file header "WHY
   * TAX IS EMBEDDED".
   */
  tax: TaxConfigurationSubdoc;

  /**
   * Whether this catalog is live. See the file header "WHY `isActive`
   * AND `activatedAt` (DRAFT VS LIVE)".
   */
  isActive: boolean;

  /**
   * Monotonically increasing version of this price book. Starts at 1
   * for the initial seed. Bumped by the admin console on every
   * activation. Orders snapshot this value at checkout time so a
   * mid-flight price change never rewrites an existing agreement.
   * See the file header "WHY `version` IS A MONOTONIC INTEGER, AND
   * WHY HISTORY IS EMBEDDED".
   */
  version: number;

  /**
   * Complete activation history, one entry per version that has ever
   * been ACTIVE for this catalog. The last entry (by construction)
   * matches the current top-level fields while the catalog is
   * active; earlier entries are immutable snapshots.
   *
   * Draft edits do NOT touch this array -- only activation writes a
   * new entry. This is what makes `Order.pricingCatalogVersion`
   * resolvable: the caller reads the Order, gets an integer N, and
   * looks up `versions.find(v => v.version === N)` on the parent
   * catalog.
   *
   * See the file header for the full rationale, including why this
   * is embedded rather than a separate collection.
   */
  versions: PricingCatalogVersionSubdoc[];

  /**
   * When the current version went live. `null` while the catalog is
   * in draft. Required (non-null) when `isActive: true` -- enforced
   * by the service layer.
   */
  activatedAt: Date | null;

  /**
   * The admin User _id (as a String for the same audit-only reason
   * as `PlatformConfig.lastModeChangeByUserId`) who last edited this
   * catalog. Null when the catalog was created by a seed script.
   */
  updatedBy: string | null;

  /** Auto-populated by Mongoose `timestamps: true`. */
  createdAt: Date;

  /** Auto-populated by Mongoose `timestamps: true`. */
  updatedAt: Date;
}

export type PricingCatalogDocument = HydratedDocument<PricingCatalogSchema>;
export type PricingCatalogModel = Model<PricingCatalogSchema>;

// ─────────────────────────────────────────────────────────────────
// Schema definition
// ─────────────────────────────────────────────────────────────────

const pricingCatalogSchema = new Schema<PricingCatalogSchema>(
  {
    countryId: {
      type: Schema.Types.ObjectId,
      ref: 'Country',
      required: [true, 'countryId is required'],
    },
    currency: {
      type: String,
      required: [true, 'currency is required'],
      // The enum is enforced at the application level (the service
      // resolves currency from Country, which itself validates the
      // enum). We deliberately do NOT hard-code the currency list
      // here -- adding a new currency (INR, EUR, GBP) should require
      // editing exactly ONE file (`shared-types/src/currency.ts`)
      // and then re-seeding. Duplicating the enum here would double
      // the maintenance surface for what is fundamentally a
      // one-source-of-truth value.
      //
      // If a malformed currency value ever lands here (bad migration,
      // manual DB edit), the wire contract's `CurrencyCode` type
      // will reject it at the API response boundary and the
      // frontend will fail to render -- a loud failure, which is
      // what we want.
      uppercase: true,
      trim: true,
      minlength: [3, 'currency must be a 3-letter ISO code'],
      maxlength: [3, 'currency must be a 3-letter ISO code'],
    },
    creditPurchaseEnabled: {
      type: Boolean,
      required: true,
      default: false,
    },
    subscriptionEnabled: {
      type: Boolean,
      required: true,
      default: false,
    },
    creditPacks: {
      type: [creditPackSchema],
      default: [],
    },
    subscriptions: {
      type: [subscriptionTierSchema],
      default: [],
    },
    tax: {
      type: taxConfigurationSchema,
      required: [true, 'tax configuration is required'],
    },
    isActive: {
      type: Boolean,
      required: true,
      default: false,
    },
    version: {
      type: Number,
      required: true,
      default: 1,
      min: [1, 'version must be at least 1'],
      validate: {
        validator: (v: number): boolean => Number.isInteger(v),
        message: 'version must be an integer',
      },
    },
    versions: {
      type: [pricingCatalogVersionSchema],
      default: [],
    },
    activatedAt: {
      type: Date,
      default: null,
    },
    updatedBy: {
      type: String,
      default: null,
      trim: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: 'pricing_catalogs',
    toJSON: {
      virtuals: true,
    },
  },
);

// ─────────────────────────────────────────────────────────────────
// Indexes
//
// Every index here is required by a specific query in
// `pricing.repository.ts` or by the seed script's index-creation
// step (`PricingCatalog.createIndexes()` -- see `seed-pricing.ts`).
// See the file header "INDEXES" section for the mapping.
//
// With `autoIndex: false` in production, these are built once by
// `seed-pricing.ts` on first run. Adding an index here means
// re-running the seed or running `PricingCatalog.createIndexes()`
// manually -- Mongoose will NOT build it at boot.
// ─────────────────────────────────────────────────────────────────

// One catalog per country. The primary lookup key for every provider
// credits / subscription page read.
pricingCatalogSchema.index(
  { countryId: 1 },
  { unique: true, name: 'country_unique' },
);

// "Which countries have an active catalog?" -- used by the admin
// console and any batch sweep that iterates live catalogs.
pricingCatalogSchema.index({ isActive: 1 }, { name: 'active' });

// ─────────────────────────────────────────────────────────────────
// Model export
//
// Re-registration guard against OverwriteModelError on Vercel warm
// invocations. See User.model.ts for the pattern rationale.
// ─────────────────────────────────────────────────────────────────

export const PricingCatalog: PricingCatalogModel =
  (mongoose.models.PricingCatalog as PricingCatalogModel | undefined) ??
  model<PricingCatalogSchema>('PricingCatalog', pricingCatalogSchema);