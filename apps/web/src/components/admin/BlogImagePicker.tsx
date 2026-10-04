'use client';

/**
 * @businessplus/web -- BlogImagePicker
 *
 * Client-side editor for one of a Blog post's TWO nullable Cloudinary
 * public ID fields:
 *
 *   variant="cover"  -> BlogView.coverImagePublicId
 *                       (the article's hero image, 16:9 wide)
 *   variant="avatar" -> BlogView.authorAvatarPublicId
 *                       (the author's byline avatar, 1:1 square)
 *
 * Two ways to set the image:
 *
 *   1. UPLOAD -- pick a file, upload to Cloudinary, register in the
 *      media_assets registry, set the resulting public ID.
 *
 *   2. LIBRARY -- open an expanding panel that lists the PLATFORM-WIDE
 *      media library and lets the operator pick one with a click.
 *
 * Both paths REPLACE the current value. Both fields hold at most one
 * image.
 *
 * ---------------------------------------------------------------------
 * WHY ONE COMPONENT WITH A `variant` PROP, NOT TWO FORKS
 * ---------------------------------------------------------------------
 *
 *   `SkylinePicker` and `HowItWorksImagePicker` are separate files,
 *   and their headers defend the fork: "similar shape, different
 *   copy, do not unify." That reasoning is sound when the two
 *   surfaces belong to DIFFERENT FEATURES (a country's skyline vs.
 *   the homepage's hero illustration) -- a shared component would
 *   force its header to say "the [caller-supplied noun]" at every
 *   paragraph.
 *
 *   THIS component serves TWO CALL SITES WITHIN ONE FEATURE. The
 *   cover and the avatar are the same domain object (a Blog post),
 *   edited in the same form, rendered by the same field family.
 *   Forking them into `BlogCoverPicker` and `BlogAuthorAvatarPicker`
 *   would produce two files whose headers describe the same feature
 *   and whose bodies differ only in three strings and one CSS class.
 *   The `variant` prop is the honest shape for that relationship.
 *
 *   THE DISTINGUISHING LINE: fork when the FEATURE differs; a
 *   variant is right when only the CALL SITE differs. This is the
 *   same reasoning that gave `ServiceMediaManager` one component
 *   serving "attach to a service" rather than two serving "attach to
 *   the hero" and "attach to the gallery".
 *
 * ---------------------------------------------------------------------
 * WHY THE LIBRARY READS FROM /admin/media, NOT /uploads/mine
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as every sibling picker. This is an ADMIN
 *   authoring surface -- the operator picks from the platform's
 *   shared pool, not just from their own uploads. The correct
 *   source is `listAdminMedia` (via `/admin/media`).
 *
 * ---------------------------------------------------------------------
 * THE THREE-PHASE UPLOAD FLOW
 * ---------------------------------------------------------------------
 *
 *   Same as every sibling picker:
 *
 *     1. POST /api/uploads/sign      -> signed upload params
 *     2. POST {signedUrl}            -> browser -> Cloudinary direct
 *     3. POST /uploads/record        -> register in media_assets
 *
 *   `uploadToCloudinary` NEVER THROWS -- it returns a discriminated
 *   union. Consequently this component does NOT wrap the helper call
 *   in a try/catch. A try/catch would only catch programming errors,
 *   not upload failures.
 *
 *   `recordUpload` (the Server Action) is a DIFFERENT contract: it
 *   re-throws non-ApiError failures. The try/catch wraps ONLY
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
 *   The "Remove" button sets the field to `null`. It does NOT call
 *   `DELETE /uploads/:id`. The asset stays in the library, available
 *   for reuse. Deleting assets is the admin media console's job
 *   (`/admin/media`).
 *
 *   THE NULL MEANING DIFFERS BY VARIANT:
 *     cover:  the card/list/detail render the placeholder frame.
 *     avatar: the byline renders without an avatar.
 *
 *   Both are legitimate states; neither is an error.
 *
 * ---------------------------------------------------------------------
 * CONTROLLED COMPONENT, PARENT OWNS STATE
 * ---------------------------------------------------------------------
 *
 *   Same contract as the sibling pickers: value in, onChange out. The
 *   parent (`BlogForm`) owns the draft value and includes it in the
 *   POST/PATCH payload on submit. This component holds only the
 *   transient upload/library UI state.
 *
 * ---------------------------------------------------------------------
 * NO VALIDATION BEYOND DISABLED
 * ---------------------------------------------------------------------
 *
 *   The component does not validate the length of the public ID or
 *   the file size of the upload. The API's Zod schema enforces the
 *   300-char cap; Cloudinary enforces its own size limits and
 *   returns a failure surfaced via `uploadToCloudinary`'s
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

import styles from './BlogImagePicker.module.css';

import type {
  AdminMediaAssetSummary,
  Paginated,
  RecordUploadBody,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Copy per variant
// -----------------------------------------------------------------------------

/**
 * Per-variant copy and layout metadata. Centralised so the component
 * body stays about behavior, not string-literal branching.
 *
 * If a third variant is ever added, this object grows one entry --
 * nothing else in the file changes.
 *
 * THE PREVIEW-CLASS FIELDS ARE `string | undefined`, NOT `string`.
 * Under `noUncheckedIndexedAccess: true` (see tsconfig.base.json),
 * `styles.X` resolves to `string | undefined` -- a missing class name
 * would otherwise be a silent `undefined` at runtime (see the CSS
 * Modules discipline in the master handoff §6.4). Typing the fields
 * to include `undefined` matches what the resolver actually produces
 * and lets `className={previewClass}` accept the value unchanged.
 */
