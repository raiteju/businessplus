/**
 * @businessplus/api -- blog service (business logic)
 *
 * The single source of truth for "what is in this post, who can read
 * it, and who can change it?". Composes the blog repository with
 * four concerns the repository is deliberately ignorant of:
 *
 *   1. SLUG FORMAT VALIDATION -- the repository stores whatever
 *      string it is handed; the service is where "a slug must be
 *      lowercase letters, digits, hyphens and slashes" lives.
 *
 *   2. TAG NORMALIZATION -- the repository stores the tags array
 *      verbatim; the service lowercases, trims, de-duplicates, and
 *      validates the shape (max 20 tags, each 1-50 chars after
 *      trim) before writing.
 *
 *   3. E11000 TRANSLATION -- the unique index on `slug` is a
 *      database fact; the translation of a duplicate-key error into
 *      an HTTP 409 Conflict is a service responsibility.
 *
 *   4. WIRE-SHAPE MAPPING -- lean docs become `BlogSummary` /
 *      `BlogView`, including the redaction of `updatedBy` for
 *      non-admin callers.
 *
 * ---------------------------------------------------------------------
 * WHY BLOG MIRRORS PAGE
 * ---------------------------------------------------------------------
 *
 *   Blog and Page are structurally near-identical domains. Every
 *   convention page.service.ts settled is COPIED verbatim:
 *
 *     - THE READ PATH IS FORGIVING, THE WRITE PATH IS STRICT. Reads
 *       return `null` for a missing resource; writes throw
 *       `ApiError`. See page.service.ts "WHY THE READ PATH IS
 *       FORGIVING AND THE WRITE PATH IS STRICT".
 *
 *     - E11000 IS CAUGHT AT EXACTLY TWO CALL SITES (`createBlog` and
 *       `renameBlogSlug`). `updateBlog`, `publishBlog`, and
 *       `unpublishBlog` do not write `slug` and cannot collide.
 *       See page.service.ts "WHY E11000 IS CAUGHT AT EXACTLY TWO
 *       CALL SITES".
 *
 *     - THE SLUG VALIDATOR IS A SERVICE CONCERN, NOT A SCHEMA
 *       CONCERN. The regex and its rationale are IDENTICAL. See
 *       page.service.ts "WHY THE SLUG VALIDATOR IS A SERVICE
 *       CONCERN".
 *
 *     - WIRE MAPPERS LIVE IN THE SERVICE. Pure functions, lean doc
 *       in, wire-shaped plain object out. See page.service.ts "WHY
 *       WIRE MAPPERS LIVE IN THE SERVICE".
 *
 *     - `updatedBy` IS REDACTED FOR NON-ADMIN CALLERS. Public reads
 *       pass `redactUpdatedBy: true`; admin reads pass `false`. See
 *       page.service.ts "REDACTING `updatedBy` FOR NON-ADMIN
 *       CALLERS".
 *
 *     - THE LIST PAGE SIZE CLAMP LIVES HERE, NOT IN THE CALLER. The
 *       default page size lives in the controller. See
 *       page.service.ts "WHY THE LIST PAGE SIZE CLAMP LIVES HERE".
 *
 *     - NO CACHING (TODAY). Indexed reads; the frontend's route
 *       cache handles the repeat-hit case. When traffic justifies a
 *       cache, the key is `slug` and the invalidation trigger is a
 *       write. Not built today.
 *
 *   Where Blog DIVERGES from Page is where the domain diverges:
 *   author attribution, cover images, tags, a required excerpt, and
 *   TWO list methods (admin vs. public) with different filters and
 *   sort keys. Each divergence is documented inline below.
 *
 * ---------------------------------------------------------------------
 * WHY TWO LIST METHODS, NOT ONE
 * ---------------------------------------------------------------------
 *
 *   Page has a single `listPages` -- the admin table is the only
 *   list consumer of a CMS page. Blog has TWO distinct lists with
 *   genuinely different semantics:
 *
 *     listBlogs          -- admin console. Filter by `status`.
 *                           Sort by `updatedAt` (recently-edited
 *                           first, so a stale draft about to be
 *                           published floats to the top).
 *
 *     listPublishedBlogs -- public /blog page. `status` is
 *                           IMPLICITLY 'published' -- the caller
 *                           cannot request a draft list. Optional
 *                           `tag` filter. Sort by `publishedAt`
 *                           (a typo fix on an old post does not
 *                           resurface it on the list).
 *
 *   Collapsing them into one method with `sort` and `statusMode`
 *   parameters would be a false economy: the two queries need
 *   different indexes (see Blog.model.ts "INDEXES"), and the
 *   caller would have to read the parameters to know which one it
 *   is invoking. Two named methods, two clear call sites.
 *
 * ---------------------------------------------------------------------
 * WHY TAGS ARE NORMALIZED IN THE SERVICE
 * ---------------------------------------------------------------------
 *
 *   The repository stores the tags array verbatim. The service is
 *   where three transformations happen before the write:
 *
 *     1. TRIM. ' plumbing ' -> 'plumbing'.
 *     2. LOWERCASE. 'Plumbing' -> 'plumbing'.
 *     3. DEDUPE. ['plumbing', 'plumbing'] -> ['plumbing'].
 *
 *   Why these three, and not more:
 *
 *     - TRIM + LOWERCASE mean the tag filter on the public list
 *       works reliably. A user typing 'Plumbing' into a future
 *       filter UI matches the stored 'plumbing'. Without
 *       normalization, the query would need a case-insensitive
 *       regex, which cannot use the `{ status, tags, publishedAt }`
 *       index.
 *
 *     - DEDUPE prevents 'plumbing' appearing twice on a card
 *       because an operator accidentally added it twice. The
 *       operator's intent is clearly "tag this post as plumbing",
 *       once.
 *
 *     - PRESERVE ORDER. The first occurrence of each tag wins; the
 *       order the operator typed is preserved. Sorting tags
 *       alphabetically would lose the operator's editorial
 *       emphasis (the first tag is usually the most important).
 *
 *   VALIDATION IS EXPLICIT: this function THROWS on a tag that is
 *   empty (after trim) or longer than 50 characters. The model has
 *   the same constraints, but a service-level check produces a
 *   clean `ApiError.badRequest` with a stable code instead of a
 *   Mongoose `ValidationError` leaking to the client.
 *
 * ---------------------------------------------------------------------
 * WHY THE TAG FILTER IS LOWERCASED ON THE PUBLIC LIST
 * ---------------------------------------------------------------------
 *
 *   `listPublishedBlogs` receives a tag from a query string (e.g.
 *   `/blog?tag=Plumbing`). The repository's tag query is EXACT
 *   (case-sensitive) at the DB layer -- MongoDB's array equality
 *   match does not lowercase either side.
 *
 *   Because the write path normalizes tags to lowercase, the read
 *   path must lowercase the query tag to match. Without this, a
 *   user who clicks a 'Plumbing' tag link would get zero results
 *   even though posts tagged 'plumbing' exist.
 *
 *   The lowercasing happens ONCE, here, right before the repository
 *   call. The repository stays ignorant of the normalization policy.
 */

