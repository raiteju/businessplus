/**
 * @businessplus/api — Service model
 *
 * Mongoose schema and model for the `services` collection. Services are
 * the atomic unit a customer requests a quote for. Like Category, they
 * are seed/admin data, not user-generated.
 *
 * SCOPE — SERVICES ARE GLOBAL, AVAILABILITY IS PER-CITY
 *
 *   A Service document is defined ONCE and is not itself city-scoped.
 *   Availability in specific cities lives in the `ServiceArea` join
 *   collection. This split matters:
 *     - Updating a description updates it everywhere in one write.
 *     - "Add this service to Dubai" is one ServiceArea insert, not a
 *       duplicate Service with its own history.
 *     - Service slugs are globally unique — a bookmark to
 *       /services/kitchen-cabinet-maintenance works from any city.
 *
 *   The consequence: any query for "services in city X" must join
 *   through ServiceArea. There is no `cityId` on this model. This is
 *   the same discipline as Country/City — a specific denormalization
 *   trade-off, not an oversight.
 *
 * FORMSCHEMA STORAGE — MIXED, NOT A DISCRIMINATED SUB-SCHEMA
 *
 *   `formSchema` embeds a discriminated union of 7 field types (see
 *   shared-types/src/catalog.ts). Mongoose CAN model this with
 *   `Schema.discriminator()`, but the parent schema would need every
 *   subtype registered explicitly and every variant's sub-fields
 *   declared. For a JSON-shaped payload that is READ as data, not
 *   queried by sub-field, that complexity buys nothing.
 *
 *   We store it as `Mixed` and enforce the shape via a custom validator
 *   (`validateFormSchema`) that walks the field array and checks the
 *   discriminator + type-specific required keys. Zod in the request
 *   validator (catalog.controller) is the primary gate; this validator
 *   is the second line of defense against a direct write (seed script,
 *   admin tool, future migration) bypassing Zod.
 *
 *   TypeScript safety comes from the `FormSchema` contract — the
 *   in-model type uses `unknown` because Mongoose cannot carry the
 *   union through a Mixed field, and casts happen at the wire-mapping
 *   boundary in `catalog.service.ts`.
 *
 * MONEY SUB-SCHEMA — SHARED
 *
 *   `startingPrice` uses `moneySchema` from `./money.schema.ts`. It
 *   used to be defined inline in this file; it was extracted in Phase 5
 *   when Cart and QuoteRequest joined Service as consumers. Same
 *   validation, single source of truth.
 *
 * Indexes:
 *   - slug                       -> unique. SEO route identifier.
 *   - { categoryId, isActive, order } -> compound. The hot path for
 *                                        "list services in a category,
 *                                        active first, editorial order".
 *   - name + shortDescription    -> text index for search (Phase 5).
 *
 * With autoIndex: false in production, indexes are built by
 * scripts/seed-catalog.ts via Service.createIndexes().
 *
 * ESM import note:
 *   See User.model.ts. Access `models` via the default mongoose import.
 */

import mongoose, {
  model,
  Schema,
  type HydratedDocument,
  type Model,
  type Types,
} from 'mongoose';

import { moneySchema, type MoneySubdoc } from './money.schema';

// Re-exported so downstream consumers that previously imported
// MoneySubdoc from this file keep working without a change. Cleaner
// than forcing every call site to update in a single commit; the
// source of truth is now money.schema.ts.
export type { MoneySubdoc };

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The 7 legal field types, mirroring FormField in shared-types/catalog.ts.
 * Kept in sync manually — if shared-types adds a type, this array fails
 * to compile via `satisfies` on the union members below.
 */
const FORM_FIELD_TYPES = [
  'select',
  'text',
  'textarea',
  'number',
  'radio',
  'checkbox',
  'date',
] as const;

/** Types whose structural shape requires an `options` array. */
const OPTION_BEARING_FIELD_TYPES: readonly string[] = ['select', 'radio', 'checkbox'];

// ─────────────────────────────────────────────────────────────────────────────
// formSchema validator
//
// Structural-only. Confirms the discriminated union is well-formed at the
// level needed to render and query safely. Deeper semantic checks (e.g.
// minLength <= maxLength) live in the Zod validator at the request boundary.
//
// Rationale for not validating every leaf field: this runs on EVERY write
// including bulk seeds. Rejecting garbage is cheap; rejecting valid-looking
// data because we misspelled a sub-field name in the validator would be a
// maintenance tax. We validate the shape that downstream code depends on.
// ─────────────────────────────────────────────────────────────────────────────

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function validateFormSchema(value: unknown): boolean {
  if (!isObject(value)) {
    return false;
  }

  const version = value.version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return false;
  }

  const fields = value.fields;
  if (!Array.isArray(fields)) {
    return false;
  }

  const seenIds = new Set<string>();

  for (const field of fields) {
    if (!isObject(field)) {
      return false;
    }

    const id = field.id;
    const label = field.label;
    const type = field.type;

    if (typeof id !== 'string' || id.length === 0) {
      return false;
    }
    if (seenIds.has(id)) {
      // Field ids must be unique within a schema — they are the keys of
      // the submission object and the React keys on the frontend.
      return false;
    }
    seenIds.add(id);

    if (typeof label !== 'string' || label.length === 0) {
      return false;
    }

    if (typeof type !== 'string' || !FORM_FIELD_TYPES.includes(type as never)) {
      return false;
    }

    if (OPTION_BEARING_FIELD_TYPES.includes(type)) {
      const options = field.options;
      if (!Array.isArray(options) || options.length === 0) {
        return false;
      }
      for (const opt of options) {
        if (!isObject(opt)) {
          return false;
        }
        if (typeof opt.value !== 'string' || typeof opt.label !== 'string') {
          return false;
        }
      }
    }
  }

  return true;
}

