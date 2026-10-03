'use client';

/**
 * @businessplus/web -- SkylinePicker
 *
 * Client-side editor for a country's `skylinePublicId` field -- the
 * single decorative silhouette that renders as the base layer of the
 * marketing hero band on every page of every city in that country.
 *
 * Two ways to set the skyline:
 *
 *   1. "Upload skyline" -- pick a file, upload to Cloudinary, register
 *      in the media_assets registry, set the resulting public ID.
 *
 *   2. "From library" -- open an expanding panel that lists the
 *      PLATFORM-WIDE media library and lets the operator pick one
 *      with a click.
 *
 * Both paths REPLACE the current value. A country has exactly one
 * skyline.
 *
 * ---------------------------------------------------------------------
 * WHY A FORK, NOT A PARAMETERIZATION OF ServiceMediaManager
 * ---------------------------------------------------------------------
 *
 *   `ServiceMediaManager` owns an ARRAY of public IDs and exposes
 *   append/remove operations. Its state machine is built around
 *   `readonly string[]` -- `onChange([...current, id])` on add,
 *   `onChange(current.filter(x => x !== id))` on remove, "already
 *   attached" checks via `.includes(...)`.
 *
 *   This component owns a SINGLE nullable public ID. Its state
 *   machine is `string | null` -- `onChange(id)` replaces,
 *   `onChange(null)` clears.
 *
 *   Parameterizing `ServiceMediaManager` over "single vs. many"
 *   would tangle the array-specific branches (append, dedupe,
 *   hero-badge on index 0) into conditional logic that reads as
 *   "which mode am I in?" at every call site. The two components
 *   share an AUTHORING PATTERN (upload + library + preview), not a
 *   CONTRACT. Forking them keeps each one linear.
 *
 *   Same discipline as Lesson #471 ("Two read actions for one
 *   resource type are correct when the ownership predicate
 *   differs"). The shapes differ here, so the components do too.
 *
 * ---------------------------------------------------------------------
 * WHY THE LIBRARY READS FROM /admin/media, NOT /uploads/mine
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as ServiceMediaManager. The skyline is a
 *   PLATFORM asset -- an admin is picking from every image ever
 *   uploaded to the platform, not from their own uploads. The
 *   correct source is `listAdminMedia` (via `/admin/media`), the
 *   platform-wide registry.
 *
 * ---------------------------------------------------------------------
 * WHY THE PREVIEW RENDERS WITHOUT CLOUDINARY TRANSFORMS
 * ---------------------------------------------------------------------
 *
 *   `buildCloudinaryUrl` applies transforms only when the caller
 *   passes options. This component passes NONE:
 *
 *     buildCloudinaryUrl(skylinePublicId)
 *
 *   Three reasons:
 *
 *     1. SVGs are the expected format. Cloudinary's resize
 *        transforms behave inconsistently on `image/svg+xml`
 *        sources -- some transforms are silently dropped, others
 *        produce a 400. A URL with no transform segment is
 *        delivered verbatim and works for every format.
 *
 *     2. The picker's preview frame is a fixed aspect-ratio box.
 *        The image is `object-fit: cover`'d into it via CSS. A
 *        CSS-side constraint accomplishes the same visual result
 *        as a `w_` transform without the format risk.
 *
 *     3. The picker is not a performance-critical path. It renders
 *        once when an operator opens the country edit form; the
 *        full-size asset is a fine payload.
 *
 *   The public HeroSkyline component (a separate file) makes the
 *   same decision for the same reasons. Rendering transforms in
 *   one place and not the other would be the drift trap; both
 *   sides avoid them.
 *
 * ---------------------------------------------------------------------
 * WHY `asset.secureUrl` IS USED FOR LIBRARY TILES, NOT buildCloudinaryUrl
 * ---------------------------------------------------------------------
 *
 *   `AdminMediaAssetSummary` carries a `secureUrl` field. The
 *   library tile renders `asset.secureUrl` directly -- no rebuild.
 *   Rationale: the wire already carries the delivery URL, and the
 *   tile is a thumbnail of an asset whose stored transform state
 *   (if any) is not ours to second-guess. Rebuilding it via
 *   `buildCloudinaryUrl(asset.publicId)` would produce the same URL
 *   for most assets but a different one for any asset that has a
 *   folder-prefixed public ID (`businessplus/xyz`), which the URL
 *   builder strips leading slashes from. The wire's URL is already
 *   correct.
 *
 *   Same pattern as `ServiceMediaManager`'s `LibraryTile`.
 *
 * ---------------------------------------------------------------------
 * WHY THE PREVIEW IS A WIDE FRAME, NOT A SQUARE TILE
 * ---------------------------------------------------------------------
 *
 *   Service images are card thumbnails -- square-ish, 1:1 or 4:3.
 *   A skyline is a WIDE landscape silhouette that renders as a
 *   full-width strip along the bottom of the hero band.
 *
 *   The preview frame is therefore 16:6 -- wider than tall, roughly
 *   the aspect ratio the skyline occupies on the public hero. This
 *   gives the operator an honest sense of the composition without
 *   needing to visit a public page.
 *
 *   The preview is DECORATIVE in the sense that it does not enforce
 *   the aspect ratio on the uploaded asset. An operator who uploads
 *   a square image sees it cropped into the wide frame; the public
 *   renderer applies its own `object-position` / `object-fit` rules
 *   at render time. The picker's job is "what does this look like
 *   roughly", not "what does this look like exactly".
 *
 * ---------------------------------------------------------------------
 * THE THREE-PHASE UPLOAD FLOW
 * ---------------------------------------------------------------------
 *
 *   Same as ServiceMediaManager -- sign, direct-to-Cloudinary,
 *   record. See that component's header for the full breakdown.
 *
 *   ON STEP 3 FAILURE: the asset is in Cloudinary but not in the
 *   registry. The error message names the orphan state and points
 *   at /admin/media. Same treatment.
 *
 * ---------------------------------------------------------------------
 * REMOVE = CLEAR THE FIELD, NOT DELETE THE ASSET
 * ---------------------------------------------------------------------
 *
 *   The "Remove" button sets the country's `skylinePublicId` to
 *   `null`. It does NOT call `DELETE /uploads/:id`. The asset stays
 *   in the library, available for reuse as any other country's
 *   skyline or as a banner image.
 *
 *   Deleting assets is the admin media console's job
 *   (`/admin/media`). The helper text names that explicitly.
 *
 * ---------------------------------------------------------------------
 * CONTROLLED COMPONENT, PARENT OWNS STATE
 * ---------------------------------------------------------------------
 *
 *   Same contract as ServiceMediaManager: value in, onChange out.
 *   The parent (`CountryForm`) owns the draft value and includes it
 *   in the PATCH payload on submit. This component holds only the
 *   transient upload/library UI state.
 *
 * ---------------------------------------------------------------------
 * NO VALIDATION BEYOND DISABLED
 * ---------------------------------------------------------------------
 *
 *   The component does not validate the length of the public ID or
 *   the file size of the upload. The API's Zod schema enforces the
 *   300-char cap; Cloudinary enforces its own size limits and
 *   returns a failure the caller surfaces via `uploadToCloudinary`'s
 *   discriminated result. Duplicating either check here would be
 *   rule drift -- one source of truth per rule.
 */