import { ApiError } from '../../shared/core/ApiError';

import * as blogRepo from './blog.repository';

import type {
  BlogSeo,
  BlogStatus,
  BlogSummary,
  BlogView,
  CreateBlogInput,
  UpdateBlogInput,
} from '@businessplus/shared-types';
import type {
  InsertBlogInput,
  LeanBlog,
  LeanBlogSummary,
  ListBlogsFilter,
  ListPublishedBlogsFilter,
  UpdateBlogContentInput,
} from './blog.repository';

// ---------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------

/**
 * The slug format policy. IDENTICAL to `SLUG_PATTERN` in
 * page.service.ts -- the reasoning is in that file's "WHY THE SLUG
 * VALIDATOR IS A SERVICE CONCERN" header section. Referenced here
 * rather than re-justified.
 *
 * Examples: 'how-to-prepare-your-home-for-a-deep-clean',
 *           'guides/pricing-2026'
 */
const SLUG_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/;

/**
 * The maximum number of blog posts returned by either list method
 * in a single call. Same value and same reasoning as
 * `LIST_MAX_PAGE_SIZE` in page.service.ts.
 *
 * Enforced as a clamp (not a rejection) so a caller passing
 * `pageSize=10000` gets a valid response with 100 items rather
 * than a 400.
 */
const LIST_MAX_PAGE_SIZE = 100;

/**
 * The maximum number of tags permitted on a single post. Matches
 * the model's validator -- see Blog.model.ts "WHY TAGS ARE A
 * STRING ARRAY".
 */
const MAX_TAGS_PER_POST = 20;

/**
 * The maximum length of a single tag after trim. Matches the
 * model's validator.
 */
