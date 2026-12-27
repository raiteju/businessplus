'use client';

/**
 * @businessplus/web -- media library grid (client island)
 *
 * Renders the user's asset library as a responsive grid of tiles.
 * Each tile shows a preview (image thumbnail, or a format-labelled
 * file card for non-images), the original filename, a size/date meta
 * line, and a delete affordance.
 *
 * ---------------------------------------------------------------------
 * WHY NOT REUSE AttachmentGrid
 * ---------------------------------------------------------------------
 *
 *   `AttachmentGrid` renders a `readonly string[]` of public_ids and
 *   derives image-vs-file from the file extension -- it has no other
 *   signal (the wire contract carries no resourceType). It also has
 *   no delete affordance and is designed as a read-only viewer.
 *
 *   This grid renders `MediaAsset[]`, where each row carries an
 *   explicit `resourceType` field. No heuristic is needed -- the
 *   source is authoritative. And each tile needs a delete affordance
 *   that AttachmentGrid deliberately does not have.
 *
 *   Different data shape, different interaction model. Two components
 *   is the correct call, not a fork of one.
 *
 * ---------------------------------------------------------------------
 * STYLE DIMENSIONS MATCH THE EXISTING GRIDS
 * ---------------------------------------------------------------------
 *
 *   `.grid` uses `repeat(auto-fill, minmax(110px, 1fr))` with a 10px
 *   gap; tiles use `aspect-ratio: 1 / 1`, `border: 1px solid #e5e7eb`,
 *   `border-radius: 8px`. Identical to `AttachmentGrid.module.css`
 *   and `ReviewPhotoGrid.module.css` -- a user moving between the
 *   library, a review, and a quotation sees the same tile shape and
 *   the same hover lift. No new design language introduced.
 *
 * ---------------------------------------------------------------------
 * IMAGE PRESET -- REVIEW_PHOTO_THUMB_PRESET
 * ---------------------------------------------------------------------
 *
 *   The same 240x240 fill/center preset the review photo grid uses
 *   for its thumbnails. Tiles render at ~110-140px on screen; 240px
 *   covers 2x DPR for that range with headroom. No new preset is
 *   introduced -- the existing one is exactly the right size.
 *
 * ---------------------------------------------------------------------
 * DATE FORMAT -- formatDate FROM lib/format.ts
 * ---------------------------------------------------------------------
 *
 *   `formatDate` is the shared formatter. It is DETERMINISTIC (fixed
 *   `en-GB`, no reliance on the visitor's OS locale), so the same
 *   asset renders identically in the browser, on the server, and in
 *   tests. Using `toLocaleDateString(undefined, ...)` here would
 *   diverge from every other date in the app.
 *
 *   `formatBytes` is NOT imported -- it does not exist in
 *   `lib/format.ts`. That module is timestamp-scoped by design (see
 *   its file header). `formatBytes` is kept module-private below
 *   because the media library is its only consumer today. When a
 *   second consumer appears, it moves to `lib/format.ts` alongside
 *   the timestamp formatters.
 *
 * ---------------------------------------------------------------------
 * SERVER-OWNED DATA, CLIENT-OWNED INTERACTION
 * ---------------------------------------------------------------------
 *
 *   The initial page of assets arrives as a prop from the Server
 *   Component (`/account/media/page.tsx`), which fetched it via
 *   `fetchMyUploads`. This component does NOT fetch on mount -- no
 *   loading spinner on first paint, no client waterfall, no
 *   duplicate round-trip.
 *
 *   After a successful delete, `router.refresh()` re-renders the
 *   Server Component, which refetches and passes a fresh
 *   `initialPage` prop. No `useEffect` prop-sync, no stale local
 *   copy. Same pattern as `ReviewBodySection`.
 *
 * ---------------------------------------------------------------------
 * TWO AFFORDANCES PER TILE -- OPEN AND DELETE
 * ---------------------------------------------------------------------
 *
 *   The preview area is a `<a target="_blank">` that opens the asset
 *   at full size (same interaction as `AttachmentGrid` -- review
 *   photos use a lightbox because they are being scrutinized; library
 *   assets are being managed, and "open in a new tab" is the right
 *   primitive for a mixed bag of images and documents).
 *
 *   The delete affordance is a `<button>` overlaid on the top-right
 *   of the preview. Two separate hit targets; the button does not
 *   nest inside the anchor. `position: absolute` on the button and
 *   `position: relative` on the preview container keeps the geometry
 *   clean at every breakpoint.
 *
 * ---------------------------------------------------------------------
 * WHY `deletingId: string | null` AND NOT `useState<boolean>`
 * ---------------------------------------------------------------------
 *
 *   The in-flight state must identify WHICH tile is deleting -- a
 *   boolean would disable every tile's delete button while any one
 *   is pending. The id is the correct primitive.
 *
 *   Only one delete can be in flight at a time because every tile's
 *   delete button is disabled while `deletingId !== null`. Serial
 *   deletes keep the error story clean -- a parallel batch would
 *   produce confusing partial-failure sequences if the network
 *   degraded mid-batch.
 *
 *   `useTransition` is NOT used. Rule #204 restated.
 *
 * ---------------------------------------------------------------------
 * WHY `window.confirm`
 * ---------------------------------------------------------------------
 *
 *   Deleting destroys the Cloudinary bytes -- not a soft delete from
 *   the user's perspective. A single misclick permanently loses a
 *   file. `window.confirm` is the honest primitive that prevents
 *   data loss TODAY; a styled `<ConfirmDialog>` is the eventual swap.
 *
 *   The confirm message includes the filename so the user knows
 *   exactly which asset they are about to lose.
 *
 * ---------------------------------------------------------------------
 * VIDEO HANDLING -- FORMAT LABEL, NOT A POSTER FRAME
 * ---------------------------------------------------------------------
 *
 *   No current upload surface produces `video` uploads (review
 *   photos, quotation attachments, and avatars are all `image` or
 *   `raw`). Rendering videos as format-labelled file tiles avoids
 *   guessing at a poster-frame URL shape that no caller exercises.
 *   When a video upload surface ships, this branch is the one place
 *   to add the poster-frame construction.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS COMPONENT DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No filter UI. The library shows every asset type; the correct
 *     filter affordance is a design decision, not a first-pass guess.
 *   - No pagination. Up to `LIBRARY_PAGE_SIZE` tiles render at once;
 *     the summary line is honest about truncation.
 *   - No upload affordance. Uploads happen at the point of use; a
 *     generic "upload anything" button here orphans assets.
 *   - No lightbox. `<a target="_blank">` is the browse primitive,
 *     same as AttachmentGrid.
 */

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import type { MediaAsset, Paginated } from '@businessplus/shared-types';

