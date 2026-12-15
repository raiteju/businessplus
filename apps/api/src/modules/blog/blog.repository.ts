/**
 * @businessplus/api -- blog repository (data access)
 *
 * The single boundary between the blog service and the `blogs`
 * MongoDB collection. Same shape as every other repository in the
 * codebase (`page.repository.ts`, `pricing.repository.ts`,
 * `payment.repository.ts`): no business logic, no `ApiError`
 * throws, plain async functions that return either a lean
 * document, an array, or `null`.
 *
 * ---------------------------------------------------------------------
 * WHY BLOG MIRRORS PAGE
 * ---------------------------------------------------------------------
 *
 *   Blog and Page are structurally near-identical domains. Every
 *   convention Page settled -- the read/write split, the lean-only
 *   rule, the "insert vs. upsert" distinction, the "publish /
 *   unpublish / rename are explicit methods, not fields on update"
 *   discipline, and the "no `ApiError` throws below the service"
 *   rule -- is COPIED verbatim. Where the copy is faithful, the
 *   docblock here references Page.model.ts and page.repository.ts
 *   rather than restating the reasoning at length; where Blog
 *   diverges, the reasoning is inline.
 *
 *   The DIVERGENCES are all driven by Blog's editorial surface:
 *
 *     1. TWO LIST METHODS, NOT ONE. Page has a single list
 *        (admin, sorted by updatedAt). Blog has TWO distinct
 *        lists with different filters and different sort keys:
 *
 *          - The admin console list: filter by status, sort by
 *            updatedAt (recently-edited first, so a stale draft
 *            floats to the top).
 *
 *          - The public /blog list: always status='published',
 *            optional tag filter, sort by publishedAt (a typo
 *            fix on an old post does not resurface it on the
 *            list).
 *
 *        Collapsing them into one method with a sort parameter
 *        would be a false economy -- the two queries need
 *        different indexes (see Blog.model.ts "INDEXES") and
 *        answering "which one am I calling?" from a call site
 *        would require reading the parameters. Two named methods,
 *        two clear call sites.
 *
 *     2. THREE THREE-STATE FIELDS, NOT ONE. Page has one nullable
 *        field (`subtitle`). Blog has three (`coverImagePublicId`,
 *        `authorBio`, `authorAvatarPublicId`). The `updateById`
 *        patch builder handles each with the same `!== undefined`
 *        check that makes `null`-as-clear work -- see
 *        `admin-country.service.ts` "THE ONE THREE-STATE FIELD"
 *        for the pattern and the reasoning.
 *
 *     3. `tags` IS A FULL-REPLACEMENT ARRAY. Not a three-state
 *        scalar. Omitting leaves the stored array alone; passing
 *        an array replaces it wholesale. Same discipline as
 *        `PricingCatalog.creditPacks` and `Service.mediaPublicIds`.
 *
 * ---------------------------------------------------------------------
 * SCOPE -- WHAT THIS REPOSITORY EXPOSES TODAY
 * ---------------------------------------------------------------------
 *
 *   Reads:
 *     findPublishedBySlug(slug)              -- public GET /blogs/:slug
 *     findById(id)                            -- admin detail read
 *     listSummaries(filter, { skip, limit })  -- admin list
 *     countByFilter(filter)                   -- admin list total
 *     listPublishedSummaries(filter, { skip, limit })
 *                                             -- public /blog list
 *     countPublished(filter)                  -- public /blog total
 *
 *   Writes:
 *     insertBlog(input)                      -- admin "Create post"
 *     upsertBySlug(input)                    -- seed script
 *     updateById(id, input, updatedBy)       -- admin PATCH
 *     publishById(id, updatedBy)             -- draft -> published
 *     unpublishById(id, updatedBy)           -- published -> draft
 *     renameSlug(id, newSlug, updatedBy)     -- slug rename
 *     deleteById(id)                         -- admin hard delete
 *
 *   NOT exposed here (deliberately deferred):
 *     - findBySlug(slug) for admin reads of drafts by slug.
 *       Admin detail is keyed by _id; adding this when a caller
 *       asks.
 *     - findByTag(tag) as a standalone -- covered by the tag
 *       filter on `listPublishedSummaries`.
 *     - Bulk operations -- no bulk workflow in the CMS today.
 *
 *   The discipline, copied from page.repository.ts: a repository
 *   method exists when a caller exists. A method with no caller
 *   is dead code that drifts.
 *
 * ---------------------------------------------------------------------
 * WHY NO `ApiError` THROWS
 * ---------------------------------------------------------------------
 *
 *   Same as page.repository.ts. Repository functions return
 *   `null` for "not found" and let the service layer decide
 *   whether that is a 404, a 400, or a normal business state.
 *
 *   The ONE exception is E11000 (duplicate key). This repository
 *   does NOT catch it -- the service is where the translation
 *   from "duplicate key on slug_unique" to a 409 Conflict
 *   belongs, because the service owns the HTTP contract.
 *
 * ---------------------------------------------------------------------
 * WHY `insertBlog` AND `upsertBySlug` BOTH EXIST
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as page.repository.ts "WHY `insert` AND
 *   `upsertBySlug` BOTH EXIST". Two intents, two methods, no
 *   ambiguity at the call site:
 *
 *     insertBlog    -- STRICT. Create-or-fail. Admin Create button.
 *     upsertBySlug  -- IDEMPOTENT. Seed script, safely re-runnable.
 *
 *   The upsert preserves `status` and `publishedAt` on the update
 *   branch (via `$setOnInsert`) so re-running the seed against a
 *   production database does not silently unpublish a post an
 *   operator has already pushed live.
 *
 * ---------------------------------------------------------------------
 * WHY `publishById` / `unpublishById` / `renameSlug` ARE SEPARATE FROM `updateById`
 * ---------------------------------------------------------------------
 *
 *   Same as page.repository.ts. Publishing is a state transition
 *   with side effects on `publishedAt` and the audit trail, and
 *   renaming a slug is a URL-breaking operation. Both deserve
 *   their own method names so they are greppable and reviewable.
 *   Neither belongs on a generic PATCH body.
 *
 * ---------------------------------------------------------------------
 * LEAN DOCUMENTS -- WHY NOT HYDRATED
 * ---------------------------------------------------------------------
 *
 *   Every read here uses `.lean<LeanBlog>()`. Hydrated Mongoose
 *   documents carry `$set`, `$isNew`, `save()`, and a prototype
 *   chain -- none of which the callers use. The rule, applied
 *   across every repository in the codebase: reads are lean;
 *   writes return the freshly-written lean doc (via `returnDocument: 'after',
 *   lean: true` on `findOneAndUpdate`). No caller of a repository
 *   method should ever receive a hydrated document.
 *
 *   The one write that does NOT use `findOneAndUpdate` is
 *   `insertBlog`, which uses `Blog.create(...)`. `create` returns
 *   a hydrated document by default; we call `.toObject()` on the
 *   result to get back to a lean shape.
 */

