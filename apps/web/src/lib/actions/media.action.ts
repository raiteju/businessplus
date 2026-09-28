'use server';

/**
 * @businessplus/web - media Server Actions
 *
 * Server Actions that mediate the Web app's media-registry mutations.
 * Two actions today:
 *
 *   recordUpload(input)      POST   /uploads/record
 *   deleteUpload(id)         DELETE /uploads/:id
 *
 * Both are called AFTER a browser-side Cloudinary upload has succeeded
 * (for `recordUpload`) or when the user explicitly removes an asset
 * from their library (for `deleteUpload`). Neither touches Cloudinary
 * directly -- the signature request is done from the browser in
 * `lib/cloudinary.ts`, the destroy call is done server-side by the
 * API's `media.service.ts`.
 *
 * ---------------------------------------------------------------------
 * WHY SERVER ACTIONS, NOT CLIENT FETCHES
 * ---------------------------------------------------------------------
 *
 *   Every flow needs:
 *
 *     1. Access to the caller's session cookies (HttpOnly).
 *     2. A cache invalidation pass after the write.
 *     3. A structured result the caller can branch on.
 *
 *   Server Actions supply all three. Same posture as
 *   `review.action.ts`, `notification.action.ts`, and
 *   `quotation.action.ts`.
 *
 * ---------------------------------------------------------------------
 * WHY NO `signUpload` ACTION
 * ---------------------------------------------------------------------
 *
 *   Signature generation (`POST /uploads/sign`) is called from the
 *   BROWSER, not from a Server Action. Rationale:
 *
 *     - The signature is single-use and time-boxed (10 minutes). A
 *       Server Action would add a Next.js runtime hop between the
 *       browser's request and the API's response -- measurable
 *       latency for zero benefit on a payload the browser already
 *       has a session for.
 *
 *     - The browser already holds the session cookie; the API's
 *       `/uploads/sign` route accepts it directly.
 *
 *     - The existing avatar and review-photo flows already call
 *       `/uploads/sign` from `lib/cloudinary.ts` on the client.
 *       Adding a second path here would fracture the pattern.
 *
 * ---------------------------------------------------------------------
 * FAILURE SHAPE -- MATCHES `review.action.ts`
 * ---------------------------------------------------------------------
 *
 *   The failure branch is:
 *
 *     { success: false; error: string; code: string | null;
 *       errors?: readonly string[] }
 *
 *   The field is `error`, NOT `message`. Same convention as every
 *   other Server Action in the codebase.
 *
 *   Notable error codes the caller may branch on:
 *
 *     MEDIA_PUBLIC_ID_TAKEN   (409) -- the upload has already been
 *                                     registered. Idempotent retry:
 *                                     the caller can ignore this.
 *     MEDIA_NOT_FOUND         (404) -- the asset is gone, foreign, or
 *                                     already soft-deleted. Treat
 *                                     as success-in-the-UI: the
 *                                     asset is not in the library,
 *                                     which is what the caller wanted.
 *     CLOUDINARY_UNREACHABLE  (502) -- the destroy call could not
 *                                     reach Cloudinary. The row is
 *                                     still live; retry.
 *     CLOUDINARY_DESTROY_*    (502) -- Cloudinary refused or returned
 *                                     an unusable response. Same as
 *                                     above -- row still live, retry.
 *
 * ---------------------------------------------------------------------
 * REVALIDATION CONTRACT (handoff section 20)
 * ---------------------------------------------------------------------
 *
 *   Every Server Action that mutates state calls
 *   `revalidatePath('/', 'layout')` on success. The CALLER is
 *   responsible for the follow-up `router.refresh()` (to re-render
 *   the current route with fresh data) or a targeted `router.push()`.
 *
 *   `revalidatePath('/', 'layout')` invalidates the whole layout
 *   cache because media assets can appear in multiple places
 *   (`/account/media`, `<MediaPicker>` modals on any page, avatars in
 *   the header). A narrower revalidation would miss cross-cutting
 *   surfaces.
 *
 * ---------------------------------------------------------------------
 * DELETE IS SOFT, BUT THE BYTES ARE GONE
 * ---------------------------------------------------------------------
 *
 *   The API's `DELETE /uploads/:id` first destroys the bytes on
 *   Cloudinary, then marks the MongoDB row `deletedAt: <now>`. From
 *   the caller's perspective the asset disappears from every read
 *   path immediately (all reads filter `deletedAt: null`).
 *
 *   If the Cloudinary destroy fails, the API returns 502 and the row
 *   stays live -- the asset is still visible and the user can retry.
 *   The Server Action does NOT swallow that error; it surfaces the
 *   failure with the code above so the caller can render a retry
 *   affordance.
 *
 * ---------------------------------------------------------------------
 * 'USE SERVER' FILE CONSTRAINT -- ASYNC FUNCTIONS ONLY
 * ---------------------------------------------------------------------
 *
 *   Next.js enforces that a file marked `'use server'` can ONLY
 *   export async functions. Result types and helpers are
 *   module-private.
 */

import { revalidatePath } from 'next/cache';

import type { MediaAsset, RecordUploadBody } from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from '../api';

// -----------------------------------------------------------------------------
// Result types
// -----------------------------------------------------------------------------

