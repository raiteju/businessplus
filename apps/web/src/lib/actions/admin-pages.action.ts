'use server';

/**
 * @businessplus/web -- admin pages Server Actions
 *
 * Server Actions for the admin CMS console's write path. Six actions,
 * mapping 1:1 to the six mutating endpoints on /admin/pages:
 *
 *   createPage(input)         POST   /admin/pages
 *   updatePage(id, input)     PATCH  /admin/pages/:id
 *   publishPage(id)           POST   /admin/pages/:id/publish
 *   unpublishPage(id)         POST   /admin/pages/:id/unpublish
 *   renamePageSlug(id, slug)  POST   /admin/pages/:id/rename
 *   deletePage(id)            DELETE /admin/pages/:id
 *
 * ---------------------------------------------------------------------
 * WHY THESE LIVE IN A SEPARATE FILE FROM admin-pages.ts
 * ---------------------------------------------------------------------
 *
 *   lib/admin-pages.ts holds the READ fetchers -- functions that any
 *   Server Component can call directly during render.
 *
 *   This file holds the WRITE actions -- functions that MUST be
 *   invoked from a Client Component (a form submission), carry the
 *   'use server' directive, and are allowed to call revalidatePath.
 *
 *   The split mirrors the codebase's existing discipline:
 *   lib/pages.ts (public reads) is separate from any future
 *   public-write file, and lib/auth.ts (reads) is separate from
 *   lib/actions/auth.action.ts (writes).
 *
 *   Do NOT merge these two files. A Server Component that imports a
 *   'use server' file for a read fetcher drags a Client/Server
 *   boundary into a context that does not need one.
 *
 * ---------------------------------------------------------------------
 * WHY publish / unpublish / rename ARE SEPARATE ACTIONS
 * ---------------------------------------------------------------------
 *
 *   UpdatePageInput (see @businessplus/shared-types/page.ts)
 *   DELIBERATELY omits slug and status. The rationale is on that
 *   type -- a generic PATCH must never accidentally rename a URL or
 *   flip a page live as a side effect of fixing a typo.
 *
 *   This file honors that discipline at the Web layer. There is no
 *   updatePage({ status: 'published' }) path. Publishing is
 *   publishPage(id). Renaming is renamePageSlug(id, slug). The
 *   function name is the intent.
 *
 * ---------------------------------------------------------------------
 * THE FAILURE SHAPE (SERVER ACTION LAYER)
 * ---------------------------------------------------------------------
 *
 *   Every action returns a discriminated union:
 *
 *     { success: true, ...payload }
 *     { success: false, error: string, code: string | null }
 *
 *   The failure field is 'error', NOT 'message'. This is the Server
 *   Action convention -- see auth.action.ts and review.action.ts.
 *   The API envelope (one layer below these actions) uses 'message';
 *   the Server Action layer translates it into 'error' before
 *   returning to the caller.
 *
 *   'code' carries ApiError.code verbatim -- e.g. PAGE_SLUG_CONFLICT,
 *   PAGE_NOT_FOUND, VALIDATION_ERROR, AUTH_REQUIRED. Callers branch
 *   on 'code' when they need behavior (e.g. "scroll to the slug
 *   field on a conflict"), never on the human-readable 'error'
 *   string.
 *
 *   Network failures, timeouts, and 5xx responses that do not produce
 *   an ApiError are RE-THROWN. The caller's try/catch -- or, more
 *   commonly, Next.js's error boundary -- handles them. This matches
 *   auth.action.ts.
 *
 * ---------------------------------------------------------------------
 * WHY EVERY ACTION REVALIDATES THE WHOLE LAYOUT
 * ---------------------------------------------------------------------
 *
 *   revalidatePath('/', 'layout') marks every cached RSC payload
 *   under the root layout as stale. It is broad, and deliberately so:
 *
 *     - Publishing a page flips the public read from 404 to 200. The
 *       public route uses a 60-second revalidate (see lib/pages.ts);
 *       without invalidation, a visitor could hit the URL within 60
 *       seconds of publish and still see the old 404.
 *
 *     - Every admin list and detail read uses no-store, so they are
 *       NOT cached -- but other parts of the tree (the footer that
 *       fetches page titles, any future nav that surfaces "recently
 *       published") may cache, and those need the signal.
 *
 *     - The codebase rule (handoff v27 Section 18) is unambiguous:
 *       "Server Actions must call revalidatePath('/', 'layout') on
 *       success." Following it uniformly is cheaper than reasoning
 *       per-action about which subtree actually cached the affected
 *       data.
 *
 *   The caller is STILL responsible for router.refresh() after a
 *   successful action. revalidatePath marks the cache stale;
 *   router.refresh triggers the fetch. This is the two-half contract
 *   documented in review.action.ts.
 *
 *   On FAILURE the action does NOT revalidate. Nothing was mutated;
 *   nothing needs to be marked stale.
 *
 * ---------------------------------------------------------------------
 * 'USE SERVER' FILE CONSTRAINT - ASYNC FUNCTIONS ONLY
 * ---------------------------------------------------------------------
 *
 *   Next.js enforces that a file marked 'use server' may ONLY export
 *   async functions. Every result type declared here is module-
 *   private. The CreatePageInput and UpdatePageInput types come from
 *   @businessplus/shared-types and are imported with 'import type' --
 *   they erase at compile time and do not violate the constraint.
 */