import { Types } from 'mongoose';

import { Blog } from '../../shared/models/Blog.model';

import type {
  BlogSchema,
  BlogSeoSubdoc,
} from '../../shared/models/Blog.model';
import type { BlogStatus } from '@businessplus/shared-types';

// ---------------------------------------------------------------------
// Lean document types
// ---------------------------------------------------------------------

export type LeanBlog = BlogSchema & {
  readonly _id: Types.ObjectId;
};

/**
 * A projection of `LeanBlog` containing only the fields that
 * `BlogSummary` on the wire needs. Used by both list methods --
 * the public /blog card and the admin console row render the
 * same BlogSummary shape, so one projection serves both.
 *
 * Deliberately omits `bodyMarkdown`, `seo`, and `authorBio` --
 * a list of 200 posts does not need to ship 200 full article
 * bodies or 200 SEO blocks over the wire. The detail pages fetch
 * `BlogView` on navigation, not on list load.
 */
export type LeanBlogSummary = Pick<
  LeanBlog,
  | '_id'
  | 'slug'
  | 'title'
  | 'excerpt'
  | 'coverImagePublicId'
  | 'authorName'
  | 'authorAvatarPublicId'
  | 'tags'
  | 'status'
  | 'publishedAt'
  | 'updatedAt'
>;