interface VariantCopy {
  /** Empty-state button label ("Add a cover image"). */
  readonly emptyLabel: string;
  /** File-picker trigger label ("Upload cover"). */
  readonly uploadLabel: string;
  /** Uploading-in-progress label. */
  readonly uploadingLabel: string;
  /** The alt text on the preview image. */
  readonly previewAlt: string;
  /** The remove button's accessible label. */
  readonly removeAriaLabel: string;
  /** The remove button's tooltip. */
  readonly removeTitle: string;
  /** Helper paragraph text (may contain the JSX `<Link>` below). */
  readonly helperText: string;
  /** Empty-state hint below the "+ Add" affordance. */
  readonly emptyHint: string;
  /** Library panel hint -- "use it as the X". */
  readonly libraryHint: string;
  /**
   * The CSS-module class for the preview frame. Different variants
   * render at different aspect ratios: cover is 16:9 wide, avatar is
   * 1:1 square and small.
   *
   * `string | undefined` -- see the interface header. The value
   * comes from `styles.previewCover` / `styles.previewAvatar`, both
   * of which are typed `string | undefined` by CSS Modules + TS.
   */
  readonly previewClass: string | undefined;
  /**
   * The CSS-module class for the empty-state frame (same variant
   * split as `previewClass`).
   */
  readonly emptyPreviewClass: string | undefined;
}

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

export type BlogImagePickerVariant = 'cover' | 'avatar';

export interface BlogImagePickerProps {
  /**
   * Which Blog field this picker edits. See the file header for the
   * two variants' semantics.
   */
  readonly variant: BlogImagePickerVariant;

  /**
   * The current public ID, or `null` when no image is set. `null` is
   * NOT an error -- it is the "render the placeholder / no-avatar
   * byline" state.
   */
  readonly publicId: string | null;

