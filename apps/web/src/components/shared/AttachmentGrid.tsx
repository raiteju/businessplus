'use client';

/**
 * @businessplus/web -- attachment grid
 *
 * Renders the `attachmentPublicIds` array on a quotation as a grid of
 * square tiles. Images render as thumbnails; PDFs (and other `raw`
 * resource types) render as a file-icon tile with the filename. Each
 * tile is a link that opens the asset in a new tab.
 *
 * ---------------------------------------------------------------------
 * WHY A SHARED COMPONENT
 * ---------------------------------------------------------------------
 *
 *   Attachments appear on two surfaces:
 *
 *     - /provider/quotations/[id]    (provider's own submitted quote)
 *     - /dashboard/jobs/[qrId]        (customer's received quotes --
 *                                      after the A-2 wire-contract
 *                                      fix)
 *
 *   and will appear on a third when a public provider profile page
 *   ships. Same reasoning as `ReviewPhotoGrid` -- one component, N
 *   surfaces, no drift.
 *
 * ---------------------------------------------------------------------
 * WHY A CLIENT COMPONENT (EVEN WITH NO STATE)
 * ---------------------------------------------------------------------
 *
 *   The component has no `useState`, no `useEffect`, no event handlers.
 *   It is a pure function of `attachmentPublicIds`. But it is marked
 *   `'use client'` because it MUST be importable from a Client
 *   Component (the customer's quotation card -- which owns the
 *   accept/reject button state -- imports it directly). A Server
 *   Component cannot be imported by a Client Component; marking this
 *   file `'use client'` makes it usable from either parent.
 *
 *   Cost: ~1KB of client bundle. Correct trade-off for the flexibility.
 *
 * ---------------------------------------------------------------------
 * IMAGE VS. FILE -- WHY THE EXTENSION HEURISTIC IS RELIABLE
 * ---------------------------------------------------------------------
 *
 *   `attachmentPublicIds` is a flat `readonly string[]`. There is no
 *   `resourceType` on the wire (the two upload DTOs predate that
 *   concern). We must decide at render time whether each public_id is
 *   an image (render a thumbnail) or a raw file (render a file icon).
 *
 *   The heuristic: look at the file extension in the public_id.
 *   This is reliable because Cloudinary behaves differently for the
 *   two resource types:
 *
 *     - `image` uploads: Cloudinary STRIPS the extension from the
 *       public_id. A photo uploaded as `sunset.jpg` becomes
 *       `businessplus/attachments/abc123xyz` -- no `.jpg` suffix.
 *
 *     - `raw` uploads: Cloudinary REQUIRES and PRESERVES the
 *       extension in the public_id. A PDF uploaded as `spec.pdf`
 *       becomes `businessplus/attachments/abc123xyz.pdf` -- the
 *       suffix stays.
 *
 *   So "ends with a known raw extension" is a positive test for PDFs
 *   and documents, and "no known raw extension" is a positive test
 *   for images. The check is exact, not probabilistic.
 *
 *   When Cloudinary's rules for one of the two types change (they
 *   haven't in years), the fix is a one-line edit to
 *   `RAW_EXTENSIONS`.
 *
 * ---------------------------------------------------------------------
 * NO LIGHTBOX
 * ---------------------------------------------------------------------
 *
 *   `ReviewPhotoGrid` opens images in a full-viewport lightbox because
 *   the customer submits those photos and wants to scrutinize them.
 *   Attachments here are professional artifacts -- a site photo, a
 *   PDF spec, a credential. The right action is "open in a new tab so
 *   I can zoom / print / forward it", which is what every browser's
 *   native image and PDF viewers already do. `<a target="_blank">`
 *   covers both without inventing a modal.
 *
 * ---------------------------------------------------------------------
 * URL BUILDING -- TWO PRESETS, ONE PER BRANCH
 * ---------------------------------------------------------------------
 *
 *   Images:
 *     - Thumbnail URL uses `ATTACHMENT_THUMB` (240x240 fill, center).
 *     - Full-size URL uses `ATTACHMENT_FULL` (1600px cap, aspect
 *       preserved, no upscale). Opening the 1600px transform rather
 *       than the raw original keeps the CDN cost predictable and
 *       means the browser doesn't download a 12MP phone photo just
 *       to show a preview.
 *
 *   Raw files (PDFs, etc.):
 *     - `buildCloudinaryUrl(id, 'raw')` -- transforms are skipped for
 *       raw assets (see that function's header). The URL points at
 *       the original document. The browser's PDF viewer / download
 *       handles it.
 *
 * ---------------------------------------------------------------------
 * FILTERING UNRENDERABLE IDS
 * ---------------------------------------------------------------------
 *
 *   `buildCloudinaryUrl` returns `null` when it cannot produce a URL
 *   (empty string, unconfigured cloud name). Every id is passed
 *   through it; null results are dropped. If every id drops, the
 *   component renders nothing -- no empty section with a heading
 *   and no body.
 *
 * ---------------------------------------------------------------------
 * LOCAL PRESETS -- WHY NOT IN cloudinary-url.ts
 * ---------------------------------------------------------------------
 *
 *   The four presets in `cloudinary-url.ts` are tied to the two
 *   features that already exist (avatars, review photos). The two
 *   presets here are specific to attachments and are used in exactly
 *   one file. Keeping them local avoids a cross-file edit and a
 *   naming debate (are they "review photo" presets or "photo"
 *   presets now?) every time a new surface wants a similar shape.
 *
 *   If a third attachment surface appears, the presets move to
 *   `cloudinary-url.ts` alongside the others. Two consumers is not
 *   yet that day.
 */