// ---------------------------------------------------------------------
// Input types
// ---------------------------------------------------------------------

/**
 * The shape used by BOTH `insertBlog` (strict create) and
 * `upsertBySlug` (idempotent seed). See "WHY `insertBlog` AND
 * `upsertBySlug` BOTH EXIST" in the file header.
 *
 * Deliberately distinct from `LeanBlog`:
 *   - No `_id` (Mongoose generates it)
 *   - No `createdAt` / `updatedAt` (timestamps manage them)
 *   - No `publishedAt` (always null on create)
 *   - No `status` (always 'draft' on create)
 */
export interface InsertBlogInput {
  /** The URL path. Uniqueness is enforced by the slug_unique index. */
  readonly slug: string;

  /** The on-page H1 title. */
  readonly title: string;

  /** The short teaser rendered on every card. Required, non-empty. */
  readonly excerpt: string;

  /** The Cloudinary public ID of the cover image, or null. */
  readonly coverImagePublicId: string | null;

  /** The author's display name. */
  readonly authorName: string;

  /** The author's short bio, or null. */
  readonly authorBio: string | null;

  /** The Cloudinary public ID of the author's avatar, or null. */
  readonly authorAvatarPublicId: string | null;

  /** Freeform editorial tags. Empty array is legal. */
  readonly tags: readonly string[];

  /** The body content as raw Markdown. */
  readonly bodyMarkdown: string;

  /** The SEO sub-object. */
  readonly seo: BlogSeoSubdoc;

  /**
   * The admin User id (as a string) who created the document, or
   * null when the caller is the seed script. Stored for audit.
   */
  readonly updatedBy: string | null;
}

/**
 * The shape of a partial CONTENT update. Every field is optional
 * (PATCH semantics). Fields not present are left untouched.
 *
 * THREE-STATE FIELDS (`!== undefined` check in the patch builder):
 *   coverImagePublicId, authorBio, authorAvatarPublicId.
 *
 * REPLACEMENT FIELDS (present replaces the stored value wholesale):
 *   tags, seo.
 *
 * `slug` and `status` are deliberately absent -- see the file
 * header "WHY `publishById` / `unpublishById` / `renameSlug` ARE
 * SEPARATE FROM `updateById`".
 */
export interface UpdateBlogContentInput {
  readonly title?: string;
  readonly excerpt?: string;
  readonly coverImagePublicId?: string | null;
  readonly authorName?: string;
  readonly authorBio?: string | null;
  readonly authorAvatarPublicId?: string | null;
  readonly tags?: readonly string[];
  readonly bodyMarkdown?: string;
  readonly seo?: BlogSeoSubdoc;
}

/**
 * The filter shape accepted by `listSummaries` and
 * `countByFilter` (the ADMIN list). Only `status` is filterable
 * today -- the same posture as page.repository.ts's
 * `ListPagesFilter`. Adding `searchTerm` later is a new key on
 * this interface plus a regex clause in the filter builder.
 */
export interface ListBlogsFilter {
  readonly status?: BlogStatus;
}

/**
 * The filter shape accepted by `listPublishedSummaries` and
 * `countPublished` (the PUBLIC list). Status is IMPLICITLY
 * 'published' -- the caller cannot request a draft list because
 * the public surface does not serve one. `tag`, when present,
 * restricts to posts that carry that tag.
 */
export interface ListPublishedBlogsFilter {
  readonly tag?: string;
}

