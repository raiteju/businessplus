'use client';

/**
 * @businessplus/web -- AdminMediaList (client)
 *
 * The grid of media assets on `/admin/media`. Client Component
 * because every row carries a delete affordance that (a) opens an
 * inline confirmation and (b) invokes a Server Action.
 *
 * ---------------------------------------------------------------------
 * WHY A CLIENT COMPONENT (NOT SERVER-COMPONENT-ONLY)
 * ---------------------------------------------------------------------
 *
 *   The sibling admin lists (`/admin/pricing`, `/admin/cities`,
 *   `/admin/countries`, `/admin/users`, `/admin/providers`) are
 *   Server Components because their rows are pure navigation --
 *   every interaction is a `<Link>`, so nothing needs JavaScript.
 *
 *   Media is different. A delete is a MUTATION triggered from the
 *   row, not a navigation. That requires:
 *
 *     1. A click handler (`onClick`).
 *     2. Local state for "which row is currently confirming?"
 *     3. A Server Action call (`deleteAdminMedia`).
 *
 *   All three need `'use client'`. The Server Component page
 *   (`page.tsx`) fetches the data and hands it down as props; this
 *   component renders and mutates.
 *
 * ---------------------------------------------------------------------
 * WHY INLINE CONFIRMATION (NOT window.confirm)
 * ---------------------------------------------------------------------
 *
 *   `window.confirm()` is the tempting one-liner. It is rejected:
 *
 *     1. It renders a browser-native dialog that cannot be styled
 *        and cannot be tested deterministically. Every UI assertion
 *        around it becomes fragile.
 *
 *     2. It blocks the main thread. For a bulk-delete-adjacent
 *        action that is unacceptable even if the current UI only
 *        triggers one delete at a time.
 *
 *     3. It cannot show CONTEXT. The confirmation text should name
 *        the asset being deleted (`originalName`) so the operator
 *        can sanity-check before pulling the trigger on the wrong
 *        row. `window.confirm` can only show a generic string.
 *
 *   The inline pattern matches `PricingDetailPanel.tsx`'s activation
 *   confirmation: click the destructive button, an inline amber/red
 *   strip appears with Yes/Cancel. Same visual language across the
 *   admin console.
 *
 * ---------------------------------------------------------------------
 * WHY SUCCESS DOES NOT TOUCH LOCAL STATE
 * ---------------------------------------------------------------------
 *
 *   The Server Action (`deleteAdminMedia`) calls
 *   `revalidatePath('/', 'layout')` on success, which triggers a
 *   re-render of the current route with fresh server data. The
 *   deleted row is simply absent from the next render's props.
 *
 *   So this component does NOT hide the row locally on success. If
 *   it did, and the Server Component later returned the same row
 *   (a cache miss, a stale filter), the row would flicker back into
 *   existence -- a worse UX than the RSC-driven re-render.
 *
 *   LOCAL STATE IS ONLY USED FOR THREE THINGS:
 *
 *     - `confirmId`: which row is showing its inline confirm strip
 *     - `pendingId`: which row is mid-delete (spinner / disabled)
 *     - `errorById`: per-row error message from a failed delete
 *
 *   All three are cleared by the Server Action's re-render or by
 *   the operator's next interaction.
 *
 * ---------------------------------------------------------------------
 * WHY 404 IS TREATED AS SUCCESS AT THE UI LAYER
 * ---------------------------------------------------------------------
 *
 *   `MEDIA_NOT_FOUND` (404) from the delete action means the row
 *   the operator clicked no longer exists in the DB -- a stale RSC
 *   from before someone else deleted it. From the operator's
 *   perspective, their intent succeeded: the asset is not on the
 *   platform.
 *
 *   This component does NOT show an error toast for `MEDIA_NOT_FOUND`.
 *   It adds the id to `hiddenIds` so the row disappears on this
 *   render, and moves on. A silent refresh is the honest UX.
 *
 *   Real failures (`CLOUDINARY_*`, 502) DO show an inline error on
 *   the row, with the message from the API. The asset is still live
 *   and can be retried.
 *
 * ---------------------------------------------------------------------
 * WHY NO <Image> FROM next/image
 * ---------------------------------------------------------------------
 *
 *   `<Image>` requires `remotePatterns` configuration for every
 *   host. Cloudinary's hosts would need an entry in `next.config.js`.
 *   For the MVP admin grid a plain `<img>` is functional and, for a
 *   full-page reload (which the admin console already is), provides
 *   no meaningful performance regression.
 *
 *   TRACKED FOLLOW-UP: a plain `<img>` downloads the FULL image and
 *   scales it in CSS. For a 24-row grid of multi-megabyte uploads
 *   this wastes bandwidth. The fix is a Cloudinary transform
 *   (`buildCloudinaryUrl(publicId, { width: 200, height: 200, crop: 'fill' })`)
 *   once that helper is confirmed to exist. See `media.ts` header
 *   "`publicId` is the Cloudinary public identifier...".
 *
 * ---------------------------------------------------------------------
 * WHY THE GRID (NOT A ROW LIST)
 * ---------------------------------------------------------------------
 *
 *   The sibling admin lists render horizontal rows because their
 *   content is text (a country name, a version, a status badge).
 *   Media content is IMAGES -- a row list forces the operator to
 *   click through to see what they are looking at.
 *
 *   A grid of thumbnails is the shape that answers "what is this?"
 *   without a click. Same pattern as the `<MediaPicker>` used in the
 *   CMS editor.
 *
 * ---------------------------------------------------------------------
 * WHY THE CARD STRUCTURE (NOT A TABLE)
 * ---------------------------------------------------------------------
 *
 *   A `<table>` would work but fights the grid layout (thumbnails
 *   want to flow at variable widths, not align to fixed columns).
 *   A `<ul>` of `<li>` cards is the layout the surrounding admin
 *   console already uses for `/admin/providers` and
 *   `/admin/pages` -- same visual rhythm, same accessibility story
 *   (list semantics preserved, `role`-free).
 */

