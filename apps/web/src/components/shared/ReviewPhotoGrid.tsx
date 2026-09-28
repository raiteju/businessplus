'use client';

/**
 * @businessplus/web -- review photo grid (thumbnails + lightbox)
 *
 * Renders the `photoPublicIds` array on a review as a grid of
 * square thumbnails. Clicking a thumbnail opens a full-viewport
 * lightbox showing the full-resolution asset, with prev/next
 * navigation when more than one photo is attached.
 *
 * ---------------------------------------------------------------------
 * WHY A SHARED COMPONENT
 * ---------------------------------------------------------------------
 *
 *   Photos appear on two surfaces today:
 *
 *     - /dashboard/reviews/[id]      (customer's own review)
 *     - /provider/reviews/[id]       (provider's received review)
 *
 *   and will appear on a third when public provider profiles ship
 *   (/providers/[id]). Three inline implementations of the same
 *   grid + lightbox would drift. One shared component keeps the
 *   behaviour consistent.
 *
 * ---------------------------------------------------------------------
 * WHY A CLIENT COMPONENT
 * ---------------------------------------------------------------------
 *
 *   `openIndex` is React state and the lightbox handlers are DOM
 *   event listeners. Neither works in a Server Component. The
 *   component is a leaf -- its parent stays a Server Component and
 *   renders this at the boundary, same pattern as `UserAvatar`.
 *
 * ---------------------------------------------------------------------
 * URL BUILDING -- BOTH PRESETS, PER PHOTO
 * ---------------------------------------------------------------------
 *
 *   Each `photoPublicId` is turned into two URLs:
 *
 *     thumbUrl -- 240x240 square crop (REVIEW_PHOTO_THUMB_PRESET).
 *                 Rendered in the grid.
 *     fullUrl  -- 1600px cap, aspect preserved, no upscale
 *                 (REVIEW_PHOTO_FULL_PRESET). Rendered in the
 *                 lightbox.
 *
 *   Cloudinary serves both from the same stored original. The
 *   transforms are URL-only -- no re-upload, no per-size storage.
 *   See `cloudinary-url.ts` "WHY TRANSFORMATIONS ARE BUILT HERE"
 *   for the full rationale.
 *
 * ---------------------------------------------------------------------
 * FILTERING UNRENDERABLE PHOTOS
 * ---------------------------------------------------------------------
 *
 *   `buildCloudinaryUrl` returns null for any input it cannot turn
 *   into a URL (empty string, unconfigured cloud name). Every input
 *   is passed through it, and null results are dropped. If every
 *   input drops, the component renders nothing -- no empty section
 *   with a heading and no body, which would look like a bug.
 *
 * ---------------------------------------------------------------------
 * LIGHTBOX -- PORTALED TO document.body
 * ---------------------------------------------------------------------
 *
 *   The lightbox markup lives inside the grid section in the TSX,
 *   but is portalled to `document.body` at render time. Reason:
 *   the parent page may have a CSS `transform`, `filter`, or
 *   `contain` on an ancestor that would create a new containing
 *   block for `position: fixed`, breaking the lightbox's full-
 *   viewport positioning. Portalling to `document.body` sidesteps
 *   that class of bug entirely.
 *
 *   Same pattern as `MarketingHeader`'s mobile drawer.
 *
 *   The `mounted` flag defers portal rendering to after hydration
 *   -- `document` does not exist during Server-Side Rendering, and
 *   `createPortal` requires a real DOM node.
 *
 * ---------------------------------------------------------------------
 * KEYBOARD
 * ---------------------------------------------------------------------
 *
 *   While the lightbox is open:
 *
 *     Escape       -> close
 *     ArrowRight   -> next photo
 *     ArrowLeft    -> previous photo
 *
 *   Photo navigation wraps: pressing Next on the last photo jumps
 *   to the first, and vice versa. This matches every image viewer
 *   a user has used. The alternative (disable at the boundary) is
 *   only correct when the gallery has an explicit "end" -- not for
 *   a small set of review photos.
 *
 * ---------------------------------------------------------------------
 * FOCUS MANAGEMENT
 * ---------------------------------------------------------------------
 *
 *   On open: focus moves to the close button (the first focusable
 *           element in the dialog). Screen reader users land on the
 *           "Close photo" control and hear the dialog announced.
 *
 *   On close: focus returns to the thumbnail that was clicked. The
 *           restoration is deferred to `requestAnimationFrame` so
 *           the lightbox has unmounted by the time focus moves.
 *
 *   No focus trap. The dialog has three focusable elements (close,
 *   prev, next). Tab from the last wraps to browser chrome instead
 *   of cycling -- acceptable for a modal this shallow. A full trap
 *   would need a hidden sentinel pair, which is more code than the
 *   value delivered here. Revisit if a future consumer embeds this
 *   in a page where trapping is load-bearing.
 *
 * ---------------------------------------------------------------------
 * BODY SCROLL LOCK WHILE OPEN
 * ---------------------------------------------------------------------
 *
 *   The saved-and-restored `overflow` on `document.body` prevents
 *   scrolling the page behind the lightbox. Same technique as the
 *   marketing drawer and the AuthModal.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No image error handling. A broken thumbnail shows the
 *     browser's broken-image icon; a broken full-size shows the
 *     same in the lightbox. Cloudinary assets do not disappear
 *     without an explicit delete, so this is an acceptable default
 *     for a feature whose failure mode is cosmetic.
 *
 *   - No zoom / pan. The full image is capped at 1600px on the
 *     long edge; on a phone or laptop it fits the viewport. A
 *     zoomable viewer is a different component with a different
 *     interaction model.
 *
 *   - No caption / photographer name. Review photos are anonymous
 *     by design -- the reviewer's name is on the review itself.
 */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { createPortal } from 'react-dom';

