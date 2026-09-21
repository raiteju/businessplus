/**
 * @businessplus/api — Cart model
 *
 * Mongoose schema and model for the `carts` collection. The cart is the
 * customer's working set of services before they're submitted as a
 * quote request. Exactly one cart exists per user.
 *
 * SCOPE — CITY-SCOPED, ONE PER USER
 *
 *   A cart belongs to (userId, cityId). The contract in
 *   shared-types/src/cart.ts locks these:
 *
 *     - `userId` is unique — a user has at most one active cart at a
 *       time. Multiple carts would require a "which one?" prompt on
 *       every cart page load; the value is not worth the complexity.
 *       Switching cities mid-session is handled by the service layer
 *       (clear-and-restart OR submit-in-original-city), not by
 *       multiple cart documents.
 *
 *     - `cityId` is required and set from the request's resolved
 *       GeoContext on FIRST add. It never changes after that — the
 *       service layer's city-switch logic either clears the cart or
 *       refuses the switch. This is why the unique index is on userId
 *       alone, not on { userId, cityId }: two carts for the same user
 *       in different cities is exactly what we're preventing.
 *
 * EMBEDDED ITEMS (not a separate `cart_items` collection)
 *
 *   Cart items are embedded as a subdocument array. This is deliberate:
 *
 *     - A cart is a bounded working set (typically 2–20 items). It is
 *       not a growing log.
 *     - Every cart operation reads or writes the whole document. There
 *       is no "fetch one item by id across all carts" query that would
 *       benefit from a separate collection.
 *     - Embedding gives us atomicity for free — updating the item array
 *       is one write, no transaction needed.
 *     - The only cost is the 16MB BSON document limit, which we'd hit
 *       at ~100K items. Not a real concern.
 *
 *   When the cart is submitted as a quote request, each item is
 *   snapshot-copied into the QuoteRequest document (Phase 5, next model)
 *   and the cart is cleared. The cart is transient; the quote request
 *   is durable.
 *
 * ITEM IDENTITY — explicit String ids, NOT Mongoose subdoc _id
 *
 *   Each CartItem needs a stable identifier for PATCH /cart/items/:itemId
 *   and DELETE /cart/items/:itemId. Mongoose would auto-generate `_id`
 *   on each subdoc, but we deliberately disable it (`_id: false` on the
 *   item schema) and instead declare an explicit `id: String` field
 *   with a default of `new Types.ObjectId().toString()`.
 *
 *   Why: when a cart is updated by replacing the whole `items` array
 *   (the simplest write pattern), Mongoose regenerates every subdoc
 *   `_id`. That would silently change item ids on every edit — the
 *   frontend's "delete this item" call would target a stale id. Using
 *   an explicit field with a stable generator keeps ids stable across
 *   array replacements as long as the client sends the existing id back
 *   in the update payload. That contract is documented in the service.
 *
 * FORMDATA — MIXED
 *
 *   `formData` is `Record<string, string | readonly string[]>` per the
 *   contract. The cart layer does not know which FormSchema applies to
 *   which item — that lives on the Service document and is validated at
 *   submit time. Storing it as `Mixed` with a light structural validator
 *   is the same pattern as Service.formSchema (see Service.model.ts
 *   header for the full reasoning).
 *
 * FORMDISPLAY — TYPED SUBDOC ARRAY, NOT MIXED
 *
 *   `formDisplay` is an array of display-entry subdocs, resolved once
 *   at add-to-cart time from `(live Service.formSchema,
 *   customer-submitted formData)`. It is the frozen, presentation-
 *   ready projection the cart page renders as the compact value
 *   badges next to each item ("Home / Residence", "0 - 500 AED",
 *   "Urgent / Emergency"). See the shared-types contract's
 *   "WHY formDisplay EXISTS" section for why this field is frozen
 *   rather than looked up live on every render.
 *
 *   Stored as a TYPED subdoc array (not `Mixed` like `formData`)
 *   because the shape is fixed: four string fields with a known enum
 *   for `fieldType`. Mongoose's schema validation gives us free
 *   rejection of malformed entries written by migrations, seeds, or
 *   direct DB operations. The alternative — `Mixed` with a
 *   hand-written validator — was the right call for `formData` only
 *   because that shape is genuinely open-ended (any key, string or
 *   string-array value). `formDisplay` has no such ambiguity.
 *
 *   Empty array is the correct default:
 *     - The customer answered no fields (edge case for services with
 *       all-optional schemas).
 *     - Legacy items created before this field existed — see the
 *       shared-types "LEGACY ITEMS" section.
 *   The cart page falls back to a name-only row for those items.
 *
 *   FIELD TYPE ENUM — MANUAL SYNC REQUIRED
 *
 *     `fieldType` is validated against the runtime enum below
 *     (`FORM_FIELD_TYPES`), which mirrors `FormField['type']` from
 *     shared-types. Mongoose's `enum` is a runtime constraint — the
 *     TypeScript compiler does NOT enforce the sync.
 *
 *     When a new field type is added to the `FormField` union in
 *     shared-types/catalog.ts, three places must be updated:
 *       1. The `FORM_FIELD_TYPES` array below (this file).
 *       2. The `buildFormDisplay` switch in
 *          `modules/cart/cart.service.ts` — it will already fail to
 *          compile (the switch is exhaustive by design), which is the
 *          signal to update it.
 *       3. The cart page's entry renderer — same exhaustive-switch
 *          discipline.
 *     Step 1 is the only step TypeScript cannot enforce.
 *
 * GROUPS — NOT STORED
 *
 *   The wire contract has `Cart.groups` as a grouped-by-category
 *   projection. It is NOT a stored shape. We store a flat `items`
 *   array; the service layer groups on read. This keeps the schema
 *   simple, allows the grouping rule to change without a migration,
 *   and matches how the mockup renders (grouping is a presentation
 *   concern).
 *
 * MONEY SUB-SCHEMA — SHARED
 *
 *   `CartItemServiceSnapshot.startingPrice` uses `moneySchema` from
 *   `./money.schema.ts`. Same shared fragment used by Service and
 *   (Phase 5, next) QuoteRequest.
 *
 * TYPES IMPORT — RUNTIME, NOT TYPE-ONLY
 *
 *   We import `Types` WITHOUT a `type` prefix because this model
 *   constructs ObjectIds at runtime (`new Types.ObjectId()` in the
 *   item-id default generator). Type-only imports are erased at
 *   compile time and cannot be used as values — TS1361. Models that
 *   only use `Types.ObjectId` in interface positions can get away with
 *   `import type`, but this one cannot.
 *
 * Indexes:
 *   - { userId } unique  -> primary lookup: "get my cart". Enforced
 *                           one-cart-per-user. This index alone covers
 *                           the hot path — no separate non-unique
 *                           userId index needed.
 *   - { updatedAt }      -> Phase 12 abandonment sweep (delete carts
 *                           with no activity in 30 days). Not on the
 *                           request hot path.
 *
 * With autoIndex: false in production, indexes are built explicitly
 * when the cart module ships (via Cart.createIndexes() in a seed or
 * migration script — cart has no seed data, so this happens on first
 * dev boot with autoIndex on, or via a one-off migration for prod).
 *
 * ESM import note:
 *   See User.model.ts. Access `models` via the default mongoose import.
 */

