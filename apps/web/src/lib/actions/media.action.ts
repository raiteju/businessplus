'use server';

/**
 * @businessplus/web - media Server Actions
 *
 * Server Actions that mediate the Web app's media-registry surface.
 * Four actions today:
 *
 *   recordUpload(input)      POST   /uploads/record    (write, user)
 *   deleteUpload(id)         DELETE /uploads/:id       (write, user)
 *   listMyMedia(query)       GET    /uploads/mine      (read,  user)
 *   listAdminMedia(query)    GET    /admin/media       (read,  admin)
 *
 * The two writes are called AFTER a browser-side Cloudinary upload
 * has succeeded (for `recordUpload`) or when the user explicitly
 * removes an asset from their library (for `deleteUpload`). Neither
 * touches Cloudinary directly -- the signature request is done from
 * the browser in `lib/cloudinary.ts`, the destroy call is done
 * server-side by the API's `media.service.ts`.
 *
 * The two reads exist because a Client Component cannot call the
 * underlying fetchers directly -- see "WHY READS LIVE IN THIS FILE".
 *
 * ---------------------------------------------------------------------
 * WHY READS LIVE IN THIS FILE (AND WHY THEY ARE SERVER ACTIONS)
 * ---------------------------------------------------------------------
 *
 *   `listMyMedia` and `listAdminMedia` are READS. Server Actions are
 *   conventionally for writes with revalidation, and a first pass at
 *   this file omitted the reads on that reasoning. The additions are
 *   a deliberate exception, justified by three concrete constraints:
 *
 *     1. THE CONSUMERS ARE CLIENT COMPONENTS. `ServiceMediaManager`
 *        renders inside `ServiceForm.tsx` -- a `'use client'` file.
 *        It needs to fetch media when the operator opens the library
 *        picker panel.
 *
 *     2. THE SESSION COOKIE IS HTTPONLY. `lib/media.ts`'s
 *        `fetchMyUploads` and `lib/admin-media.ts`'s
 *        `fetchAdminMediaOverview` both use `authedApiFetch`, which
 *        reads the `bp_access` cookie server-side. That cookie is
 *        NOT readable from the browser.
 *
 *     3. A NEW API ROUTE HANDLER WOULD BE HEAVIER. The alternative
 *        is an `app/api/...` route that forwards the cookie -- a
 *        second file, a second URL, a second contract. A Server
 *        Action gets the same result in a few lines.
 *
 *   The two reads do NOT call `revalidatePath`. Revalidating a
 *   layout after a READ is a no-op. Reads leave the cache alone;
 *   the write actions above handle the invalidation.
 *
 * ---------------------------------------------------------------------
 * WHY TWO READ ACTIONS (listMyMedia AND listAdminMedia)
 * ---------------------------------------------------------------------
 *
 *   The two wrap DIFFERENT endpoints with DIFFERENT ownership
 *   predicates and DIFFERENT wire shapes:
 *
 *     listMyMedia(query)      -> /uploads/mine    (caller's own)
 *                             -> Paginated<MediaAsset>
 *
 *     listAdminMedia(query)   -> /admin/media     (platform-wide)
 *                             -> Paginated<AdminMediaAssetSummary>
 *
 *   The USER-scoped source (`/uploads/mine`) is the correct source
 *   for a CUSTOMER-facing picker -- e.g. a review composer that
 *   attaches photos, or a profile editor that swaps an avatar. A
 *   customer only sees their own uploads.
 *
 *   The ADMIN-scoped source (`/admin/media`) is the correct source
 *   for an ADMIN authoring surface -- e.g. the service media picker
 *   in the admin console. An operator picking an image for a
 *   service may want to reuse assets uploaded by OTHER people, and
 *   the platform-wide registry is the pool they draw from.
 *
 *   A FIRST PASS OF THE SERVICE MEDIA PICKER USED listMyMedia, on
 *   the reasoning that "the picker should show the caller's own
 *   uploads". That was WRONG for the admin console: the admin
 *   typically has uploaded nothing, and the picker looked broken
 *   even though /admin/media was full of assets. The correct source
 *   is listAdminMedia -- same collection, no ownership filter.
 *
 *   Two read actions, two endpoints, two shapes. Do not unify them
 *   into a parameterized single action -- the ownership predicate is
 *   the point (Lesson #439).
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
 *       browser's request and the API's response.
 *
 *     - The browser already holds the session cookie; the API's
 *       `/uploads/sign` route accepts it directly.
 *
 *     - The existing avatar and review-photo flows already call
 *       `/uploads/sign` from `lib/cloudinary.ts` on the client.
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
 *   Notable error codes:
 *
 *     MEDIA_PUBLIC_ID_TAKEN   (409) -- the upload has already been
 *                                     registered. Idempotent retry:
 *                                     the caller can ignore this.
 *     MEDIA_NOT_FOUND         (404) -- the asset is gone, foreign, or
 *                                     already soft-deleted.
 *     CLOUDINARY_UNREACHABLE  (502) -- the destroy call could not
 *                                     reach Cloudinary.
 *     CLOUDINARY_DESTROY_*    (502) -- Cloudinary refused or returned
 *                                     an unusable response.
 *     UNAUTHENTICATED         (client-side) -- the underlying fetcher
 *                                     returned `null` for a 401.
 *
 * ---------------------------------------------------------------------
 * REVALIDATION CONTRACT (handoff section 20)
 * ---------------------------------------------------------------------
 *
 *   Every Server Action that MUTATES state calls
 *   `revalidatePath('/', 'layout')` on success. The CALLER is
 *   responsible for the follow-up `router.refresh()` or a targeted
 *   `router.push()`.
 *
 *   The reads (`listMyMedia`, `listAdminMedia`) do NOT call
 *   `revalidatePath`. See "WHY READS LIVE IN THIS FILE".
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

import type {
  AdminMediaAssetSummary,
  AdminMediaListQuery,
  MediaAsset,
  Paginated,
  RecordUploadBody,
} from '@businessplus/shared-types';

import { fetchAdminMediaOverview } from '../admin-media';
import { ApiError, authedApiFetch } from '../api';
import { fetchMyUploads, type FetchMyUploadsQuery } from '../media';

// -----------------------------------------------------------------------------
// Result types
// -----------------------------------------------------------------------------

/**
 * Shared failure shape for every action in this file.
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

/** Success branch of `deleteUpload`. */
type DeleteUploadActionResult =
  | { readonly success: true; readonly id: string }
  | ActionResultFailure;