/**
 * The pagination shape accepted by both list methods. Uses `skip` /
 * `limit` (not `page` / `limit`) because the service layer is
 * responsible for the page -> skip arithmetic; the repository is a
 * primitive.
 */
export interface ListBlogsPagination {
  readonly skip: number;
  readonly limit: number;
}

// ---------------------------------------------------------------------
// Public reads
// ---------------------------------------------------------------------

/**
 * Fetch a PUBLISHED post by its slug. Returns `null` when:
 *
 *   - No post exists at that slug, OR
 *   - A post exists but `status: 'draft'`.
 *
 * From the public caller's perspective, both cases are "404, this
 * URL does not exist". Same information-disclosure posture as
 * `page.repository.findPublishedBySlug` -- the service does not
 * distinguish the two.
 */
export async function findPublishedBySlug(
  slug: string,
): Promise<LeanBlog | null> {
  const doc = await Blog.findOne({ slug, status: 'published' })
    .lean<LeanBlog>()
    .exec();

  return doc;
}

/**
 * Fetch a post by its MongoDB `_id`, ANY status. Used by the admin
 * console's detail view, which must be able to read drafts.
 *
 * Returns `null` for both "no such post" and "malformed ObjectId".
 */
export async function findById(id: string): Promise<LeanBlog | null> {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }

  const doc = await Blog.findById(new Types.ObjectId(id))
    .lean<LeanBlog>()
    .exec();

  return doc;
}

// ---------------------------------------------------------------------
// List reads -- ADMIN (sorted by updatedAt)
// ---------------------------------------------------------------------

/**
 * Return a page of `LeanBlogSummary` projections for the ADMIN
 * console, sorted by `updatedAt` descending (most-recently-edited
 * first). The compound index `{ status: 1, updatedAt: -1 }`
 * drives this query for any filtered list; an unfiltered list
 * falls back to a collection scan on the sort key.
 *
 * The caller is responsible for fetching the total count via
 * `countByFilter` -- keeping the two queries separate lets the
 * service run them in parallel if it wants.
 */
export async function listSummaries(
  filter: ListBlogsFilter,
  pagination: ListBlogsPagination,
): Promise<LeanBlogSummary[]> {
  const mongoFilter: Record<string, unknown> = {};
  if (filter.status !== undefined) {
    mongoFilter['status'] = filter.status;
  }

  const docs = await Blog.find(mongoFilter)
    .select(
      'slug title excerpt coverImagePublicId authorName ' +
        'authorAvatarPublicId tags status publishedAt updatedAt',
    )
    .sort({ updatedAt: -1 })
    .skip(pagination.skip)
    .limit(pagination.limit)
    .lean<LeanBlogSummary[]>()
    .exec();

  return docs;
}

/**
 * Count the posts matching the same filter shape accepted by
 * `listSummaries`. Kept as a separate function so the two queries
 * can be issued in parallel by the caller.
 */
export async function countByFilter(
  filter: ListBlogsFilter,
): Promise<number> {
  const mongoFilter: Record<string, unknown> = {};
  if (filter.status !== undefined) {
    mongoFilter['status'] = filter.status;
  }

  const total = await Blog.countDocuments(mongoFilter).exec();

  return total;
}

// ---------------------------------------------------------------------
// List reads -- PUBLIC (sorted by publishedAt)
// ---------------------------------------------------------------------

/**
 * Return a page of `LeanBlogSummary` projections for the PUBLIC
 * /blog list, sorted by `publishedAt` descending (newest-published
 * first). Status is IMPLICITLY 'published' -- a draft never
 * appears on the public list, regardless of the caller's filter.
 *
 * When `filter.tag` is present, the query adds `tags: <tag>` to the
 * filter and uses the `{ status: 1, tags: 1, publishedAt: -1 }`
 * index. Without a tag, the query uses the `{ status: 1,
 * publishedAt: -1 }` index. Both paths are index-covered -- see
 * Blog.model.ts "INDEXES".
 *
 * The tag comparison is EXACT (case-sensitive) at the DB layer.
 * The service lowercases tags on write and lowercases the query
 * tag before calling here, so the two sides always match.
 */