import mongoose, {
  model,
  Schema,
  Types,
  type HydratedDocument,
  type Model,
} from 'mongoose';

import type { FormField } from '@businessplus/shared-types';

import { moneySchema, type MoneySubdoc } from './money.schema';

// ─────────────────────────────────────────────────────────────────────────────
// Sub-schema: CartItemServiceSnapshot
//
// Value object — no identity of its own. `_id: false`.
// ─────────────────────────────────────────────────────────────────────────────

export interface CartItemServiceSnapshotSubdoc {
  readonly serviceId: Types.ObjectId;
  readonly serviceName: string;
  readonly serviceSlug: string;
  readonly categoryId: Types.ObjectId;
  readonly categoryName: string;
  readonly categorySlug: string;
  readonly thumbnailPublicId: string | null;
  readonly startingPrice: MoneySubdoc | null;
}

const cartItemServiceSnapshotSchema = new Schema<CartItemServiceSnapshotSubdoc>(
  {
    serviceId: {
      type: Schema.Types.ObjectId,
      ref: 'Service',
      required: true,
    },
    serviceName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    serviceSlug: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    categoryId: {
      type: Schema.Types.ObjectId,
      ref: 'Category',
      required: true,
    },
    categoryName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    categorySlug: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
    },
    thumbnailPublicId: {
      type: String,
      default: null,
      maxlength: 300,
    },
    startingPrice: {
      type: moneySchema,
      default: null,
    },
  },
  { _id: false },
);