import Link from 'next/link';
import { useRef, useState, type ChangeEvent } from 'react';

import {
  recordUpload as recordUploadAction,
  listAdminMedia as listAdminMediaAction,
} from '../../lib/actions/media.action';
import { uploadToCloudinary } from '../../lib/cloudinary';
import { buildCloudinaryUrl } from '../../lib/cloudinary-url';

import styles from './SkylinePicker.module.css';

import type {
  AdminMediaAssetSummary,
  Paginated,
  RecordUploadBody,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

export interface SkylinePickerProps {
  /**
   * The current skyline public ID, or `null` when no skyline is set.
   * Seeded from `country.skylinePublicId` on the parent Server
   * Component.
   */
  readonly skylinePublicId: string | null;

  /**
   * Called with the new value whenever the operator uploads,
   * picks-from-library, or removes. `null` means "no skyline".
   */
  readonly onChange: (next: string | null) => void;

  /**
   * When true, disables the file picker, the library picker, and
   * the remove button. Set by the parent during a form submit.
   */
  readonly disabled?: boolean;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function SkylinePicker({
  skylinePublicId,
  onChange,
  disabled = false,
}: SkylinePickerProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // ── Upload state ───────────────────────────────────────────────────────

  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // ── Library picker state ───────────────────────────────────────────────
  //
  // Fetched LAZILY on first open, cached in local state after.

  const [libraryOpen, setLibraryOpen] = useState(false);
  const [library, setLibrary] = useState<
    Paginated<AdminMediaAssetSummary> | null
  >(null);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryError, setLibraryError] = useState<string | null>(null);

  const blocked = disabled || uploading;

  // ── Add via upload ─────────────────────────────────────────────────────

  function handleAddClick(): void {
    if (blocked) {
      return;
    }
    fileInputRef.current?.click();
  }

  async function handleFilePicked(
    e: ChangeEvent<HTMLInputElement>,
  ): Promise<void> {
    const file = e.target.files?.[0];
    // Clear the input so picking the same file twice fires onChange
    // again.
    e.target.value = '';

    if (!file) {
      return;
    }

    setError(null);
    setUploading(true);

    try {
      // Phase 1 + 2: sign + direct upload to Cloudinary.
      // `uploadToCloudinary` NEVER THROWS -- it returns a
      // discriminated union.
      const upload = await uploadToCloudinary(file);

      if (!upload.success) {
        setError(upload.message);
        return;
      }

      // Phase 3: register the asset in the Mongo registry.
      // The explicit object literal is a compile-time guard against
      // drift between `UploadSuccess` and `RecordUploadBody`.
      const recordBody: RecordUploadBody = {
        publicId: upload.publicId,
        secureUrl: upload.secureUrl,
        resourceType: upload.resourceType,
        bytes: upload.bytes,
        format: upload.format,
        originalName: upload.originalName,
      };

      const record = await recordUploadAction(recordBody);

      if (!record.success) {
        setError(
          `Upload registered on Cloudinary but could not be saved: ` +
            `${record.error}. The orphan asset can be cleaned up from ` +
            `/admin/media.`,
        );
        return;
      }

      // Single-value contract: REPLACE. The prior skyline (if any)
      // is detached from this country; the asset itself remains in
      // the library.
      onChange(record.asset.publicId);
    } catch (err) {
      // Reaches here only for a non-ApiError throw inside the
      // Server Action (network failure, timeout).
      setError(
        err instanceof Error
          ? `Upload failed: ${err.message}`
          : 'Upload failed.',
      );
    } finally {
      setUploading(false);
    }
  }

  // ── Add via library ────────────────────────────────────────────────────

  async function handleToggleLibrary(): Promise<void> {
    if (blocked) {
      return;
    }

    if (libraryOpen) {
      setLibraryOpen(false);
      return;
    }

    setLibraryError(null);
    setLibraryOpen(true);

    // Cache: skip the fetch if the library is already loaded.
    if (library !== null) {
      return;
    }

    setLibraryLoading(true);
    try {
      // Only images -- a skyline silhouette is always an image.
      // `pageSize: 48` fills the picker grid at common desktop
      // widths without a scrollbar.
      const result = await listAdminMediaAction({
        pageSize: 48,
        resourceTypes: ['image'],
      });

      if (!result.success) {
        setLibraryError(result.error);
        return;
      }

      setLibrary(result.page);
    } catch (err) {
      setLibraryError(
        err instanceof Error
          ? `Could not load library: ${err.message}`
          : 'Could not load library.',
      );
    } finally {
      setLibraryLoading(false);
    }
  }

  function handlePickFromLibrary(publicId: string): void {
    if (blocked) {
      return;
    }
    // Single-value contract: clicking a tile REPLACES the current
    // skyline. The panel does NOT auto-close -- the operator may
    // want to try another asset before committing.
    onChange(publicId);
  }

  // ── Remove ─────────────────────────────────────────────────────────────

  function handleRemove(): void {
    if (blocked) {
      return;
    }
    setError(null);
    onChange(null);
  }

  // ── Render ─────────────────────────────────────────────────────────────

  return (
    <div className={styles.root}>
      {error !== null && (
        <div className={styles.errorBanner} role="alert">
          {error}
        </div>
      )}

      <SkylinePreview
        publicId={skylinePublicId}
        disabled={blocked}
        uploading={uploading}
        onRemove={handleRemove}
        onUploadClick={handleAddClick}
      />

      <div className={styles.actions}>
        <button
          type="button"
          className={styles.actionButton}
          onClick={handleAddClick}
          disabled={blocked}
        >
          {uploading ? 'Uploading...' : 'Upload skyline'}
        </button>

        <button
          type="button"
          className={
            libraryOpen
              ? `${styles.actionButton} ${styles.actionButtonActive}`
              : styles.actionButton
          }
          onClick={() => {
            void handleToggleLibrary();
          }}
          disabled={blocked}
          aria-expanded={libraryOpen}
        >
          {libraryOpen ? 'Close library' : 'From library'}
        </button>
      </div>

      {libraryOpen && (
        <LibraryPanel
          library={library}
          loading={libraryLoading}
          error={libraryError}
          selectedPublicId={skylinePublicId}
          disabled={blocked}
          onPick={handlePickFromLibrary}
        />
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className={styles.hiddenInput}
        onChange={(e) => {
          void handleFilePicked(e);
        }}
        disabled={blocked}
      />

      <p className={styles.helper}>
        Renders on the marketing hero band for every city in this
        country. Wide landscape silhouettes (SVG preferred) read best.
        Removing the skyline detaches it from this country but does not
        delete the underlying asset -- use the{' '}
        <Link href="/admin/media" className={styles.helperLink}>
          media console
        </Link>{' '}
        for that.
      </p>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Preview -- the current skyline, or an empty frame
// -----------------------------------------------------------------------------

interface SkylinePreviewProps {
  readonly publicId: string | null;
  readonly disabled: boolean;
  readonly uploading: boolean;
  readonly onRemove: () => void;
  readonly onUploadClick: () => void;
}

function SkylinePreview({
  publicId,
  disabled,
  uploading,
  onRemove,
  onUploadClick,
}: SkylinePreviewProps) {
  // No transforms -- see "WHY THE PREVIEW RENDERS WITHOUT CLOUDINARY
  // TRANSFORMS" in the file header.
  const url =
    publicId !== null ? buildCloudinaryUrl(publicId) : null;

  if (publicId === null || url === null) {
    return (
      <button
        type="button"
        className={styles.emptyPreview}
        onClick={onUploadClick}
        disabled={disabled}
      >
        <span className={styles.emptyPreviewIcon} aria-hidden="true">
          +
        </span>
        <span className={styles.emptyPreviewLabel}>
          {uploading ? 'Uploading...' : 'Add a skyline'}
        </span>
        <span className={styles.emptyPreviewHint}>
          No skyline set -- the hero renders with its plain background
          on every page in this country.
        </span>
      </button>
    );
  }

  return (
    <div className={styles.preview}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt="Country skyline"
        className={styles.previewImage}
        loading="lazy"
      />
      <button
        type="button"
        className={styles.previewRemove}
        onClick={onRemove}
        disabled={disabled}
        aria-label="Remove skyline"
        title="Clear the skyline for this country"
      >
        ×
      </button>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Library panel
// -----------------------------------------------------------------------------

interface LibraryPanelProps {
  readonly library: Paginated<AdminMediaAssetSummary> | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly selectedPublicId: string | null;
  readonly disabled: boolean;
  readonly onPick: (publicId: string) => void;
}

function LibraryPanel({
  library,
  loading,
  error,
  selectedPublicId,
  disabled,
  onPick,
}: LibraryPanelProps) {
  return (
    <div className={styles.libraryPanel}>
      <header className={styles.libraryPanelHeader}>
        <h3 className={styles.libraryPanelTitle}>Media library</h3>
        <p className={styles.libraryPanelHint}>
          Click any asset to use it as the country skyline. The
          currently selected asset is marked. Hover for the filename
          and uploader.
        </p>
      </header>

      {loading && (
        <p className={styles.libraryStatus}>Loading assets...</p>
      )}

      {error !== null && !loading && (
        <p className={styles.libraryStatusError} role="alert">
          {error}
        </p>
      )}

      {library !== null && !loading && library.items.length === 0 && (
        <p className={styles.libraryStatus}>
          The library has no image assets yet. Use{' '}
          <strong>Upload skyline</strong> above to add the first one --
          after that, it will appear here for reuse on any country.
        </p>
      )}

      {library !== null && !loading && library.items.length > 0 && (
        <div className={styles.libraryGrid}>
          {library.items.map((asset) => (
            <LibraryTile
              key={asset.id}
              asset={asset}
              selected={asset.publicId === selectedPublicId}
              disabled={disabled}
              onPick={() => onPick(asset.publicId)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

interface LibraryTileProps {
  readonly asset: AdminMediaAssetSummary;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly onPick: () => void;
}

function LibraryTile({
  asset,
  selected,
  disabled,
  onPick,
}: LibraryTileProps) {
  // Owner display falls back to email, then '(unknown)' -- matching
  // the wire contract's own fallback chain in admin-media.ts.
  const ownerDisplay =
    asset.ownerName !== null && asset.ownerName.trim() !== ''
      ? asset.ownerName
      : asset.ownerEmail !== ''
        ? asset.ownerEmail
        : '(unknown)';

  const title = `${asset.originalName} -- uploaded by ${ownerDisplay}`;

  return (
    <button
      type="button"
      className={
        selected
          ? `${styles.libraryTile} ${styles.libraryTileSelected}`
          : styles.libraryTile
      }
      onClick={disabled ? undefined : onPick}
      disabled={disabled}
      aria-label={
        selected
          ? `${asset.originalName} (currently selected)`
          : `Use ${asset.originalName} as skyline`
      }
      title={title}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={asset.secureUrl}
        alt={asset.originalName}
        className={styles.libraryTileImage}
        loading="lazy"
      />
      {selected && (
        <span className={styles.libraryTileCheck} aria-hidden="true">
          ✓
        </span>
      )}
    </button>
  );
}