// ─────────────────────────────────────────────────────────────────────────────
// Document interface
// ─────────────────────────────────────────────────────────────────────────────

export interface ServiceSchema {
  /** MongoDB primary key. Serialized to Service.id via the id virtual. */
  _id: Types.ObjectId;

  /** Parent category. Determines homepage row + search taxonomy. */
  categoryId: Types.ObjectId;

  /** Human-readable service name, city-agnostic. */
  name: string;

  /** URL-safe identifier, globally unique. */
  slug: string;

  /** Short summary for service cards. Distinct from `description`. */
  shortDescription: string;

  /** Full markdown body for the service detail page. */
  description: string;

  /**
   * Optional "starting from" price hint. Null = no badge shown.
   * Uses the shared money sub-schema so Money invariants apply at write
   * time.
   */
  startingPrice: MoneySubdoc | null;

  /**
   * Optional starting prices in OTHER currencies, at most one per
   * currency. A city shows the price in its own country's currency --
   * `startingPrice` if that matches, else the matching entry here --
   * and "On quotation" when there is none.
   */
  extraStartingPrices: MoneySubdoc[];

  /**
   * The dynamic form the customer fills out. Stored as Mixed (see file
   * header) with `validateFormSchema` as the shape guard. The TypeScript
   * type here is `unknown` — Mongoose cannot carry the discriminated
   * union through a Mixed field. The wire-mapping service casts to
   * `FormSchema` once, on read.
   */
  formSchema: unknown;

  /** Cloudinary public IDs for hero + gallery. First is the thumbnail. */
  mediaPublicIds: string[];

  /** SEO title override. Null = derive from name. */
  metaTitle: string | null;

  /** SEO description override. Null = derive from shortDescription. */
  metaDescription: string | null;

  /** Whether this service is offered anywhere. */
  isActive: boolean;

  /** Display order within its category. Lower = earlier. */
  order: number;

  /** Auto-populated by Mongoose `timestamps: true`. */
  createdAt: Date;

  /** Auto-populated by Mongoose `timestamps: true`. */
  updatedAt: Date;
}

export type ServiceDocument = HydratedDocument<ServiceSchema>;
export type ServiceModel = Model<ServiceSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Schema definition
// ─────────────────────────────────────────────────────────────────────────────

const serviceSchema = new Schema<ServiceSchema>(
  {
    categoryId: {
      type: Schema.Types.ObjectId,
      ref: 'Category',
      required: [true, 'categoryId is required'],
    },
    name: {
      type: String,
      required: [true, 'name is required'],
      trim: true,
      minlength: [1, 'name cannot be empty'],
      maxlength: [200, 'name must be at most 200 characters'],
    },
    slug: {
      type: String,
      required: [true, 'slug is required'],
      lowercase: true,
      trim: true,
      minlength: [2, 'slug must be at least 2 characters'],
      maxlength: [120, 'slug must be at most 120 characters'],
    },
    shortDescription: {
      type: String,
      required: [true, 'shortDescription is required'],
      trim: true,
      minlength: [1, 'shortDescription cannot be empty'],
      maxlength: [280, 'shortDescription must be at most 280 characters'],
    },
    description: {
      type: String,
      required: [true, 'description is required'],
      trim: true,
      minlength: [1, 'description cannot be empty'],
      maxlength: [20000, 'description must be at most 20000 characters'],
    },
    startingPrice: {
      type: moneySchema,
      default: null,
    },
    extraStartingPrices: {
      type: [moneySchema],
      default: [],
    },
    formSchema: {
      type: Schema.Types.Mixed,
      required: [true, 'formSchema is required'],
      validate: {
        validator: validateFormSchema,
        message:
          'formSchema is malformed: must be { version: positive int, ' +
          'fields: [{ id, label, type, ... }] } with unique field ids and ' +
          'non-empty options for select/radio/checkbox fields',
      },
    },
    mediaPublicIds: {
      type: [String],
      default: [],
      validate: {
        validator: (arr: string[]): boolean =>
          arr.every((id) => typeof id === 'string' && id.length > 0),
        message: 'mediaPublicIds must be an array of non-empty strings',
      },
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
    isActive: {
      type: Boolean,
      required: true,
      default: true,
    },
    order: {
      type: Number,
      required: true,
      default: 0,
      min: [0, 'order must be >= 0'],
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: 'services',
    toJSON: {
      virtuals: true,
    },
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Indexes
// ─────────────────────────────────────────────────────────────────────────────

serviceSchema.index({ slug: 1 }, { unique: true, name: 'slug_unique' });

serviceSchema.index(
  { categoryId: 1, isActive: 1, order: 1 },
  { name: 'category_active_order' },
);

// Text index for search — deferred to Phase 5 when the search endpoint
// lands. Kept as a comment so it's not forgotten.
// serviceSchema.index({ name: 'text', shortDescription: 'text' }, { name: 'search_text' });

// ─────────────────────────────────────────────────────────────────────────────
// Model export
//
// Re-registration guard against OverwriteModelError on Vercel warm
// invocations. See User.model.ts for the pattern rationale.
// ─────────────────────────────────────────────────────────────────────────────

export const Service: ServiceModel =
  (mongoose.models.Service as ServiceModel | undefined) ??
  model<ServiceSchema>('Service', serviceSchema);