import {
  buildCloudinaryUrl,
  type CloudinaryTransformOptions,
} from '../../lib/cloudinary-url';

import styles from './AttachmentGrid.module.css';

// -----------------------------------------------------------------------------
// Presets (module-local)
// -----------------------------------------------------------------------------

/**
 * Thumbnail transform. 240x240 square crop, center gravity. Matches
 * the shape the review photo grid uses -- not for cross-component
 * consistency, but because 240px is the right size for a tile that
 * renders at ~110-140px on screen at 2x DPR.
 */
const ATTACHMENT_THUMB: CloudinaryTransformOptions = {
  width: 240,
  height: 240,
  crop: 'fill',
  gravity: 'center',
  quality: 'auto',
  format: 'auto',
};

/**
 * Full-size transform for images. 1600px cap on the long edge,
 * aspect preserved, no upscale. Same posture as the review photo
 * full preset -- large enough for a detailed inspection, small
 * enough that a phone photo does not ship 6MB over the wire.
 */
const ATTACHMENT_FULL: CloudinaryTransformOptions = {
  width: 1600,
  height: 1600,
  crop: 'limit',
  quality: 'auto',
  format: 'auto',
};

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * The extensions Cloudinary preserves on `raw` uploads. See the file
 * header "IMAGE VS. FILE" for why this list is authoritative.
 *
 * Order does not matter -- the check is `some(suffix => lower.endsWith(suffix))`.
 */
const RAW_EXTENSIONS: readonly string[] = [
  '.pdf',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  '.txt',
  '.zip',
];

/**
 * Max characters of a filename to render in a file tile before
 * truncating with an ellipsis. The tile is a square of ~110-140px;
 * more than ~20 characters wraps to two lines and looks ragged.
 */
const MAX_FILENAME_CHARS = 24;

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

interface AttachmentGridProps {
  /**
   * Cloudinary public_ids for the attachments, in display order.
   * `readonly string[]` -- the DTO carries a readonly array (see
   * `Quotation.attachmentPublicIds` in shared-types).
   */
  readonly attachmentPublicIds: readonly string[];
}

/**
 * A single renderable attachment. Built once per render from a
 * public_id. Attachments whose URL cannot be resolved are filtered
 * out before this shape exists.
 */
