'use client';

/**
 * @businessplus/web -- HowItWorksImagePicker
 *
 * Client-side editor for the homepage's "How BusinessPlus Works"
 * product illustration. A single nullable Cloudinary public ID —
 * `HomepageConfig.howItWorksImagePublicId`.
 *
 * Two ways to set the image:
 *
 *   1. UPLOAD — pick a file, upload to Cloudinary, register in the
 *      media_assets registry, set the resulting public ID.
 *
 *   2. LIBRARY — open an expanding panel that lists the PLATFORM-WIDE
 *      media library and lets the operator pick one with a click.
 *
 * Both paths REPLACE the current value. The homepage renders exactly
 * one illustration.
 *
 * ---------------------------------------------------------------------
 * WHY A DEDICATED COMPONENT (NOT INLINE IN HomepageConfigForm)
 * ---------------------------------------------------------------------
 *
 *   The homepage-config form owns nineteen text fields plus the
 *   three-step array — already ~700 lines. Inlining the picker would
 *   add ~250 more and push the form past the maintainability ceiling
 *   the sibling forms respect.
 *
 *   The picker is its own component for the same reason
 *   `SkylinePicker.tsx` is: it owns a self-contained three-phase
 *   upload flow plus a lazy library fetch plus a preview state
 *   machine. That is a coherent unit with its own props contract,
 *   not a fragment of the parent form.
 *
 * ---------------------------------------------------------------------
 * WHY A FORK OF SkylinePicker, NOT A SHARED COMPONENT
 * ---------------------------------------------------------------------
 *
 *   `SkylinePicker`, `BannerImagePicker` (inlined in `BannerForm`),
 *   and this component share the same THREE-PHASE UPLOAD PATTERN and
 *   the same four UI states (empty / previewing / uploading / picking
 *   from library). They differ in copy and in one structural detail:
 *
 *     - `SkylinePicker`: renders a wide 16:6 frame, helper text
 *       names the marketing hero band.
 *
 *     - `BannerImagePicker`: renders a wide 16:6 frame, helper text
 *       names slots and campaign windows.
 *
 *     - THIS COMPONENT: renders a 4:3 frame, helper text names the
 *       "How BusinessPlus Works" section and mentions the bundled
 *       fallback.
 *
 *   Unifying them behind a copy-passing interface would produce a
 *   component whose header cannot describe what it renders — every
 *   paragraph would have to say "the [caller-supplied noun]". Same
 *   discipline as the three `MediaThumb` / `SkylinePreview` /
 *   `LibraryTile` sub-components: similar shape, different copy, do
 *   not unify.
 *
 * ---------------------------------------------------------------------
 * THE NULL STATE HAS TWO MEANINGS -- AND THE PICKER SHOWS NEITHER
 * ---------------------------------------------------------------------
 *
 *   On the wire, `null` means "no custom image; render the bundled
 *   fallback at `/brand/how-it-works-devices.webp`". The admin
 *   picker does NOT render that bundled file as a preview.
 *
 *   WHY NOT: the picker edits the FIELD, not the RENDERED OUTPUT.
 *   Showing the bundled file as if it were the current value would
 *   confuse the operator — they would think they had uploaded an
 *   image when in fact the field is null and the fallback is doing
 *   the work. The picker's empty state says exactly what is true:
 *   "No custom image. The public homepage currently shows the
 *   bundled default." That copy is in the helper text below.
 *
 *   The distinction matters because "clear the image" (patch with
 *   `null`) and "leave the image alone" (patch with the key absent)
 *   are DIFFERENT write operations. The picker's Remove button
 *   produces the first; the helper text explains what that means
 *   for the public site.
 *
 * ---------------------------------------------------------------------
 * WHY THE LIBRARY READS FROM /admin/media, NOT /uploads/mine
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as ServiceMediaManager and SkylinePicker. This is
 *   an ADMIN authoring surface — the operator picks from the
 *   platform's shared pool, not just from their own uploads. The
 *   correct source is `listAdminMedia` (via `/admin/media`).
 *
 * ---------------------------------------------------------------------
 * THE THREE-PHASE UPLOAD FLOW
 * ---------------------------------------------------------------------
 *
 *   Same as SkylinePicker and BannerImagePicker:
 *
 *     1. POST /api/uploads/sign      -> signed upload params
 *     2. POST {signedUrl}            -> browser -> Cloudinary direct
 *     3. POST /uploads/record        -> register in media_assets
 *
 *   `uploadToCloudinary` NEVER THROWS — it returns a discriminated
 *   union. Consequently this component does NOT wrap the helper call
 *   in a try/catch. A try/catch would only catch programming errors,
 *   not upload failures.
 *
 *   `recordUpload` (the Server Action) is a DIFFERENT contract: it
 *   re-throws non-ApiError failures. So the try/catch wraps ONLY
 *   `recordUpload`, to catch a network failure inside the Server
 *   Action.
 *
 *   ON STEP 3 FAILURE: the asset is in Cloudinary but not in the
 *   registry. The error message names the orphan state and points at
 *   /admin/media.
 *
 * ---------------------------------------------------------------------
 * REMOVE = CLEAR THE FIELD, NOT DELETE THE ASSET
 * ---------------------------------------------------------------------
 *
 *   The "Remove" button sets the field to `null`, activating the
 *   bundled fallback on the public homepage. It does NOT call
 *   `DELETE /uploads/:id`. The asset stays in the library, available
 *   for reuse as any other image.
 *
 *   Deleting assets is the admin media console's job (`/admin/media`).
 *   The helper text names that explicitly.
 *
 * ---------------------------------------------------------------------
 * CONTROLLED COMPONENT, PARENT OWNS STATE
 * ---------------------------------------------------------------------
 *
 *   Same contract as SkylinePicker and ServiceMediaManager: value in,
 *   onChange out. The parent (`HomepageConfigForm`) owns the draft
 *   value and includes it in the PATCH payload on submit. This
 *   component holds only the transient upload/library UI state.
 *
 * ---------------------------------------------------------------------
 * NO VALIDATION BEYOND DISABLED
 * ---------------------------------------------------------------------
 *
 *   The component does not validate the length of the public ID. The
 *   API's Zod schema enforces the 300-char cap; Cloudinary enforces
 *   its own size limits and returns a failure surfaced via
 *   `uploadToCloudinary`'s discriminated result. Duplicating either
 *   check here would be rule drift.
 */

