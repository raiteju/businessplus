'use server';

/**
 * @businessplus/web - notification Server Actions
 *
 * Server Actions that mediate the Web app's notification mutations:
 * marking one or many notifications as read.
 *
 * ---------------------------------------------------------------------
 * WHY A SINGLE ACTION, NOT TWO
 * ---------------------------------------------------------------------
 *
 *   The API endpoint `POST /notifications/mark-read` accepts an
 *   optional `ids` array. Omitting it means "mark all unread as
 *   read". One action that mirrors this contract is simpler than two
 *   near-identical wrappers:
 *
 *     markNotificationsRead(['abc'])   -> mark one
 *     markNotificationsRead([])        -> mark all (empty is the
 *                                         same as omitted)
 *     markNotificationsRead()          -> mark all
 *
 *   The header's dropdown calls it one way for a single click and
 *   another way for "mark all read". Same code path either way.
 *
 * ---------------------------------------------------------------------
 * RESULT CARRIES THE POST-STATE
 * ---------------------------------------------------------------------
 *
 *   The success variant returns `modified` and `unreadRemaining` --
 *   the counts the API reports after the write. Callers can update
 *   the bell badge optimistically from this value while the RSC
 *   payload re-fetches in the background.
 *
 * ---------------------------------------------------------------------
 * REVALIDATION CONTRACT (handoff section 18)
 * ---------------------------------------------------------------------
 *
 *   Every Server Action that mutates state calls
 *   `revalidatePath('/', 'layout')` on success. The CALLER is
 *   responsible for the follow-up `router.refresh()` -- the action
 *   invalidates the cache; the client pulls the fresh payload.
 *
 *   Both are needed. `revalidatePath` alone leaves the current
 *   render stale; `router.refresh()` alone serves the cached RSC
 *   payload and the badge stays wrong.
 *
 * ---------------------------------------------------------------------
 * 'USE SERVER' FILE CONSTRAINT - ASYNC FUNCTIONS ONLY
 * ---------------------------------------------------------------------
 *
 *   Next.js enforces that a file marked `'use server'` can ONLY
 *   export async functions. The result type is module-private.
 */

import { revalidatePath } from 'next/cache';

import { ApiError, authedApiFetch } from '../api';

// -----------------------------------------------------------------------------
// Result type
// -----------------------------------------------------------------------------

/**
 * Discriminated union returned by `markNotificationsRead`.
 *
 * Not exported -- see the file-header 'use server' constraint.
 */
type MarkReadActionResult =
  | {
      readonly success: true;
      readonly modified: number;
      readonly unreadRemaining: number;
    }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

/**
 * The API's response shape for `POST /notifications/mark-read`.
 * Declared locally because it is an internal contract between this
 * action and the API, not part of the wire-types surface.
 */
interface MarkReadApiResult {
  readonly modified: number;
  readonly unreadRemaining: number;
}

// -----------------------------------------------------------------------------
// markNotificationsRead
// -----------------------------------------------------------------------------

/**
 * Mark the caller's notifications as read.
 *
 * `ids` is optional. When omitted or empty, every unread notification
 * for the caller is marked read -- the API treats the two cases
 * identically (see `MarkNotificationsReadInput` in shared-types).
 *
 * Returns the count of rows actually modified and the caller's
 * post-operation unread count. A second call with the same input
 * modifies zero rows and reports the current unread count -- the
 * operation is idempotent.
 *
 * On success, invalidates the root layout so Server Components
 * re-render with the new badge count. The caller must additionally
 * call `router.refresh()` to pull the fresh payload.
 */
export async function markNotificationsRead(
  ids?: readonly string[],
): Promise<MarkReadActionResult> {
  try {
    const body = ids !== undefined ? { ids: [...ids] } : {};
    const result = await authedApiFetch<MarkReadApiResult>(
      '/notifications/mark-read',
      {
        method: 'POST',
        body,
      },
    );

    // Invalidate the root layout on success so every Server
    // Component that reads notification state (the provider layout
    // reading the unread count, in particular) re-renders on the
    // caller's next `router.refresh()`.
    revalidatePath('/', 'layout');

    return {
      success: true,
      modified: result.modified,
      unreadRemaining: result.unreadRemaining,
    };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}