export async function listPublishedSummaries(
  filter: ListPublishedBlogsFilter,
  pagination: ListBlogsPagination,
): Promise<LeanBlogSummary[]> {
  const mongoFilter: Record<string, unknown> = { status: 'published' };
  if (filter.tag !== undefined && filter.tag.length > 0) {
    mongoFilter['tags'] = filter.tag;
  }

  const docs = await Blog.find(mongoFilter)
    .select(
      'slug title excerpt coverImagePublicId authorName ' +
        'authorAvatarPublicId tags status publishedAt updatedAt',
    )
    .sort({ publishedAt: -1 })
    .skip(pagination.skip)
    .limit(pagination.limit)
    .lean<LeanBlogSummary[]>()
    .exec();

  return docs;
}

/**
 * Count the posts matching the same filter shape accepted by
 * `listPublishedSummaries`. Status is implicitly 'published'.
 */
export async function countPublished(
  filter: ListPublishedBlogsFilter,
): Promise<number> {
  const mongoFilter: Record<string, unknown> = { status: 'published' };
  if (filter.tag !== undefined && filter.tag.length > 0) {
    mongoFilter['tags'] = filter.tag;
  }

  const total = await Blog.countDocuments(mongoFilter).exec();

  return total;
}

// ---------------------------------------------------------------------
// Public writes
// ---------------------------------------------------------------------

/**
 * STRICT create. Throws E11000 when the slug is already taken --
 * the unique index on `slug` is the source of truth for uniqueness,
 * and the service translates the duplicate-key error into a 409
 * Conflict for the admin console.
 *
 * Does NOT pre-check for slug existence. See page.repository.ts's
 * `insertPage` docblock for the TOCTOU reasoning -- the unique
 * index IS the check.
 *
 * Always creates with `status: 'draft'` and `publishedAt: null`.
 * Publishing is a separate, explicit transition.
 *
 * Returns the freshly-written lean document.
 */
export async function insertBlog(
  input: InsertBlogInput,
): Promise<LeanBlog> {
  const created = await Blog.create({
    slug: input.slug,
    title: input.title,
    excerpt: input.excerpt,
    coverImagePublicId: input.coverImagePublicId,
    authorName: input.authorName,
    authorBio: input.authorBio,
    authorAvatarPublicId: input.authorAvatarPublicId,
    tags: [...input.tags],
    bodyMarkdown: input.bodyMarkdown,
    seo: input.seo,
    status: 'draft',
    publishedAt: null,
    updatedBy: input.updatedBy,
  });

  // `Blog.create` returns a hydrated document. Convert to a plain
  // object to honour the "no hydrated documents cross this
  // boundary" rule documented in the file header.
  return created.toObject() as LeanBlog;
}

/**
 * IDEMPOTENT upsert keyed by slug. Used by the seed script, which
 * must be re-runnable on every environment without duplicate-key
 * failures.
 *
 * Behaviour:
 *   - If no post exists at `slug`, insert one with `status: 'draft'`
 *     and `publishedAt: null`.
 *   - If a post already exists at `slug`, REPLACE its content
 *     fields (title, excerpt, cover, author, tags, body, seo,
 *     updatedBy). PRESERVE `status` and `publishedAt` -- the seed
 *     must not silently unpublish a post an operator has already
 *     pushed live.
 *
 * The `$setOnInsert` split below is what enforces the "preserve
 * status on update" invariant. See page.repository.ts's
 * `upsertBySlug` for the identical pattern.
 *
 * Returns the freshly-written lean document.
 */