// ─────────────────────────────────────────────────────────────────────────────
// formData validator
//
// Structural-only. Confirms the shape is `{ [key: string]: string | string[] }`.
// Deeper semantic validation (required fields present, values match the
// service's FormSchema) happens at submit time in the quote-request
// service — see the file header.
//
// Rejecting at write time would produce a bad UX: the customer can
// legitimately leave a required field blank while still composing the
// cart, and we don't want the cart save to fail mid-edit. We only reject
// shapes that are obviously wrong (nested objects, numbers, nulls).
// ─────────────────────────────────────────────────────────────────────────────

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function validateFormData(value: unknown): boolean {
  if (!isPlainObject(value)) {
    return false;
  }
  for (const key of Object.keys(value)) {
    if (key.length === 0) {
      return false;
    }
    const v = value[key];
    if (typeof v === 'string') {
      continue;
    }
    if (Array.isArray(v)) {
      for (const item of v) {
        if (typeof item !== 'string') {
          return false;
        }
      }
      continue;
    }
    return false;
  }
  return true;
}

// ─────────────────────────────────────────────────────────────────────────────
// Runtime enum for `formDisplay[].fieldType`
//
// Mirrors `FormField['type']` from @businessplus/shared-types. Mongoose
// enum validation is runtime-only — the compiler does NOT enforce that
// this array stays in sync with the shared-types union. Extending the
// union requires extending this array manually. See the file header
// "FIELD TYPE ENUM — MANUAL SYNC REQUIRED" for the full checklist.
// ─────────────────────────────────────────────────────────────────────────────

const FORM_FIELD_TYPES = [
  'select',
  'text',
  'textarea',
  'number',
  'radio',
  'checkbox',
  'date',
] as const;

// ─────────────────────────────────────────────────────────────────────────────
// Sub-schema: CartItemFormDisplayEntry
//
// Value object — no identity of its own. `_id: false`.
//
// One entry per non-blank answered field, in the service's schema field
// order. See the file header "FORMDISPLAY" section for the full rationale
// and the shared-types contract for the wire shape.
// ─────────────────────────────────────────────────────────────────────────────

export interface CartItemFormDisplayEntrySubdoc {
  fieldId: string;
  fieldType: FormField['type'];
  label: string;
  valueLabel: string;
}

const cartItemFormDisplayEntrySchema =
  new Schema<CartItemFormDisplayEntrySubdoc>(
    {
      fieldId: {
        type: String,
        required: true,
        trim: true,
        maxlength: 80,
      },
      fieldType: {
        type: String,
        required: true,
        // Runtime enum. See header "FIELD TYPE ENUM — MANUAL SYNC REQUIRED".
        // Spreading into a mutable array satisfies Mongoose's
        // `enum.values` type without a cast.
        enum: {
          values: [...FORM_FIELD_TYPES],
          message: 'fieldType must be one of: {VALUES}',
        },
      },
      label: {
        type: String,
        required: true,
        trim: true,
        maxlength: 200,
      },
      valueLabel: {
        type: String,
        required: true,
        trim: true,
        maxlength: 500,
      },
    },
    { _id: false },
  );