const MAX_TAG_LENGTH = 50;

// ---------------------------------------------------------------------
// Public reads
// ---------------------------------------------------------------------

/**
 * Read a PUBLISHED post by slug for a public caller. Returns `null`
 * for both "no such post" and "post exists but is a draft" -- see
 * page.service.ts "WHY THE READ PATH IS FORGIVING".
 *
 * The `updatedBy` field is REDACTED to `null` on the returned
 * `BlogView`. Public readers have no business knowing which admin
 * edited a post.
 */
export async function getPublishedBlogBySlug(
  slug: string,
): Promise<BlogView | null> {
  const lean = await blogRepo.findPublishedBySlug(slug);
  if (lean === null) {
    return null;
  }
  return toBlogView(lean, { redactUpdatedBy: true });
}

/**
 * Read ANY post (draft or published) by its MongoDB `_id`. Used by
 * the admin console's detail view.
 *
 * Returns `null` when no post exists with that id (including the
 * case of a malformed ObjectId -- the repository translates that
 * to `null`, and the caller maps it to 404).
 *
 * Does NOT redact `updatedBy` -- the caller is an admin.
 */
export async function getBlogById(id: string): Promise<BlogView | null> {
  const lean = await blogRepo.findById(id);
  if (lean === null) {
    return null;
  }
  return toBlogView(lean, { redactUpdatedBy: false });
}

/**
 * The shape returned by both list methods. The controller wraps
 * this in its pagination envelope -- the service returns the raw
 * items and total so the controller can decide the envelope shape
 * without the service knowing about HTTP.
 *
 * `blogs` (plural) is the field name, matching the wire
 * convention for list payloads (see handoff SS6.6). The BlogSummary
 * items are IDENTICAL between the two list methods -- the caller
 * cannot tell from the return shape which one produced it, and
 * does not need to.
 */
export interface ListBlogsResult {
  readonly blogs: readonly BlogSummary[];
  readonly total: number;
}

/**
 * List post summaries for the ADMIN console. Filter by `status`
 * (optional); sort by `updatedAt` descending.
 *
 * Page number is 1-indexed; pageSize is clamped to
 * `[1, LIST_MAX_PAGE_SIZE]`. See page.service.ts "WHY THE LIST
 * PAGE SIZE CLAMP LIVES HERE, NOT IN THE CALLER".
 */
export async function listBlogs(
  filter: ListBlogsFilter,
  page: number,
  pageSize: number,
): Promise<ListBlogsResult> {
  const safePage = page < 1 ? 1 : Math.floor(page);
  const safePageSize = Math.min(
    Math.max(1, Math.floor(pageSize)),
    LIST_MAX_PAGE_SIZE,
  );
  const skip = (safePage - 1) * safePageSize;

  const [leanSummaries, total] = await Promise.all([
    blogRepo.listSummaries(filter, { skip, limit: safePageSize }),
    blogRepo.countByFilter(filter),
  ]);

  return {
    blogs: leanSummaries.map(toBlogSummary),
    total,
  };
}

/**
 * List PUBLISHED post summaries for the public /blog page. Status
 * is IMPLICITLY 'published' -- a draft never appears regardless of
 * the caller's filter. Optional `tag` filter; sort by
 * `publishedAt` descending.
 *
 * The `tag` value is LOWERCASED before the repository call so it
 * matches the lowercase-normalized tags stored on write. See "WHY
 * THE TAG FILTER IS LOWERCASED ON THE PUBLIC LIST" in the file
 * header.
 */
export async function listPublishedBlogs(
  filter: ListPublishedBlogsFilter,
  page: number,
  pageSize: number,
): Promise<ListBlogsResult> {
  const safePage = page < 1 ? 1 : Math.floor(page);
  const safePageSize = Math.min(
    Math.max(1, Math.floor(pageSize)),
    LIST_MAX_PAGE_SIZE,
  );
  const skip = (safePage - 1) * safePageSize;

  const repoFilter: ListPublishedBlogsFilter = {};
  if (filter.tag !== undefined) {
    const normalizedTag = filter.tag.trim().toLowerCase();
    if (normalizedTag.length > 0) {
      (repoFilter as { tag?: string }).tag = normalizedTag;
    }
  }

  const [leanSummaries, total] = await Promise.all([
    blogRepo.listPublishedSummaries(repoFilter, {
      skip,
      limit: safePageSize,
    }),
    blogRepo.countPublished(repoFilter),
  ]);

  return {
    blogs: leanSummaries.map(toBlogSummary),
    total,
  };
}

