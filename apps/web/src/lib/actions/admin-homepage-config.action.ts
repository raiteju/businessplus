'use server';

/**
 * @businessplus/web -- admin homepage-config Server Action
 *
 * The single write action for the homepage-config singleton:
 *
 *   updateHomepageConfig(input)  PATCH  /admin/homepage-config
 *
 * ---------------------------------------------------------------------
 * WHY ONE ACTION, NOT THREE
 * ---------------------------------------------------------------------
 *
 *   Every other admin slice in this codebase exposes three writes
 *   (create, update, delete). This slice exposes ONE because the
 *   resource is a singleton with a fixed lifecycle:
 *
 *     - NO CREATE. The singleton is created by
 *       `seed-homepage-config.ts` at deploy time. A create endpoint
 *       would let an operator spawn a second document in the
 *       collection — a state the repository's `findById('singleton')`
 *       could not resolve. The seed is the creator; there is no
 *       runtime path that inserts.
 *
 *     - NO DELETE. A homepage config that can be deleted is a
 *       homepage that can break. Deleting the singleton would leave
 *       the public homepage unable to render until the seed was
 *       re-run — an outage in exchange for nothing. The route file's
 *       header documents this in detail; this file matches.
 *
 *   What remains is the PATCH — the operator's tool for changing
 *   copy. One action, one endpoint, one revalidation.
 *
 * ---------------------------------------------------------------------
 * REVALIDATION -- `revalidatePath` ONLY, NO `revalidateTag`
 * ---------------------------------------------------------------------
 *
 *   The revalidation shape for this slice is UNLIKE the banners
 *   slice:
 *
 *     - THE BANNERS slice tags its public read under
 *       `CATALOG_TAGS.banners(slot)`, so a write must call
 *       `revalidateTag(CATALOG_TAGS.banners(slot), 'default')` to
 *       purge the tag-scoped fetch cache in addition to the RSC
 *       tree.
 *
 *     - THE HOMEPAGE CONFIG is read through `authedApiFetch`, which
 *       defaults to `cache: 'no-store'`. There is NO fetch cache
 *       holding a stale config. The homepage layout is
 *       `force-dynamic`, so the public homepage re-renders on every
 *       request and reads the fresh document each time.
 *
 *   CONSEQUENCE: `revalidatePath('/', 'layout')` is the ONLY
 *   invalidation this slice needs. It purges the RSC render tree
 *   for the ADMIN page (so the form remounts with fresh server
 *   state after save), and it is cheap relative to the correctness
 *   it buys.
 *
 *   IF A FUTURE SLICE ADDS A TAG-TAGGED CACHE for this document
 *   (e.g. a public read endpoint that caches the config under
 *   `'homepage-config'`), that slice adds the matching
 *   `revalidateTag(...)` call HERE. The pattern is on record —
 *   the invalidation list grows with the cache list, never
 *   independently.
 *
 * ---------------------------------------------------------------------
 * THE FAILURE SHAPE (SERVER ACTION LAYER)
 * ---------------------------------------------------------------------
 *
 *   The action returns a discriminated union:
 *
 *     { success: true, config: HomepageConfig }
 *     { success: false, error: string, code: string | null }
 *
 *   The failure field is 'error', NOT 'message'. The API envelope
 *   (one layer below) uses 'message'; the Server Action layer
 *   translates it into 'error' before returning to the caller.
 *
 *   'code' carries `ApiError.code` verbatim. Codes this action can
 *   receive from the API:
 *
 *     - UNAUTHENTICATED / AUTH_REQUIRED   (401) -- no admin session
 *     - AUTH_FORBIDDEN                    (403) -- signed in, not
 *                                                   an admin
 *     - VALIDATION_FAILED                 (422) -- malformed body;
 *                                                   a text field
 *                                                   exceeded its
 *                                                   length cap, the
 *                                                   step count was
 *                                                   not exactly 3,
 *                                                   etc.
 *     - HOMEPAGE_CONFIG_NOT_FOUND         (500) -- the singleton
 *                                                   is missing;
 *                                                   the seed did not
 *                                                   run. The message
 *                                                   names the fix.
 *
 *   Callers branch on 'code' when they need behavior, never on the
 *   human-readable 'error' string.
 *
 *   Network failures, timeouts, and 5xx responses that do not
 *   produce an `ApiError` are RE-THROWN. The caller's try/catch —
 *   or, more commonly, Next.js's error boundary — handles them.
 *   Masking them behind a generic "try again" string here would
 *   hide infrastructure failures and make bugs invisible in the
 *   console.
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE IS A SINGLE ACTION (NOT A `useFormState` REDUCER)
 * ---------------------------------------------------------------------
 *
 *   The `updateHomepageConfig` signature matches every sibling admin
 *   action: a plain async function taking a typed input and returning
 *   a discriminated result. The caller (`HomepageConfigForm.tsx`)
 *   owns the pending state and the error banner.
 *
 *   The `useFormState` React hook would flatten the return into the
 *   form's own state — a valid pattern but one this codebase has
 *   deliberately NOT adopted for admin writes. Every admin form uses
 *   the same manual `useState` + `await action()` shape; keeping this
 *   slice on that pattern means a reader can diff it against
 *   `CountryForm.tsx` / `BannerForm.tsx` / `PlatformConfigForm.tsx`
 *   without a "wait, this one uses a hook" pause.
 *
 * ---------------------------------------------------------------------
 * 'USE SERVER' FILE CONSTRAINT -- ASYNC FUNCTIONS ONLY
 * ---------------------------------------------------------------------
 *
 *   Next.js enforces that a file marked 'use server' may ONLY export
 *   async functions. The result type declared below is module-private.
 *   `HomepageConfig` and `UpdateHomepageConfigInput` come from
 *   `@businessplus/shared-types` and are imported with `import type`
 *   — they erase at compile time and do not violate the constraint.
 */