import {
  REVIEW_PHOTO_FULL_PRESET,
  REVIEW_PHOTO_THUMB_PRESET,
  buildCloudinaryUrl,
} from '../../lib/cloudinary-url';

import styles from './ReviewPhotoGrid.module.css';

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

interface ReviewPhotoGridProps {
  /**
   * Cloudinary public_ids for the review's photos, in display order.
   * `readonly string[]` -- the DTO carries a readonly array (see
   * `Review.photoPublicIds` in shared-types).
   */
  readonly photoPublicIds: readonly string[];
}

/**
 * A single renderable photo. Built once per render from a public_id
 * plus the two preset URLs. Photos whose URL cannot be built are
 * filtered out before this shape exists.
 */
interface PhotoItem {
  readonly id: string;
  readonly thumbUrl: string;
  readonly fullUrl: string;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function ReviewPhotoGrid({ photoPublicIds }: ReviewPhotoGridProps) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const [mounted, setMounted] = useState(false);

  const returnFocusRef = useRef<HTMLElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  // Defer portal rendering to after hydration. See "LIGHTBOX --
  // PORTALED TO document.body" in the file header.
  useEffect(() => {
    setMounted(true);
  }, []);

  // -- Build renderable items --
  //
  // Both URLs are derived here (once per render) so the JSX below
  // reads cleanly and the lightbox does no URL building. Photos
  // that cannot resolve to a URL are dropped; if all drop, the
  // component renders nothing.
  const items: readonly PhotoItem[] = photoPublicIds
    .map((id): PhotoItem | null => {
      const thumbUrl = buildCloudinaryUrl(
        id,
        'image',
        REVIEW_PHOTO_THUMB_PRESET,
      );
      const fullUrl = buildCloudinaryUrl(
        id,
        'image',
        REVIEW_PHOTO_FULL_PRESET,
      );
      if (thumbUrl === null || fullUrl === null) {
        return null;
      }
      return { id, thumbUrl, fullUrl };
    })
    .filter((x): x is PhotoItem => x !== null);

  const count = items.length;

  // -- Open / close --

  const handleOpen = useCallback(
    (index: number, event: ReactMouseEvent<HTMLButtonElement>) => {
      // Remember which thumbnail triggered the open so focus can be
      // returned on close. See "FOCUS MANAGEMENT".
      returnFocusRef.current = event.currentTarget;
      setOpenIndex(index);
    },
    [],
  );

  const handleClose = useCallback(() => {
    setOpenIndex(null);
    // Defer focus restoration so the lightbox has unmounted first.
    // requestAnimationFrame is enough -- the state flip schedules a
    // synchronous unmount on the next paint.
    requestAnimationFrame(() => {
      returnFocusRef.current?.focus();
    });
  }, []);

