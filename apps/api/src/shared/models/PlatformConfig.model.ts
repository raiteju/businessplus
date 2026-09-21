/**
 * @businessplus/api — PlatformConfig model
 *
 * Mongoose schema and model for the `platform_config` collection. A
 * SINGLETON document — exactly one row exists at any time, keyed by
 * the well-known `_id: 'singleton'`. It holds every platform-wide
 * toggle and tunable so admins can change behavior without a deploy.
 *
 * WHY A SINGLETON WITH A STRING `_id`
 *
 *   Every other model in the codebase uses an ObjectId `_id`. This one
 *   and `Counter.model.ts` are the sole exceptions. Rationale:
 *
 *     1. There is exactly one config document ever. A random ObjectId
 *        would make reads a two-step dance ("find the only doc, hope
 *        there's exactly one") instead of a single indexed probe by
 *        a known key.
 *
 *     2. `findById('singleton')` is a single primary-key lookup —
 *        the fastest possible read in MongoDB. The service caches
 *        the result in Redis with a short TTL, so even that read is
 *        only paid on cache miss.
 *
 *     3. The well-known ID self-documents: reading
 *        `PlatformConfig.findById('singleton')` immediately answers
 *        "what is this row?". `findOne({})` would not.
 *
 *   This is the SAME pattern as `Counter.model.ts` (see Locked
 *   Decision #25). That decision's phrasing — "the ONLY model without
 *   ObjectId `_id`" — was descriptive, not exhaustive; the decision's
 *   SPIRIT is "String `_id` is reserved for well-known singleton
 *   keys". PlatformConfig qualifies.
 *
 * WHY MATCHING WEIGHTS ARE EMBEDDED (NOT A SEPARATE COLLECTION)
 *
 *   `matchingWeights` is a five-field value object that is only ever
 *   read in full and only ever written as a unit. It has no identity
 *   of its own, no lifecycle, no audit history. Embedding it:
 *
 *     - Makes the singleton read a single document fetch (no join,
 *       no second collection probe). The entitlement and matching
 *       services read this on the hot path.
 *
 *     - Keeps the "one config, one shape" contract visible in the
 *       schema. A separate collection would invite the question
 *       "which of the N weight rows is current?".
 *
 *   If per-city or per-category weight overrides ever become a need,
 *   that's a DIFFERENT model (a `WeightOverride` collection with a
 *   `{ cityId, categoryId }` unique index), not a promotion of this
 *   embedded object.
 *
 * WHY NO CUSTOM INDEXES
 *
 *   Every read is `findById('singleton')` — the default `_id_` index
 *   covers it. No query filters or sorts on any other field, so no
 *   other index earns its write-cost. This is a deliberate "no
 *   indexes" file: adding one would be a signal that the config is
 *   being queried in a way it wasn't designed for.
 *
 * CONTRACT vs STORAGE MAPPING
 *
 *   The contract (`packages/shared-types/src/platform-config.ts`)
 *   declares `lastModeChangedAt: string | null` and `updatedAt:
 *   string`. Storage uses `Date | null` and `Date` respectively. The
 *   service layer maps to ISO strings on the wire — same convention
 *   as every other model (see `ProviderProfile.model.ts`,
 *   `LeadAssignment.model.ts`).
 *
 * WHY `lastModeChangeByUserId` IS A STRING, NOT ObjectId
 *
 *   The field is audit-only — displayed in the admin console as
 *   "last changed by user X". It is never used for authz or joins.
 *   Storing it as a String:
 *
 *     - Matches the wire contract, avoiding a conversion on read.
 *     - Survives account deletion without breaking the audit trail
 *       (an ObjectId ref would dangle after a hard delete).
 *     - Costs nothing — it's a rare write, so the index savings that
 *       an ObjectId would theoretically provide don't matter.
 *
 * SEEDING
 *
 *   This singleton must be created by a seed step. Recommended:
 *   `apps/api/src/scripts/seed-config.ts` (Phase 8.4 file 5.5) or
 *   inline in `seed-admin.ts`. Either path inserts one document with
 *   `_id: 'singleton'` and the DEFAULT_* values from the contract.
 *   A missing singleton is a boot-time problem — the entitlement
 *   service throws on first read rather than silently falling back
 *   to hard-coded defaults.
 *
 * ESM import note:
 *   See User.model.ts. Access `models` via the default mongoose
 *   import; named `models` export is type-only in Mongoose 8.
 */

