'use server';

/**
 * @businessplus/web -- admin blogs Server Actions
 *
 * Server Actions for the admin blog CMS console's write path. Six
 * actions, mapping 1:1 to the six mutating endpoints on
 * /admin/blogs:
 *
 *   createBlog(input)          POST   /admin/blogs
 *   updateBlog(id, input)      PATCH  /admin/blogs/:id
 *   publishBlog(id)            POST   /admin/blogs/:id/publish
 *   unpublishBlog(id)          POST   /admin/blogs/:id/unpublish
 *   renameBlogSlug(id, slug)   POST   /admin/blogs/:id/rename
 *   deleteBlog(id)             DELETE /admin/blogs/:id
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE MIRRORS admin-pages.action.ts
 * ---------------------------------------------------------------------
 *
 *   Blog and Page share the same admin write surface: six mutating
 *   endpoints with identical URL shapes and identical lifecycle
 *   semantics. Every convention the pages action file settled is
 *   COPIED verbatim:
 *
 *     - THE 'use server' + SEPARATE-FROM-THE-READ-FETCHERS posture.
 *       Read fetchers live in lib/admin-blogs.ts; write actions live
 *       here. See admin-pages.action.ts "WHY THESE LIVE IN A
 *       SEPARATE FILE" -- the reasoning is identical (importing a
 *       'use server' file for reads drags a boundary into a context
 *       that does not need one).
 *
 *     - PUBLISH / UNPUBLISH / RENAME AS SEPARATE ACTIONS. There is
 *       no `updateBlog({ status: 'published' })` path.
 *       UpdateBlogInput (see @businessplus/shared-types/blog.ts)
 *       DELIBERATELY omits `slug` and `status`. See
 *       admin-pages.action.ts "WHY publish / unpublish / rename ARE
 *       SEPARATE ACTIONS" for the full reasoning (a generic PATCH
 *       must never accidentally rename a URL or flip a post live
 *       as a side effect of fixing a typo).
 *
 *     - THE FAILURE SHAPE `{ success: false, error, code }`.
 *       Field is `error`, not `message` -- the Server Action
 *       convention. `code` carries ApiError.code verbatim; callers
 *       branch on it when behavior differs, never on the
 *       human-readable string.
 *
 *     - RE-THROW NON-ApiError FAILURES. Network drops, timeouts,
 *       and 5xx responses that do not produce an ApiError
 *       propagate. Next.js's error boundary surfaces them. Same
 *       posture as auth.action.ts.
 *
 *     - REVALIDATE THE WHOLE LAYOUT ON SUCCESS ONLY.
 *       revalidatePath('/', 'layout') marks every cached RSC
 *       payload stale. The public blog reads use a 60-second
 *       revalidate (see lib/blogs.ts); without invalidation, a
 *       freshly published post would be invisible to anonymous
 *       readers for up to 60 seconds. The caller is still
 *       responsible for router.refresh() -- the two-half contract.
 *
 *     - 'USE SERVER' FILE CONSTRAINT. Only async functions are
 *       exported. Every result type below is module-private. The
 *       CreateBlogInput and UpdateBlogInput types are imported
 *       with 'import type' -- they erase at compile time.
 *
 *   Where Blog DIVERGES from Page is where the domain diverges:
 *   the extra field set on the create/update inputs (excerpt,
 *   cover, author fields, tags) and the different error codes
 *   (BLOG_NOT_FOUND instead of PAGE_NOT_FOUND; SLUG_TAKEN is
 *   shared). Each divergence is documented inline where it
 *   matters.
 *
 * ---------------------------------------------------------------------
 * THE TAGS FIELD IS A REPLACEMENT ARRAY, NOT A THREE-STATE SCALAR
 * ---------------------------------------------------------------------
 *
 *   `UpdateBlogInput.tags` is `readonly string[] | undefined`. On
 *   the wire it is a REPLACEMENT field: passing an array replaces
 *   the stored one wholesale; omitting it leaves the current tags
 *   untouched. There is no `null` "clear" state because "clear all
 *   tags" is expressible as `tags: []`.
 *
 *   THE SERVER ACTION DOES NOTHING SPECIAL WITH `tags`. It is
 *   forwarded verbatim inside the `input` object that the form
 *   passes. The service layer (blog.service.ts) lowercases and
 *   de-duplicates on write; the controller's Zod schema enforces
 *   the shape at the boundary. Three layers, one value, no
 *   special-casing needed at this layer.
 *
 * ---------------------------------------------------------------------
 * WHY THE ACTOR ID IS NOT THREADED
 * ---------------------------------------------------------------------
 *
 *   The service records `updatedBy: actorId` on every write (a
 *   String user id, for audit). That id comes from
 *   `requireAuth(req).userId` inside the CONTROLLER, not from the
 *   request body -- it is not a form field and the client cannot
 *   set it.
 *
 *   Consequently this action file does NOT accept or forward an
 *   actor id. The controller injects it server-side; the wire
 *   request that this action produces carries only the payload.
 *   Same posture as every other admin write in the codebase.
 */