import { revalidatePath } from 'next/cache';

import type {
  CreatePageInput,
  PageView,
  UpdatePageInput,
} from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from '../api';

// -----------------------------------------------------------------------------
// Result types (module-private)
// -----------------------------------------------------------------------------

/**
 * Result of createPage. On success, carries the freshly created
 * PageView (with its server-assigned id) so the caller can navigate
 * straight to /admin/pages/[id] without a follow-up fetch. The page
 * is created with status: 'draft' by the server; PageView.status
 * reflects that.
 */
type CreatePageResult =
  | { readonly success: true; readonly page: PageView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

/**
 * Result of updatePage. On success, carries the post-write PageView
 * so the edit form can rebase its initial state without a
 * router.refresh() round-trip.
 */
type UpdatePageResult =
  | { readonly success: true; readonly page: PageView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

/**
 * Result of publishPage. On success, carries the post-transition
 * PageView (with status: 'published' and a non-null publishedAt).
 */
type PublishPageResult =
  | { readonly success: true; readonly page: PageView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

/**
 * Result of unpublishPage. On success, carries the post-transition
 * PageView (with status: 'draft'). Note: publishedAt is PRESERVED by
 * the server across an unpublish -- it records the original publish
 * event, not the current status. See PageView.publishedAt in
 * shared-types.
 */
type UnpublishPageResult =
  | { readonly success: true; readonly page: PageView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

/**
 * Result of renamePageSlug. On success, carries the updated PageView
 * reflecting the new slug. A rename does NOT flip status and does
 * NOT touch publishedAt.
 *
 * A collision with an existing slug returns code
 * 'PAGE_SLUG_CONFLICT' (the service translates Mongo's E11000 to
 * this code; see page.service.ts).
 */
type RenamePageSlugResult =
  | { readonly success: true; readonly page: PageView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

/**
 * Result of deletePage. The success branch carries no payload -- the
 * resource is gone, and there is nothing useful to return. The
 * caller should navigate away from the deleted page's edit view
 * (typically redirect('/admin/pages')) on success.
 *
 * Deletion is HARD. The page's _id does not survive. If the slug was
 * previously published, the public URL will 404 on the next read --
 * unless a future archived-status workflow preserves it, which is
 * not modelled in v27.
 */
type DeletePageResult =
  | { readonly success: true }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

// -----------------------------------------------------------------------------
// createPage
// -----------------------------------------------------------------------------

/**
 * Create a new Page as a draft.
 *
 * The server assigns _id, createdAt, updatedAt, forces
 * status: 'draft', and leaves publishedAt: null. Publishing is a
 * separate explicit action (publishPage).
 *
 * Failure modes the caller may branch on:
 *   - 401 AUTH_REQUIRED            -- no valid admin session
 *   - 403 AUTH_FORBIDDEN           -- signed in but not an admin
 *   - 409 PAGE_SLUG_CONFLICT       -- slug already in use
 *   - 422 VALIDATION_ERROR         -- malformed slug, empty title,
 *                                     empty bodyMarkdown, non-URL
 *                                     ogImageUrl
 *
 * The caller typically navigates to /admin/pages/[id] on success so
 * the admin can continue editing with the fresh id.
 */
export async function createPage(
  input: CreatePageInput,
): Promise<CreatePageResult> {
  try {
    const page = await authedApiFetch<PageView>('/admin/pages', {
      method: 'POST',
      body: input,
    });

    revalidatePath('/', 'layout');

    return { success: true, page };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// updatePage
// -----------------------------------------------------------------------------

/**
 * Patch the content fields of an existing Page.
 *
 * input is UpdatePageInput -- every field is optional; the server
 * applies only the fields present in the request body.
 * subtitle: null clears the subtitle; omitting subtitle leaves it
 * unchanged. See the type's JSDoc for the full PATCH semantics.
 *
 * Slug and status are NOT reachable from this action. See "WHY
 * publish / unpublish / rename ARE SEPARATE ACTIONS" in the file
 * header.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED
 *   - 403 AUTH_FORBIDDEN
 *   - 404 PAGE_NOT_FOUND
 *   - 422 VALIDATION_ERROR
 */
export async function updatePage(
  id: string,
  input: UpdatePageInput,
): Promise<UpdatePageResult> {
  try {
    const page = await authedApiFetch<PageView>(`/admin/pages/${id}`, {
      method: 'PATCH',
      body: input,
    });

    revalidatePath('/', 'layout');

    return { success: true, page };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// publishPage
// -----------------------------------------------------------------------------

/**
 * Transition a Page from draft to published.
 *
 * Side effects on the server:
 *   - status flips to 'published'.
 *   - publishedAt is set to the current time IF AND ONLY IF it is
 *     currently null. Re-publishing an already-published page (or a
 *     page that was previously published and then unpublished) is a
 *     no-op on publishedAt -- the original publish date is
 *     preserved.
 *   - updatedAt bumps.
 *
 * After this action succeeds, the page is reachable at its public
 * URL on the next read. The revalidatePath('/', 'layout') call
 * invalidates any cached public render so the flip is visible
 * immediately rather than after the public fetcher's 60-second
 * revalidate window.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED
 *   - 403 AUTH_FORBIDDEN
 *   - 404 PAGE_NOT_FOUND
 */
export async function publishPage(
  id: string,
): Promise<PublishPageResult> {
  try {
    const page = await authedApiFetch<PageView>(
      `/admin/pages/${id}/publish`,
      { method: 'POST' },
    );

    revalidatePath('/', 'layout');

    return { success: true, page };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// unpublishPage
// -----------------------------------------------------------------------------

/**
 * Transition a Page from published back to draft.
 *
 * Side effects on the server:
 *   - status flips to 'draft'.
 *   - publishedAt is PRESERVED. See PageView.publishedAt in
 *     shared-types for why this is distinct from updatedAt.
 *   - updatedAt bumps.
 *
 * After this action succeeds, the page's public URL returns 404 on
 * the next read. The revalidate call makes that visible immediately.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED
 *   - 403 AUTH_FORBIDDEN
 *   - 404 PAGE_NOT_FOUND
 */
export async function unpublishPage(
  id: string,
): Promise<UnpublishPageResult> {
  try {
    const page = await authedApiFetch<PageView>(
      `/admin/pages/${id}/unpublish`,
      { method: 'POST' },
    );

    revalidatePath('/', 'layout');

    return { success: true, page };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// renamePageSlug
// -----------------------------------------------------------------------------

/**
 * Change a Page's slug (its public URL).
 *
 * URL-BREAKING. Inbound links, search-engine indexes, and bookmarks
 * that referenced the OLD slug will 404 after this action succeeds
 * unless a 301 redirect is installed at the old slug. The v27 CMS
 * does NOT install such a redirect -- the redirect map is a planned
 * future feature (see the "WHY SLUG IS THE EXTERNAL IDENTITY"
 * section in @businessplus/shared-types/page.ts).
 *
 * The admin UI MUST warn the user before calling this action.
 *
 * Slug format (validated by the service):
 *   lowercase letters, digits, hyphens, forward slashes.
 *   Must start and end with a letter or digit.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED
 *   - 403 AUTH_FORBIDDEN
 *   - 404 PAGE_NOT_FOUND
 *   - 409 PAGE_SLUG_CONFLICT -- another page already uses this slug
 *   - 422 VALIDATION_ERROR    -- malformed slug
 */
export async function renamePageSlug(
  id: string,
  slug: string,
): Promise<RenamePageSlugResult> {
  try {
    const page = await authedApiFetch<PageView>(
      `/admin/pages/${id}/rename`,
      { method: 'POST', body: { slug } },
    );

    revalidatePath('/', 'layout');

    return { success: true, page };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// deletePage
// -----------------------------------------------------------------------------

/**
 * Hard-delete a Page.
 *
 * The document is removed from MongoDB. There is no soft-delete, no
 * trash, no undo. If the page was published, its public URL will
 * 404 on the next read.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED
 *   - 403 AUTH_FORBIDDEN
 *   - 404 PAGE_NOT_FOUND -- the page id does not resolve. This is a
 *                            benign outcome if the caller's intent
 *                            was "make sure this row is gone"; a UI
 *                            that just wants the row to disappear
 *                            can treat 404 as success.
 *
 * The caller should navigate away from the deleted page's edit view
 * (typically redirect('/admin/pages')) on success.
 */
export async function deletePage(
  id: string,
): Promise<DeletePageResult> {
  try {
    // The server returns the standard envelope with an empty data
    // payload on a successful delete -- see "204 No Content is NOT
    // USED" in the codebase rules. We discard the return value; the
    // action's own success flag is the caller-facing signal.
    await authedApiFetch(`/admin/pages/${id}`, {
      method: 'DELETE',
    });

    revalidatePath('/', 'layout');

    return { success: true };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}