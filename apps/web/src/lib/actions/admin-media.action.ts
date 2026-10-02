'use server';

/**
 * @businessplus/web -- admin media Server Actions
 *
 * Server Actions for the admin console's Media section write path.
 * ONE action today:
 *
 *   deleteAdminMedia(id)   DELETE /admin/media/:id
 *
 * ---------------------------------------------------------------------
 * WHY THIS LIVES IN A SEPARATE FILE FROM admin-media.ts
 * ---------------------------------------------------------------------
 *
 *   Same split as the sibling slices (`admin-cities.ts` reads vs
 *   `admin-cities.action.ts` writes; `admin-countries.ts` reads vs
 *   `admin-countries.action.ts` writes; `admin-users.ts` reads vs
 *   `admin-users.action.ts` writes; `admin-providers.ts` reads vs
 *   `admin-providers.action.ts` writes; `admin-pricing.ts` reads vs
 *   `admin-pricing.action.ts` writes). Reads: `lib/admin-media.ts`.
 *   Writes: this file.
 *
 * ---------------------------------------------------------------------
 * ONLY ONE ACTION -- WHY THE FILE IS NOT SMALLER
 * ---------------------------------------------------------------------
 *
 *   The Media slice has exactly ONE mutating endpoint:
 *   `DELETE /admin/media/:id`. That is the entire write surface.
 *
 *   There is NO "restore" (the bytes are destroyed on Cloudinary in
 *   the same operation -- restoring would be a lie). There is NO
 *   "purge" (a worker sweep owns hard-deletion past the grace
 *   window; exposing a manual purge to the console would let an
 *   operator skip the audit trail). There is NO "bulk delete" (the
 *   UI has not asked for it, and a bulk endpoint needs its own
 *   partial-failure contract that the current API shape cannot
 *   express cleanly).
 *
 *   The file still exists as its OWN module (rather than being
 *   folded into `admin-media.ts`) because the read/write split is a
 *   convention that every admin slice follows. A future "bulk
 *   delete" or "restore from cold storage" action would land here
 *   without a restructuring.
 *
 * ---------------------------------------------------------------------
 * WHY THE ACTION RETURNS `AdminMediaDeleteResult`, NOT THE FULL ASSET
 * ---------------------------------------------------------------------
 *
 *   The API's delete endpoint responds with `{ id, deletedAt }` --
 *   the confirmed identity plus the timestamp. It does NOT return
 *   the full asset row.
 *
 *   That is deliberate. The operation is destructive; what the
 *   caller needs to know is "which id is now gone" and "when the
 *   delete was recorded". Returning the full row would invite the
 *   UI to render a preview of a just-deleted asset, which is the
 *   opposite of what an operator should see after a delete.
 *
 *   The `deletedAt` timestamp lets the UI render a "Deleted at
 *   10:32" toast without a follow-up GET to confirm.
 *
 * ---------------------------------------------------------------------
 * WHY revalidatePath('/', 'layout') ON SUCCESS
 * ---------------------------------------------------------------------
 *
 *   Every mutating Server Action in this codebase calls
 *   `revalidatePath('/', 'layout')` on success. This invalidates
 *   the whole RSC tree, including cross-cutting pages. See
 *   `admin-cities.action.ts` "WHY EVERY ACTION ALSO CALLS
 *   revalidatePath('/', 'layout')" for the full rationale.
 *
 *   MEDIA HAS TWO CONSUMERS THE OTHER ADMIN ACTIONS DO NOT:
 *
 *     Beyond the admin console's own `/admin/media` list, media
 *     assets are referenced by:
 *
 *       - The CMS editor's `<MediaPicker>` (a modal that shows the
 *         caller's OWN uploads -- the deleted row is another
 *         user's, so it does not disappear from the caller's
 *         picker; but the underlying `media_assets` collection
 *         changed, and any cached RSC read of that collection
 *         should see the new state).
 *
 *       - Future surfaces that may render media by id (avatar
 *         previews, page hero images). Invalidating the whole tree
 *         is the safe, uniform choice.
 *
 *   WHY NO `revalidateTag('geo', ...)`:
 *
 *     The geo cache tag (`lib/geo.ts`) covers the PUBLIC geo
 *     picker -- cities, countries, the marketing header's Change
 *     City dropdown. Media has NOTHING to do with geo. Adding a
 *     geo invalidation on a media delete would purge unrelated
 *     caches for no reason.
 *
 *     Contrast with `admin-cities.action.ts` and
 *     `admin-countries.action.ts`, which DO touch geo and therefore
 *     DO call `revalidateTag('geo', 'default')`. The distinction is
 *     deliberate: media is not geo.
 *
 * ---------------------------------------------------------------------
 * WHY NO `revalidateTag('media', ...)` EITHER
 * ---------------------------------------------------------------------
 *
 *   There is no `media` cache tag today. The admin list read
 *   (`fetchAdminMediaOverview`) runs with `cache: 'no-store'` -- it
 *   never caches. The user-scoped read (`fetchMyUploads`) is likewise
 *   uncached. So there is no tag to invalidate.
 *
 *   If a future slice adds a cached media read (e.g. a pre-rendered
 *   asset gallery on a marketing page), this file gains the tag
 *   call. Not built today because no such read exists.
 *
 * ---------------------------------------------------------------------
 * THE FAILURE SHAPE (SERVER ACTION LAYER)
 * ---------------------------------------------------------------------
 *
 *   Every action returns a discriminated union:
 *
 *     { success: true, result: AdminMediaDeleteResult }
 *     { success: false, error: string, code: string | null }
 *
 *   The failure field is 'error', NOT 'message'. The API envelope
 *   (one layer below) uses 'message'; the Server Action layer
 *   translates it into 'error' before returning to the caller. Same
 *   convention as `admin-pricing.action.ts` and every sibling action
 *   file.
 *
 *   'code' carries `ApiError.code` verbatim -- e.g.
 *   `MEDIA_NOT_FOUND`, `CLOUDINARY_UNREACHABLE`,
 *   `CLOUDINARY_DESTROY_FAILED`, `VALIDATION_ERROR`. Callers branch
 *   on 'code' when they need behavior, never on the human-readable
 *   'error' string.
 *
 *   Network failures, timeouts, and 5xx responses that do not
 *   produce an `ApiError` are RE-THROWN. The caller's try/catch --
 *   or, more commonly, Next.js's error boundary -- handles them.
 *
 * ---------------------------------------------------------------------
 * WHY THE CLOUDINARY ERROR CODES MATTER AT THE CALL SITE
 * ---------------------------------------------------------------------
 *
 *   The delete action can fail in TWO fundamentally different ways,
 *   and they map to different UI responses:
 *
 *     1. DOMAIN failures (MEDIA_NOT_FOUND, ~404):
 *        The asset is already gone, or never existed. The UI should
 *        silently refresh the list -- the row the operator clicked
 *        is stale. No error toast; the outcome the operator wanted
 *        (that asset no longer exists) is already true.
 *
 *     2. INFRASTRUCTURE failures (CLOUDINARY_*, ~502):
 *        The row is STILL LIVE in our DB (the service never reached
 *        the soft-delete step). The asset is visible and can be
 *        retried. The UI should show an error toast with a "retry"
 *        affordance.
 *
 *   Collapsing the two into a single generic error would tell the
 *   operator "delete failed" when the first case succeeded (from
 *   their perspective) and the second case genuinely failed. The
 *   `code` field is what preserves that distinction through the
 *   Server Action boundary.
 *
 *   The action does NOT itself decide the UI response -- it reports
 *   the outcome faithfully. The client component
 *   (`AdminMediaList`) branches on `code`.
 *
 * ---------------------------------------------------------------------
 * 'USE SERVER' FILE CONSTRAINT -- ASYNC FUNCTIONS ONLY
 * ---------------------------------------------------------------------
 *
 *   Next.js enforces that a file marked 'use server' may ONLY
 *   export async functions. The result type declared here is
 *   module-private. `AdminMediaDeleteResult` comes from
 *   `@businessplus/shared-types` and is imported with `import type`
 *   -- it erases at compile time and does not violate the
 *   constraint.
 */