// ---------------------------------------------------------------------
// Public writes
// ---------------------------------------------------------------------

/**
 * Create a new post as a DRAFT. Publishing is a separate, explicit
 * transition (see `publishBlog`). The wire contract locks this
 * invariant: a post cannot be created as published.
 *
 * THROWS `ApiError.badRequest` with code `INVALID_SLUG` when the
 * slug does not match `SLUG_PATTERN`.
 *
 * THROWS `ApiError.badRequest` with code `EMPTY_FIELD` when any
 * required field (`title`, `excerpt`, `authorName`, `bodyMarkdown`)
 * is empty after trimming.
 *
 * THROWS `ApiError.badRequest` with code `INVALID_TAGS` when the
 * tags array is malformed (too many, empty entry, over-length
 * entry).
 *
 * THROWS `ApiError.conflict` with code `SLUG_TAKEN` when a post
 * already exists at the given slug.
 */
export async function createBlog(
  input: CreateBlogInput,
  actorId: string,
): Promise<BlogView> {
  const slug = input.slug.trim();
  const title = input.title.trim();
  const excerpt = input.excerpt.trim();
  const authorName = input.authorName.trim();
  const authorBio =
    input.authorBio === null ? null : input.authorBio.trim();
  const bodyMarkdown = input.bodyMarkdown;

  assertValidSlug(slug);
  assertNonEmpty(title, 'title', 'EMPTY_FIELD');
  assertNonEmpty(excerpt, 'excerpt', 'EMPTY_FIELD');
  assertNonEmpty(authorName, 'authorName', 'EMPTY_FIELD');
  assertNonEmpty(bodyMarkdown, 'bodyMarkdown', 'EMPTY_FIELD');
  assertSeoShape(input.seo);

  const normalizedTags = normalizeAndValidateTags(input.tags);

  const repoInput: InsertBlogInput = {
    slug,
    title,
    excerpt,
    coverImagePublicId: input.coverImagePublicId,
    authorName,
    authorBio,
    authorAvatarPublicId: input.authorAvatarPublicId,
    tags: normalizedTags,
    bodyMarkdown,
    seo: input.seo,
    updatedBy: actorId,
  };

  try {
    const created = await blogRepo.insertBlog(repoInput);
    return toBlogView(created, { redactUpdatedBy: false });
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      throw ApiError.conflict(
        `A blog post already exists at the URL "${slug}".`,
        { code: 'SLUG_TAKEN' },
      );
    }
    throw err;
  }
}

/**
 * Partial update of a post's CONTENT fields. Does NOT touch slug,
 * status, or publishedAt -- those have their own endpoints.
 *
 * THREE THREE-STATE FIELDS: `coverImagePublicId`, `authorBio`, and
 * `authorAvatarPublicId`. Passing `null` clears the field; omitting
 * it leaves the current value alone. The `!== undefined` checks in
 * the patch builder are what make `null`-as-clear work -- see
 * `admin-country.service.ts` "THE ONE THREE-STATE FIELD" for the
 * pattern and the reasoning.
 *
 * REPLACEMENT FIELDS: `tags` and `seo`. Passing them replaces the
 * stored value wholesale -- not merged. Same discipline as
 * `PricingCatalog.creditPacks` and `Service.mediaPublicIds`.
 *
 * THROWS `ApiError.badRequest` with code `EMPTY_PATCH` when the
 * caller passes an empty object. See page.service.ts "EMPTY_PATCH"
 * for the rationale.
 *
 * THROWS `ApiError.notFound` with code `BLOG_NOT_FOUND` when no
 * post exists with the given id.
 */
