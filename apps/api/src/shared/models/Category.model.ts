/**
 * @businessplus/api — Category model
 *
 * Mongoose schema and model for the `categories` collection. Categories
 * are seed data (like Country/City), not user-generated — written by
 * `scripts/seed-catalog.ts` and (later, Phase 13) an admin-only endpoint.
 *
 * SCOPE — CATEGORIES ARE GLOBAL, NOT CITY-SCOPED
 *
 *   Unlike every future catalog entity, `Category` is NOT city-scoped.
 *   "Cleaning" means the same thing in Dubai, NYC, and Kathmandu; there
 *   is no reason to fork the taxonomy per city and every reason not to
 *   (duplicated slugs, translation drift, admin burden).
 *
 *   City scoping happens one level down, on `ServiceArea` (the join
 *   between Service and City). A Category appears for a customer in
 *   Dubai only if at least one of its services is available in Dubai —
 *   but the Category document itself has no city field.
 *
 *   Consequence for queries: "list categories with visible services in
 *   this city" is NOT a simple find on this collection. It is a
 *   distinct-on-serviceIds after filtering ServiceArea by cityId, then
 *   a find on Category by those ids. That query lives in the catalog
 *   service, not here.
 *
 * SLUG UNIQUENESS
 *
 *   `slug` is unique across the entire platform, not per-city. Because
 *   the taxonomy is global, "cleaning" is guaranteed to be the same
 *   Category everywhere — a customer who bookmarks `/categories/cleaning`
 *   sees the same conceptual page regardless of which city they're in.
 *
 * ORDER FIELD
 *
 *   `order` is a manual sort key (lower = earlier). It exists so an
 *   admin can push "Cleaning" to the top of the homepage without
 *   editing documents. We do NOT sort by `createdAt` or `name` — both
 *   are cosmetic accidents, not editorial intent. Seed assigns initial
 *   values; admin UI lets them be changed without a deploy.
 *
 * Indexes:
 *   - slug               -> unique. The SEO route identifier.
 *   - { isActive, order } -> compound. The hot path for "list active
 *                            categories in display order".
 *
 * With autoIndex: false in production (see config/database.ts), the
 * .index() calls below are declarations — the indexes are built by
 * scripts/seed-catalog.ts via Category.createIndexes(), not by the app
 * at boot.
 *
 * ESM import note:
 *   See User.model.ts. Access `models` via the default mongoose import;
 *   the named export type-checks but throws under the real ESM loader.
 */

import mongoose, {
  model,
  Schema,
  type HydratedDocument,
  type Model,
  type Types,
} from 'mongoose';

// ─────────────────────────────────────────────────────────────────────────────
// Document interface
// ─────────────────────────────────────────────────────────────────────────────

export interface CategorySchema {
  /** MongoDB primary key. Serialized to Category.id via the id virtual. */
  _id: Types.ObjectId;

  /** Human-readable name: 'Cleaning', 'Plumbing', 'Maintenance'. */
  name: string;

  /** URL-safe identifier, globally unique. Lowercase, hyphenated. */
  slug: string;

  /** Short description for the category landing page and SEO fallback. */
  description: string;

  /**
   * Icon identifier. Deliberately a free string, not a union — the
   * icon library is a frontend concern. The frontend maps known slugs
   * to SVG components and falls back to a default for unknowns.
   */
  icon: string;

  /**
   * Display order in lists and navigation. Lower = earlier. Manual
   * editorial control; not derived from name or creation time.
   */
  order: number;

  /** Whether the category is visible to customers. */
  isActive: boolean;

  /** SEO title override. Null = derive from `name` on the frontend. */
  metaTitle: string | null;

  /** SEO description override. Null = derive from `description`. */
  metaDescription: string | null;

  /** Auto-populated by Mongoose `timestamps: true`. */
  createdAt: Date;

  /** Auto-populated by Mongoose `timestamps: true`. */
  updatedAt: Date;
}

export type CategoryDocument = HydratedDocument<CategorySchema>;
export type CategoryModel = Model<CategorySchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Schema definition
// ─────────────────────────────────────────────────────────────────────────────

const categorySchema = new Schema<CategorySchema>(
  {
    name: {
      type: String,
      required: [true, 'name is required'],
      trim: true,
      minlength: [1, 'name cannot be empty'],
      maxlength: [120, 'name must be at most 120 characters'],
    },
    slug: {
      type: String,
      required: [true, 'slug is required'],
      lowercase: true,
      trim: true,
      minlength: [2, 'slug must be at least 2 characters'],
      maxlength: [80, 'slug must be at most 80 characters'],
    },
    description: {
      type: String,
      required: [true, 'description is required'],
      trim: true,
      minlength: [1, 'description cannot be empty'],
      maxlength: [2000, 'description must be at most 2000 characters'],
    },
    icon: {
      type: String,
      required: [true, 'icon is required'],
      trim: true,
      minlength: [1, 'icon cannot be empty'],
      maxlength: [60, 'icon must be at most 60 characters'],
    },
    order: {
      type: Number,
      required: true,
      default: 0,
      min: [0, 'order must be >= 0'],
    },
    isActive: {
      type: Boolean,
      required: true,
      default: true,
    },
    metaTitle: {
      type: String,
      default: null,
      trim: true,
      maxlength: [200, 'metaTitle must be at most 200 characters'],
    },
    metaDescription: {
      type: String,
      default: null,
      trim: true,
      maxlength: [500, 'metaDescription must be at most 500 characters'],
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: 'categories',
    toJSON: {
      virtuals: true,
    },
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Indexes
// ─────────────────────────────────────────────────────────────────────────────

// Slug is globally unique — the taxonomy is not forked per city.
categorySchema.index({ slug: 1 }, { unique: true, name: 'slug_unique' });

// Compound index for the hot query: active categories, sorted by editorial
// order. Also covers `{ isActive: 1 }` alone via prefix — no separate index
// needed for "list all active categories".
categorySchema.index({ isActive: 1, order: 1 }, { name: 'active_order' });

// ─────────────────────────────────────────────────────────────────────────────
// Model export
//
// Re-registration guard against OverwriteModelError on Vercel warm
// invocations. See User.model.ts for the pattern rationale.
// ─────────────────────────────────────────────────────────────────────────────

export const Category: CategoryModel =
  (mongoose.models.Category as CategoryModel | undefined) ??
  model<CategorySchema>('Category', categorySchema);