/**
 * Shared failure shape for both actions.
 *
 * `error` is the human-readable message. `code` is the stable
 * machine-readable string; null when the failure was not an
 * `ApiError`. `errors` is present only on 422s with field-level
 * validation entries.
 */
type ActionResultFailure = {
  readonly success: false;
  readonly error: string;
  readonly code: string | null;
  readonly errors?: readonly string[];
};

/** Success branch of `recordUpload`. */
type RecordUploadActionResult =
  | { readonly success: true; readonly asset: MediaAsset }
  | ActionResultFailure;

/**
 * Success branch of `deleteUpload`.
 *
 * Returns the confirmed id. The API echoes it back, and exposing it
 * here lets a future batch-delete caller correlate per-id results
 * without a second endpoint.
 */
type DeleteUploadActionResult =
  | { readonly success: true; readonly id: string }
  | ActionResultFailure;

// -----------------------------------------------------------------------------
// Failure helper (shared by both actions)
// -----------------------------------------------------------------------------

/**
 * Convert a thrown value into the failure half of a result union.
 *
 * Identical shape to `toFailure` in `review.action.ts` -- kept
 * duplicated rather than extracted because every Server Action file
 * in the codebase carries its own copy. When a third consumer
 * appears, extract to `lib/actions/_result.ts` -- not before.
 */
function toFailure(err: unknown): ActionResultFailure {
  if (err instanceof ApiError) {
    return {
      success: false,
      error: err.message,
      code: err.code,
      ...(err.errors !== undefined ? { errors: err.errors } : {}),
    };
  }

  return {
    success: false,
    error:
      err instanceof Error
        ? err.message
        : 'Something went wrong. Please try again.',
    code: null,
  };
}

// -----------------------------------------------------------------------------
// recordUpload
// -----------------------------------------------------------------------------

/**
 * Register a completed Cloudinary upload against the caller's user id.
 *
 * Called AFTER the browser has POSTed the file directly to Cloudinary
 * and received the resulting metadata. The bytes are already on
 * Cloudinary's CDN when this action runs -- this action only writes
 * the MongoDB `media_assets` row that makes the asset queryable.
 *
 * The `input` is `RecordUploadBody` from
 * `@businessplus/shared-types` -- the wire contract the API's
 * `recordUploadSchema` validates against. The browser-side uploader
 * (`lib/cloudinary.ts`) is responsible for shaping the Cloudinary
 * response into this exact body; see that file's header for the
 * field mapping.
 *
 * On success:
 *   - invalidates the root layout (the asset may be rendered in a
 *     picker on any page, or in the header as an avatar if it is
 *     being used as one),
 *   - returns the created `MediaAsset` in wire shape, so the caller
 *     can optimistically render the new tile before the next refresh
 *     completes.
 *
 * The MEDIA_PUBLIC_ID_TAKEN (409) case is a legitimate retry signal:
 * if the same publicId has already been registered (double-click,
 * back-button resubmit), the ROW EXISTS and the caller's intent is
 * satisfied. Callers that can tolerate this SHOULD treat 409 as
 * success rather than show an error.
 *
 * @throws -- never throws; all failures return the ActionResultFailure
 *   shape.
 */
export async function recordUpload(
  input: RecordUploadBody,
): Promise<RecordUploadActionResult> {
  try {
    const asset = await authedApiFetch<MediaAsset>('/uploads/record', {
      method: 'POST',
      body: input,
    });

    revalidatePath('/', 'layout');

    return { success: true, asset };
  } catch (err) {
    return toFailure(err);
  }
}

// -----------------------------------------------------------------------------
// deleteUpload
// -----------------------------------------------------------------------------

/**
 * Destroy an asset's bytes on Cloudinary and remove it from the
 * caller's library.
 *
 * Server-side flow (see `media.service.ts` file header for the full
 * reasoning):
 *
 *   1. Ownership check -- a foreign or already-deleted id yields 404
 *      (never 403).
 *   2. Cloudinary destroy. A failure here returns 502 and leaves the
 *      row untouched -- the asset remains visible and the caller can
 *      retry.
 *   3. Soft-delete the row.
 *
 * On success:
 *   - invalidates the root layout (the asset may be rendered in any
 *     picker, or in the header if it was the active avatar),
 *   - returns the confirmed id.
 *
 * The MEDIA_NOT_FOUND (404) case is worth special handling by the
 * caller: it means the asset is gone, foreign, or already deleted.
 * From the USER's perspective the desired end state -- "this asset
 * is not in my library" -- already holds. Rendering a "not found"
 * error here would be confusing; the caller should treat it as
 * success-in-the-UI and refresh.
 *
 * The CLOUDINARY_* (502) cases are the only failures where the
 * caller SHOULD surface a retry affordance -- the asset is still
 * visible, so an unexplained disappearance would be confusing.
 *
 * @throws -- never throws; all failures return the ActionResultFailure
 *   shape.
 */
export async function deleteUpload(
  id: string,
): Promise<DeleteUploadActionResult> {
  try {
    const result = await authedApiFetch<{ readonly id: string }>(
      `/uploads/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    );

    revalidatePath('/', 'layout');

    return { success: true, id: result.id };
  } catch (err) {
    return toFailure(err);
  }
}