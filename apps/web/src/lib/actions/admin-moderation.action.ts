'use server';

/**
 * @businessplus/web -- admin moderation Server Actions
 *
 * Server Actions for the admin console's Moderation section write
 * path. ONE action today:
 *
 *   reviewModeration(id, input)   POST /admin/moderation/:id/review
 *
 * ---------------------------------------------------------------------
 * WHY THIS LIVES IN A SEPARATE FILE FROM admin-moderation.ts
 * ---------------------------------------------------------------------
 *
 *   Same split as the sibling slices (`admin-cities.ts` reads vs
 *   `admin-cities.action.ts` writes; `admin-countries.ts` reads vs
 *   `admin-countries.action.ts` writes; `admin-users.ts` reads vs
 *   `admin-users.action.ts` writes; `admin-providers.ts` reads vs
 *   `admin-providers.action.ts` writes; `admin-pricing.ts` reads vs
 *   `admin-pricing.action.ts` writes; `admin-media.ts` reads vs
 *   `admin-media.action.ts` writes). Reads: `lib/admin-moderation.ts`.
 *   Writes: this file.
 *
 * ---------------------------------------------------------------------
 * ONLY ONE ACTION -- WHY THE FILE IS NOT SMALLER
 * ---------------------------------------------------------------------
 *
 *   The Moderation slice has exactly ONE mutating endpoint:
 *   `POST /admin/moderation/:id/review`. That is the entire write
 *   surface.
 *
 *   There is NO "re-review" (the model stores no "reviewed by whom"
 *   field; permitting a second decision would leave the audit trail
 *   unable to answer "which admin decided this?"). There is NO
 *   "delete" (moderation_logs is an audit trail; deleting rows from
 *   it defeats the entire purpose of writing it). There is NO
 *   "restore_original" EXECUTOR (the decision is persisted on the
 *   log, but the cross-module rewrite of the owning entity's content
 *   is a separate slice -- see `ModerationLog.model.ts` "WHY REVIEW
 *   DECISION AND NOTE ARE PERSISTED").
 *
 *   The file still exists as its OWN module (rather than being
 *   folded into `admin-moderation.ts`) because the read/write split
 *   is a convention that every admin slice follows. A future
 *   entity-rewrite action would land here without a restructuring.
 *
 * ---------------------------------------------------------------------
 * WHY THE ACTION RETURNS `AdminModerationView`, NOT A SMALL RESULT
 * ---------------------------------------------------------------------
 *
 *   The API's review endpoint responds with the FULL post-review
 *   `AdminModerationView` -- the log as it looks AFTER the write
 *   (updated `reviewedAt`, `reviewDecision`, `reviewNote`,
 *   `updatedAt`), including the fields the detail view renders
 *   (`original`, `sanitized`, `findings`).
 *
 *   This DIVERGES from `deleteAdminMedia`'s small `{ id, deletedAt }`
 *   result, for a reason worth stating: the DELETE operation's
 *   payload would invite the UI to render a preview of a
 *   just-deleted asset -- the opposite of what an operator should
 *   see. The REVIEW operation's payload is the asset -- the
 *   operator is looking at the reviewed log, and the natural
 *   post-review state IS the full view.
 *
 *   Returning the full view also means the detail page can update
 *   its UI without a follow-up GET: the response carries every
 *   field the render needs. Without it, the page would need to
 *   either refetch (extra round-trip) or rely entirely on the RSC
 *   refresh (which the `revalidatePath` call triggers anyway, but
 *   which loses the "did the write succeed?" signal the client
 *   component needs for its error toast / success toast decision).
 *
 *   The client component (`ReviewModerationForm`) uses BOTH:
 *   the returned `result` to show an inline confirmation, AND
 *   the `revalidatePath`-driven RSC refresh to sync the server
 *   state. The returned view is the confirmation; the RSC refresh
 *   is the state.
 *
 * ---------------------------------------------------------------------
 * WHY revalidatePath('/', 'layout') ON SUCCESS
 * ---------------------------------------------------------------------
 *
 *   Every mutating Server Action in this codebase calls
 *   `revalidatePath('/', 'layout')` on success. This invalidates
 *   the whole RSC tree, including cross-cutting pages. See
 *   `admin-media.action.ts` "WHY revalidatePath('/', 'layout')" for
 *   the full rationale.
 *
 *   MODERATION'S INVALIDATION TARGET is the QUEUE itself. A
 *   successful review flips the log from `reviewedByAdmin: false`
 *   to `true`, which removes it from the 'pending' view. The next
 *   RSC render of `/admin/moderation` (or of a filtered view) sees
 *   the log gone from the pending list and present in the reviewed
 *   list. The queue's list page renders the fresh server data.
 *
 *   WHY NO `revalidateTag('geo', ...)`:
 *
 *     Same as media -- the geo cache tag covers the PUBLIC geo
 *     picker. Moderation has NOTHING to do with geo. Contrast with
 *     `admin-cities.action.ts` / `admin-countries.action.ts`, which
 *     DO touch geo and therefore DO call
 *     `revalidateTag('geo', 'default')`. The distinction is
 *     deliberate: moderation is not geo.
 *
 * ---------------------------------------------------------------------
 * WHY NO `revalidateTag('moderation', ...)` EITHER
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as `admin-media.action.ts`. There is no
 *   `moderation` cache tag today. The admin list read
 *   (`fetchAdminModerationOverview`) runs with `cache: 'no-store'`
 *   -- it never caches. The detail read
 *   (`fetchAdminModerationLog`) is likewise uncached. So there is
 *   no tag to invalidate.
 *
 *   If a future slice adds a cached moderation read, this file
 *   gains the tag call. Not built today because no such read
 *   exists.
 *
 * ---------------------------------------------------------------------
 * THE FAILURE SHAPE (SERVER ACTION LAYER)
 * ---------------------------------------------------------------------
 *
 *   Every action returns a discriminated union:
 *
 *     { success: true, result: AdminModerationView }
 *     { success: false, error: string, code: string | null }
 *
 *   The failure field is 'error', NOT 'message'. The API envelope
 *   (one layer below) uses 'message'; the Server Action layer
 *   translates it into 'error' before returning to the caller. Same
 *   convention as `admin-media.action.ts` and every sibling action
 *   file.
 *
 *   'code' carries `ApiError.code` verbatim -- e.g.
 *   `MODERATION_LOG_NOT_FOUND`, `MODERATION_ALREADY_REVIEWED`,
 *   `VALIDATION_ERROR`. Callers branch on 'code' when they need
 *   behavior, never on the human-readable 'error' string.
 *
 *   Network failures, timeouts, and 5xx responses that do not
 *   produce an `ApiError` are RE-THROWN. The caller's try/catch --
 *   or, more commonly, Next.js's error boundary -- handles them.
 *
 * ---------------------------------------------------------------------
 * WHY THE TWO DOMAIN CODES MATTER AT THE CALL SITE
 * ---------------------------------------------------------------------
 *
 *   The review action can fail in TWO DOMAIN ways, and they map to
 *   different UI responses:
 *
 *     1. MODERATION_LOG_NOT_FOUND (404):
 *        The log was deleted between the operator's page load and
 *        their review submission. There is nothing to review. The
 *        UI should silently redirect back to the queue -- the log
 *        the operator was looking at no longer exists.
 *
 *     2. MODERATION_ALREADY_REVIEWED (409):
 *        Another admin reviewed the same log first. The log still
 *        exists, but its decision is not the operator's. The UI
 *        should surface an informative message ("This log was
 *        reviewed by another admin before your submission") and
 *        refresh -- the operator's intent did NOT succeed, and
 *        letting them walk away believing it did would be a lie.
 *
 *   See `admin-moderation.service.ts` "THE ONE-SHOT REVIEW
 *   CONTRACT" for the full reasoning on why the 409 is not treated
 *   as silent success (unlike media's concurrent-delete path).
 *
 *   The action does NOT itself decide the UI response -- it reports
 *   the outcome faithfully. The client component
 *   (`ReviewModerationForm`) branches on `code`.
 *
 * ---------------------------------------------------------------------
 * WHY THE REQUEST PAYLOAD IS `body: input`, NOT `JSON.stringify(input)`
 * ---------------------------------------------------------------------
 *
 *   `authedApiFetch`'s option type is `Omit<ApiFetchOptions, 'token'>`
 *   -- a deliberately narrow interface (see `lib/api.ts`
 *   "Deliberately narrow"). Its `body` field is typed `unknown`, and
 *   the wrapper itself performs the serialization:
 *
 *     - `body` is stringified via `JSON.stringify` internally
 *     - `Content-Type: application/json` is set automatically when a
 *       body is present
 *     - `method` defaults to `'POST'` when a body is present
 *
 *   Passing a pre-stringified body here would double-encode -- the
 *   wrapper would `JSON.stringify` the string, producing a quoted
 *   JSON string as the payload. Passing the object directly is the
 *   correct shape.
 *
 *   There is no `headers` field on `ApiFetchOptions` -- the wrapper
 *   owns header construction. Attempting to set `Content-Type` here
 *   would be rejected by the typechecker (the field does not exist).
 *   This file relies on the wrapper's automatic content-type
 *   injection; the reason it works is documented in `lib/api.ts`.
 *
 *   `method: 'POST'` IS written explicitly even though the wrapper
 *   would infer it from the presence of `body`. The explicitness
 *   documents "this is a write"; a future refactor that drops `body`
 *   from the call (unlikely) would not silently downgrade the method
 *   to GET.
 *
 * ---------------------------------------------------------------------
 * INPUT VALIDATION -- WHY THE ACTION DOES NOT RE-VALIDATE
 * ---------------------------------------------------------------------
 *
 *   The `input` shape (`ReviewModerationLogInput` from
 *   `@businessplus/shared-types`) is a discriminated pass-through:
 *   the API's route-layer Zod schema
 *   (`reviewModerationBodySchema`) is the SINGLE point of
 *   validation for `decision` (closed enum) and `note`
 *   (`.trim().min(1).max(2000)`). Re-validating in the action would
 *   duplicate that schema and inevitably drift.
 *
 *   The action's job is TRANSPORT: unwrap the input, POST it, unwrap
 *   the response, return the envelope. If the API rejects the body
 *   with a 422 (`VALIDATION_ERROR`), the action surfaces that as
 *   `{ success: false, code: 'VALIDATION_ERROR' }` -- the same
 *   boundary a direct API caller would see.
 *
 *   A client that calls this action with a malformed `decision`
 *   (bypassing the UI's form) gets the API's 422 back. That is the
 *   correct behavior: one validator, one place.
 *
 * ---------------------------------------------------------------------
 * 'USE SERVER' FILE CONSTRAINT -- ASYNC FUNCTIONS ONLY
 * ---------------------------------------------------------------------
 *
 *   Next.js enforces that a file marked 'use server' may ONLY
 *   export async functions. The result type declared here is
 *   module-private. `AdminModerationView` and
 *   `ReviewModerationLogInput` come from
 *   `@businessplus/shared-types` and are imported with
 *   `import type` -- they erase at compile time and do not violate
 *   the constraint.
 */

