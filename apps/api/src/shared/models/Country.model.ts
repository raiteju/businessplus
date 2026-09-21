/**
 * @businessplus/api — Country model
 *
 * Mongoose schema and model for the `countries` collection. Countries
 * are seed data, not user-generated: the ONLY writers are
 * `scripts/seed-geo.ts` and (later) an admin-only endpoint. End users
 * never create or mutate countries.
 *
 * Projection discipline:
 *   The Country type in @businessplus/shared-types defines the wire
 *   contract. This schema mirrors it field-for-field. The `id` field
 *   on the wire is produced by Mongoose's built-in `id` virtual
 *   (enabled via `toJSON.virtuals: true`) which maps `_id -> id`.
 *   No manual mapper is needed.
 *
 * Currency ownership:
 *   Per shared-types/src/geo.ts (design note #3), currency lives on
 *   Country, not City. All cities in a country share one currency.
 *   If that ever changes, a City-level override wins — but we're not
 *   building that path until we have a real need (YAGNI).
 *
 * Indexes:
 *   - code  -> unique. The hot path for geo lookups by ISO code.
 *   - slug  -> unique. Used in SEO routes and the admin UI.
 *   - isActive -> filter for the geo-selector (hides paused markets).
 *
 * With autoIndex: false in production (see config/database.ts), the
 * .index() calls below are declarations — the indexes are built by
 * scripts/seed-geo.ts via Country.createIndexes(), not by the app at
 * boot.
 *
 * ESM import note:
 *   Mongoose ships separate CJS and ESM builds. The .d.ts files declare
 *   `models` as a named export, but the ESM runtime only exposes it on
 *   the default export (`mongoose.models`). We therefore import the
 *   default AND named exports, and access `models` via the default.
 *   See User.model.ts for the identical pattern.
 */

import mongoose, {
  model,
  Schema,
  type HydratedDocument,
  type Model,
  type Types,
} from 'mongoose';

import type { CurrencyCode } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Enumerations — declared as literals so runtime validation works even
// if shared-types is mid-refactor. `satisfies` catches typos against
// the canonical union at compile time.
// ─────────────────────────────────────────────────────────────────────────────

const CURRENCY_CODES = ['AED', 'USD', 'NPR'] as const satisfies readonly CurrencyCode[];

// ─────────────────────────────────────────────────────────────────────────────
// Document interface
// ─────────────────────────────────────────────────────────────────────────────

export interface CountrySchema {
  /** MongoDB primary key. Serialized to Country.id via the id virtual. */
  _id: Types.ObjectId;

  /**
   * ISO 3166-1 alpha-2 code, uppercase. 'AE' | 'US' | 'NP'.
   * Stored uppercase via the schema's `uppercase: true` option so a
   * caller that forgets to normalize cannot create a duplicate row.
   */
  code: string;

  /** Canonical English display name. Localized names come later. */
  name: string;

  /** Default currency for every city in this country. */
  currency: CurrencyCode;

  /** URL-safe identifier. Lowercase, hyphenated, no spaces. */
  slug: string;

  /** Whether this country is currently accepting new traffic. */
  isActive: boolean;

  /** Auto-populated by Mongoose `timestamps: true`. */
  createdAt: Date;

  /** Auto-populated by Mongoose `timestamps: true`. */
  updatedAt: Date;
}

export type CountryDocument = HydratedDocument<CountrySchema>;
export type CountryModel = Model<CountrySchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Schema definition
// ─────────────────────────────────────────────────────────────────────────────

const countrySchema = new Schema<CountrySchema>(
  {
    code: {
      type: String,
      required: [true, 'code is required'],
      uppercase: true,
      trim: true,
      minlength: [2, 'code must be exactly 2 characters'],
      maxlength: [2, 'code must be exactly 2 characters'],
    },
    name: {
      type: String,
      required: [true, 'name is required'],
      trim: true,
      minlength: [1, 'name cannot be empty'],
      maxlength: [120, 'name must be at most 120 characters'],
    },
    currency: {
      type: String,
      enum: [...CURRENCY_CODES],
      required: [true, 'currency is required'],
    },
    slug: {
      type: String,
      required: [true, 'slug is required'],
      lowercase: true,
      trim: true,
      minlength: [2, 'slug must be at least 2 characters'],
      maxlength: [80, 'slug must be at most 80 characters'],
    },
    isActive: {
      type: Boolean,
      required: true,
      default: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: 'countries',
    toJSON: {
      virtuals: true,
    },
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Indexes
//
// `code` and `slug` are required fields, so neither index is sparse —
// uniqueness applies to every document. (Sparse / partialFilterExpression
// is only correct when the field may be absent, e.g. User.googleId.)
// ─────────────────────────────────────────────────────────────────────────────

countrySchema.index({ code: 1 }, { unique: true, name: 'code_unique' });

countrySchema.index({ slug: 1 }, { unique: true, name: 'slug_unique' });

countrySchema.index({ isActive: 1 }, { name: 'is_active' });

// ─────────────────────────────────────────────────────────────────────────────
// Model export
//
// Re-registration guard against OverwriteModelError on Vercel warm
// invocations: if the model is already registered on this Node process,
// return the cached one. Accessed via the default mongoose import
// because `models` is not a named ESM export (see file header).
// ─────────────────────────────────────────────────────────────────────────────

export const Country: CountryModel =
  (mongoose.models.Country as CountryModel | undefined) ??
  model<CountrySchema>('Country', countrySchema);