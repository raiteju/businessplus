/**
 * @businessplus/shared-types -- admin media console contracts
 *
 * Wire contracts for the platform-wide media asset console. Where
 * `media.ts` describes the USER-SCOPED registry ("what have I
 * uploaded?"), this file describes the ADMIN-SCOPED view ("what has
 * anyone uploaded, filtered and paginated?").
 *
 * Consumers:
 *
 *   - API: GET    /admin/media                (AdminMediaListQuery -> Paginated<AdminMediaAssetSummary>)
 *   - API: GET    /admin/media/:id            (AdminMediaAssetView)
 *   - API: DELETE /admin/media/:id            (AdminMediaDeleteResult)
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY A SEPARATE CONTRACT (NOT A WIDENING OF media.ts)
 * ─────────────────────────────────────────────────────────────────
 *
 *   `media.ts` describes what a signed-in user sees about THEIR OWN
 *   assets. Adding admin-only fields to `MediaAsset` would leak admin
 *   concerns (owner identity, soft-delete state) into every call
 *   site -- the picker, the avatar uploader, the review composer --
 *   that has no business knowing them.
 *
 *   Two shapes, two consumers, two files. The admin contract reuses
 *   the `MediaResourceType` union (imported, not redefined) so a
 *   fourth Cloudinary resource class added to `media.ts` would fail
 *   to compile here until this file handles it -- the union widening
 *   is a grep, not a memory exercise (Lesson 405).
 *
 * ─────────────────────────────────────────────────────────────────
 * `ownerName` / `ownerEmail` -- DENORMALIZED ON THE WIRE
 * ─────────────────────────────────────────────────────────────────
 *
 *   The admin list renders "who uploaded this?" as a display string,
 *   not an ObjectId. The backend JOINs `users` on `ownerId` in the
 *   repository aggregation (same `$lookup` pattern as
 *   `admin-pricing.repository.listCountryRows`), and the service
 *   maps the joined fields onto these two slots.
 *
 *   `ownerName` is nullable: a User whose `name` is empty (a legacy
 *   row, a Google-OAuth-with-no-profile-yet account) renders as
 *   `null`, and the frontend falls back to `ownerEmail`, then to
 *   `'(unknown)'`. Same nullable-display-field convention as
 *   `AdminProviderSummary.avatarUrl` -- the wire is honest about
 *   what the DB does not have, the frontend decides the fallback.
 *
 *   `ownerEmail` is non-nullable: `User.email` is required at
 *   registration and cannot be cleared. A JOIN that misses (deleted
 *   User, corrupted FK) is a data-integrity signal, not a display
 *   case -- the repository substitutes `'(unknown)'` in that path so
 *   the type stays clean and the anomaly is visible in the UI.
 *
 * ─────────────────────────────────────────────────────────────────
 * STATUS FILTER -- THREE STATES, NOT TWO
 * ─────────────────────────────────────────────────────────────────
 *
 *   `MediaAsset.deletedAt` is a nullable Date. `deletedAt: null` is
 *   a live asset; a non-null Date is a soft-deleted asset awaiting
 *   the purge sweep.
 *
 *   The admin needs to distinguish three views:
 *
 *     - 'live'    -- `deletedAt: null`      (default; the common case)
 *     - 'deleted' -- `deletedAt: {$ne: null}` (audit / cleanup view)
 *     - 'all'     -- no filter              (forensic view)
 *
 *   A boolean `includeDeleted` would collapse the last two into one,
 *   which loses the "show me ONLY deleted assets" workflow -- the
 *   exact workflow an operator runs before a purge sweep or a GDPR
 *   response. Three states, three tabs, one enum.
 *
 * ─────────────────────────────────────────────────────────────────
 * NO `secureUrl` TRANSFORM PARAMETERS ON THE WIRE
 * ─────────────────────────────────────────────────────────────────
 *
 *   The admin list renders thumbnails at a fixed size. Cloudinary
 *   transforms are constructed client-side via
 *   `buildCloudinaryUrl(publicId, ...)` -- the same helper the
 *   picker uses (see `media.ts`'s header, Lesson #328). The wire
 *   carries `publicId`, not pre-transformed URLs. This keeps the
 *   response bytes small (a URL with three transforms is ~200 chars
 *   longer than the publicId alone) and lets the frontend pick a
 *   different transform per breakpoint without a server round-trip.
 *
 *   `secureUrl` is still on the wire for the SAME reason it is on
 *   `MediaAsset`: previews that don't need a transform (a lightbox
 *   that shows the original) use it verbatim. Clients choose.
 */

import type { MediaResourceType } from './media';

/**
 * The three views of the soft-delete state. See the file header
 * "STATUS FILTER -- THREE STATES, NOT TWO".
 *
 *   - 'live'    -- `deletedAt === null`         (the default)
 *   - 'deleted' -- `deletedAt !== null`         (audit / cleanup)
 *   - 'all'     -- no filter on `deletedAt`     (forensic)
 *
 * Omitting the filter on the query is equivalent to `'live'`: the
 * admin console's first render always shows the ordinary workspace
 * view, never the trash.
 */