import Link from 'next/link';
import { useRef, useState, type ChangeEvent } from 'react';

import {
  listAdminMedia as listAdminMediaAction,
  recordUpload as recordUploadAction,
} from '../../lib/actions/media.action';
import { uploadToCloudinary } from '../../lib/cloudinary';
import { buildCloudinaryUrl } from '../../lib/cloudinary-url';

import styles from './HowItWorksImagePicker.module.css';

import type {
  AdminMediaAssetSummary,
  Paginated,
  RecordUploadBody,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

export interface HowItWorksImagePickerProps {
  /**
   * The current illustration public ID, or `null` when no custom
   * image is set.
   *
   * `null` does NOT mean "no illustration renders" — the public
   * homepage falls back to the bundled `/brand/how-it-works-devices.webp`
   * when this field is null. See the file header "THE NULL STATE HAS
   * TWO MEANINGS".
   */
  readonly imagePublicId: string | null;

  /**
   * Called with the new value whenever the operator uploads, picks
   * from library, or removes. `null` means "no custom image; use the
   * bundled fallback".
   */
  readonly onChange: (next: string | null) => void;

  /**
   * When true, disables the file picker, the library picker, and the
   * remove button. Set by the parent during a form submit.
   */
  readonly disabled?: boolean;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function HowItWorksImagePicker({
  imagePublicId,
  onChange,
  disabled = false,
}: HowItWorksImagePickerProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // ── Upload state ───────────────────────────────────────────────────────

  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // ── Library picker state ───────────────────────────────────────────────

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
      const upload = await uploadToCloudinary(file);

      if (!upload.success) {
        setError(upload.message);
        return;
      }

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

      // Single-value contract: REPLACE.
      onChange(record.asset.publicId);
    } catch (err) {
      // Reaches here only for a non-ApiError throw inside the Server
      // Action (network failure, timeout).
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
    // value. The panel does NOT auto-close.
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
      {error !== null ? (
        <div className={styles.errorBanner} role="alert">
          {error}
        </div>
      ) : null}

      <ImagePreview
        publicId={imagePublicId}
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
          {uploading ? 'Uploading...' : 'Upload image'}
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

      {libraryOpen ? (
        <LibraryPanel
          library={library}
          loading={libraryLoading}
          error={libraryError}
          selectedPublicId={imagePublicId}
          disabled={blocked}
          onPick={handlePickFromLibrary}
        />
      ) : null}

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
        The public homepage shows the bundled default illustration
        until a custom image is uploaded here. Removing the custom
        image does not delete the underlying asset — use the{' '}
        <Link href="/admin/media" className={styles.helperLink}>
          media console
        </Link>{' '}
        for that.
      </p>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Preview -- the current image, or an empty frame
// -----------------------------------------------------------------------------

interface ImagePreviewProps {
  readonly publicId: string | null;
  readonly disabled: boolean;
  readonly uploading: boolean;
  readonly onRemove: () => void;
  readonly onUploadClick: () => void;
}

function ImagePreview({
  publicId,
  disabled,
  uploading,
  onRemove,
  onUploadClick,
}: ImagePreviewProps) {
  // No transforms -- same reasoning as SkylinePicker. A plain
  // delivery URL works for any source format.
  const url = publicId !== null ? buildCloudinaryUrl(publicId) : null;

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
          {uploading ? 'Uploading...' : 'Add image'}
        </span>
        <span className={styles.emptyPreviewHint}>
          No custom image set — the public homepage currently shows
          the bundled default illustration.
        </span>
      </button>
    );
  }

  return (
    <div className={styles.preview}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt=""
        className={styles.previewImage}
        loading="lazy"
      />
      <button
        type="button"
        className={styles.previewRemove}
        onClick={onRemove}
        disabled={disabled}
        aria-label="Remove custom image"
        title="Clear the custom image (the bundled default will render)"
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
          Click any asset to use it as the homepage illustration. The
          currently selected asset is marked. Hover for the filename
          and uploader.
        </p>
      </header>

      {loading ? (
        <p className={styles.libraryStatus}>Loading assets...</p>
      ) : null}

      {error !== null && !loading ? (
        <p className={styles.libraryStatusError} role="alert">
          {error}
        </p>
      ) : null}

      {library !== null && !loading && library.items.length === 0 ? (
        <p className={styles.libraryStatus}>
          The library has no image assets yet. Use{' '}
          <strong>Upload image</strong> above to add the first one.
        </p>
      ) : null}

      {library !== null && !loading && library.items.length > 0 ? (
        <div className={styles.libraryGrid}>
          {library.items.map((asset) => {
            const selected = asset.publicId === selectedPublicId;
            return (
              <LibraryTile
                key={asset.id}
                asset={asset}
                selected={selected}
                disabled={disabled}
                onPick={() => onPick(asset.publicId)}
              />
            );
          })}
        </div>
      ) : null}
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
  // the wire contract's own fallback chain.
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
          : `Use ${asset.originalName}`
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
      {selected ? (
        <span className={styles.libraryTileCheck} aria-hidden="true">
          ✓
        </span>
      ) : null}
    </button>
  );
}