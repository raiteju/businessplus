/**
 * @businessplus/web -- /admin/media/[id] (media asset detail)
 *
 * The admin console's read-only viewer for a single media asset.
 * Server Component; no client state, no Server Actions, no
 * interactive controls beyond the back link, the owner link, and
 * the external secure-URL link.
 *
 * -------------------------------------------------------------------
 * WHY READ-ONLY (DELETE LIVES ON THE LIST PAGE)
 * -------------------------------------------------------------------
 *
 *   The list page (`AdminMediaList`) already owns the delete
 *   affordance, with its inline confirmation flow and its
 *   MEDIA_NOT_FOUND-as-success semantics. Both are verifiable in
 *   one screen, right next to the row being deleted -- the right
 *   place for a destructive action.
 *
 *   A second delete affordance on the detail page would mean a
 *   second confirmation implementation, a second place for the
 *   "row vanished on the next RSC" state to be handled, and a
 *   second target for a mistaken click. The detail page answers
 *   "what is this asset?" -- one job, one shape.
 *
 *   If a future operator workflow genuinely needs to delete from
 *   the detail page, it lands as a deliberate extension of the
 *   SAME client component pattern (`DeleteAssetButton` extracted
 *   from `AdminMediaList`) -- not as a bespoke inline flow here.
 *
 * -------------------------------------------------------------------
 * WHY 404 -> notFound()
 * -------------------------------------------------------------------
 *
 *   `fetchAdminMediaAsset` returns null when the API responds 404
 *   with `MEDIA_NOT_FOUND` (malformed id OR no matching document --
 *   indistinguishable to the caller by design). That null is the
 *   "this URL is stale or wrong" signal: a hand-edited URL, a
 *   bookmark after the purge sweep, a stale tab.
 *
 *   Calling `notFound()` lets Next.js render its standard 404 UI
 *   for this route segment. Every OTHER failure mode (network,
 *   timeout, 5xx, malformed response) propagates as an ApiError
 *   and bubbles to the error boundary -- exactly the right UI for
 *   "the API is unreachable", distinct from "this asset does not
 *   exist". Do not wrap the fetch in a try/catch; the two failure
 *   classes need different UIs and the framework already routes
 *   them correctly. Same discipline as `admin/cities/[id]/page.tsx`.
 *
 * -------------------------------------------------------------------
 * WHY THE DETAIL PAGE RENDERS SOFT-DELETED ASSETS
 * -------------------------------------------------------------------
 *
 *   The API's detail endpoint intentionally returns rows regardless
 *   of `deletedAt` state -- the admin audit workflow needs to
 *   resolve a soft-deleted asset after the delete action, e.g. from
 *   a browser history entry or a support ticket URL. This page
 *   honors that: when `deletedAt` is set, an amber notice strip
 *   appears ABOVE the preview explaining that the bytes are gone
 *   from the CDN and the row is retained for audit.
 *
 *   The preview pane still attempts to render the image. If
 *   Cloudinary has already destroyed the asset, the `<img>` load
 *   fails and the browser shows its broken-image glyph inside the
 *   bordered preview container -- an honest reflection of the
 *   state, not a hidden one.
 *
 * -------------------------------------------------------------------
 * WHY NO `export const dynamic = 'force-dynamic'`
 * -------------------------------------------------------------------
 *
 *   The parent layout is already force-dynamic (it reads cookies
 *   for the role gate), and `authedApiFetch` uses
 *   `cache: 'no-store'` by default. A page cannot be LESS dynamic
 *   than its layout, and this page's fetch is not cached to begin
 *   with. Same reasoning as every sibling admin detail page.
 *
 * -------------------------------------------------------------------
 * WHY formatBytes IS DUPLICATED FROM AdminMediaList.tsx
 * -------------------------------------------------------------------
 *
 *   Per the codebase rule on helper sharing: an I/O-heavy helper
 *   with a nontrivial error taxonomy is worth exporting; a pure
 *   four-line function is worth duplicating with a pointer
 *   comment. `formatBytes` is the latter -- the divergence risk
 *   between the two copies is cosmetic (one grid says "1.5 MB",
 *   the detail page says "1.5 MB") and extraction into a shared
 *   util would be premature for a function whose entire body is
 *   four comparisons.
 *
 *   If a THIRD consumer ever appears, extract to
 *   `apps/web/src/lib/format-bytes.ts` and delete both copies.
 *
 * -------------------------------------------------------------------
 * WHY formatAbsolute IS INLINE HERE (NOT IN format-time.ts)
 * -------------------------------------------------------------------
 *
 *   `lib/format-time.ts` exports `formatRelativeTime` -- a
 *   relative-time formatter shared across the admin console.
 *   Absolute display is a page-local concern: the detail view is
 *   the first admin surface that needs both an absolute timestamp
 *   AND a relative one side-by-side, and the exact `Intl`
 *   options are a UI decision, not a domain one. Keeping the
 *   `toLocaleString` call here means the shared helper stays a
 *   single-purpose module.
 *
 *   If a second page needs an absolute timestamp, promote this
 *   function to `format-time.ts` then -- not preemptively.
 */

