/**
 * MediaAsset model.
 *
 * The user-scoped Cloudinary asset registry (Slice C). One row per
 * upload, keyed by the Cloudinary publicId. Cloudinary remains the
 * byte store; this collection is the query surface that answers
 * "what has this user uploaded?" without paging Cloudinary's Admin
 * API on every picker open.
 *
 * Design decisions worth stating once, here:
 *
 *   1. `publicId` is GLOBALLY unique among non-deleted rows. The
 *      partial unique index (filtered on `deletedAt: null`) prevents
 *      a second user from registering a publicId that already
 *      belongs to another user's live asset -- which would let the
 *      second user DELETE someone else's Cloudinary file via the
 *      ownership check passing on the shared row. The same user
 *      re-uploading the same file and re-registering the same
 *      publicId succeeds because the soft-deleted prior row is
 *      outside the partial filter.
 *
 *   2. Ownership is enforced at the SERVICE layer, not by a schema
 *      validator. The model stores `ownerId` verbatim; every read
 *      and delete goes through `requireAuth(req)` and filters on
 *      `ownerId: user.id`. A missing filter is a service bug, not a
 *      model bug -- same convention as every other user-scoped
 *      collection in this codebase.
 *
 *   3. `secureUrl` and `publicId` are BOTH stored. They are not
 *      redundant: `secureUrl` is the exact URL Cloudinary returned
 *      at upload time and is used verbatim when no transform is
 *      needed; `publicId` is what `buildCloudinaryUrl` consumes
 *      when a transform IS needed. Clients choose. See handoff v24
 *      Lesson #328 -- the publicId INCLUDES the folder prefix
 *      (`businessplus/xyz`), and `buildCloudinaryUrl` does NOT
 *      prepend the folder.
 *
 *   4. Deletion is SOFT by default. `deletedAt` is a nullable Date.
 *      The delete endpoint sets it AND removes the bytes from
 *      Cloudinary in the same request; a later purge sweep
 *      hard-deletes the Mongo row. Rationale: the Cloudinary API
 *      call can fail transiently. A soft-delete row is a durable
 *      "this asset is gone from the user's view" marker that
 *      survives a failed byte-purge, so a retry sweep can finish the
 *      job. Filtering `deletedAt: null` on every read is cheap.
 *
 *   5. `bytes` is validated as a non-negative integer. Cloudinary
 *      reports file size in bytes as an integer; anything else is a
 *      client-supplied bug and should fail at the DB boundary, not
 *      silently pollute an analytics query later.
 *
 *   6. `format` is stored WITHOUT a leading dot (`'jpg'`, `'pdf'`,
 *      not `'.jpg'`). This matches Cloudinary's own token shape and
 *      keeps the image-vs-file heuristic in `AttachmentGrid` exact
 *      (handoff v24 Lesson #329).
 *
 *   7. `originalName` is browser-supplied display metadata. It is
 *      NEVER trusted for routing, NEVER used as a key, and MAY
 *      collide between distinct uploads. Length capped at 255 to
 *      match the common filesystem limit -- anything longer is a
 *      client bug we prefer to reject early.
 *
 *   8. `autoIndex: false` -- every index is declared explicitly
 *      below with a stable name. Nothing is left to Mongoose's
 *      auto-builder. Same convention as every other model.
 */

import { Schema, model, Types } from 'mongoose';
import type { Model } from 'mongoose';

// ─────────────────────────────────────────────────────────────
// Enum-like unions (mirrors shared-types/media.ts)
// ─────────────────────────────────────────────────────────────

/**
 * Cloudinary asset class. Mirrors `MediaResourceType` in
 * `@businessplus/shared-types`. Kept as a local const because the
 * Mongoose `enum` validator needs a runtime array, and importing
 * the wire union into the model would create a shared-types
 * dependency from the persistence layer -- which every other model
 * in this codebase avoids.
 *
 *   - 'image' -- raster/vector. Transforms allowed.
 *   - 'video' -- video/audio. Transforms allowed.
 *   - 'raw'   -- arbitrary binary (PDF, doc, archive). Transforms
 *                NOT allowed; extension preserved on publicId.
 */
export const MEDIA_RESOURCE_TYPES = ['image', 'video', 'raw'] as const;

// ─────────────────────────────────────────────────────────────
// MediaAsset schema
// ─────────────────────────────────────────────────────────────

const mediaAssetSchema = new Schema(
  {
    // ── Ownership ──
    //
    // The single source of truth for "whose asset is this". Always
    // filtered on in the repository layer; never trusted from the
    // client.

    ownerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },

    // ── Cloudinary identity ──
    //
    // Both fields are stored. See the file header, point 3.

    publicId: {
      type: String,
      required: true,
      trim: true,
      maxlength: 400,
    },

    secureUrl: {
      type: String,
      required: true,
      trim: true,
      maxlength: 2000,
    },

    // ── Metadata (frozen at record time; never re-resolved) ──

    resourceType: {
      type: String,
      enum: MEDIA_RESOURCE_TYPES,
      required: true,
    },

    bytes: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: (v: number): boolean => Number.isInteger(v),
        message: 'bytes must be a non-negative integer',
      },
    },

    /**
     * Cloudinary format token WITHOUT a leading dot. See file
     * header, point 6.
     */
    format: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 32,
    },

    /**
     * Browser-supplied display name. See file header, point 7.
     * Not a key, not trusted for routing, may collide.
     */
    originalName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 255,
    },

    // ── Soft delete ──
    //
    // Null while live. Set when the user (or an admin) removes the
    // asset. The purge sweep hard-deletes rows past the grace
    // window. See file header, point 4.

    deletedAt: {
      type: Date,
      default: null,
    },

    // ── Audit ──

    createdAt: {
      type: Date,
      required: true,
      default: () => new Date(),
    },

    updatedAt: {
      type: Date,
      required: true,
      default: () => new Date(),
    },
  },
  {
    collection: 'media_assets',
    autoIndex: false,
    versionKey: false,
    minimize: false,
  },
);