import { deleteUpload } from '../../lib/actions/media.action';
import {
  REVIEW_PHOTO_THUMB_PRESET,
  buildCloudinaryUrl,
} from '../../lib/cloudinary-url';
import { LocalTime } from './LocalTime';

import styles from './MediaLibraryGrid.module.css';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

export interface MediaLibraryGridProps {
  /**
   * The initial page of the caller's assets. `null` means the fetch
   * failed (signed out mid-render, unrecognizable payload) -- the
   * grid renders the empty state.
   *
   * The Server Component owns this prop and refetches after every
   * successful delete (`router.refresh()`).
   */
  readonly initialPage: Paginated<MediaAsset> | null;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function MediaLibraryGrid({ initialPage }: MediaLibraryGridProps) {
  const router = useRouter();

  // See file header "WHY `deletingId: string | null`".
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Human-readable error from the most recent failed delete. Cleared
  // when the next delete starts, so a stale error never survives
  // across attempts.
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // -------------------------------------------------------------------------
  // Empty / null state
  // -------------------------------------------------------------------------

  if (initialPage === null || initialPage.items.length === 0) {
    return (
      <div className={styles.empty}>
        <p className={styles.emptyTitle}>No uploads yet</p>
        <p className={styles.emptyBody}>
          Assets you upload -- profile photos, review images, quotation
          attachments -- will appear here. You can reuse any of them
          from any picker in the app.
        </p>
      </div>
    );
  }

  const { items, totalItems } = initialPage;
  const isTruncated = items.length < totalItems;

  // -------------------------------------------------------------------------
  // Delete handler
  // -------------------------------------------------------------------------

  async function handleDelete(asset: MediaAsset): Promise<void> {
    const confirmed = window.confirm(
      `Permanently delete "${asset.originalName}"? This cannot be undone.`,
    );
    if (!confirmed) {
      return;
    }

    setErrorMessage(null);
    setDeletingId(asset.id);

    const result = await deleteUpload(asset.id);

    // Clear the marker BEFORE branching. Both the success and failure
    // paths need `deletingId === null` on the next render.
    setDeletingId(null);

    if (!result.success) {
      // `MEDIA_NOT_FOUND` means the asset is already gone -- from the
      // user's perspective the desired end state holds. Refresh
      // rather than show an error for something already true.
      if (result.code === 'MEDIA_NOT_FOUND') {
        router.refresh();
        return;
      }

      // Every other failure is worth surfacing. The most common is
      // CLOUDINARY_UNREACHABLE (502) -- the asset is still live and
      // retrying is the correct next step.
      setErrorMessage(result.error);
      return;
    }

    // Success -- re-render the Server Component.
    router.refresh();
  }

  // -------------------------------------------------------------------------
  // Grid
  // -------------------------------------------------------------------------

  return (
    <div className={styles.wrapper}>
      {errorMessage !== null ? (
        <div className={styles.errorBanner} role="alert">
          <span className={styles.errorText}>{errorMessage}</span>
          <button
            type="button"
            className={styles.errorDismiss}
            onClick={() => {
              setErrorMessage(null);
            }}
          >
            Dismiss
          </button>
        </div>
      ) : null}

      <p className={styles.summary}>
        {isTruncated
          ? `Showing ${items.length} of ${totalItems} assets`
          : `${totalItems} ${totalItems === 1 ? 'asset' : 'assets'}`}
      </p>

      <ul className={styles.grid}>
        {items.map((asset) => (
          <MediaTile
            key={asset.id}
            asset={asset}
            isDeleting={deletingId === asset.id}
            isAnyDeleting={deletingId !== null}
            onDelete={() => {
              void handleDelete(asset);
            }}
          />
        ))}
      </ul>
    </div>
  );
}

// -----------------------------------------------------------------------------
// MediaTile
// -----------------------------------------------------------------------------

interface MediaTileProps {
  readonly asset: MediaAsset;
  readonly isDeleting: boolean;
  readonly isAnyDeleting: boolean;
  readonly onDelete: () => void;
}

/**
 * One tile in the grid. Renders a preview block (image thumbnail or
 * format-label card), a filename, a size/date meta line, and a
 * delete affordance overlaid on the preview.
 *
 * Module-private. The tile has enough branches (image vs non-image,
 * deleting vs idle) that inlining it in the `.map` callback would
 * hurt readability.
 */
function MediaTile({
  asset,
  isDeleting,
  isAnyDeleting,
  onDelete,
}: MediaTileProps) {
  // Only `image` assets attempt an <img>. Video and raw fall through
  // to the format-label card. See file header "VIDEO HANDLING".
  const imageSrc =
    asset.resourceType === 'image'
      ? buildCloudinaryUrl(asset.publicId, 'image', REVIEW_PHOTO_THUMB_PRESET)
      : null;

  // The href for the "open in a new tab" anchor. For images, use the
  // same thumb preset -- the tile IS the browse view; opening a
  // 240px thumb in a new tab is fine for a library scan. A larger
  // "view" preset can be added when click-to-enlarge becomes a
  // requirement.
  const href =
    imageSrc ??
    buildCloudinaryUrl(
      asset.publicId,
      asset.resourceType === 'raw' ? 'raw' : 'image',
    );

  return (
    <li className={styles.tile}>
      <div className={styles.preview}>
        {href !== null ? (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className={styles.previewLink}
            aria-label={`Open ${asset.originalName}`}
          >
            {imageSrc !== null ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={imageSrc}
                alt=""
                className={styles.previewImage}
                loading="lazy"
                decoding="async"
              />
            ) : (
              <span className={styles.previewFileLabel} aria-hidden="true">
                {asset.format.toUpperCase()}
              </span>
            )}
          </a>
        ) : (
          // href unresolvable (unconfigured Cloudinary, empty id) --
          // render the non-interactive shell so the tile still shows
          // its meta line.
          <div className={styles.previewLink} aria-hidden="true">
            <span className={styles.previewFileLabel} aria-hidden="true">
              {asset.format.toUpperCase()}
            </span>
          </div>
        )}

        <button
          type="button"
          className={styles.removeButton}
          onClick={onDelete}
          disabled={isAnyDeleting}
          aria-label={`Delete ${asset.originalName}`}
          title="Delete asset"
        >
          <span aria-hidden="true" className={styles.removeButtonGlyph}>
            {isDeleting ? '\u2026' : '\u00d7'}
          </span>
        </button>
      </div>

      <p className={styles.filename} title={asset.originalName}>
        {asset.originalName}
      </p>
      <p className={styles.meta}>
        {formatBytes(asset.bytes)} &middot; <LocalTime iso={asset.createdAt} format="date" />
      </p>
    </li>
  );
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Human-readable byte count.
 *
 *   < 1 KB       -> "512 B"
 *   < 1 MB       -> "34.2 KB"
 *   < 1 GB       -> "2.7 MB"
 *   otherwise    -> "1.3 GB"
 *
 * One decimal place everywhere except bytes. Binary units (1024),
 * not decimal -- matches what the operating system reports for the
 * same file, which is what users compare against.
 *
 * MODULE-PRIVATE for now. The media library is the only consumer.
 * When a second consumer appears, move this to `lib/format.ts` -- the
 * shared formatters module -- alongside `formatDate` /
 * `formatDateTime`. Not before: that module's file header explicitly
 * scopes itself to timestamp formatting.
 */
function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}