export type AdminMediaStatusFilter = 'live' | 'deleted' | 'all';

/**
 * One row on the admin media list. Carries asset identity plus the
 * owner identity denormalized for display, plus the soft-delete
 * state so the row can render a "deleted" badge without a second
 * read.
 *
 * Deliberately omits `_id` of the parent User -- the wire-facing
 * `ownerId` is the stringified ObjectId; nothing on the admin
 * frontend navigates to a User document via this contract. If that
 * need arises, use `AdminUserSummary` and its own endpoint.
 */
export interface AdminMediaAssetSummary {
  /** MediaAsset `_id`, stringified. The value used in DELETE /admin/media/:id. */
  readonly id: string;

  /** Owner User `_id`, stringified. Used for the "filter by uploader" UI. */
  readonly ownerId: string;

  /**
   * Owner's display name, or `null` when the User has no name set.
   * See the file header "ownerName / ownerEmail". Frontend falls
   * back to `ownerEmail`, then `'(unknown)'`.
   */
  readonly ownerName: string | null;

  /**
   * Owner's email. Non-nullable by contract; the repository
   * substitutes `'(unknown)'` if the JOIN misses (which should not
   * happen -- a missing parent is a data-integrity signal, not a
   * display case).
   */
  readonly ownerEmail: string;

  /**
   * Cloudinary public identifier, INCLUDING the folder prefix
   * (`businessplus/xyz`). Consumed by `buildCloudinaryUrl` when a
   * transform is needed. See `media.ts` file header for the full
   * rationale.
   */
  readonly publicId: string;

  /**
   * The exact https URL Cloudinary returned at upload time. Used
   * verbatim when no transform is needed. See the file header
   * "NO `secureUrl` TRANSFORM PARAMETERS ON THE WIRE".
   */
  readonly secureUrl: string;

  /** Cloudinary asset class. Reuses the union from `media.ts`. */
  readonly resourceType: MediaResourceType;

  /** Asset size in bytes, as reported by Cloudinary at upload time. */
  readonly bytes: number;

  /** Cloudinary format token WITHOUT a leading dot ('jpg', 'pdf'). */
  readonly format: string;

  /**
   * Browser-supplied display name at pick time. Display metadata
   * ONLY -- never a path, never trusted for routing. See `media.ts`
   * for the full rationale.
   */
  readonly originalName: string;

  /** When the asset was registered against the platform. ISO 8601. */
  readonly createdAt: string;

  /**
   * When the asset was soft-deleted. `null` while live. Set by the
   * admin delete action; the purge sweep hard-deletes past the grace
   * window (see the model header).
   */
  readonly deletedAt: string | null;
}

/**
 * Detail view for a single asset. Currently identical to the summary
 * -- the admin console does not show anything on the detail page
 * that the list row does not already carry. The two are declared
 * separately (rather than aliasing the summary) so a future detail
 * field (transform history, usage locations) has an obvious place
 * to land without widening every row of the list.
 */
export type AdminMediaAssetView = AdminMediaAssetSummary & {
  /** Last mutation timestamp on the MediaAsset row. ISO 8601. */
  readonly updatedAt: string;
};

/**
 * Query parameters for `GET /admin/media`.
 *
 * All fields optional. Defaults (applied by the controller):
 *
 *   - `page = 1`
 *   - `pageSize = 24`           (clamped to [1, 100])
 *   - `status = 'live'`         (never shows the trash on first render)
 *   - `ownerId` omitted         (no owner filter)
 *   - `resourceTypes` omitted   (no type filter)
 *
 * `resourceTypes` serializes comma-separated on the wire, exactly as
 * on `MediaAssetListQuery`:
 *   /admin/media?resourceTypes=image,raw&status=deleted&page=2
 *
 * `ownerId` is a 24-hex ObjectId string when present. A malformed
 * value is rejected with 422 at the route layer -- the admin UI
 * supplies it from a User picker that guarantees the shape, so a bad
 * value is a client bug, not a user typo.
 */
export interface AdminMediaListQuery {
  readonly page?: number;
  readonly pageSize?: number;
  readonly resourceTypes?: readonly MediaResourceType[];
  readonly ownerId?: string;
  readonly status?: AdminMediaStatusFilter;
}

/**
 * Response from `DELETE /admin/media/:id`.
 *
 * Mirrors the shape returned by the user-facing delete in
 * `media.ts`'s sibling endpoint (`{ id }`), extended with the
 * `deletedAt` timestamp so the admin UI can render the "deleted at
 * HH:MM" toast without a re-fetch.
 *
 * The endpoint performs a SOFT delete on our side (sets `deletedAt`)
 * and a HARD delete on Cloudinary's side (destroys the bytes). See
 * `MediaAsset.model.ts` header point 4 for why the two are coupled
 * and not offered as separate actions.
 */
export interface AdminMediaDeleteResult {
  readonly id: string;
  readonly deletedAt: string;
}