import Link from 'next/link';
import { notFound } from 'next/navigation';

import { LocalTime } from '../../../../../components/shared/LocalTime';

import { fetchAdminMediaAsset } from '../../../../../lib/admin-media';
import { formatRelativeTime } from '../../../../../lib/format-time';

import styles from './page.module.css';

import type { AdminMediaAssetView } from '@businessplus/shared-types';
import type { ReactNode } from 'react';

// -----------------------------------------------------------------------------
// Route props
// -----------------------------------------------------------------------------

/**
 * Next.js 16 route props for a dynamic segment. `params` is a
 * Promise that resolves to the segment's typed payload; awaiting it
 * inside the component body is the current App Router contract.
 * Same shape as every sibling admin detail route.
 */
interface MediaDetailRouteProps {
  readonly params: Promise<{ readonly id: string }>;
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function MediaDetailRoute({
  params,
}: MediaDetailRouteProps) {
  const { id } = await params;

  const asset = await fetchAdminMediaAsset(id);

  if (asset === null) {
    notFound();
  }

  const isDeleted = asset.deletedAt !== null;

  return (
    <div className={styles.wrapper}>
      <header className={styles.header}>
        <Link href="/admin/media" className={styles.backLink}>
          <span aria-hidden="true">&larr;</span> Media
        </Link>

        <div className={styles.identity}>
          <h1 className={styles.title}>{asset.originalName}</h1>
          <div className={styles.identityMeta}>
            <span className={styles.typeBadge}>{asset.resourceType}</span>
            <span className={styles.formatBadge}>
              {asset.format.toUpperCase()}
            </span>
            {isDeleted ? (
              <span className={styles.deletedBadge}>Deleted</span>
            ) : null}
          </div>
        </div>
      </header>

      {isDeleted && asset.deletedAt !== null ? (
        <div className={styles.deletedNotice}>
          <p className={styles.deletedNoticeText}>
            This asset was soft-deleted{' '}
            {formatRelativeTime(asset.deletedAt)}. Its bytes have been
            destroyed on Cloudinary and it cannot be restored. The row
            is retained for audit and will be hard-deleted by a
            background sweep past the retention window.
          </p>
        </div>
      ) : null}

      <Preview asset={asset} />

      <section className={styles.details}>
        <div className={styles.detailsHeader}>Asset details</div>
        <dl className={styles.detailList}>
          <DetailRow label="Type" value={asset.resourceType} />
          <DetailRow label="Format" value={asset.format.toUpperCase()} />
          <DetailRow label="Size" value={formatBytes(asset.bytes)} />
          <DetailRow label="Original name" value={asset.originalName} />
          <DetailRow
            label="Public ID"
            value={
              <span className={styles.detailValueMono}>
                {asset.publicId}
              </span>
            }
          />
          <DetailRow
            label="Secure URL"
            value={
              <a
                href={asset.secureUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={styles.externalLink}
              >
                {asset.secureUrl}
              </a>
            }
          />
          <DetailRow
            label="Owner"
            value={
              <Link
                href={`/admin/users/${asset.ownerId}`}
                className={styles.userLink}
              >
                {asset.ownerName ?? asset.ownerEmail}
              </Link>
            }
          />
          <DetailRow
            label="Uploaded"
            value={
              <time dateTime={asset.createdAt}>
                <LocalTime iso={asset.createdAt} options={ABSOLUTE_FORMAT} /> (
                {formatRelativeTime(asset.createdAt)})
              </time>
            }
          />
          <DetailRow
            label="Last updated"
            value={
              <time dateTime={asset.updatedAt}>
                <LocalTime iso={asset.updatedAt} options={ABSOLUTE_FORMAT} /> (
                {formatRelativeTime(asset.updatedAt)})
              </time>
            }
          />
          {asset.deletedAt !== null ? (
            <DetailRow
              label="Deleted at"
              value={
                <time dateTime={asset.deletedAt}>
                  <LocalTime iso={asset.deletedAt} options={ABSOLUTE_FORMAT} /> (
                  {formatRelativeTime(asset.deletedAt)})
                </time>
              }
            />
          ) : null}
        </dl>
      </section>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Sub-components
// -----------------------------------------------------------------------------

/**
 * The preview pane. Images render inline; video and raw assets fall
 * back to a glyph + format block. The fallback exists because a
 * full-page render of a video poster or a PDF preview requires a
 * Cloudinary transform helper we do not have yet -- see
 * `AdminMediaList.tsx` header "TRACKED FOLLOW-UP". The bordered
 * container keeps the two modes the same visual weight.
 */
function Preview({ asset }: { readonly asset: AdminMediaAssetView }) {
  if (asset.resourceType === 'image') {
    return (
      <div className={styles.preview}>
        {/* eslint-disable-next-line @next/next/no-img-element -- same
            reasoning as AdminMediaList.tsx "WHY NO <Image> FROM
            next/image": <Image> requires remotePatterns for every
            Cloudinary host; for an admin detail view a plain <img>
            is functional and no performance regression matters on a
            single-asset page. */}
        <img
          src={asset.secureUrl}
          alt={asset.originalName}
          className={styles.previewImage}
        />
      </div>
    );
  }

  const glyph = asset.resourceType === 'video' ? 'Video' : 'File';

  return (
    <div className={styles.preview}>
      <div className={styles.previewFallback}>
        <span className={styles.previewFallbackGlyph}>{glyph}</span>
        <span className={styles.previewFallbackFormat}>
          {asset.format.toUpperCase()}
        </span>
      </div>
    </div>
  );
}

/**
 * One row of the definition list. Wrapping the `<dt>` / `<dd>` pair
 * in a `<div>` is HTML5-valid and lets the row itself carry the
 * grid styling -- the two-column alignment (fixed label, flexible
 * value) lives on the row, not on separate element-level rules.
 * Same shape as the pricing detail panel's summary rows.
 */
function DetailRow({
  label,
  value,
}: {
  readonly label: string;
  readonly value: ReactNode;
}) {
  return (
    <div className={styles.detailRow}>
      <dt className={styles.detailLabel}>{label}</dt>
      <dd className={styles.detailValue}>{value}</dd>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Human-readable byte count. Binary units (KB = 1024 B); same
 * implementation as `AdminMediaList.tsx`'s private helper. See the
 * file header "WHY formatBytes IS DUPLICATED FROM
 * AdminMediaList.tsx".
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
 * Absolute timestamp for the details list. Rendered alongside the
 * relative form so the operator sees both "3 days ago" (scan) and
 * the exact moment (copy, ticket, log correlation). See the file
 * header "WHY formatAbsolute IS INLINE HERE".
 */
const ABSOLUTE_FORMAT: Intl.DateTimeFormatOptions = {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
};