import mongoose, {
  model,
  Schema,
  type HydratedDocument,
  type Model,
} from 'mongoose';

import type { MatchingWeights, PlatformMode } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The well-known primary key of the singleton document. Anything else
 * in the collection is a data-integrity error — a startup sanity
 * check in the service should assert this if the collection ever
 * grows beyond one row.
 */
export const PLATFORM_CONFIG_SINGLETON_ID = 'singleton' as const;

/**
 * The four platform postures. `satisfies` makes drift a compile error:
 * adding a member to `PlatformMode` in the contract without updating
 * this array fails to build.
 */
const PLATFORM_MODES = [
  'launch',
  'soft_launch',
  'monetized',
  'maintenance',
] as const satisfies readonly PlatformMode[];

// ─────────────────────────────────────────────────────────────────────────────
// Sub-schema: MatchingWeights
//
// A value object: `_id: false`. Five fields, all `number` in [0, ∞),
// representing relative importance. See the file header for why these
// are embedded rather than their own collection.
//
// The `min: 0` bound catches sign errors (a negative weight would
// invert a component's contribution to the score). No upper bound —
// the contract explicitly says weights are relative importance, not
// probabilities, so 0..1 is not a valid constraint.
// ─────────────────────────────────────────────────────────────────────────────

const matchingWeightsSchema = new Schema<MatchingWeights>(
  {
    proximity: {
      type: Number,
      required: true,
      min: [0, 'proximity weight must be >= 0'],
    },
    rating: {
      type: Number,
      required: true,
      min: [0, 'rating weight must be >= 0'],
    },
    experience: {
      type: Number,
      required: true,
      min: [0, 'experience weight must be >= 0'],
    },
    freshness: {
      type: Number,
      required: true,
      min: [0, 'freshness weight must be >= 0'],
    },
    activePenalty: {
      type: Number,
      required: true,
      min: [0, 'activePenalty weight must be >= 0'],
    },
  },
  { _id: false },
);

// ─────────────────────────────────────────────────────────────────────────────
// Document interface
// ─────────────────────────────────────────────────────────────────────────────

export interface PlatformConfigSchema {
  /**
   * Well-known primary key. Always `'singleton'`. String, not ObjectId
   * — see the file header ("WHY A SINGLETON WITH A STRING `_id`").
   */
  _id: string;

  // ── Master posture ──────────────────────────────────────────────────────

  /**
   * The overall platform posture. Every derived flag below is
   * maintained to match the mode's preset. Admins flip this and the
   * service layer cascades the corresponding flags.
   */
  platformMode: PlatformMode;

  // ── Derived flags (mirrors of platformMode's preset) ────────────────────

  /** When true, quotations are submitted without any credit deduction. */
  isQuoteRequestFree: boolean;

  /** When false, every tier gate passes as if the provider were `full`. */
  subscriptionEnabled: boolean;

  /** When false, the wallet is not consulted or mutated. */
  creditSystemEnabled: boolean;

  // ── Global defaults ─────────────────────────────────────────────────────

  /** Fallback city slug when geo resolution fails entirely. */
  defaultCitySlug: string;

  /** Fallback currency code (ISO 4217) when a city's currency can't be resolved. */
  defaultCurrency: string;

  /** Expected number of quotes per item — used only for customer-facing copy. */
  expectedQuoteCount: number;

  /** How long a lead stays active before auto-expiring, in hours. */
  leadExpiryHours: number;

  /** Default quotation validity window, in days. */
  quotationValidityDays: number;

  // ── Matching tunables ───────────────────────────────────────────────────

  /**
   * The 3-Match scoring weights. Read by the matching engine on every
   * candidate scoring pass. Overridable at runtime via this document
   * — the engine's `MatchingDeps.weights` field is populated from here
   * (with a fallback to `DEFAULT_MATCHING_WEIGHTS` when the doc is
   * missing or malformed).
   */
  matchingWeights: MatchingWeights;

  // ── Feature flags ───────────────────────────────────────────────────────

  /** When true, attachments are OCR-scanned. */
  enableOcrScan: boolean;

  /** When true, customers can post quote requests without registering. */
  enableGuestQuoteRequests: boolean;

  /** When true, new provider registrations are auto-approved. */
  autoApproveProviders: boolean;

  // ── Metadata ────────────────────────────────────────────────────────────

