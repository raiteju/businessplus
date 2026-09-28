'use client';

/**
 * @businessplus/web -- customer review submission form
 *
 * Client Component rendered on the job detail page
 * (`/dashboard/jobs/[id]`) for each item whose accepted or completed
 * quotation is eligible for a review. Renders a "Leave a review"
 * button when closed; expands into a star picker + textarea + photo
 * picker form when opened.
 *
 * ---------------------------------------------------------------------
 * WHY A CLIENT COMPONENT
 * ---------------------------------------------------------------------
 *
 *   Owns the following pieces of state that cannot live on the
 *   server:
 *
 *     isOpen       -- collapsed (button) vs expanded (form)
 *     rating       -- the committed star selection (1-5)
 *     hoverRating  -- transient hover preview (0 when not hovering)
 *     body         -- the textarea value
 *     photos       -- the selected `MediaAsset[]` for this review
 *     isPickerOpen -- the `<MediaPicker>` modal is open
 *     isPending    -- the createReview Server Action is in flight
 *     error        -- surface an API error inline
 *
 *   The job detail page above stays a Server Component; this is the
 *   only client boundary in the tree for the review flow. Same split
 *   as the notification bell (server-fetched data, client-owned UI).
 *
 * ---------------------------------------------------------------------
 * OPEN / CLOSED STATE -- OWNED BY THE FORM
 * ---------------------------------------------------------------------
 *
 *   Unlike the notification bell (a CONTROLLED component whose parent
 *   enforces a one-dropdown-at-a-time invariant), this form owns its
 *   own `isOpen` flag. There is no sibling widget it must coordinate
 *   with -- a page can render many `ReviewForm`s (one per item) and
 *   each expands independently. Simpler than a controlled interface
 *   when there is no cross-component constraint.
 *
 * ---------------------------------------------------------------------
 * STAR PICKER -- HOVER PREVIEW + CLICK COMMIT
 * ---------------------------------------------------------------------
 *
 *   Two rating values in state:
 *
 *     rating       -- the committed value (0 = none yet)
 *     hoverRating  -- the previewed value (0 = not hovering)
 *
 *   Display uses `hoverRating || rating`, so hovering previews what
 *   the click would produce, and leaving the star row reverts to the
 *   committed value. Standard pattern across every rating widget.
 *
 *   The five stars are `<button>` elements inside a
 *   `<div role="radiogroup">`. Each carries `role="radio"` and
 *   `aria-checked`. Keyboard navigation via Tab + Space/Enter.
 *   Arrow-key navigation is deliberately not implemented -- the
 *   click-first audience does not benefit enough to justify the
 *   additional state machine.
 *
 * ---------------------------------------------------------------------
 * PHOTOS -- PICKER-BASED FLOW
 * ---------------------------------------------------------------------
 *
 *   Before this revision, this form owned the full inline photo
 *   picker: a hidden `<input accept="image/*" multiple>`, a `+ Add`
 *   tile that triggered it, a `Promise.all` upload loop against
 *   Cloudinary, and per-photo local state (`UploadedPhoto[]`). That
 *   worked, but it duplicated the exact flow the profile editors
 *   also needed, and forced the customer to upload fresh files even
 *   when their library already had the photo they wanted to attach.
 *
 *   Now the customer picks from their library via the shared
 *   `<MediaPicker mode="multi">`. The picker handles:
 *
 *     - Loading the current asset library (paginated, "Load more").
 *     - Uploading new files (`uploadToCloudinary` + `recordUpload`).
 *     - Selection UI (tile toggles, check badges, confirm button).
 *     - The `MAX_PHOTOS` cap, enforced inside the picker via
 *       `maxCount`.
 *
 *   The picker is seeded with `initialSelectedIds` set to the
 *   current `photos` IDs, so reopening shows the current selection
 *   already checked. On confirm, the picker returns the FULL
 *   selection (additions + pre-existing), and this form REPLACES
 *   its `photos` state with that array. That "replace, don't append"
 *   semantic is why re-opening after a picker-level deselect works
 *   correctly -- no stale local copy.
 *
 *   Why the picker owns uploading (not this form):
 *
 *     A Server Action runs on the Next.js server. Passing `File`
 *     objects through a Server Action requires multipart form data
 *     support on the action and would stream the file through
 *     Vercel's function -- exactly the proxied-upload pattern that
 *     `upload.service.ts` was written to avoid (Vercel 4.5 MB body
 *     cap, 10s execution cap). The picker uploads each file DIRECTLY
 *     to Cloudinary and registers it via `recordUpload`, then hands
 *     back `MediaAsset[]` -- small JSON-safe objects -- to this form.
 *     Submit then carries only public_ids over the wire.
 *
 * ---------------------------------------------------------------------
 * PER-TILE REMOVE IS STILL LOCAL
 * ---------------------------------------------------------------------
 *
 *   The picker's confirm replaces the whole selection. But there is
 *   also a small X button on each photo tile in this form's grid
 *   that filters one photo out of `photos` immediately, without
 *   opening the picker. Rationale: removing ONE already-chosen
 *   photo should be one click, not a modal round-trip. Reopening
 *   the picker afterward seeds from the NEW `photos` array, so the
 *   two affordances stay consistent.
 *
 * ---------------------------------------------------------------------
 * VALIDATION
 * ---------------------------------------------------------------------
 *
 *   Required: rating >= 1.
 *   Optional: body (any text, 0 - 4000 chars).
 *   Optional: photos (0 - 6).
 *
 *   The submit button is disabled until a rating is picked and no
 *   Server Action is in flight. Upload state is owned by the
 *   picker's own modal -- by the time `onSelect` fires, uploads
 *   have already completed (or failed; failures are reported inside
 *   the picker and successful ones are included in the return).
 *
 * ---------------------------------------------------------------------
 * SUCCESS -- NAVIGATE TO THE REVIEW
 * ---------------------------------------------------------------------
 *
 *   After `createReview` succeeds, the customer is navigated to
 *   `/dashboard/reviews/{review.id}` -- the review detail page. The
 *   submitted review is immediately visible with the star rating,
 *   the written body, the selected photos, and the empty
 *   provider-reply card.
 *
 *   Rationale: the customer just did something meaningful and wants
 *   to see the result. A subtle "Thanks!" toast is weaker feedback
 *   than the actual review rendered in the same visual language as
 *   every other review in the app.
 *
 *   Navigation also unmounts this form from the tree, so the "already
 *   reviewed" state never has to be handled here -- the job detail
 *   page's Server Component re-renders without this form when it
 *   comes back.
 *
 * ---------------------------------------------------------------------
 * ERROR -- INLINE, CLEARED ON NEXT INPUT
 * ---------------------------------------------------------------------
 *
 *   A failed `createReview` returns a structured error (API message
 *   + code). The form renders it above the actions row. Typing in
 *   the textarea or picking a different star clears the error.
 *
 *   The most likely error is a service-side precondition (job not
 *   completed, quotation not accepted, already reviewed). The API's
 *   message is descriptive; we surface it as-is.
 */