import { revalidatePath } from 'next/cache';

import type { AdminMediaDeleteResult } from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from '../api';

// -----------------------------------------------------------------------------
// Result types (module-private)
// -----------------------------------------------------------------------------

/**
 * Result of deleteAdminMedia. Success returns the confirmed id and
 * the delete timestamp so the caller can render a "Deleted at HH:MM"
 * toast without a follow-up GET.
 *
 * The failure branch carries the code so the caller can distinguish
 * a benign 404 (already gone -- refresh silently) from a real 502
 * (Cloudinary down -- show a retry).
 */
type DeleteAdminMediaResult =
  | { readonly success: true; readonly result: AdminMediaDeleteResult }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

// -----------------------------------------------------------------------------
// deleteAdminMedia
// -----------------------------------------------------------------------------

/**
 * Delete a media asset: destroy the bytes on Cloudinary, then
 * soft-delete the Mongo row.
 *
 * The two operations are ordered and coupled by the API service --
 * see `admin-media.service.ts` "deleteMediaById" for the full
 * ordering and failure-mode reasoning. From the caller's
 * perspective, the outcome is one of three states:
 *
 *   1. SUCCESS: the asset is gone (from Cloudinary, and from the
 *      live-row view in the DB). The returned `deletedAt` is when
 *      we recorded the soft-delete.
 *
 *   2. ALREADY-GONE: the id resolves to a soft-deleted row already,
 *      OR does not exist at all. Fails with `MEDIA_NOT_FOUND`
 *      (404). From the operator's perspective their intent
 *      succeeded -- the asset is not on the platform -- so the UI
 *      treats this as a benign refresh rather than an error.
 *
 *   3. CLOUDINARY-FAILED: the row is STILL LIVE; the bytes may or
 *      may not still exist on Cloudinary. Fails with a
 *      `CLOUDINARY_*` code (502). The UI shows a retry affordance.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED                      -- no valid admin session
 *   - 403 AUTH_FORBIDDEN                     -- signed in, not admin
 *   - 404 MEDIA_NOT_FOUND                    -- malformed id, no match,
 *                                                or already deleted
 *   - 422 VALIDATION_ERROR                   -- malformed id shape
 *   - 502 CLOUDINARY_UNREACHABLE             -- network failure
 *   - 502 CLOUDINARY_DESTROY_FAILED          -- Cloudinary non-2xx
 *   - 502 CLOUDINARY_DESTROY_INVALID_RESPONSE -- non-JSON 200
 *   - 502 CLOUDINARY_DESTROY_REJECTED        -- unexpected result token
 *
 * On success, purges the RSC tree so the admin list (and any other
 * cached read of the collection) picks up the change on next
 * navigation. See "WHY revalidatePath('/', 'layout')" in the file
 * header.
 *
 * @param id - the MediaAsset's Mongo ObjectId as a string. NOT the
 *             Cloudinary publicId -- the API route is
 *             `/admin/media/:id`, and `id` is our primary key.
 */
export async function deleteAdminMedia(
  id: string,
): Promise<DeleteAdminMediaResult> {
  try {
    const result = await authedApiFetch<AdminMediaDeleteResult>(
      `/admin/media/${id}`,
      { method: 'DELETE' },
    );

    revalidatePath('/', 'layout');

    return { success: true, result };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}