  /**
   * The admin who last changed `platformMode`. Stored as a String
   * (not ObjectId) — audit-only field. See the file header.
   */
  lastModeChangeByUserId: string | null;

  /** When `platformMode` was last changed. Null until the first change. */
  lastModeChangedAt: Date | null;

  /** Auto-populated by Mongoose `timestamps: true`. */
  createdAt: Date;

  /** Auto-populated by Mongoose `timestamps: true`. */
  updatedAt: Date;
}

export type PlatformConfigDocument = HydratedDocument<PlatformConfigSchema>;
export type PlatformConfigModel = Model<PlatformConfigSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Schema definition
// ─────────────────────────────────────────────────────────────────────────────

const platformConfigSchema = new Schema<PlatformConfigSchema>(
  {
    _id: {
      // Well-known singleton ID. Mongoose accepts an explicit `_id`
      // of any primitive type; declaring it here documents the pattern
      // and lets TS see the string type on the field.
      type: String,
      required: true,
    },

    platformMode: {
      type: String,
      required: true,
      enum: {
        values: PLATFORM_MODES,
        message: 'platformMode must be one of: {VALUES}',
      },
      default: 'launch',
    },

    // ── Derived flags ──
    //
    // Defaults are the 'launch' mode preset: everything free, everyone
    // treated as full tier. The service layer sets these to match
    // whichever mode is chosen; the schema defaults are the safety net
    // for a freshly inserted singleton.
    isQuoteRequestFree: {
      type: Boolean,
      required: true,
      default: true,
    },
    subscriptionEnabled: {
      type: Boolean,
      required: true,
      default: false,
    },
    creditSystemEnabled: {
      type: Boolean,
      required: true,
      default: false,
    },

    // ── Global defaults ──
    defaultCitySlug: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      minlength: [2, 'defaultCitySlug must be at least 2 characters'],
      maxlength: [80, 'defaultCitySlug must be at most 80 characters'],
    },
    defaultCurrency: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      minlength: [3, 'defaultCurrency must be a 3-letter ISO code'],
      maxlength: [3, 'defaultCurrency must be a 3-letter ISO code'],
    },
    expectedQuoteCount: {
      type: Number,
      required: true,
      min: [1, 'expectedQuoteCount must be >= 1'],
      max: [20, 'expectedQuoteCount must be <= 20'],
      validate: {
        validator: (v: number): boolean => Number.isInteger(v),
        message: 'expectedQuoteCount must be an integer',
      },
    },
    leadExpiryHours: {
      type: Number,
      required: true,
      min: [1, 'leadExpiryHours must be >= 1'],
      max: [24 * 30, 'leadExpiryHours must be <= 720 (30 days)'],
      validate: {
        validator: (v: number): boolean => Number.isInteger(v),
        message: 'leadExpiryHours must be an integer',
      },
    },
    quotationValidityDays: {
      type: Number,
      required: true,
      min: [1, 'quotationValidityDays must be >= 1'],
      max: [365, 'quotationValidityDays must be <= 365'],
      validate: {
        validator: (v: number): boolean => Number.isInteger(v),
        message: 'quotationValidityDays must be an integer',
      },
    },

    // ── Matching tunables ──
    matchingWeights: {
      type: matchingWeightsSchema,
      required: true,
    },

    // ── Feature flags ──
    enableOcrScan: {
      type: Boolean,
      required: true,
      default: false,
    },
    enableGuestQuoteRequests: {
      type: Boolean,
      required: true,
      default: false,
    },
    autoApproveProviders: {
      type: Boolean,
      required: true,
      default: true,
    },

    // ── Metadata ──
    lastModeChangeByUserId: {
      type: String,
      default: null,
      trim: true,
    },
    lastModeChangedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: 'platform_config',
    toJSON: {
      virtuals: true,
    },
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// No custom indexes
//
// Every read is `findById('singleton')`. The default `_id_` index
// covers it. No query filters or sorts on any other field, so no
// other index earns its write cost. If a future feature needs to
// query config by, say, `platformMode`, reconsider then — not
// speculatively.
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// Model export
//
// Re-registration guard against OverwriteModelError on Vercel warm
// invocations. See User.model.ts for the pattern rationale.
// ─────────────────────────────────────────────────────────────────────────────

export const PlatformConfig: PlatformConfigModel =
  (mongoose.models.PlatformConfig as PlatformConfigModel | undefined) ??
  model<PlatformConfigSchema>('PlatformConfig', platformConfigSchema);