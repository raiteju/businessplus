/**
 * @businessplus/shared-types -- media / upload registry contracts
 *
 * Wire contracts for the user-scoped Cloudinary asset registry
 * (Slice C). The Mongo `MediaAsset` document is the source of truth
 * for "what has this user uploaded"; Cloudinary is the byte store.
 *
 * Consumers:
 *
 *   - API: POST /uploads/record   (RecordUploadBody -> MediaAsset)
 *   - API: GET  /uploads/mine     (MediaAssetListQuery -> Paginated<MediaAsset>)
 *   - API: DELETE /uploads/:id    (no body; returns the soft-deleted id)
 *   - Web: lib/media.ts fetchers + <MediaPicker> component
 *
 * Field semantics:
 *
 *   - `publicId` is the Cloudinary public identifier, INCLUDING the
 *     folder prefix. With CLOUDINARY_UPLOAD_FOLDER=businessplus the
 *     stored value looks like `businessplus/xyz`, not bare `xyz`.
 *     `buildCloudinaryUrl` does NOT prepend the folder -- see
 *     handoff v24 Lesson #328.
 *
 *   - `secureUrl` is the exact https URL Cloudinary returned at
 *     upload time. Clients MAY use it directly (no transforms), or
 *     rebuild via `buildCloudinaryUrl(publicId, ...)` when a
 *     transform is needed. The two are not interchangeable when
 *     transforms are involved.
 *
 *   - `format` is the Cloudinary-reported format token WITHOUT a
 *     leading dot: 'jpg', 'png', 'pdf'. For raw assets this is
 *     preserved verbatim from the file extension; for image assets
 *     Cloudinary strips the extension from the publicId and reports
 *     the format here (handoff v24 Lesson #329).
 *
 *   - `originalName` is the browser-supplied filename at pick time.
 *     Display metadata ONLY -- never a path, never trusted for
 *     routing. It may collide between distinct uploads.
 *
 *   - `bytes` is the asset size in bytes as reported by Cloudinary.
 *     Always a non-negative integer.
 *
 *   - `createdAt` is the ISO-8601 string of the Mongo document's
 *     insertion time, NOT Cloudinary's upload time. They agree to
 *     within a few hundred milliseconds in practice.
 *
 * Fields deliberately NOT on the wire:
 *
 *   - `ownerId`  -- derived from the authenticated session; never
 *                   trusted from the client and never exposed back.
 *   - `deletedAt`-- soft-delete marker used only by the purge job;
 *                   the read endpoints filter it out.
 *
 * Query serialization (GET /uploads/mine):
 *
 *   `resourceTypes` is a comma-separated list on the wire, e.g.
 *   `?resourceTypes=image,raw`. The API parser splits on ',' and
 *   validates each token against the MediaResourceType union.
 *   Empty array and omitted field are treated identically: no
 *   resource-type filter.
 */

/**
 * Cloudinary asset class.
 *
 *   - 'image' -- raster/vector images. Cloudinary strips the file
 *                extension from the publicId and may apply
 *                transforms (resize, format, quality).
 *   - 'video' -- video and audio. Same transform surface as image
 *                but a different delivery endpoint.
 *   - 'raw'   -- arbitrary binary (PDFs, docs, archives).
 *                Transforms are NOT supported; the extension IS
 *                preserved on the publicId.
 */
export type MediaResourceType = 'image' | 'video' | 'raw';

/**
 * A single row in the user's asset registry, as it appears on the
 * wire. `id` is the Mongo `_id` stringified; it is the value used in
 * `DELETE /uploads/:id`.
 */
export interface MediaAsset {
  readonly id: string;
  readonly publicId: string;
  readonly secureUrl: string;
  readonly resourceType: MediaResourceType;
  readonly bytes: number;
  readonly format: string;
  readonly originalName: string;
  readonly createdAt: string;
}

/**
 * Body for POST /uploads/record.
 *
 * The browser uploads bytes directly to Cloudinary first (signed
 * upload), then POSTs this record so the API can register the asset
 * against the authenticated user. The API does NOT re-derive any
 * field from Cloudinary -- whatever the browser sends is stored
 * verbatim, scoped to `req.user.id`. The signed-upload token is the
 * trust anchor: only a client that held a valid signature could
 * have produced the `publicId` in the first place.
 *
 * `ownerId` and `deletedAt` are server-derived and MUST NOT appear
 * here.
 */
export interface RecordUploadBody {
  readonly publicId: string;
  readonly secureUrl: string;
  readonly resourceType: MediaResourceType;
  readonly bytes: number;
  readonly format: string;
  readonly originalName: string;
}

/**
 * Query parameters for GET /uploads/mine.
 *
 * All fields optional. `page` defaults to 1, `pageSize` to the
 * standard page size (see Paginated in ./api). `resourceTypes`
 * filters by asset class; omitted or empty means "all types".
 *
 * `resourceTypes` is serialized comma-separated on the wire:
 *   /uploads/mine?resourceTypes=image,raw&page=1&pageSize=24
 */
export interface MediaAssetListQuery {
  readonly page?: number;
  readonly pageSize?: number;
  readonly resourceTypes?: readonly MediaResourceType[];
}