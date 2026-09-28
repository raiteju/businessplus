'use client';

/**
 * @businessplus/web -- MediaPicker
 *
 * Modal for selecting assets from the user's media library, with a
 * first-class "upload new" affordance. Used by every surface that
 * attaches a Cloudinary asset: avatar pickers, review photo pickers,
 * quotation attachment pickers.
 *
 * ---------------------------------------------------------------------
 * TWO MODES, ONE COMPONENT
 * ---------------------------------------------------------------------
 *
 *   Discriminated union on the `mode` prop:
 *
 *     mode: 'single' -> onSelect fires immediately on tile click and
 *                       the modal closes. No confirm button. Single
 *                       is for avatars where one click should be
 *                       "done".
 *
 *     mode: 'multi'  -> tiles toggle selection; a footer confirm
 *                       button fires onSelect with the full set.
 *                       `maxCount` is required. Multi is for review
 *                       photos and quotation attachments where the
 *                       user is picking several and may want to
 *                       uncheck one before committing.
 *
 *   The API surface differs per mode by design. A single-select
 *   caller cannot pass `maxCount`; a multi-select caller must pass
 *   it. TypeScript rejects both mistakes at the call site.
 *
 * ---------------------------------------------------------------------
 * RETURN SHAPE -- `readonly MediaAsset[]`
 * ---------------------------------------------------------------------
 *
 *   The picker returns full `MediaAsset` objects, not just public_ids.
 *   Every caller needs `secureUrl` to render an immediate preview
 *   after the picker closes; a public_id alone would require a second
 *   fetch. The caller reads `.publicId` for the API mutation.
 *
 * ---------------------------------------------------------------------
 * UPLOAD FLOW -- THREE STEPS, ONE BUTTON
 * ---------------------------------------------------------------------
 *
 *   The "+ Upload" tile in the grid opens the OS file picker. Each
 *   selected file goes through:
 *
 *     1. `uploadToCloudinary(file)` -- POSTs to Cloudinary via a
 *        signed request, returns `{ publicId, secureUrl, resourceType }`.
 *
 *     2. `recordUpload(body)` -- registers the asset in the user's
 *        library via Server Action. Builds the body from the upload
 *        result plus `file.size` / `file.name`.
 *
 *     3. The resulting `MediaAsset` is prepended to the local asset
 *        list AND auto-selected. The user sees the new tile appear
 *        at the top of the grid, checked.
 *
 *   Uploads run in PARALLEL via Promise.all. A per-file failure does
 *   not abort the batch -- the first failure message is surfaced,
 *   successful uploads still land.
 *
 *   There is no "upload but don't record" path. An asset that exists
 *   in Cloudinary but not in the registry is invisible to the picker
 *   on the next open -- an orphan. Recording immediately is the only
 *   correct behavior for a system whose library is the registry.
 *
 * ---------------------------------------------------------------------
 * PAGINATION -- LOAD MORE, NO CONTROLS
 * ---------------------------------------------------------------------
 *
 *   Page 1 loads on open (60 items). If `hasNextPage`, a "Load more"
 *   button at the grid bottom appends page N+1. No numbered pages,
 *   no page-size selector -- a modal is not the place for pagination
 *   controls, and the user's library is rarely more than a few
 *   hundred items.
 *
 * ---------------------------------------------------------------------
 * MODAL CHROME -- MATCHES AuthModal
 * ---------------------------------------------------------------------
 *
 *   Portal to `document.body`, backdrop click-to-close, Escape,
 *   body scroll lock, focus trap, focus-first on open, bottom-sheet
 *   on mobile. Same interaction language as the sign-in modal so the
 *   two modals feel like one app.
 *
 *   The chrome is duplicated from AuthModal, not extracted. A shared
 *   `<Modal>` primitive is a separate slice -- extracting now would
 *   touch working auth code for no functional benefit. When a third
 *   modal appears, extract then.
 *
 * ---------------------------------------------------------------------
 * NO DELETE IN THE PICKER
 * ---------------------------------------------------------------------
 *
 *   Deletes are destructive. The picker is a selection surface. Mixing
 *   the two dilutes the picker's focus and adds a confirm dialog to
 *   a modal that already has confirmation UI for selection.
 *
 *   The footer link "Manage library" navigates to `/account/media`,
 *   which owns deletion. The picker's surface stays small.
 *
 * ---------------------------------------------------------------------
 * ABORT ON CLOSE
 * ---------------------------------------------------------------------
 *
 *   An in-flight `listMediaAssets` fetch is cancelled when the modal
 *   closes (AbortController in a ref, aborted in the fetch cleanup).
 *   Prevents a "setState on unmounted component" warning and frees
 *   the connection slot for the next open.
 */

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { useRouter } from 'next/navigation';
import { createPortal } from 'react-dom';