export async function updateBlog(
  id: string,
  input: UpdateBlogInput,
  actorId: string,
): Promise<BlogView> {
  // Reject an empty PATCH.
  const hasAnyField =
    input.title !== undefined ||
    input.excerpt !== undefined ||
    input.coverImagePublicId !== undefined ||
    input.authorName !== undefined ||
    input.authorBio !== undefined ||
    input.authorAvatarPublicId !== undefined ||
    input.tags !== undefined ||
    input.bodyMarkdown !== undefined ||
    input.seo !== undefined;

  if (!hasAnyField) {
    throw ApiError.badRequest(
      'No fields to update were provided in the request body.',
      { code: 'EMPTY_PATCH' },
    );
  }

  const repoInput: UpdateBlogContentInput = {};

  if (input.title !== undefined) {
    const trimmed = input.title.trim();
    assertNonEmpty(trimmed, 'title', 'EMPTY_FIELD');
    (repoInput as { title?: string }).title = trimmed;
  }
  if (input.excerpt !== undefined) {
    const trimmed = input.excerpt.trim();
    assertNonEmpty(trimmed, 'excerpt', 'EMPTY_FIELD');
    (repoInput as { excerpt?: string }).excerpt = trimmed;
  }

  // THREE-STATE: null clears, string sets, undefined leaves.
  if (input.coverImagePublicId !== undefined) {
    (repoInput as { coverImagePublicId?: string | null }).coverImagePublicId =
      input.coverImagePublicId;
  }

  if (input.authorName !== undefined) {
    const trimmed = input.authorName.trim();
    assertNonEmpty(trimmed, 'authorName', 'EMPTY_FIELD');
    (repoInput as { authorName?: string }).authorName = trimmed;
  }

  // THREE-STATE.
  if (input.authorBio !== undefined) {
    const trimmed =
      input.authorBio === null ? null : input.authorBio.trim();
    (repoInput as { authorBio?: string | null }).authorBio = trimmed;
  }

  // THREE-STATE.
  if (input.authorAvatarPublicId !== undefined) {
    (repoInput as { authorAvatarPublicId?: string | null }).authorAvatarPublicId =
      input.authorAvatarPublicId;
  }

  // REPLACEMENT: normalize the incoming array before writing.
  if (input.tags !== undefined) {
    const normalized = normalizeAndValidateTags(input.tags);
    (repoInput as { tags?: readonly string[] }).tags = normalized;
  }

  if (input.bodyMarkdown !== undefined) {
    assertNonEmpty(input.bodyMarkdown, 'bodyMarkdown', 'EMPTY_FIELD');
    (repoInput as { bodyMarkdown?: string }).bodyMarkdown = input.bodyMarkdown;
  }

  // REPLACEMENT: the entire SEO sub-object is replaced.
  if (input.seo !== undefined) {
    assertSeoShape(input.seo);
    (repoInput as { seo?: BlogSeo }).seo = input.seo;
  }

  const updated = await blogRepo.updateById(id, repoInput, actorId);
  if (updated === null) {
    throw ApiError.notFound('Blog post not found.', {
      code: 'BLOG_NOT_FOUND',
    });
  }

  return toBlogView(updated, { redactUpdatedBy: false });
}

/**
 * Publish a post. Idempotent: publishing an already-published post
 * is a no-op at the DB level (see the repository's `publishById`
 * for the atomicity guarantee).
 *
 * THROWS `ApiError.notFound` with code `BLOG_NOT_FOUND` when no
 * post exists with the given id.
 */
export async function publishBlog(
  id: string,
  actorId: string,
): Promise<BlogView> {
  const published = await blogRepo.publishById(id, actorId);
  if (published === null) {
    throw ApiError.notFound('Blog post not found.', {
      code: 'BLOG_NOT_FOUND',
    });
  }
  return toBlogView(published, { redactUpdatedBy: false });
}

/**
 * Unpublish a post (back to draft). Idempotent with respect to the
 * target state. Clears `publishedAt` so a later re-publish gets a
 * fresh timestamp.
 *
 * THROWS `ApiError.notFound` with code `BLOG_NOT_FOUND` when no
 * post exists with the given id.
 */
export async function unpublishBlog(
  id: string,
  actorId: string,
): Promise<BlogView> {
  const unpublished = await blogRepo.unpublishById(id, actorId);
  if (unpublished === null) {
    throw ApiError.notFound('Blog post not found.', {
      code: 'BLOG_NOT_FOUND',
    });
  }
  return toBlogView(unpublished, { redactUpdatedBy: false });
}

/**
 * Rename a post's slug. The ONLY slug-mutating service method --
 * see the wire contract's "WHY SLUG IS THE EXTERNAL IDENTITY" and
 * the repository's `renameSlug` JSDoc.
 *
 * THROWS `ApiError.badRequest` with code `INVALID_SLUG` when the
 * new slug does not match `SLUG_PATTERN`.
 *
 * THROWS `ApiError.conflict` with code `SLUG_TAKEN` when another
 * post already occupies the target slug (E11000 translation).
 *
 * THROWS `ApiError.notFound` with code `BLOG_NOT_FOUND` when no
 * post exists with the given id.
 */