/** Success branch of `listMyMedia`. */
type ListMyMediaActionResult =
  | { readonly success: true; readonly page: Paginated<MediaAsset> }
  | ActionResultFailure;

/**
 * Success branch of `listAdminMedia`. Same shape as `ListMyMedia`,
 * but wrapping the platform-wide `AdminMediaAssetSummary` rows
 * instead of the user-scoped `MediaAsset` rows.
 */
type ListAdminMediaActionResult =
  | {
      readonly success: true;
      readonly page: Paginated<AdminMediaAssetSummary>;
    }
  | ActionResultFailure;

// -----------------------------------------------------------------------------
// Failure helper (shared by every action)
// -----------------------------------------------------------------------------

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
 * On success:
 *   - invalidates the root layout,
 *   - returns the created `MediaAsset` in wire shape.
 *
 * The MEDIA_PUBLIC_ID_TAKEN (409) case is a legitimate retry signal:
 * the ROW EXISTS and the caller's intent is satisfied. Callers that
 * can tolerate this SHOULD treat 409 as success.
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
 * On success:
 *   - invalidates the root layout,
 *   - returns the confirmed id.
 *
 * The MEDIA_NOT_FOUND (404) case is worth special handling by the
 * caller: it means the asset is gone, foreign, or already deleted.
 * From the USER's perspective the desired end state already holds.
 * Callers should treat it as success-in-the-UI and refresh.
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

// -----------------------------------------------------------------------------
// listMyMedia -- user-scoped library
// -----------------------------------------------------------------------------

/**
 * Fetch a page of the CALLER'S OWN media library, newest first.
 *
 * Source: `GET /uploads/mine`. The registry is filtered to rows
 * owned by the caller -- a customer sees only what they uploaded.
 *
 * The correct source for a CUSTOMER-facing picker (review composer,
 * profile editor, etc.). See "WHY TWO READ ACTIONS" in the file
 * header for the distinction from `listAdminMedia`.
 *
 * WHY THIS DOES NOT CALL `revalidatePath`: reads do not invalidate
 * caches. See "WHY READS LIVE IN THIS FILE" in the file header.
 *
 * SIGNED-OUT CASE: `fetchMyUploads` returns `null` when the API
 * rejects with 401. Surfaced as a stable `UNAUTHENTICATED` code.
 *
 * @throws -- never throws; every failure returns the
 *   ActionResultFailure shape.
 */
export async function listMyMedia(
  query: FetchMyUploadsQuery = {},
): Promise<ListMyMediaActionResult> {
  try {
    const page = await fetchMyUploads(query);

    if (page === null) {
      return {
        success: false,
        error: 'Your session has expired. Please sign in again.',
        code: 'UNAUTHENTICATED',
      };
    }

    return { success: true, page };
  } catch (err) {
    return toFailure(err);
  }
}

// -----------------------------------------------------------------------------
// listAdminMedia -- platform-wide library
// -----------------------------------------------------------------------------

/**
 * Fetch a page of the PLATFORM-WIDE media library, newest first.
 *
 * Source: `GET /admin/media`. The registry is NOT filtered by
 * owner -- an admin sees every asset uploaded by anyone.
 *
 * The correct source for an ADMIN authoring surface (service media
 * picker, banner editor, etc.). The extra fields on the wire shape
 * (`ownerId`, `ownerName`, `ownerEmail`, `deletedAt`) let the caller
 * render owner context and soft-delete state -- useful when picking
 * from a shared pool.
 *
 * DEFAULT FILTERING: the API defaults to `status: 'live'` and
 * `pageSize: 24`. The caller narrows further via `query`; common
 * additions are `resourceTypes: ['image']` (a picker that only wants
 * images) and a larger `pageSize` (the library tile grid packs more
 * per screen than the admin console's list).
 *
 * WHY THIS DOES NOT CALL `revalidatePath`: reads do not invalidate
 * caches. See "WHY READS LIVE IN THIS FILE" in the file header.
 *
 * SIGNED-OUT CASE: the fetcher throws on 401 (`ApiError` with
 * `status === 401`), unlike `fetchMyUploads` which returns `null`.
 * The `toFailure` branch catches it and preserves the code.
 *
 * @throws -- never throws; every failure returns the
 *   ActionResultFailure shape.
 */
export async function listAdminMedia(
  query: AdminMediaListQuery = {},
): Promise<ListAdminMediaActionResult> {
  try {
    const page = await fetchAdminMediaOverview(query);
    return { success: true, page };
  } catch (err) {
    return toFailure(err);
  }
}