import { revalidatePath } from 'next/cache';

import type {
  HomepageConfig,
  UpdateHomepageConfigInput,
} from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from '../api';

// -----------------------------------------------------------------------------
// Result type (module-private)
// -----------------------------------------------------------------------------

/**
 * Result of the single action this file exposes.
 *
 * The success-half carries the FULL updated `HomepageConfig` so the
 * caller can reconcile local state against the server's response
 * without a follow-up GET — same discipline as every other admin
 * write action's success shape.
 *
 * The failure-half matches every sibling Server Action in this
 * codebase: `{ success: false; error: string; code: string | null }`.
 */
type UpdateHomepageConfigResult =
  | { readonly success: true; readonly config: HomepageConfig }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

// -----------------------------------------------------------------------------
// updateHomepageConfig
// -----------------------------------------------------------------------------

/**
 * Update the homepage-config singleton.
 *
 * Every field on `input` is optional — a PATCH may touch any subset.
 * An empty object `{}` is a legal no-op: the service's empty-patch
 * filter short-circuits the write and returns the unchanged row,
 * avoiding a pointless `updatedAt` bump. Same posture as the
 * platform-config slice's PATCH.
 *
 * THE FORM ALWAYS SENDS THE FULL FIELD SET. `HomepageConfigForm.tsx`
 * owns the current value of every field (it seeds from the server
 * read), so it sends every field on every submit — matching the
 * discipline of `CountryForm.tsx` and `BannerForm.tsx`. The
 * empty-patch filter on the service therefore never fires from this
 * action's call path. It exists for direct API callers (scripts,
 * integrations) that genuinely want to PATCH one field at a time.
 *
 * On success, revalidates the root layout so the admin form's parent
 * Server Component re-renders with fresh state. See "REVALIDATION --
 * `revalidatePath` ONLY, NO `revalidateTag`" in the file header for
 * why no tag invalidation is needed.
 *
 * Failure modes (see "THE FAILURE SHAPE" in the file header for the
 * full code list):
 *   - 401 AUTH_REQUIRED              -- no valid admin session
 *   - 403 AUTH_FORBIDDEN             -- signed in but not an admin
 *   - 422 VALIDATION_FAILED          -- malformed body (length
 *                                       bound, step count)
 *   - 500 HOMEPAGE_CONFIG_NOT_FOUND  -- seed did not run
 *
 * @param input - the patch, as the form built it. Every field is
 *                optional; the form sends them all.
 */
export async function updateHomepageConfig(
  input: UpdateHomepageConfigInput,
): Promise<UpdateHomepageConfigResult> {
  try {
    const config = await authedApiFetch<HomepageConfig>(
      '/admin/homepage-config',
      {
        method: 'PATCH',
        body: input,
      },
    );

    // Purge the RSC tree under the root layout so the admin form's
    // parent Server Component re-renders with the fresh state on the
    // next navigation. The public homepage is `force-dynamic` and
    // reads the config fresh per request — this call does not affect
    // its correctness, but it does keep the ADMIN page's cached tree
    // in sync. See "REVALIDATION" in the file header.
    revalidatePath('/', 'layout');

    return { success: true, config };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}