// ─────────────────────────────────────────────────────────────────────────────
// Sub-schema: CartItem
//
// Has identity (each item is addressable by its id) — so it gets an
// explicit String `id` field. `_id: false` disables Mongoose's automatic
// ObjectId, which would be regenerated on every array replacement. See
// file header for the full reasoning.
// ─────────────────────────────────────────────────────────────────────────────

export interface CartItemSubdoc {
  id: string;
  service: CartItemServiceSnapshotSubdoc;
  formData: Record<string, string | string[]>;
  formDisplay: CartItemFormDisplayEntrySubdoc[];
  attachmentPublicIds: string[];
  addedAt: Date;
}

const cartItemSchema = new Schema<CartItemSubdoc>(
  {
    id: {
      type: String,
      required: true,
      default: () => new Types.ObjectId().toString(),
    },
    service: {
      type: cartItemServiceSnapshotSchema,
      required: true,
    },
    formData: {
      type: Schema.Types.Mixed,
      required: true,
      default: () => ({}),
      validate: {
        validator: validateFormData,
        message:
          'formData must be a plain object whose values are strings or ' +
          'arrays of strings (nested objects and numbers are not allowed)',
      },
    },
    // Resolved at add-time from (live FormSchema, submitted formData).
    // Empty array is the correct default — see header "FORMDISPLAY".
    formDisplay: {
      type: [cartItemFormDisplayEntrySchema],
      default: [],
    },
    attachmentPublicIds: {
      type: [String],
      default: [],
      validate: {
        validator: (arr: string[]): boolean =>
          arr.every((id) => typeof id === 'string' && id.length > 0),
        message: 'attachmentPublicIds must be an array of non-empty strings',
      },
    },
    addedAt: {
      type: Date,
      required: true,
      default: () => new Date(),
    },
  },
  { _id: false },
);

// ─────────────────────────────────────────────────────────────────────────────
// Document interface
// ─────────────────────────────────────────────────────────────────────────────

export interface CartSchema {
  /** MongoDB primary key. Serialized to Cart.id via the id virtual. */
  _id: Types.ObjectId;

  /** Owner. Unique — one cart per user. */
  userId: Types.ObjectId;

  /**
   * The city all items in this cart belong to. Set from the request's
   * GeoContext on first add; never changes. See file header for the
   * city-switch policy.
   */
  cityId: Types.ObjectId;

  /**
   * Flat list of items. The wire contract's `groups` shape is a
   * projection computed by the service layer, NOT a stored field.
   */
  items: CartItemSubdoc[];

  /** Auto-populated by Mongoose `timestamps: true`. */
  createdAt: Date;

  /** Auto-populated by Mongoose `timestamps: true`. */
  updatedAt: Date;
}

export type CartDocument = HydratedDocument<CartSchema>;
export type CartModel = Model<CartSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Schema definition
// ─────────────────────────────────────────────────────────────────────────────

const cartSchema = new Schema<CartSchema>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'userId is required'],
    },
    cityId: {
      type: Schema.Types.ObjectId,
      ref: 'City',
      required: [true, 'cityId is required'],
    },
    items: {
      type: [cartItemSchema],
      default: [],
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: 'carts',
    toJSON: {
      virtuals: true,
    },
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Indexes
// ─────────────────────────────────────────────────────────────────────────────

// One cart per user. This is the invariant that makes the service layer
// simple: no "which cart?" disambiguation anywhere in the codebase.
cartSchema.index({ userId: 1 }, { unique: true, name: 'user_unique' });

// Phase 12 abandonment sweep — delete carts untouched for 30 days.
// Not on the request hot path; simple single-field index is fine.
cartSchema.index({ updatedAt: 1 }, { name: 'updated_at' });

// ─────────────────────────────────────────────────────────────────────────────
// Model export
//
// Re-registration guard against OverwriteModelError on Vercel warm
// invocations. See User.model.ts for the pattern rationale.
// ─────────────────────────────────────────────────────────────────────────────

export const Cart: CartModel =
  (mongoose.models.Cart as CartModel | undefined) ??
  model<CartSchema>('Cart', cartSchema);