interface AttachmentItem {
  readonly publicId: string;
  /** Whether this is a raw document (true) or an image (false). */
  readonly isRaw: boolean;
  /** The URL the tile links to (new-tab target). */
  readonly href: string;
  /** Thumbnail URL -- only present for images. */
  readonly thumbUrl: string | null;
  /** Filename to render on a file tile -- only present for raw. */
  readonly fileName: string | null;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function AttachmentGrid({
  attachmentPublicIds,
}: AttachmentGridProps) {
  // -- Build renderable items --
  //
  // Both branches resolve a URL; null results are dropped. If every
  // id drops, `count === 0` below triggers an early return so no
  // orphan heading appears.
  const items: readonly AttachmentItem[] = attachmentPublicIds
    .map((publicId): AttachmentItem | null => {
      const isRaw = hasRawExtension(publicId);

      if (isRaw) {
        const href = buildCloudinaryUrl(publicId, 'raw');
        if (href === null) {
          return null;
        }
        return {
          publicId,
          isRaw: true,
          href,
          thumbUrl: null,
          fileName: extractFileName(publicId),
        };
      }

      const href = buildCloudinaryUrl(publicId, 'image', ATTACHMENT_FULL);
      const thumbUrl = buildCloudinaryUrl(
        publicId,
        'image',
        ATTACHMENT_THUMB,
      );
      if (href === null || thumbUrl === null) {
        return null;
      }
      return {
        publicId,
        isRaw: false,
        href,
        thumbUrl,
        fileName: null,
      };
    })
    .filter((x): x is AttachmentItem => x !== null);

  const count = items.length;

  // -- Early return -- nothing renderable
  if (count === 0) {
    return null;
  }

  return (
    <section
      className={styles.section}
      aria-labelledby="attachments-heading"
    >
      <h2 id="attachments-heading" className={styles.heading}>
        Attachments ({count})
      </h2>
      <ul className={styles.grid}>
        {items.map((item, index) =>
          item.isRaw ? (
            <li key={item.publicId} className={styles.gridItem}>
              <a
                href={item.href}
                target="_blank"
                rel="noopener noreferrer"
                className={styles.fileTile}
              >
                <FileIcon className={styles.fileIcon} />
                <span className={styles.fileName} title={item.fileName ?? undefined}>
                  {item.fileName}
                </span>
              </a>
            </li>
          ) : (
            <li key={item.publicId} className={styles.gridItem}>
              <a
                href={item.href}
                target="_blank"
                rel="noopener noreferrer"
                className={styles.imageTile}
                aria-label={`Open attachment ${index + 1} of ${count}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={item.thumbUrl ?? ''}
                  alt=""
                  className={styles.imageThumb}
                  loading="lazy"
                  decoding="async"
                />
              </a>
            </li>
          ),
        )}
      </ul>
    </section>
  );
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * True when the public_id ends with a known raw-file extension. See
 * "IMAGE VS. FILE" in the file header for why this test is exact.
 */
function hasRawExtension(publicId: string): boolean {
  const lower = publicId.toLowerCase();
  return RAW_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/**
 * Extract the last path segment of a public_id, truncating it if
 * longer than `MAX_FILENAME_CHARS`. Empty input returns a generic
 * placeholder so a file tile never renders blank.
 *
 *   "businessplus/attachments/spec.pdf"   -> "spec.pdf"
 *   "spec.pdf"                            -> "spec.pdf"
 *   ""                                    -> "file"
 */
function extractFileName(publicId: string): string {
  const lastSlash = publicId.lastIndexOf('/');
  const base = lastSlash === -1 ? publicId : publicId.slice(lastSlash + 1);

  if (base.length === 0) {
    return 'file';
  }
  if (base.length <= MAX_FILENAME_CHARS) {
    return base;
  }
  // Keep the trailing portion (which carries the extension) so a
  // truncated name is still recognizable as the same file.
  return `\u2026${base.slice(base.length - MAX_FILENAME_CHARS)}`;
}

// -----------------------------------------------------------------------------
// Icons
// -----------------------------------------------------------------------------

function FileIcon({ className }: { readonly className?: string }) {
  return (
    <svg
      className={className}
      width="36"
      height="36"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
    </svg>
  );
}