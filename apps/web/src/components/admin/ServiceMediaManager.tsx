'use client';

/**
 * @businessplus/web -- ServiceMediaManager
 *
 * Client-side editor for a service's `mediaPublicIds` array. Renders
 * a thumbnail grid of the currently-attached images, with TWO ways
 * to add more:
 *
 *   1. "Add image" tile -- pick a file, upload to Cloudinary, register
 *      in the media_assets registry, append the resulting public ID.
 *
 *   2. "From library" tile -- open an expanding panel that lists the
 *      PLATFORM-WIDE media library and lets the operator attach one
 *      or more with a click.
 *
 * The first image in the array is the card thumbnail on the public
 * catalog.
 *
 * ---------------------------------------------------------------------
 * WHY TWO AFFORDANCES
 * ---------------------------------------------------------------------
 *
 *   A previous revision offered only the upload path. That was fine
 *   for a brand-new service with no media, but ignored a common
 *   workflow: the operator has already uploaded an asset for another
 *   service (or for a page, or for a banner) and wants to REUSE it
 *   without re-uploading. Re-uploading produces a second Cloudinary
 *   asset with the same bytes, doubles storage cost, and leaves two
 *   registry rows that a future "find all places this image is used"
 *   query cannot reconcile.
 *
 *   The library picker reads from `/admin/media` and appends the
 *   chosen public IDs. No new upload, no new Cloudinary asset, no
 *   duplication.
 *
 * ---------------------------------------------------------------------
 * WHY THE LIBRARY READS FROM /admin/media, NOT /uploads/mine
 * ---------------------------------------------------------------------
 *
 *   A first revision of this component fetched from
 *   `/uploads/mine` -- the USER-scoped registry that returns only
 *   the caller's own assets. That was WRONG for the admin console:
 *
 *     - The registry is scoped to the caller. An admin who has
 *       uploaded nothing sees an empty library, even when
 *       `/admin/media` shows dozens of assets uploaded by other
 *       users.
 *
 *     - The admin's job when authoring a service is to pick the
 *       RIGHT image from the platform's pool, not to see only what
 *       they personally uploaded. Reuse across owners is the point.
 *
 *   The correct source is `/admin/media` -- the same endpoint the
 *   admin console's own Media section reads. Same collection,
 *   different ownership predicate. This is the exact distinction
 *   `admin-media.ts`'s header calls out: "`/uploads/mine` serves
 *   'show me MY assets'; `/admin/media/*` serves 'show me ANYONE'S
 *   assets'."
 *
 *   The action wrapper is `listAdminMedia` (see
 *   `lib/actions/media.action.ts`). The user-scoped `listMyMedia`
 *   action remains in that file for a FUTURE customer-facing picker;
 *   it is simply not what this component needs.
 *
 * ---------------------------------------------------------------------
 * WHY THE LIBRARY IS FETCHED VIA A SERVER ACTION, NOT A DIRECT CALL
 * ---------------------------------------------------------------------
 *
 *   `lib/admin-media.ts`'s `fetchAdminMediaOverview` uses
 *   `authedApiFetch`, which reads the httpOnly `bp_access` cookie.
 *   That cookie is NOT readable from a Client Component, so this
 *   component CANNOT call the fetcher directly.
 *
 *   The correct pattern is a Server Action wrapper
 *   (`listAdminMedia` in `lib/actions/media.action.ts`) that runs on
 *   the server, forwards the cookie, and returns the paginated
 *   assets to the client.
 *
 *   LAZY FETCH: the library is fetched on the FIRST open of the
 *   picker panel, not on component mount. An operator who never
 *   opens the library pays zero cost. The result is cached in local
 *   state for subsequent opens in the same component instance.
 *
 * ---------------------------------------------------------------------
 * THE PANEL, NOT A MODAL
 * ---------------------------------------------------------------------
 *
 *   The library picker is an EXPANDING PANEL rendered below the
 *   thumbnail grid, not a modal dialog. Three reasons:
 *
 *     - No modal state to manage: no escape-key handler, no backdrop
 *       click-to-close, no focus trap.
 *
 *     - The existing grid stays visible while picking, so the
 *       operator can see what they are adding to.
 *
 *     - The panel collapses to the same height as the closed state,
 *       so opening and closing does not visually shift the form.
 *
 *   The panel does NOT auto-close when an asset is attached. The
 *   operator typically attaches 2-3 images in one session; forcing a
 *   reopen between picks would be friction. Attached items get a
 *   checkmark badge so the operator sees the pick landed.
 *
 * ---------------------------------------------------------------------
 * ALREADY-ATTACHED ITEMS ARE DISABLED IN THE LIBRARY
 * ---------------------------------------------------------------------
 *
 *   If an asset in the library is already in `mediaPublicIds`, its
 *   tile is rendered muted with a checkmark badge, and clicking it
 *   is a no-op. This prevents the operator from accidentally
 *   creating a duplicate entry (the same public ID appearing twice
 *   in the array), which the API's `mediaPublicIdsSchema` would
 *   reject with a 422.
 *
 * ---------------------------------------------------------------------
 * OWNER CONTEXT ON LIBRARY TILES
 * ---------------------------------------------------------------------
 *
 *   Because the library is platform-wide, an asset's owner is
 *   meaningful context. The tile's `title` attribute surfaces
 *   "`<originalName>` -- uploaded by `<ownerName ?? ownerEmail>`" on
 *   hover. This is a `title` and not a rendered footer strip because
 *   the tile is 96px wide and a footer would compress the image
 *   unacceptably. Hover reveals; click attaches.
 *
 *   `ownerName` is nullable (a User with no name). The display
 *   falls back to `ownerEmail`, then to `'(unknown)'` -- matching
 *   the wire contract's own fallback chain in `admin-media.ts`.
 *
 * ---------------------------------------------------------------------
 * THE THREE-PHASE UPLOAD FLOW (single user action)
 * ---------------------------------------------------------------------
 *
 *   When the operator picks a file via "Add image":
 *
 *     1. POST /api/uploads/sign  (Web app proxy Route Handler)
 *        -> returns a signed upload URL + timestamp + signature.
 *        Handled INSIDE `uploadToCloudinary`.
 *
 *     2. POST {signedUrl}        (browser -> Cloudinary, direct)
 *        -> returns the asset identity. Also inside
 *           `uploadToCloudinary`.
 *
 *     3. POST /uploads/record    (Server Action via recordUpload)
 *        -> registers the asset in the media_assets collection.
 *
 *   ON STEP 3 FAILURE, the asset IS in Cloudinary but NOT in the
 *   registry. The error message names the orphan state and points
 *   at /admin/media.
 *
 * ---------------------------------------------------------------------
 * WHY THE CALL SITE TRUSTS uploadToCloudinary's RESULT SHAPE
 * ---------------------------------------------------------------------
 *
 *   `uploadToCloudinary` NEVER THROWS -- it returns a discriminated
 *   union (`UploadResult = UploadSuccess | UploadFailure`).
 *   Consequently this component does NOT wrap the helper call in a
 *   try/catch. A try/catch would only catch programming errors, not
 *   upload failures -- upload failures arrive as `{ success: false }`.
 *
 *   The `recordUpload` Server Action is a DIFFERENT contract: it
 *   re-throws non-ApiError failures. So the try/catch wraps ONLY
 *   `recordUpload`, to catch a network failure inside the Server
 *   Action.
 *
 * ---------------------------------------------------------------------
 * REMOVE = DETACH, NOT DELETE
 * ---------------------------------------------------------------------
 *
 *   The "Remove" button (the × on each thumbnail) removes the public
 *   ID from the local array. It does NOT call `DELETE /uploads/:id`.
 *   The same asset can be referenced by multiple services; deleting
 *   from here would silently break every other reference.
 *
 *   Deleting assets is the admin media console's job
 *   (`/admin/media`). The helper text names that explicitly.
 */