import { revalidatePath } from 'next/cache';

import type {
  AdminModerationView,
  ReviewModerationLogInput,
} from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from '../api';

// -----------------------------------------------------------------------------
// Result types (module-private)
// -----------------------------------------------------------------------------

/**
 * Result of reviewModeration. Success returns the full post-review
 * `AdminModerationView` so the caller can render the reviewed state
 * without a follow-up GET. See the file header "WHY THE ACTION
 * RETURNS `AdminModerationView`".
 *
 * The failure branch carries the code so the caller can distinguish
 * a 404 (the log vanished -- redirect to the queue) from a 409 (the
 * log was reviewed by someone else -- show an informative message).
 * See "WHY THE TWO DOMAIN CODES MATTER AT THE CALL SITE".
 */
type ReviewModerationActionResult =
  | { readonly success: true; readonly result: AdminModerationView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

// -----------------------------------------------------------------------------
// reviewModeration
// -----------------------------------------------------------------------------

/**
 * Record an admin's review decision on a pending moderation log.
 *
 * The API enforces a ONE-SHOT contract: a log can be reviewed exactly
 * once. A second review -- whether from a stale page load or a
 * concurrent session -- rejects with 409. See
 * `admin-moderation.service.ts` "THE ONE-SHOT REVIEW CONTRACT" for
 * why the 409 is not treated as silent success.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED                 -- no valid admin session
 *   - 403 AUTH_FORBIDDEN                -- signed in, not admin
 *   - 404 MODERATION_LOG_NOT_FOUND      -- malformed id or no match
 *   - 409 MODERATION_ALREADY_REVIEWED   -- reviewed by someone else
 *   - 422 VALIDATION_ERROR              -- malformed id or bad body
 *
 * On success, purges the RSC tree so the queue (and any filtered
 * view of it) picks up the change on next navigation. See "WHY
 * revalidatePath('/', 'layout')" in the file header.
 *
 * @param id    - the ModerationLog's Mongo ObjectId as a string.
 * @param input - the review payload. See the file header "INPUT
 *                VALIDATION -- WHY THE ACTION DOES NOT RE-VALIDATE".
 *                The API's route-layer Zod schema is the single
 *                point of validation.
 */
export async function reviewModeration(
  id: string,
  input: ReviewModerationLogInput,
): Promise<ReviewModerationActionResult> {
  try {
    // See the file header "WHY THE REQUEST PAYLOAD IS `body: input`,
    // NOT `JSON.stringify(input)`" -- the wrapper stringifies and
    // sets Content-Type itself. No `headers` field is accepted by
    // the option type; do not add one.
    const result = await authedApiFetch<AdminModerationView>(
      `/admin/moderation/${id}/review`,
      {
        method: 'POST',
        body: input,
      },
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