export async function renameBlogSlug(
  id: string,
  newSlug: string,
  actorId: string,
): Promise<BlogView> {
  const slug = newSlug.trim();
  assertValidSlug(slug);

  try {
    const renamed = await blogRepo.renameSlug(id, slug, actorId);
    if (renamed === null) {
      throw ApiError.notFound('Blog post not found.', {
        code: 'BLOG_NOT_FOUND',
      });
    }
    return toBlogView(renamed, { redactUpdatedBy: false });
  } catch (err) {
    // NOTE: the `ApiError.notFound` throw above lands here too --
    // `isDuplicateKeyError` returns false for an ApiError, so it
    // re-throws unchanged.
    if (isDuplicateKeyError(err)) {
      throw ApiError.conflict(
        `A blog post already exists at the URL "${slug}".`,
        { code: 'SLUG_TAKEN' },
      );
    }
    throw err;
  }
}

/**
 * Hard-delete a post. Returns normally on success; throws
 * `ApiError.notFound` when no post exists with the given id.
 *
 * Same hard-delete posture as pages -- see the repository's
 * `deleteById` JSDoc for the reasoning and the future migration
 * path if a post reference is ever added.
 */
export async function deleteBlog(id: string): Promise<void> {
  const removed = await blogRepo.deleteById(id);
  if (!removed) {
    throw ApiError.notFound('Blog post not found.', {
      code: 'BLOG_NOT_FOUND',
    });
  }
}

// ---------------------------------------------------------------------
// Private helpers -- validation
// ---------------------------------------------------------------------

/**
 * Throw `ApiError.badRequest` with code `INVALID_SLUG` when the
 * slug does not match `SLUG_PATTERN`. Identical to page.service.ts's
 * `assertValidSlug`.
 */
function assertValidSlug(slug: string): void {
  if (slug.length === 0) {
    throw ApiError.badRequest('URL slug cannot be empty.', {
      code: 'INVALID_SLUG',
    });
  }
  if (!SLUG_PATTERN.test(slug)) {
    throw ApiError.badRequest(
      'URL slug must be lowercase letters, digits, and hyphens, ' +
        'with forward slashes between segments ' +
        '(e.g. "how-to-prepare-your-home" or "guides/pricing-2026").',
      { code: 'INVALID_SLUG' },
    );
  }
}

/**
 * Throw `ApiError.badRequest` with the given `code` when the value
 * is empty. Identical to page.service.ts's `assertNonEmpty`.
 */
function assertNonEmpty(
  value: string,
  fieldName: string,
  code: string,
): void {
  if (value.length === 0) {
    throw ApiError.badRequest(`${fieldName} cannot be empty.`, { code });
  }
}

/**
 * Throw `ApiError.badRequest` when an `seo` sub-object has an empty
 * `title` or `description`. Identical to page.service.ts's
 * `assertSeoShape` -- `ogImageUrl` is nullable by contract and is
 * not validated here.
 */
function assertSeoShape(seo: BlogSeo): void {
  if (seo.title.trim().length === 0) {
    throw ApiError.badRequest('SEO title cannot be empty.', {
      code: 'EMPTY_FIELD',
    });
  }
  if (seo.description.trim().length === 0) {
    throw ApiError.badRequest('SEO description cannot be empty.', {
      code: 'EMPTY_FIELD',
    });
  }
}

/**
 * Normalize and validate a tags array. See "WHY TAGS ARE NORMALIZED
 * IN THE SERVICE" in the file header for the full reasoning.
 *
 * TRANSFORMATIONS (in order):
 *   1. Trim each tag.
 *   2. Lowercase each tag.
 *   3. Dedupe (first occurrence wins -- order preserved).
 *
 * VALIDATION (throws `ApiError.badRequest` code `INVALID_TAGS`):
 *   - At most `MAX_TAGS_PER_POST` (20) entries AFTER normalization.
 *   - No entry empty after trim.
 *   - No entry longer than `MAX_TAG_LENGTH` (50) chars after trim.
 *
 * The order of validation matters: we validate the LENGTH OF THE
 * RESULT (after dedupe) rather than the raw input length. An
 * operator who types ['plumbing', 'plumbing', ..., 'plumbing'] 25
 * times has one tag, not 25; throwing on that would be hostile.
 */