import Link from 'next/link';
import { useRef, useState, type ChangeEvent } from 'react';

import {
  recordUpload as recordUploadAction,
  listAdminMedia as listAdminMediaAction,
} from '../../lib/actions/media.action';
import { uploadToCloudinary } from '../../lib/cloudinary';
import { buildCloudinaryUrl } from '../../lib/cloudinary-url';

import styles from './ServiceMediaManager.module.css';

import type {
  AdminMediaAssetSummary,
  Paginated,
  RecordUploadBody,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

export interface ServiceMediaManagerProps {
  /**
   * The current array of Cloudinary public IDs attached to the
   * service. Rendered as a thumbnail grid in the order given --
   * index 0 is the card thumbnail.
   */
  readonly mediaPublicIds: readonly string[];

  /**
   * Called with the new array whenever the operator adds or removes
   * an image. The parent owns the state; this component is
   * controlled.
   */
  readonly onChange: (next: readonly string[]) => void;

  /**
   * When true, disables the file picker AND the per-thumbnail remove
   * buttons AND the library picker. Set by the parent during a form
   * submit so an operator cannot race a picker against an in-flight
   * save.
   */
  readonly disabled?: boolean;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function ServiceMediaManager({
  mediaPublicIds,
  onChange,
  disabled = false,
}: ServiceMediaManagerProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // ── Upload state ───────────────────────────────────────────────────────

  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // ── Library picker state ───────────────────────────────────────────────
  //
  // The library page is fetched LAZILY on the first open. Once
  // loaded, it is cached in local state for subsequent opens in the
  // same component instance.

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
      // `UploadSuccess` is a superset of `RecordUploadBody` -- the
      // explicit object below is a compile-time guard against a
      // future drift between the two shapes.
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

      onChange([...mediaPublicIds, record.asset.publicId]);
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

    // Cache: if we already loaded the library, do not re-fetch.
    // A subsequent attach-and-close-reopen cycle keeps the same
    // page in memory.
    if (library !== null) {
      return;
    }

    setLibraryLoading(true);
    try {
      // The service media picker only wants IMAGES -- the file
      // input's `accept="image/*"` and the tile's `buildCloudinaryUrl`
      // render path both assume raster/vector image assets.
      // `resourceTypes: ['image']` narrows the pool server-side.
      //
      // `pageSize: 48` fills the picker grid at common desktop
      // widths (96px tiles, 6-8 columns) without a scrollbar.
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

  function handleAttachFromLibrary(publicId: string): void {
    if (blocked) {
      return;
    }
    // Guard against duplicate attachment. The tile is also rendered
    // as attached (visually disabled), so this guard is a
    // defense-in-depth for the case where the guard somehow misses
    // (double-click race, stale render).
    if (mediaPublicIds.includes(publicId)) {
      return;
    }
    onChange([...mediaPublicIds, publicId]);
  }

  // ── Remove ─────────────────────────────────────────────────────────────

  function handleRemove(publicId: string): void {
    if (blocked) {
      return;
    }
    setError(null);
    onChange(mediaPublicIds.filter((id) => id !== publicId));
  }

  // ── Render ─────────────────────────────────────────────────────────────

  return (
    <div className={styles.root}>
      {error !== null && (
        <div className={styles.errorBanner} role="alert">
          {error}
        </div>
      )}

      <div className={styles.grid}>
        {mediaPublicIds.map((publicId, index) => (
          <MediaThumb
            key={publicId}
            publicId={publicId}
            isHero={index === 0}
            disabled={blocked}
            onRemove={() => handleRemove(publicId)}
          />
        ))}

        <button
          type="button"
          className={styles.addTile}
          onClick={handleAddClick}
          disabled={blocked}
          aria-label="Upload a new image"
        >
          {uploading ? (
            <span className={styles.addTileBusy}>Uploading...</span>
          ) : (
            <>
              <span className={styles.addTilePlus} aria-hidden="true">
                +
              </span>
              <span className={styles.addTileLabel}>Add image</span>
            </>
          )}
        </button>

        <button
          type="button"
          className={
            libraryOpen
              ? `${styles.addTile} ${styles.addTileActive}`
              : styles.addTile
          }
          onClick={() => {
            void handleToggleLibrary();
          }}
          disabled={blocked}
          aria-label="Choose from the media library"
          aria-expanded={libraryOpen}
        >
          <span className={styles.addTileLibraryIcon} aria-hidden="true">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              width="20"
              height="20"
            >
              <rect x="4" y="4" width="16" height="4" rx="1" />
              <rect x="4" y="11" width="16" height="4" rx="1" />
              <rect x="4" y="18" width="16" height="4" rx="1" />
            </svg>
          </span>
          <span className={styles.addTileLabel}>
            {libraryOpen ? 'Close library' : 'From library'}
          </span>
        </button>
      </div>

      {libraryOpen && (
        <LibraryPanel
          library={library}
          loading={libraryLoading}
          error={libraryError}
          attachedPublicIds={mediaPublicIds}
          disabled={blocked}
          onAttach={handleAttachFromLibrary}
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
        The first image is used as the card thumbnail on the public
        catalog. Removing an image detaches it from this service but
        does not delete the underlying asset -- use the{' '}
        <Link href="/admin/media" className={styles.helperLink}>
          media console
        </Link>{' '}
        for that.
      </p>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Thumbnail -- an attached asset
// -----------------------------------------------------------------------------

interface MediaThumbProps {
  readonly publicId: string;
  readonly isHero: boolean;
  readonly disabled: boolean;
  readonly onRemove: () => void;
}

function MediaThumb({
  publicId,
  isHero,
  disabled,
  onRemove,
}: MediaThumbProps) {
  const resolvedUrl = buildCloudinaryUrl(publicId);
  const url: string | null =
    resolvedUrl !== undefined && resolvedUrl !== '' ? resolvedUrl : null;

  if (url === null) {
    return (
      <div className={styles.thumb}>
        <div className={styles.thumbFallback}>
          <span className={styles.thumbFallbackLabel}>
            Preview unavailable
          </span>
          <code className={styles.thumbFallbackId}>{publicId}</code>
        </div>
        {isHero && <span className={styles.heroBadge}>Card</span>}
        <button
          type="button"
          className={styles.thumbRemove}
          onClick={onRemove}
          disabled={disabled}
          aria-label="Remove image"
          title="Detach this image from the service"
        >
          ×
        </button>
      </div>
    );
  }

  return (
    <div className={styles.thumb}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt={isHero ? 'Card thumbnail' : 'Service image'}
        className={styles.thumbImage}
        loading="lazy"
      />
      {isHero && <span className={styles.heroBadge}>Card</span>}
      <button
        type="button"
        className={styles.thumbRemove}
        onClick={onRemove}
        disabled={disabled}
        aria-label="Remove image"
        title="Detach this image from the service"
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
  readonly attachedPublicIds: readonly string[];
  readonly disabled: boolean;
  readonly onAttach: (publicId: string) => void;
}

function LibraryPanel({
  library,
  loading,
  error,
  attachedPublicIds,
  disabled,
  onAttach,
}: LibraryPanelProps) {
  return (
    <div className={styles.libraryPanel}>
      <header className={styles.libraryPanelHeader}>
        <h3 className={styles.libraryPanelTitle}>Media library</h3>
        <p className={styles.libraryPanelHint}>
          Click any asset to attach it to this service. Assets already
          attached are marked. Hover for the filename and uploader.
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
          <strong>Add image</strong> above to upload the first one --
          after that, it will appear here for reuse on any service.
        </p>
      )}

      {library !== null && !loading && library.items.length > 0 && (
        <div className={styles.libraryGrid}>
          {library.items.map((asset) => {
            const attached = attachedPublicIds.includes(asset.publicId);
            return (
              <LibraryTile
                key={asset.id}
                asset={asset}
                attached={attached}
                disabled={disabled}
                onAttach={() => onAttach(asset.publicId)}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

interface LibraryTileProps {
  readonly asset: AdminMediaAssetSummary;
  readonly attached: boolean;
  readonly disabled: boolean;
  readonly onAttach: () => void;
}

function LibraryTile({
  asset,
  attached,
  disabled,
  onAttach,
}: LibraryTileProps) {
  const interactive = !attached && !disabled;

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
        attached
          ? `${styles.libraryTile} ${styles.libraryTileAttached}`
          : styles.libraryTile
      }
      onClick={interactive ? onAttach : undefined}
      disabled={!interactive}
      aria-label={
        attached
          ? `${asset.originalName} (already attached)`
          : `Attach ${asset.originalName}`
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
      {attached && (
        <span className={styles.libraryTileCheck} aria-hidden="true">
          ✓
        </span>
      )}
    </button>
  );
}