// ─────────────────────────────────────────────────────────────
// Indexes (all named -- nothing implicit)
// ─────────────────────────────────────────────────────────────

/**
 * Global uniqueness among LIVE assets only.
 *
 * Partial filter on `deletedAt: null` so a user who soft-deletes
 * and later re-registers the same publicId is not blocked by their
 * own historical row. See file header, point 1.
 */
mediaAssetSchema.index(
  { publicId: 1 },
  {
    name: 'media_public_id_unique_live',
    unique: true,
    partialFilterExpression: { deletedAt: null },
  },
);

/**
 * The primary list query: "my assets, newest first, not deleted".
 * Serves `GET /uploads/mine` with no resource-type filter, and the
 * unfiltered initial view of `<MediaPicker>`.
 */
mediaAssetSchema.index(
  { ownerId: 1, deletedAt: 1, createdAt: -1 },
  { name: 'media_owner_recent' },
);

/**
 * The filtered list query: "my assets of these types, newest first,
 * not deleted". Serves `<MediaPicker>` when the caller narrows by
 * `resourceTypes` (e.g. quotation attachments request
 * `['image', 'raw']`, avatar pickers request `['image']`).
 *
 * At pre-launch cardinality the second index is nearly free; without
 * it, a type-filtered fetch degrades to a full owner-scan plus an
 * in-memory filter, which is the wrong shape to ship and expensive
 * to add later.
 */
mediaAssetSchema.index(
  { ownerId: 1, resourceType: 1, deletedAt: 1, createdAt: -1 },
  { name: 'media_owner_type_recent' },
);

/**
 * The purge sweep: "soft-deleted rows, oldest first". The worker
 * scans with `{ deletedAt: { $ne: null } }` and hard-deletes past
 * the grace window. A plain compound index (not partial -- MongoDB
 * partial filters do not support `$ne`) keeps the range scan cheap
 * and lets the planner skip live rows entirely.
 */
mediaAssetSchema.index(
  { deletedAt: 1, createdAt: 1 },
  { name: 'media_purge_sweep' },
);

/**
 * The platform-wide admin list query: "every asset, newest first,
 * filtered by `deletedAt` state". Serves `listAdminMediaRows` in
 * `admin-media.repository.ts` -- the only read in this codebase
 * that deliberately omits the `ownerId` predicate (see that file's
 * header "THE LIST READ IS PLATFORM-WIDE, NOT OWNER-SCOPED").
 *
 * The owner-first indexes above cannot serve this query: their
 * leading field is `ownerId`, and the admin list has no owner
 * predicate. Without this index, the pipeline's
 * `$sort: { createdAt: -1, _id: -1 }` degrades to a collection scan
 * plus a blocking in-memory sort -- the shape that becomes a
 * production incident once the collection is large enough to
 * matter.
 *
 * SHARES ITS FIELD SET WITH `media_purge_sweep` ABOVE, BUT NOT ITS
 * SORT DIRECTION. The purge sweep is `createdAt: 1` (oldest-first,
 * for the worker's hard-delete order); this is `createdAt: -1`
 * (newest-first, for the operator's display order). MongoDB can
 * walk a compound index in either direction, so for the
 * `deletedAt: null` EQUALITY case (the default admin view, and the
 * only case where the planner treats `deletedAt` as an equality)
 * the two indexes are interchangeable -- but the explicit
 * direction documents intent per query, and the `status: 'deleted'`
 * / `status: 'all'` cases (where `deletedAt` becomes a RANGE scan)
 * benefit from the query's natural direction being on the index.
 *
 * The type-filtered admin view (`resourceTypes: ['image']`) is
 * intentionally NOT covered here. It is a documented follow-up in
 * `admin-media.repository.ts` "FOLLOW-UP -- REQUIRED INDEX", and
 * adds `{ deletedAt: 1, resourceType: 1, createdAt: -1 }`. Adding
 * it pre-emptively would be a second index whose query pattern has
 * not yet been observed in production.
 */
mediaAssetSchema.index(
  { deletedAt: 1, createdAt: -1 },
  { name: 'media_admin_recent' },
);

// ─────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────

export interface MediaAssetDoc {
  readonly _id: Types.ObjectId;
  readonly ownerId: Types.ObjectId;
  readonly publicId: string;
  readonly secureUrl: string;
  readonly resourceType: (typeof MEDIA_RESOURCE_TYPES)[number];
  readonly bytes: number;
  readonly format: string;
  readonly originalName: string;
  readonly deletedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export type MediaAssetModel = Model<MediaAssetDoc>;

// ─────────────────────────────────────────────────────────────
// Model
// ─────────────────────────────────────────────────────────────

export const MediaAsset = model<MediaAssetDoc, MediaAssetModel>(
  'MediaAsset',
  mediaAssetSchema,
);