import Link from 'next/link';
import { useState, useTransition } from 'react';

import { deleteAdminMedia } from '../../lib/actions/admin-media.action';
import { formatRelativeTime } from '../../lib/format-time';

import styles from './AdminMediaList.module.css';

import type { AdminMediaAssetSummary } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

interface AdminMediaListProps {
  readonly items: readonly AdminMediaAssetSummary[];
}

/**
 * Per-row error, keyed by id. Cleared when the operator clicks the
 * row's action button again, or when the RSC re-renders past the
 * point where this id is in `items`.
 */
type ErrorMap = Record<string, string>;

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function AdminMediaList({ items }: AdminMediaListProps) {
  // Which row's inline confirm strip is showing. At most one at a
  // time -- the operator cannot confirm two deletes simultaneously
  // on the same screen.
  const [confirmId, setConfirmId] = useState<string | null>(null);

  // Which row is mid-delete. Set while the Server Action is
  // in flight; cleared in `finally`.
  const [pendingId, setPendingId] = useState<string | null>(null);

  // Per-row error map. Populated on a `CLOUDINARY_*` failure.
  const [errorById, setErrorById] = useState<ErrorMap>({});

  // Row ids the operator has just deleted that returned
  // `MEDIA_NOT_FOUND` (the server thinks the row exists; the DB
  // does not). Hidden locally until the next RSC re-render.
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  // React 19's useTransition. `isPending` is unused -- we track the
  // specific row via `pendingId` so only that row shows a
  // disabled/deleting state. The hook is still the right primitive
  // for running a Server Action in the render cycle.
  const [, startTransition] = useTransition();

  function openConfirm(id: string): void {
    // Dismiss any prior error on this row when the operator
    // re-opens the confirm. Fresh attempt, fresh state.
    setErrorById((prev) => {
      if (prev[id] === undefined) {
        return prev;
      }
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setConfirmId(id);
  }

  function closeConfirm(): void {
    setConfirmId(null);
  }

  function handleDelete(id: string): void {
    setPendingId(id);
    setConfirmId(null);

    startTransition(async () => {
      try {
        const result = await deleteAdminMedia(id);

        if (result.success) {
          // Success -- the Server Action's `revalidatePath` will
          // re-render the RSC with the row gone (or with
          // `deletedAt` set, depending on the active filter). No
          // local state change is needed here.
          return;
        }

        if (result.code === 'MEDIA_NOT_FOUND') {
          // Stale row. The asset is already gone from the DB. Hide
          // it locally; the operator's intent succeeded.
          setHiddenIds((prev) => {
            const next = new Set(prev);
            next.add(id);
            return next;
          });
          return;
        }

        // Any other failure (CLOUDINARY_*) -- the row is still
        // live. Surface the message on the row so the operator can
        // retry.
        setErrorById((prev) => ({
          ...prev,
          [id]: result.error,
        }));
      } finally {
        setPendingId(null);
      }
    });
  }

  // Filter out rows the operator just deleted via the
  // `MEDIA_NOT_FOUND` path. This is the ONLY local filtering this
  // component does -- every other visibility decision is driven by
  // the server's props.
  const visibleItems = items.filter((item) => !hiddenIds.has(item.id));

  if (visibleItems.length === 0) {
    return <EmptyState />;
  }

  return (
    <ul className={styles.grid}>
      {visibleItems.map((item) => {
        const isConfirming = confirmId === item.id;
        const isPending = pendingId === item.id;
        const error = errorById[item.id];
        const isDeleted = item.deletedAt !== null;

        return (
          <li key={item.id} className={styles.card}>
            <Thumbnail item={item} />

            <div className={styles.meta}>
              <p className={styles.name} title={item.originalName}>
                {item.originalName}
              </p>
              <p className={styles.owner}>
                {item.ownerName ?? item.ownerEmail}
              </p>
              <p className={styles.facts}>
                <span className={styles.format}>
                  {item.format.toUpperCase()}
                </span>
                <span className={styles.dot} aria-hidden="true">
                  ·
                </span>
                <span>{formatBytes(item.bytes)}</span>
                <span className={styles.dot} aria-hidden="true">
                  ·
                </span>
                <time dateTime={item.createdAt}>
                  {formatRelativeTime(item.createdAt)}
                </time>
              </p>
            </div>

            {isDeleted ? (
              <div className={styles.deletedStrip}>
                <span className={styles.deletedBadge}>Deleted</span>
                {item.deletedAt !== null ? (
                  <time
                    className={styles.deletedTime}
                    dateTime={item.deletedAt}
                  >
                    {formatRelativeTime(item.deletedAt)}
                  </time>
                ) : null}
              </div>
            ) : isConfirming ? (
              <div className={styles.confirmStrip}>
                <p className={styles.confirmText}>
                  Delete &ldquo;{truncate(item.originalName, 32)}&rdquo;?
                  This destroys the file at the CDN and cannot be undone.
                </p>
                <div className={styles.confirmActions}>
                  <button
                    type="button"
                    className={styles.confirmDanger}
                    onClick={() => handleDelete(item.id)}
                    disabled={isPending}
                  >
                    Yes, delete
                  </button>
                  <button
                    type="button"
                    className={styles.confirmCancel}
                    onClick={closeConfirm}
                    disabled={isPending}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div className={styles.actionRow}>
                <button
                  type="button"
                  className={styles.deleteButton}
                  onClick={() => openConfirm(item.id)}
                  disabled={isPending}
                >
                  {isPending ? 'Deleting…' : 'Delete'}
                </button>
                <Link
                  href={`/admin/media/${item.id}`}
                  className={styles.detailLink}
                >
                  View
                </Link>
              </div>
            )}

            {error !== undefined ? (
              <p className={styles.errorText} role="alert">
                {error}
              </p>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

// -----------------------------------------------------------------------------
// Sub-components
// -----------------------------------------------------------------------------

/**
 * The card's thumbnail. Renders a plain `<img>` for `image` assets;
 * a neutral file glyph for `video` and `raw` (a full-page render of
 * a video poster requires a Cloudinary transform we do not have a
 * helper for yet -- see the file header "TRACKED FOLLOW-UP").
 */
function Thumbnail({ item }: { readonly item: AdminMediaAssetSummary }) {
  if (item.resourceType === 'image') {
    return (
      <div className={styles.thumb}>
        {/* eslint-disable-next-line @next/next/no-img-element -- see
            the file header "WHY NO <Image> FROM next/image". */}
        <img
          src={item.secureUrl}
          alt={item.originalName}
          className={styles.thumbImage}
          loading="lazy"
        />
      </div>
    );
  }

  const glyph = item.resourceType === 'video' ? 'VIDEO' : 'FILE';

  return (
    <div className={`${styles.thumb} ${styles.thumbFallback}`}>
      <span className={styles.thumbFallbackText}>{glyph}</span>
      <span className={styles.thumbFallbackFormat}>
        {item.format.toUpperCase()}
      </span>
    </div>
  );
}

function EmptyState() {
  return (
    <div className={styles.emptyState}>
      <p className={styles.emptyText}>
        No media assets match the current filters.
      </p>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Human-readable byte count. Uses binary units (KB = 1024 B) --
 * close enough for a media grid; the exact count is available on
 * the detail view.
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

/**
 * Truncate a string for the confirm-strip display. Keeps the tail
 * visible (`...name.ext`) so the operator can distinguish two files
 * with the same prefix.
 */
function truncate(value: string, max: number): string {
  if (value.length <= max) {
    return value;
  }
  const keep = max - 3;
  const head = Math.ceil(keep / 2);
  const tail = Math.floor(keep / 2);
  return `${value.slice(0, head)}...${value.slice(value.length - tail)}`;
}