import { revalidatePath } from 'next/cache';

import type {
  BlogView,
  CreateBlogInput,
  UpdateBlogInput,
} from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from '../api';

// -----------------------------------------------------------------------------
// Result types (module-private -- see the 'use server' constraint)
// -----------------------------------------------------------------------------

/**
 * Result of createBlog. On success, carries the freshly created
 * BlogView (with its server-assigned id) so the caller can navigate
 * straight to /admin/blogs/[id] without a follow-up fetch. The post
 * is created with status: 'draft' by the server; BlogView.status
 * reflects that.
 */
type CreateBlogResult =
  | { readonly success: true; readonly blog: BlogView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

/**
 * Result of updateBlog. On success, carries the post-write BlogView
 * so the edit form can rebase its initial state without a
 * router.refresh() round-trip.
 */
type UpdateBlogResult =
  | { readonly success: true; readonly blog: BlogView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

/**
 * Result of publishBlog. On success, carries the post-transition
 * BlogView (with status: 'published' and a non-null publishedAt).
 */
type PublishBlogResult =
  | { readonly success: true; readonly blog: BlogView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

/**
 * Result of unpublishBlog. On success, carries the post-transition
 * BlogView (with status: 'draft'). Note: publishedAt is PRESERVED by
 * the server across an unpublish -- it records the original publish
 * event, not the current status. See BlogView.publishedAt in
 * shared-types.
 */
type UnpublishBlogResult =
  | { readonly success: true; readonly blog: BlogView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

/**
 * Result of renameBlogSlug. On success, carries the updated BlogView
 * reflecting the new slug. A rename does NOT flip status and does
 * NOT touch publishedAt.
 *
 * A collision with an existing slug returns code `SLUG_TAKEN` (the
 * service translates Mongo's E11000 to this code; see
 * blog.service.ts).
 */
type RenameBlogSlugResult =
  | { readonly success: true; readonly blog: BlogView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

/**
 * Result of deleteBlog. The success branch carries no payload -- the
 * resource is gone, and there is nothing useful to return. The
 * caller should navigate away from the deleted post's edit view
 * (typically redirect('/admin/blogs')) on success.
 *
 * Deletion is HARD. The post's _id does not survive. If the slug
 * was previously published, the public URL will 404 on the next
 * read.
 */
type DeleteBlogResult =
  | { readonly success: true }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

// -----------------------------------------------------------------------------
// createBlog
// -----------------------------------------------------------------------------

/**
 * Create a new blog post as a draft.
 *
 * The server assigns _id, createdAt, updatedAt, forces
 * status: 'draft', and leaves publishedAt: null. Publishing is a
 * separate explicit action (publishBlog).
 *
 * Failure modes the caller may branch on:
 *   - 401 AUTH_REQUIRED      -- no valid admin session
 *   - 403 AUTH_FORBIDDEN     -- signed in but not an admin
 *   - 409 SLUG_TAKEN         -- slug already in use
 *   - 400 INVALID_SLUG       -- slug format invalid
 *   - 400 EMPTY_FIELD        -- a required field empty after trim
 *   - 400 INVALID_TAGS       -- tags malformed after normalization
 *   - 422 VALIDATION_ERROR   -- Zod-level shape violation
 *
 * The caller typically navigates to /admin/blogs/[id] on success so
 * the admin can continue editing with the fresh id.
 */
export async function createBlog(
  input: CreateBlogInput,
): Promise<CreateBlogResult> {
  try {
    const blog = await authedApiFetch<BlogView>('/admin/blogs', {
      method: 'POST',
      body: input,
    });

    revalidatePath('/', 'layout');

    return { success: true, blog };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// updateBlog
// -----------------------------------------------------------------------------

/**
 * Patch the content fields of an existing blog post.
 *
 * input is UpdateBlogInput -- every field is optional; the server
 * applies only the fields present in the request body. The THREE
 * three-state fields (`coverImagePublicId`, `authorBio`,
 * `authorAvatarPublicId`) accept `null` to clear; omitting them
 * leaves the current value. `tags` and `seo` are REPLACEMENT fields
 * -- present replaces the stored value wholesale.
 *
 * Slug and status are NOT reachable from this action. See "WHY THIS
 * FILE MIRRORS admin-pages.action.ts" in the file header.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED
 *   - 403 AUTH_FORBIDDEN
 *   - 404 BLOG_NOT_FOUND
 *   - 400 EMPTY_FIELD / INVALID_TAGS
 *   - 422 VALIDATION_ERROR
 */
export async function updateBlog(
  id: string,
  input: UpdateBlogInput,
): Promise<UpdateBlogResult> {
  try {
    const blog = await authedApiFetch<BlogView>(`/admin/blogs/${id}`, {
      method: 'PATCH',
      body: input,
    });

    revalidatePath('/', 'layout');

    return { success: true, blog };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// publishBlog
// -----------------------------------------------------------------------------

/**
 * Transition a blog post from draft to published.
 *
 * Side effects on the server:
 *   - status flips to 'published'.
 *   - publishedAt is set to the current time IF AND ONLY IF it is
 *     currently null. Re-publishing an already-published post (or a
 *     post that was previously published and then unpublished) is a
 *     no-op on publishedAt -- the original publish date is
 *     preserved.
 *   - updatedAt bumps.
 *
 * After this action succeeds, the post is reachable at its public
 * URL and appears in the public list on the next read. The
 * revalidatePath('/', 'layout') call invalidates any cached public
 * render so the flip is visible immediately rather than after the
 * public fetcher's 60-second revalidate window.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED
 *   - 403 AUTH_FORBIDDEN
 *   - 404 BLOG_NOT_FOUND
 */
export async function publishBlog(
  id: string,
): Promise<PublishBlogResult> {
  try {
    const blog = await authedApiFetch<BlogView>(
      `/admin/blogs/${id}/publish`,
      { method: 'POST' },
    );

    revalidatePath('/', 'layout');

    return { success: true, blog };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// unpublishBlog
// -----------------------------------------------------------------------------

/**
 * Transition a blog post from published back to draft.
 *
 * Side effects on the server:
 *   - status flips to 'draft'.
 *   - publishedAt is PRESERVED. See BlogView.publishedAt in
 *     shared-types for why this is distinct from updatedAt.
 *   - updatedAt bumps.
 *
 * After this action succeeds, the post's public URL returns 404 and
 * the post disappears from the public list on the next read. The
 * revalidate call makes that visible immediately.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED
 *   - 403 AUTH_FORBIDDEN
 *   - 404 BLOG_NOT_FOUND
 */
export async function unpublishBlog(
  id: string,
): Promise<UnpublishBlogResult> {
  try {
    const blog = await authedApiFetch<BlogView>(
      `/admin/blogs/${id}/unpublish`,
      { method: 'POST' },
    );

    revalidatePath('/', 'layout');

    return { success: true, blog };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// renameBlogSlug
// -----------------------------------------------------------------------------

/**
 * Change a blog post's slug (its public URL).
 *
 * URL-BREAKING. Inbound links, search-engine indexes, and bookmarks
 * that referenced the OLD slug will 404 after this action succeeds
 * unless a 301 redirect is installed at the old slug. The CMS does
 * NOT install such a redirect -- the redirect map is a planned
 * future feature (see the "WHY SLUG IS THE EXTERNAL IDENTITY"
 * section in @businessplus/shared-types/page.ts, whose reasoning
 * Blog inherits).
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
 *   - 404 BLOG_NOT_FOUND
 *   - 409 SLUG_TAKEN          -- another post already uses this slug
 *   - 400 INVALID_SLUG        -- malformed slug
 *   - 422 VALIDATION_ERROR
 */
export async function renameBlogSlug(
  id: string,
  slug: string,
): Promise<RenameBlogSlugResult> {
  try {
    const blog = await authedApiFetch<BlogView>(
      `/admin/blogs/${id}/rename`,
      { method: 'POST', body: { slug } },
    );

    revalidatePath('/', 'layout');

    return { success: true, blog };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// deleteBlog
// -----------------------------------------------------------------------------

/**
 * Hard-delete a blog post.
 *
 * The document is removed from MongoDB. There is no soft-delete, no
 * trash, no undo. If the post was published, its public URL will
 * 404 on the next read.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED
 *   - 403 AUTH_FORBIDDEN
 *   - 404 BLOG_NOT_FOUND -- the post id does not resolve. This is a
 *                           benign outcome if the caller's intent
 *                           was "make sure this row is gone"; a UI
 *                           that just wants the row to disappear
 *                           can treat 404 as success.
 *
 * The caller should navigate away from the deleted post's edit view
 * (typically redirect('/admin/blogs')) on success.
 */
export async function deleteBlog(
  id: string,
): Promise<DeleteBlogResult> {
  try {
    // The server returns the standard envelope with an empty data
    // payload on a successful delete -- "204 No Content is NOT
    // USED". We discard the return value; the action's own success
    // flag is the caller-facing signal.
    await authedApiFetch(`/admin/blogs/${id}`, {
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