  const goNext = useCallback(() => {
    setOpenIndex((i) => (i === null || count === 0 ? null : (i + 1) % count));
  }, [count]);

  const goPrev = useCallback(() => {
    setOpenIndex((i) =>
      i === null || count === 0 ? null : (i - 1 + count) % count,
    );
  }, [count]);

  // -- Keyboard bindings while open --
  useEffect(() => {
    if (openIndex === null) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        handleClose();
      } else if (event.key === 'ArrowRight') {
        goNext();
      } else if (event.key === 'ArrowLeft') {
        goPrev();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [openIndex, handleClose, goNext, goPrev]);

  // -- Body scroll lock while open --
  useEffect(() => {
    if (openIndex === null) {
      return;
    }
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [openIndex]);

  // -- Focus close button on open --
  useEffect(() => {
    if (openIndex !== null) {
      closeButtonRef.current?.focus();
    }
  }, [openIndex]);

  // -- Derived lightbox values --
  //
  // Computed as plain consts so the JSX below never reads
  // `openIndex` inside a closure. TypeScript narrows `const` values
  // across closures, but the pattern reads more cleanly when the
  // narrowing is explicit here.
  const currentPhoto =
    openIndex !== null ? items[openIndex] ?? null : null;
  const lightboxLabel =
    openIndex !== null ? `Photo ${openIndex + 1} of ${count}` : '';
  const photoAlt =
    openIndex !== null
      ? `Review photo ${openIndex + 1} of ${count}`
      : 'Review photo';
  const counterLabel =
    openIndex !== null ? `${openIndex + 1} / ${count}` : '';

  // -- Early return -- nothing renderable
  if (count === 0) {
    return null;
  }

  return (
    <>
      <section
        className={styles.section}
        aria-labelledby="review-photos-heading"
      >
        <h2 id="review-photos-heading" className={styles.heading}>
          Photos ({count})
        </h2>
        <ul className={styles.grid}>
          {items.map((item, index) => (
            <li key={item.id} className={styles.gridItem}>
              <button
                type="button"
                className={styles.thumbButton}
                onClick={(event) => handleOpen(index, event)}
                aria-label={`Open photo ${index + 1} of ${count}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={item.thumbUrl}
                  alt=""
                  className={styles.thumbImage}
                  loading="lazy"
                  decoding="async"
                />
              </button>
            </li>
          ))}
        </ul>
      </section>

      {mounted &&
        currentPhoto !== null &&
        createPortal(
          <div
            className={styles.lightbox}
            role="dialog"
            aria-modal="true"
            aria-label={lightboxLabel}
          >
            <div
              className={styles.lightboxBackdrop}
              onClick={handleClose}
              aria-hidden="true"
            />

            <div className={styles.lightboxInner}>
              <button
                ref={closeButtonRef}
                type="button"
                className={styles.lightboxClose}
                onClick={handleClose}
                aria-label="Close photo"
              >
                <CloseIcon />
              </button>

              {count > 1 && (
                <>
                  <button
                    type="button"
                    className={`${styles.lightboxNav} ${styles.lightboxNavPrev}`}
                    onClick={goPrev}
                    aria-label="Previous photo"
                  >
                    <ChevronLeftIcon />
                  </button>
                  <button
                    type="button"
                    className={`${styles.lightboxNav} ${styles.lightboxNavNext}`}
                    onClick={goNext}
                    aria-label="Next photo"
                  >
                    <ChevronRightIcon />
                  </button>
                </>
              )}

              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={currentPhoto.fullUrl}
                alt={photoAlt}
                className={styles.lightboxImage}
              />

              <p className={styles.lightboxCounter}>{counterLabel}</p>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

// -----------------------------------------------------------------------------
// Icons
// -----------------------------------------------------------------------------

function CloseIcon() {
  return (
    <svg
      width="24"
      height="24"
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

function ChevronLeftIcon() {
  return (
    <svg
      width="28"
      height="28"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m15 18-6-6 6-6" />
    </svg>
  );
}

function ChevronRightIcon() {
  return (
    <svg
      width="28"
      height="28"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m9 18 6-6-6-6" />
    </svg>
  );
}