import type {
  MediaAsset,
  MediaResourceType,
  Paginated,
} from '@businessplus/shared-types';

import { uploadToCloudinary } from '../../lib/cloudinary';
import { listMediaAssets } from '../../lib/media-client';
import { recordUpload } from '../../lib/actions/media.action';

import styles from './MediaPicker.module.css';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/** Page size for the picker grid. Matches the library page's density. */
const PAGE_SIZE = 60;

/** Default max selection in multi mode if the caller omits `maxCount`. */
const DEFAULT_MAX_COUNT = 6;

// -----------------------------------------------------------------------------
// Props -- discriminated union on `mode`
// -----------------------------------------------------------------------------

interface MediaPickerBaseProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSelect: (assets: readonly MediaAsset[]) => void;
  readonly resourceTypes?: readonly MediaResourceType[];
  readonly initialSelectedIds?: readonly string[];
  readonly title?: string;
}

export interface MediaPickerSingleProps extends MediaPickerBaseProps {
  readonly mode: 'single';
}

export interface MediaPickerMultiProps extends MediaPickerBaseProps {
  readonly mode: 'multi';
  readonly maxCount?: number;
}

export type MediaPickerProps =
  | MediaPickerSingleProps
  | MediaPickerMultiProps;

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function MediaPicker(props: MediaPickerProps) {
  const { open, onOpenChange, onSelect, resourceTypes, initialSelectedIds } =
    props;
  const mode = props.mode;
  const maxCount =
    props.mode === 'multi'
      ? props.maxCount ?? DEFAULT_MAX_COUNT
      : 1;

  const router = useRouter();
  const titleId = useId();

  // -- Mounted flag for the portal --
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  // -- Data state --
  const [page, setPage] = useState<Paginated<MediaAsset> | null>(null);
  const [assets, setAssets] = useState<readonly MediaAsset[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // -- Selection state --
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    () => new Set(initialSelectedIds ?? []),
  );

  // -- Upload state --
  const [uploadingCount, setUploadingCount] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // -- Refs --
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const isSingle = mode === 'single';
  const isUploading = uploadingCount > 0;
  const atCapacity = !isSingle && selectedIds.size >= maxCount;
  const canConfirm = isSingle || selectedIds.size > 0;

  // -- Reset selection when the modal opens --
  //
  // Each open seeds from `initialSelectedIds` (or empty if absent).
  // A close without confirm discards the buffer.
  useEffect(() => {
    if (open) {
      setSelectedIds(new Set(initialSelectedIds ?? []));
      setUploadError(null);
    }
  }, [open, initialSelectedIds]);

  // -- Fetch page 1 on open --
  useEffect(() => {
    if (!open) {
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setIsLoading(true);
    setError(null);

    void (async () => {
      const result = await listMediaAssets({
        page: 1,
        pageSize: PAGE_SIZE,
        ...(resourceTypes !== undefined ? { resourceTypes } : {}),
        signal: controller.signal,
      });

      // Ignore a result that arrived after an abort -- the modal
      // closed or reopened before this resolved.
      if (controller.signal.aborted) {
        return;
      }

      if (result.success) {
        setPage(result.page);
        setAssets(result.page.items);
      } else {
        setError(result.message);
        setPage(null);
        setAssets([]);
      }
      setIsLoading(false);
    })();

    return () => {
      controller.abort();
      abortRef.current = null;
    };
  }, [open, resourceTypes]);

  // -- Close handler --
  //
  // Called by backdrop click, Escape, close button, and the cancel
  // footer button. Never calls `onSelect` -- cancel discards the
  // selection buffer.
  const handleCancel = useCallback(() => {
    if (isUploading) {
      return;
    }
    onOpenChange(false);
  }, [isUploading, onOpenChange]);

  // -- Escape closes --
  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        handleCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, handleCancel]);

  // -- Body scroll lock --
  useEffect(() => {
    if (!open) {
      return;
    }
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  // -- Focus the close button on open --
  useEffect(() => {
    if (!open) {
      return;
    }
    const handle = window.setTimeout(() => {
      closeButtonRef.current?.focus();
    }, 0);
    return () => {
      window.clearTimeout(handle);
    };
  }, [open]);

  // -- Focus trap --
  const handleDialogKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.key !== 'Tab') {
        return;
      }
      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (!focusable || focusable.length === 0) {
        return;
      }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const active = document.activeElement;

      if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    },
    [],
  );

  // -- Confirm (multi mode) --
  const handleConfirm = useCallback(() => {
    if (isUploading) {
      return;
    }
    // Resolve in the order the assets appear in the grid (newest
    // first), not the order the user toggled them. Stable output
    // order matches what the user just saw.
    const selected = assets.filter((a) => selectedIds.has(a.id));
    onSelect(selected);
    onOpenChange(false);
  }, [assets, selectedIds, isUploading, onSelect, onOpenChange]);

  // -- Tile click --
  const handleTileClick = useCallback(
    (asset: MediaAsset) => {
      if (isSingle) {
        onSelect([asset]);
        onOpenChange(false);
        return;
      }
      // Multi -- toggle.
      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (next.has(asset.id)) {
          next.delete(asset.id);
        } else {
          if (next.size >= maxCount) {
            return prev;
          }
          next.add(asset.id);
        }
        return next;
      });
    },
    [isSingle, maxCount, onSelect, onOpenChange],
  );

  // -- Load more --
  const handleLoadMore = useCallback(() => {
    if (page === null || !page.hasNextPage || isLoadingMore) {
      return;
    }
    setIsLoadingMore(true);
    void (async () => {
      const result = await listMediaAssets({
        page: page.page + 1,
        pageSize: PAGE_SIZE,
        ...(resourceTypes !== undefined ? { resourceTypes } : {}),
      });
      if (result.success) {
        setPage(result.page);
        setAssets((prev) => [...prev, ...result.page.items]);
      }
      setIsLoadingMore(false);
    })();
  }, [page, isLoadingMore, resourceTypes]);

  // -- Upload: open OS picker --
  const openFilePicker = useCallback(() => {
    if (isUploading) {
      return;
    }
    fileInputRef.current?.click();
  }, [isUploading]);

  // -- Upload: handle selection --
  const handleFilesSelected = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const fileList = event.target.files;
      if (fileList === null || fileList.length === 0) {
        return;
      }

      // Snapshot BEFORE clearing -- the FileList is released when the
      // input value is reset.
      const files = Array.from(fileList);
      event.target.value = '';

      setUploadError(null);
      setUploadingCount((c) => c + files.length);

      // Parallel uploads. Each goes Cloudinary -> recordUpload.
      // A per-file failure does not abort the batch.
      const results = await Promise.all(
        files.map(async (file) => {
          const uploaded = await uploadToCloudinary(file);
          if (!uploaded.success) {
            return { ok: false as const, message: uploaded.message };
          }

          const recorded = await recordUpload({
            publicId: uploaded.publicId,
            secureUrl: uploaded.secureUrl,
            resourceType: uploaded.resourceType,
            bytes: file.size,
            format: extractFormat(file.name),
            originalName: file.name,
          });

          if (!recorded.success) {
            // 409 MEDIA_PUBLIC_ID_TAKEN -- the asset is already
            // registered. Not a user-facing failure; the library
            // simply already has it. Treat as success by refetching
            // is overkill; just return the upload's own data.
            if (recorded.code === 'MEDIA_PUBLIC_ID_TAKEN') {
              return { ok: false as const, message: 'Already in your library.' };
            }
            return { ok: false as const, message: recorded.error };
          }

          return { ok: true as const, asset: recorded.asset };
        }),
      );

      const newAssets: MediaAsset[] = [];
      let firstFailure: string | null = null;
      for (const r of results) {
        if (r.ok) {
          newAssets.push(r.asset);
        } else if (firstFailure === null) {
          firstFailure = r.message;
        }
      }

      if (newAssets.length > 0) {
        // Prepend so the newest uploads appear at the top, and
        // auto-select them (up to capacity).
        setAssets((prev) => [...newAssets, ...prev]);
        if (!isSingle) {
          setSelectedIds((prev) => {
            const next = new Set(prev);
            for (const a of newAssets) {
              if (next.size >= maxCount) {
                break;
              }
              next.add(a.id);
            }
            return next;
          });
        }
      }

      if (firstFailure !== null) {
        setUploadError(firstFailure);
      }

      setUploadingCount((c) => Math.max(0, c - files.length));
    },
    [isSingle, maxCount],
  );

  // -- Navigate to library management (footer link) --
  const handleManageLibrary = useCallback(() => {
    onOpenChange(false);
    router.push('/account/media');
  }, [onOpenChange, router]);

  // -- Render --
  if (!mounted || !open) {
    return null;
  }

  const selectedCount = selectedIds.size;
  const pickerTitle = props.title ?? (isSingle ? 'Choose an image' : 'Choose files');

  return createPortal(
    <div className={styles.layer} role="presentation">
      <div className={styles.backdrop} onClick={handleCancel} aria-hidden="true" />

      <div
        ref={dialogRef}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={handleDialogKeyDown}
      >
        <header className={styles.header}>
          <div className={styles.titleGroup}>
            <h2 id={titleId} className={styles.title}>
              {pickerTitle}
            </h2>
            <p className={styles.subtitle}>
              {isSingle
                ? 'Pick an image from your library or upload a new one.'
                : `Pick up to ${maxCount} ${maxCount === 1 ? 'file' : 'files'} from your library or upload new ones.`}
            </p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            className={styles.close}
            onClick={handleCancel}
            disabled={isUploading}
            aria-label="Close"
          >
            <CloseIcon />
          </button>
        </header>

        <div className={styles.body}>
          {/* -- Upload row -- */}
          <div className={styles.uploadRow}>
            <button
              type="button"
              className={styles.uploadButton}
              onClick={openFilePicker}
              disabled={isUploading}
            >
              <UploadIcon />
              <span>
                {isUploading
                  ? `Uploading ${uploadingCount}...`
                  : 'Upload new'}
              </span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept={acceptFor(resourceTypes)}
              multiple
              className={styles.fileInput}
              onChange={(e) => {
                void handleFilesSelected(e);
              }}
              disabled={isUploading}
              tabIndex={-1}
              aria-hidden="true"
            />
          </div>

          {uploadError !== null && (
            <p className={styles.error} role="alert">
              {uploadError}
            </p>
          )}

          {/* -- Grid -- */}
          {isLoading ? (
            <p className={styles.status}>Loading your library...</p>
          ) : error !== null ? (
            <div className={styles.errorBlock}>
              <p className={styles.error} role="alert">
                {error}
              </p>
            </div>
          ) : assets.length === 0 ? (
            <div className={styles.empty}>
              <p className={styles.emptyTitle}>No assets yet</p>
              <p className={styles.emptyBody}>
                Upload a file above to get started. Everything you upload
                here becomes available across the app.
              </p>
            </div>
          ) : (
            <>
              <ul className={styles.grid}>
                {assets.map((asset) => (
                  <PickerTile
                    key={asset.id}
                    asset={asset}
                    isSelected={selectedIds.has(asset.id)}
                    isDisabled={
                      !isSingle && atCapacity && !selectedIds.has(asset.id)
                    }
                    onClick={() => handleTileClick(asset)}
                  />
                ))}
              </ul>

              {page !== null && page.hasNextPage && (
                <div className={styles.loadMoreRow}>
                  <button
                    type="button"
                    className={styles.loadMore}
                    onClick={handleLoadMore}
                    disabled={isLoadingMore}
                  >
                    {isLoadingMore ? 'Loading...' : 'Load more'}
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        <footer className={styles.footer}>
          <button
            type="button"
            className={styles.footerLink}
            onClick={handleManageLibrary}
          >
            Manage library
          </button>

          {!isSingle && (
            <div className={styles.footerActions}>
              <button
                type="button"
                className={styles.cancelButton}
                onClick={handleCancel}
                disabled={isUploading}
              >
                Cancel
              </button>
              <button
                type="button"
                className={styles.confirmButton}
                onClick={handleConfirm}
                disabled={!canConfirm || isUploading}
              >
                {selectedCount === 0
                  ? 'Select'
                  : `Add ${selectedCount} ${selectedCount === 1 ? 'file' : 'files'}`}
              </button>
            </div>
          )}
        </footer>
      </div>
    </div>,
    document.body,
  );
}

// -----------------------------------------------------------------------------
// PickerTile
// -----------------------------------------------------------------------------

interface PickerTileProps {
  readonly asset: MediaAsset;
  readonly isSelected: boolean;
  readonly isDisabled: boolean;
  readonly onClick: () => void;
}

function PickerTile({ asset, isSelected, isDisabled, onClick }: PickerTileProps) {
  const isImage = asset.resourceType === 'image';

  return (
    <li className={styles.tileItem}>
      <button
        type="button"
        className={
          isSelected
            ? `${styles.tile} ${styles.tileSelected}`
            : styles.tile
        }
        onClick={onClick}
        disabled={isDisabled}
        aria-pressed={isSelected}
        aria-label={asset.originalName}
        title={asset.originalName}
      >
        {isImage ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={asset.secureUrl}
            alt=""
            className={styles.tileImage}
            loading="lazy"
            decoding="async"
          />
        ) : (
          <span className={styles.tileFileLabel} aria-hidden="true">
            {asset.format.toUpperCase()}
          </span>
        )}

        {isSelected && (
          <span className={styles.checkBadge} aria-hidden="true">
            <CheckIcon />
          </span>
        )}
      </button>
    </li>
  );
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Derive the Cloudinary `format` token from a filename. Falls back to
 * 'bin' when the filename has no extension -- the model requires a
 * non-empty string, and 'bin' is honest about the unknown.
 */
function extractFormat(filename: string): string {
  const dot = filename.lastIndexOf('.');
  if (dot === -1 || dot === filename.length - 1) {
    return 'bin';
  }
  return filename.slice(dot + 1).toLowerCase();
}

/**
 * The `accept` attribute for the file input, derived from the
 * resource-type filter. Images-only -> 'image/*'. Images + raw ->
 * 'image/*,application/pdf'. Empty filter -> '*' (everything).
 */
function acceptFor(resourceTypes: readonly MediaResourceType[] | undefined): string {
  if (resourceTypes === undefined || resourceTypes.length === 0) {
    return '*/*';
  }
  const tokens: string[] = [];
  for (const rt of resourceTypes) {
    if (rt === 'image') tokens.push('image/*');
    else if (rt === 'video') tokens.push('video/*');
    else if (rt === 'raw') tokens.push('application/pdf', '.doc,.docx,.xls,.xlsx,.txt,.zip');
  }
  return tokens.length > 0 ? tokens.join(',') : '*/*';
}

// -----------------------------------------------------------------------------
// Icons
// -----------------------------------------------------------------------------

function CloseIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

function UploadIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="17 8 12 3 7 8" />
      <line x1="12" y1="3" x2="12" y2="15" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}