  /**
   * Called with the new value whenever the operator uploads, picks
   * from library, or removes. `null` means "clear the field".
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

export function BlogImagePicker({
  variant,
  publicId,
  onChange,
  disabled = false,
}: BlogImagePickerProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const copy = resolveVariantCopy(variant, styles);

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

  function handlePickFromLibrary(nextPublicId: string): void {
    if (blocked) {
      return;
    }
    onChange(nextPublicId);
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
        publicId={publicId}
        disabled={blocked}
        uploading={uploading}
        previewClass={copy.previewClass}
        emptyPreviewClass={copy.emptyPreviewClass}
        emptyLabel={copy.emptyLabel}
        uploadingLabel={copy.uploadingLabel}
        emptyHint={copy.emptyHint}
        previewAlt={copy.previewAlt}
        removeAriaLabel={copy.removeAriaLabel}
        removeTitle={copy.removeTitle}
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
          {uploading ? copy.uploadingLabel : copy.uploadLabel}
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
          selectedPublicId={publicId}
          disabled={blocked}
          hint={copy.libraryHint}
          uploadLabel={copy.uploadLabel}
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
        {copy.helperText}{' '}
        <Link href="/admin/media" className={styles.helperLink}>
          media console
        </Link>{' '}
        for that.
      </p>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Variant copy resolver
// -----------------------------------------------------------------------------

/**
 * Returns the copy block for one variant. `styles` is passed in so
 * the preview-class names come from the CSS module (typed
 * `string | undefined`) rather than being string-concatenated.
 */
function resolveVariantCopy(
  variant: BlogImagePickerVariant,
  moduleStyles: typeof styles,
): VariantCopy {
  if (variant === 'cover') {
    return {
      emptyLabel: 'Add a cover image',
      uploadLabel: 'Upload cover',
      uploadingLabel: 'Uploading...',
      previewAlt: 'Cover image',
      removeAriaLabel: 'Remove cover image',
      removeTitle: 'Clear the cover image',
      helperText:
        'Renders at the top of the post page and on every card. Recommended aspect: 16:9. Removing the image detaches it from this post but does not delete the underlying asset -- use the',
      emptyHint:
        'No cover image set -- cards render with the placeholder frame.',
      libraryHint:
        'Click any asset to use it as the cover image. The currently selected asset is marked. Hover for the filename and uploader.',
      previewClass: moduleStyles.previewCover,
      emptyPreviewClass: moduleStyles.emptyPreviewCover,
    };
  }

  // variant === 'avatar'
  return {
    emptyLabel: 'Add author avatar',
    uploadLabel: 'Upload avatar',
    uploadingLabel: 'Uploading...',
    previewAlt: 'Author avatar',
    removeAriaLabel: 'Remove author avatar',
    removeTitle: 'Clear the author avatar',
    helperText:
      'Renders next to the author byline on the post page. Square images work best. Removing the avatar detaches it from this post but does not delete the underlying asset -- use the',
    emptyHint:
      'No avatar set -- the byline renders without an avatar.',
    libraryHint:
      'Click any asset to use it as the author avatar. The currently selected asset is marked.',
    previewClass: moduleStyles.previewAvatar,
    emptyPreviewClass: moduleStyles.emptyPreviewAvatar,
  };
}

// -----------------------------------------------------------------------------
// Preview -- the current image, or an empty frame
// -----------------------------------------------------------------------------

interface ImagePreviewProps {
  readonly publicId: string | null;
  readonly disabled: boolean;
  readonly uploading: boolean;
  /**
   * `string | undefined` -- the value comes from `VariantCopy`, which
   * in turn reads it from `styles.X`. See the `VariantCopy` interface
   * for the CSS Modules + `noUncheckedIndexedAccess` reasoning.
   */
  readonly previewClass: string | undefined;
  readonly emptyPreviewClass: string | undefined;
  readonly emptyLabel: string;
  readonly uploadingLabel: string;
  readonly emptyHint: string;
  readonly previewAlt: string;
  readonly removeAriaLabel: string;
  readonly removeTitle: string;
  readonly onRemove: () => void;
  readonly onUploadClick: () => void;
}

function ImagePreview({
  publicId,
  disabled,
  uploading,
  previewClass,
  emptyPreviewClass,
  emptyLabel,
  uploadingLabel,
  emptyHint,
  previewAlt,
  removeAriaLabel,
  removeTitle,
  onRemove,
  onUploadClick,
}: ImagePreviewProps) {
  // No transforms -- same reasoning as every sibling picker. A plain
  // delivery URL works for any source format.
  const url = publicId !== null ? buildCloudinaryUrl(publicId) : null;

  if (publicId === null || url === null) {
    return (
      <button
        type="button"
        className={emptyPreviewClass}
        onClick={onUploadClick}
        disabled={disabled}
      >
        <span className={styles.emptyPreviewIcon} aria-hidden="true">
          +
        </span>
        <span className={styles.emptyPreviewLabel}>
          {uploading ? uploadingLabel : emptyLabel}
        </span>
        <span className={styles.emptyPreviewHint}>{emptyHint}</span>
      </button>
    );
  }

  return (
    <div className={previewClass}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt={previewAlt}
        className={styles.previewImage}
        loading="lazy"
      />
      <button
        type="button"
        className={styles.previewRemove}
        onClick={onRemove}
        disabled={disabled}
        aria-label={removeAriaLabel}
        title={removeTitle}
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
  readonly hint: string;
  readonly uploadLabel: string;
  readonly onPick: (publicId: string) => void;
}

function LibraryPanel({
  library,
  loading,
  error,
  selectedPublicId,
  disabled,
  hint,
  uploadLabel,
  onPick,
}: LibraryPanelProps) {
  return (
    <div className={styles.libraryPanel}>
      <header className={styles.libraryPanelHeader}>
        <h3 className={styles.libraryPanelTitle}>Media library</h3>
        <p className={styles.libraryPanelHint}>{hint}</p>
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
          <strong>{uploadLabel}</strong> above to add the first one --
          after that, it will appear here for reuse.
        </p>
      ) : null}

      {library !== null && !loading && library.items.length > 0 ? (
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