export async function upsertBySlug(
  input: InsertBlogInput,
): Promise<LeanBlog> {
  const doc = await Blog.findOneAndUpdate(
    { slug: input.slug },
    {
      $set: {
        title: input.title,
        excerpt: input.excerpt,
        coverImagePublicId: input.coverImagePublicId,
        authorName: input.authorName,
        authorBio: input.authorBio,
        authorAvatarPublicId: input.authorAvatarPublicId,
        tags: [...input.tags],
        bodyMarkdown: input.bodyMarkdown,
        seo: input.seo,
        updatedBy: input.updatedBy,
      },
      $setOnInsert: {
        slug: input.slug,
        status: 'draft',
        publishedAt: null,
      },
    },
    {
      upsert: true,
      returnDocument: 'after',
      lean: true,
    },
  ).exec();

  if (doc === null) {
    // Unreachable with the options above. If it ever runs, the
    // caller sees a clear runtime signal rather than a downstream
    // null-dereference with no context.
    throw new Error(
      'blog.repository.upsertBySlug: findOneAndUpdate returned null ' +
        'despite upsert:true, new:true. This indicates a Mongoose version ' +
        'mismatch or a driver-level anomaly -- check the mongoose version ' +
        'in apps/api/package.json against the driver release notes.',
    );
  }

  return doc as LeanBlog;
}

/**
 * Partial update of a post's CONTENT fields. Does NOT touch slug,
 * status, or publishedAt -- those have their own methods.
 *
 * Only the fields present on `input` are written. The `null` vs
 * `undefined` distinction is preserved for the three three-state
 * fields: passing `coverImagePublicId: null` clears the field;
 * omitting it leaves the current value alone.
 *
 * `tags` and `seo` are REPLACEMENT fields -- passing them replaces
 * the stored value wholesale, not merged.
 *
 * Returns `null` when no post exists with the given id, so the
 * service can map it to a 404.
 *
 * `updatedBy` is always written, even when no content field is
 * present -- the audit trail records WHO attempted the write.
 */
export async function updateById(
  id: string,
  input: UpdateBlogContentInput,
  updatedBy: string,
): Promise<LeanBlog | null> {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }

  // Build the $set object conditionally. The explicit `!==
  // undefined` checks are what make `null` (clear) work correctly
  // for the three three-state fields -- see "THREE THREE-STATE
  // FIELDS, NOT ONE" in the file header.
  const $set: Record<string, unknown> = { updatedBy };

  if (input.title !== undefined) {
    $set['title'] = input.title;
  }
  if (input.excerpt !== undefined) {
    $set['excerpt'] = input.excerpt;
  }
  // Three-state: `null` clears, a string sets, `undefined` (absent)
  // leaves the current value alone.
  if (input.coverImagePublicId !== undefined) {
    $set['coverImagePublicId'] = input.coverImagePublicId;
  }
  if (input.authorName !== undefined) {
    $set['authorName'] = input.authorName;
  }
  // Three-state.
  if (input.authorBio !== undefined) {
    $set['authorBio'] = input.authorBio;
  }
  // Three-state.
  if (input.authorAvatarPublicId !== undefined) {
    $set['authorAvatarPublicId'] = input.authorAvatarPublicId;
  }
  // Replacement field -- the array on the input REPLACES the
  // stored one; no merge. Copy the array so the caller's readonly
  // array is not stored by reference (Mongoose would do this
  // anyway on save, but being explicit avoids the appearance of
  // aliasing the caller's memory).
  if (input.tags !== undefined) {
    $set['tags'] = [...input.tags];
  }
  if (input.bodyMarkdown !== undefined) {
    $set['bodyMarkdown'] = input.bodyMarkdown;
  }
  // Replacement field -- the entire SEO sub-object is replaced.
  if (input.seo !== undefined) {
    $set['seo'] = input.seo;
  }

  const doc = await Blog.findByIdAndUpdate(
    new Types.ObjectId(id),
    { $set },
    { returnDocument: 'after', lean: true },
  ).exec();

  if (doc === null) {
    return null;
  }

  return doc as LeanBlog;
}