function normalizeAndValidateTags(
  tags: readonly string[],
): readonly string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const raw of tags) {
    const normalized = raw.trim().toLowerCase();

    if (normalized.length === 0) {
      throw ApiError.badRequest('Tags cannot be empty.', {
        code: 'INVALID_TAGS',
      });
    }
    if (normalized.length > MAX_TAG_LENGTH) {
      throw ApiError.badRequest(
        `Each tag must be at most ${MAX_TAG_LENGTH} characters.`,
        { code: 'INVALID_TAGS' },
      );
    }
    if (seen.has(normalized)) {
      continue;
    }

    seen.add(normalized);
    result.push(normalized);
  }

  if (result.length > MAX_TAGS_PER_POST) {
    throw ApiError.badRequest(
      `At most ${MAX_TAGS_PER_POST} tags are allowed per post.`,
      { code: 'INVALID_TAGS' },
    );
  }

  return result;
}

// ---------------------------------------------------------------------
// Private helpers -- error translation
// ---------------------------------------------------------------------

/**
 * Shape-only check for a MongoDB duplicate-key error. Identical to
 * page.service.ts's `isDuplicateKeyError`. See that file's header
 * for why the driver's error class is not imported.
 */
function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { readonly code: unknown }).code === 11000
  );
}

// ---------------------------------------------------------------------
// Private helpers -- wire-shape mappers
// ---------------------------------------------------------------------

/**
 * Map a lean summary projection to the wire contract's
 * `BlogSummary`. Pure -- see page.service.ts "WHY WIRE MAPPERS LIVE
 * IN THE SERVICE".
 *
 * `tags` is copied to a fresh array so the wire response does not
 * share memory with the lean doc's array. `publishedAt` and
 * `updatedAt` are converted from Date to ISO string; the wire
 * contract declares them as `string | null` and `string`
 * respectively.
 */
function toBlogSummary(lean: LeanBlogSummary): BlogSummary {
  return {
    id: lean._id.toString(),
    slug: lean.slug,
    title: lean.title,
    excerpt: lean.excerpt,
    coverImagePublicId: lean.coverImagePublicId,
    authorName: lean.authorName,
    authorAvatarPublicId: lean.authorAvatarPublicId,
    tags: [...lean.tags],
    status: lean.status,
    publishedAt:
      lean.publishedAt !== null ? lean.publishedAt.toISOString() : null,
    updatedAt: lean.updatedAt.toISOString(),
  };
}

/**
 * Map a lean full document to the wire contract's `BlogView`.
 *
 * The `redactUpdatedBy` option controls whether the `updatedBy`
 * field is exposed. See page.service.ts "REDACTING `updatedBy` FOR
 * NON-ADMIN CALLERS".
 *
 * The `seo` sub-object is passed through verbatim -- it is a plain
 * value object on both sides of the boundary. `tags` is copied to a
 * fresh array.
 */
function toBlogView(
  lean: LeanBlog,
  options: { readonly redactUpdatedBy: boolean },
): BlogView {
  return {
    id: lean._id.toString(),
    slug: lean.slug,
    title: lean.title,
    excerpt: lean.excerpt,
    coverImagePublicId: lean.coverImagePublicId,
    authorName: lean.authorName,
    authorAvatarPublicId: lean.authorAvatarPublicId,
    tags: [...lean.tags],
    bodyMarkdown: lean.bodyMarkdown,
    authorBio: lean.authorBio,
    seo: {
      title: lean.seo.title,
      description: lean.seo.description,
      ogImageUrl: lean.seo.ogImageUrl,
    },
    status: lean.status,
    publishedAt:
      lean.publishedAt !== null ? lean.publishedAt.toISOString() : null,
    updatedBy: options.redactUpdatedBy ? null : lean.updatedBy,
    updatedAt: lean.updatedAt.toISOString(),
    createdAt: lean.createdAt.toISOString(),
  };
}

// ---------------------------------------------------------------------
// Sentinel export
// ---------------------------------------------------------------------

/**
 * Re-exported for the controller's benefit. The controller accepts
 * `?status=` query parameters as strings and needs a compile-time
 * set of the legal values to narrow against. Same posture as
 * `PAGE_STATUSES` in page.service.ts -- shared-types exports TYPES,
 * not runtime constants.
 */
export const BLOG_STATUSES: readonly BlogStatus[] = [
  'draft',
  'published',
] as const satisfies readonly BlogStatus[];