import {
  useCallback,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import { useRouter } from 'next/navigation';

import type { MediaAsset } from '@businessplus/shared-types';

import { createReview } from '../../lib/actions/review.action';
import { MediaPicker } from '../shared/MediaPicker';

import styles from './ReviewForm.module.css';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Server-side cap. Mirrors `createReviewBodySchema` in
 * `review.routes.ts`. The textarea's `maxLength` enforces it
 * client-side; the server enforces it again.
 */
const MAX_BODY_LENGTH = 4000;

/**
 * Server-side cap on `photoPublicIds`. Mirrors the `.max(6)` in
 * `createReviewBodySchema`. Same client-is-UX / server-is-authority
 * posture as `MAX_BODY_LENGTH`.
 *
 * Also passed to `<MediaPicker maxCount={MAX_PHOTOS}>` so the picker
 * enforces the cap in its selection UI. The two references agree by
 * construction -- this constant is the only source.
 */
const MAX_PHOTOS = 6;

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

interface ReviewFormProps {
  /**
   * The accepted or completed quotation this review is for. The API
   * resolves providerId, serviceName, and every other denormalized
   * field from this id.
   */
  readonly quotationId: string;

  /**
   * The service name for the trigger and heading copy. Denormalized
   * on the parent item -- not fetched here.
   */
  readonly serviceName: string;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function ReviewForm({
  quotationId,
  serviceName,
}: ReviewFormProps) {
  const router = useRouter();

  const [isOpen, setIsOpen] = useState(false);
  const [rating, setRating] = useState(0);
  const [hoverRating, setHoverRating] = useState(0);
  const [body, setBody] = useState('');
  const [photos, setPhotos] = useState<readonly MediaAsset[]>([]);
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // -- Derived --
  const displayRating = hoverRating > 0 ? hoverRating : rating;
  const canAddMorePhotos = photos.length < MAX_PHOTOS;
  const canSubmit = rating >= 1 && !isPending;

  // -- Open / close --

  const handleOpen = useCallback(() => {
    setIsOpen(true);
    setError(null);
  }, []);

  const handleCancel = useCallback(() => {
    // Never abandon an in-flight Server Action. The picker owns its
    // own modal state and refuses to close mid-upload, so there is
    // no upload guard needed here.
    if (isPending) {
      return;
    }
    setIsOpen(false);
    setRating(0);
    setHoverRating(0);
    setBody('');
    setPhotos([]);
    setIsPickerOpen(false);
    setError(null);
  }, [isPending]);

  // -- Star interaction --

  const handleStarClick = useCallback(
    (value: number) => {
      setRating(value);
      if (error !== null) {
        setError(null);
      }
    },
    [error],
  );

  const handleStarEnter = useCallback((value: number) => {
    setHoverRating(value);
  }, []);

  const handleStarLeave = useCallback(() => {
    setHoverRating(0);
  }, []);

  // -- Body input --

  const handleBodyChange = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => {
      setBody(event.target.value);
      if (error !== null) {
        setError(null);
      }
    },
    [error],
  );

  // -- Photos: open the picker --

  const openPicker = useCallback(() => {
    if (isPending) {
      return;
    }
    setIsPickerOpen(true);
  }, [isPending]);

  // -- Photos: picker confirm --

  /**
   * Fires when `<MediaPicker>` confirms a selection.
   *
   * The picker returns the FULL selection, not a delta -- additions
   * plus anything pre-seeded via `initialSelectedIds`. We REPLACE
   * the local `photos` state with that array rather than appending.
   * That is what makes reopen-after-deselect work correctly: if the
   * user removed a tile in the picker and confirms, the returned
   * array simply does not contain it, and the replacement drops it.
   */
  const handlePickerSelect = useCallback(
    (assets: readonly MediaAsset[]) => {
      setPhotos(assets);
    },
    [],
  );

  // -- Photos: remove one tile locally --

  /**
   * Local-only removal for the per-tile X button. Does NOT touch
   * the picker -- the next time the picker opens, it seeds from the
   * updated `photos` array.
   */
  const handleRemovePhoto = useCallback((assetId: string) => {
    setPhotos((prev) => prev.filter((p) => p.id !== assetId));
  }, []);

  // -- Submit --

  const handleSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>): Promise<void> => {
      event.preventDefault();

      if (!canSubmit) {
        return;
      }

      setIsPending(true);
      setError(null);

      try {
        const trimmedBody = body.trim();
        const result = await createReview({
          quotationId,
          rating,
          ...(trimmedBody.length > 0 ? { body: trimmedBody } : {}),
          ...(photos.length > 0
            ? { photoPublicIds: photos.map((p) => p.publicId) }
            : {}),
        });

        if (!result.success) {
          setError(result.error);
          setIsPending(false);
          return;
        }

        // Success: navigate to the new review's detail page. The
        // Server Action revalidated the root layout; `router.push`
        // fetches a fresh RSC tree for the destination.
        router.push(`/dashboard/reviews/${result.review.id}`);
      } catch (err) {
        // The action only throws on non-ApiError failures (network,
        // 500). Report a generic message.
        // eslint-disable-next-line no-console
        console.error('[ReviewForm] Unexpected error:', err);
        setError('Something went wrong. Please try again.');
        setIsPending(false);
      }
    },
    [body, canSubmit, photos, quotationId, rating, router],
  );

  // -- Collapsed state --

  if (!isOpen) {
    return (
      <button
        type="button"
        className={styles.trigger}
        onClick={handleOpen}
      >
        <StarOutlineIcon className={styles.triggerIcon} />
        <span>Leave a review</span>
      </button>
    );
  }

  // -- Expanded state --

  const remaining = MAX_BODY_LENGTH - body.length;
  const showCounter = body.length > MAX_BODY_LENGTH - 400;

  return (
    <form onSubmit={handleSubmit} className={styles.form} noValidate>
      <h3 className={styles.heading}>
        Rate your {serviceName} job
      </h3>
      <p className={styles.subheading}>
        Your review helps other customers choose the right provider.
        You can write a review once per completed job.
      </p>

      {/* -- Star rating -- */}
      <div className={styles.fieldGroup}>
        <span className={styles.label}>
          Rating
          <span className={styles.requiredMarker} aria-hidden="true">
            {' '}
            *
          </span>
        </span>
        <div
          className={styles.stars}
          role="radiogroup"
          aria-label="Star rating"
          onMouseLeave={handleStarLeave}
        >
          {[1, 2, 3, 4, 5].map((n) => {
            const filled = n <= displayRating;
            return (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={rating === n}
                aria-label={`Rate ${n} ${n === 1 ? 'star' : 'stars'}`}
                className={
                  filled
                    ? `${styles.starButton} ${styles.starButtonActive}`
                    : styles.starButton
                }
                onMouseEnter={() => handleStarEnter(n)}
                onFocus={() => handleStarEnter(n)}
                onBlur={handleStarLeave}
                onClick={() => handleStarClick(n)}
                disabled={isPending}
              >
                <StarIcon
                  className={styles.starIcon}
                  filled={filled}
                />
              </button>
            );
          })}
          {displayRating > 0 && (
            <span className={styles.ratingLabel}>
              {displayRating} out of 5
            </span>
          )}
        </div>
      </div>

      {/* -- Written review -- */}
      <div className={styles.fieldGroup}>
        <label htmlFor="review-body" className={styles.label}>
          Your review
          <span className={styles.optionalMarker}> (optional)</span>
        </label>
        <textarea
          id="review-body"
          name="body"
          value={body}
          onChange={handleBodyChange}
          className={styles.textarea}
          placeholder="Describe your experience with this provider. What went well? What could be better?"
          rows={5}
          maxLength={MAX_BODY_LENGTH}
          disabled={isPending}
        />
        <div className={styles.metaRow}>
          <span className={styles.helper}>
            Your review is public on the provider&rsquo;s profile.
          </span>
          {showCounter && (
            <span
              className={
                remaining < 0
                  ? `${styles.counter} ${styles.counterError}`
                  : styles.counter
              }
              aria-live="polite"
            >
              {remaining} characters remaining
            </span>
          )}
        </div>
      </div>

      {/* -- Photos -- */}
      <div className={styles.fieldGroup}>
        <span className={styles.label}>
          Photos
          <span className={styles.optionalMarker}> (optional)</span>
        </span>
        <p className={styles.photoHint}>
          Add up to {MAX_PHOTOS} photos of the completed work. Pick
          from your library or upload new ones.
        </p>

        <div className={styles.photoGrid}>
          {photos.map((photo) => (
            <div key={photo.id} className={styles.photoTile}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={photo.secureUrl}
                alt=""
                className={styles.photoThumb}
                loading="lazy"
                decoding="async"
              />
              <button
                type="button"
                className={styles.photoRemove}
                onClick={() => handleRemovePhoto(photo.id)}
                disabled={isPending}
                aria-label={`Remove ${photo.originalName}`}
              >
                <CloseIcon />
              </button>
            </div>
          ))}

          {canAddMorePhotos && !isPending && (
            <button
              type="button"
              className={styles.photoAddTile}
              onClick={openPicker}
              aria-label={
                photos.length === 0
                  ? 'Add photos'
                  : 'Manage photos'
              }
            >
              <PlusIcon />
              <span className={styles.photoAddLabel}>
                {photos.length === 0 ? 'Add' : 'Edit'}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* -- Error -- */}
      {error !== null && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

      {/* -- Actions -- */}
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.cancel}
          onClick={handleCancel}
          disabled={isPending}
        >
          Cancel
        </button>
        <button
          type="submit"
          className={styles.submit}
          disabled={!canSubmit}
        >
          {isPending ? 'Submitting...' : 'Submit review'}
        </button>
      </div>

      {/* -- Media picker modal (multi-select, image-only) -- */}
      <MediaPicker
        open={isPickerOpen}
        onOpenChange={setIsPickerOpen}
        onSelect={handlePickerSelect}
        mode="multi"
        maxCount={MAX_PHOTOS}
        resourceTypes={['image']}
        initialSelectedIds={photos.map((p) => p.id)}
        title="Choose photos for your review"
      />
    </form>
  );
}

// -----------------------------------------------------------------------------
// Icons
// -----------------------------------------------------------------------------

function StarIcon({
  filled,
  className,
}: {
  readonly filled: boolean;
  readonly className?: string;
}) {
  const path =
    'M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z';

  return (
    <svg
      className={className}
      width="28"
      height="28"
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={filled ? 0 : 1.5}
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}

function StarOutlineIcon({ className }: { readonly className?: string }) {
  return (
    <svg
      className={className}
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </svg>
  );
}