/**
 * Transition a post from any status to `'published'`. Idempotent
 * with respect to `publishedAt`: calling this on a post that is
 * ALREADY published leaves `publishedAt` untouched, so a
 * re-publish does not re-date the post's apparent original publish
 * moment.
 *
 * Same two-step pattern as `page.repository.publishById` -- reads
 * the current status first so the $set can be built conditionally.
 *
 * Returns `null` when no post exists with the given id.
 */
export async function publishById(
  id: string,
  updatedBy: string,
): Promise<LeanBlog | null> {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }

  const now = new Date();

  const current = await Blog.findById(new Types.ObjectId(id))
    .select('status')
    .lean<{ readonly status: BlogStatus }>()
    .exec();

  if (current === null) {
    return null;
  }

  const $set: Record<string, unknown> = { updatedBy };
  if (current.status !== 'published') {
    $set['status'] = 'published';
    $set['publishedAt'] = now;
  }

  const doc = await Blog.findByIdAndUpdate(
    new Types.ObjectId(id),
    { $set },
    { returnDocument: 'after', lean: true },
  ).exec();

  if (doc === null) {
    return null;
  }

  return doc as LeanBlog;
}

/**
 * Transition a post from `'published'` back to `'draft'`. Clears
 * `publishedAt` so a subsequent re-publish gets a fresh timestamp.
 *
 * Idempotent with respect to the target state: calling on a draft
 * is a no-op (only `updatedBy` is bumped).
 *
 * Returns `null` when no post exists with the given id.
 */
export async function unpublishById(
  id: string,
  updatedBy: string,
): Promise<LeanBlog | null> {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }

  const current = await Blog.findById(new Types.ObjectId(id))
    .select('status')
    .lean<{ readonly status: BlogStatus }>()
    .exec();

  if (current === null) {
    return null;
  }

  const $set: Record<string, unknown> = { updatedBy };
  if (current.status !== 'draft') {
    $set['status'] = 'draft';
    $set['publishedAt'] = null;
  }

  const doc = await Blog.findByIdAndUpdate(
    new Types.ObjectId(id),
    { $set },
    { returnDocument: 'after', lean: true },
  ).exec();

  if (doc === null) {
    return null;
  }

  return doc as LeanBlog;
}

/**
 * Change a post's slug. This is the ONLY method that mutates
 * `slug` after insert, and it exists as a dedicated function (not
 * a field on `updateById`) so every call site is greppable and
 * reviewable -- a URL change is a URL-breaking operation that
 * deserves its own method name.
 *
 * Does NOT update any other field. If a caller wants to rename a
 * slug AND update a title in the same transaction, they call this
 * then call `updateById` -- two operations with two clear audit
 * trails is better than one muddled one.
 *
 * Throws E11000 when the new slug is already taken (unique index).
 * The service translates that to a 409 Conflict.
 *
 * Returns `null` when no post exists with the given id.
 */
export async function renameSlug(
  id: string,
  newSlug: string,
  updatedBy: string,
): Promise<LeanBlog | null> {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }

  const doc = await Blog.findByIdAndUpdate(
    new Types.ObjectId(id),
    { $set: { slug: newSlug, updatedBy } },
    { returnDocument: 'after', lean: true },
  ).exec();

  if (doc === null) {
    return null;
  }

  return doc as LeanBlog;
}

/**
 * Hard delete. Returns `true` when a document was removed,
 * `false` when no post existed with the given id.
 *
 * The CMS uses hard delete (not soft delete) because posts have no
 * downstream referents today -- no Order, no Quotation, no
 * Provider profile stores a blogId. If a future feature adds post
 * references (a "related articles" sidebar, a comment collection
 * keyed by blogId), this method should switch to soft-delete with
 * a `deletedAt` field -- a schema change plus a repository change,
 * not a repository change alone.
 */
export async function deleteById(id: string): Promise<boolean> {
  if (!Types.ObjectId.isValid(id)) {
    return false;
  }

  const result = await Blog.findByIdAndDelete(new Types.ObjectId(id)).exec();

  return result !== null;
}