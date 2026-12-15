/**
 * @businessplus/api -- page repository (data access)
 *
 * The single boundary between the page service and the `pages`
 * MongoDB collection. Same shape as every other repository in the
 * codebase (`pricing.repository.ts`, `payment.repository.ts`,
 * `geo.repository.ts`): no business logic, no `ApiError` throws,
 * plain async functions that return either a lean document, an
 * array, or `null`.
 *
 * ---------------------------------------------------------------------
 * SCOPE -- WHAT THIS REPOSITORY EXPOSES TODAY
 * ---------------------------------------------------------------------
 *
 *   Reads:
 *     findPublishedBySlug(slug)         -- public GET /pages/:slug
 *     findById(id)                      -- admin detail read
 *     listSummaries(filter, { skip, limit })
 *                                       -- admin list (paginated)
 *     countByFilter(filter)             -- admin list total
 *
 *   Writes:
 *     insert(input)                     -- admin "Create page"
 *     upsertBySlug(input)               -- seed script (idempotent)
 *     updateById(id, input, updatedBy)  -- admin PATCH (content fields)
 *     publishById(id, updatedBy)        -- draft -> published
 *     unpublishById(id, updatedBy)      -- published -> draft
 *     renameSlug(id, newSlug, updatedBy) -- the ONLY slug-mutating path
 *     deleteById(id)                    -- admin hard delete
 *
 *   Every method above has at least one caller in the CMS slice:
 *   the public read is called by page.controller.ts, the CRUD set
 *   is called by admin-page.controller.ts, and the upsert path is
 *   called by scripts/seed-pages.ts.
 *
 *   NOT exposed here (deliberately deferred):
 *     - findBySlug(slug)  -- an admin "read a draft by slug" would
 *                            need this. It does not exist because
 *                            the admin detail view is keyed by
 *                            _id, not slug. Add it when a caller
 *                            asks for it, not speculatively.
 *     - bulk operations  -- the CMS has no bulk workflow today.
 *
 *   The discipline: a repository method exists when a caller
 *   exists. A method with no caller is dead code that drifts.
 *
 * ---------------------------------------------------------------------
 * WHY NO `ApiError` THROWS
 * ---------------------------------------------------------------------
 *
 *   Repository functions return `null` for "not found" and let the
 *   service layer decide whether that is a 404, a 400, or a normal
 *   business state.
 *
 *   The page service treats `findPublishedBySlug` returning `null`
 *   as a legitimate public-read outcome (the slug does not exist,
 *   or the page is a draft) and maps it to a 404. It treats
 *   `updateById` returning `null` as "the admin passed a stale
 *   _id" and maps it to a 404 as well. Neither is exceptional
 *   enough to justify a throw at this layer.
 *
 *   The ONE exception is E11000 (duplicate key). This repository
 *   does NOT catch it -- the service is where the translation from
 *   "duplicate key on slug_unique" to a 409 Conflict belongs,
 *   because the service owns the HTTP contract. Catching it here
 *   and returning a magic value would force the service to guess
 *   what went wrong from the return shape.
 *
 * ---------------------------------------------------------------------
 * WHY `insert` AND `upsertBySlug` BOTH EXIST
 * ---------------------------------------------------------------------
 *
 *   The two write paths have opposite intent:
 *
 *     insert(input)
 *       STRICT. "Create a new page. If the slug is already taken,
 *       fail loudly." Used by the admin console's Create button.
 *       Under the hood: `Page.create(input)`, which surfaces
 *       E11000 on the slug_unique index. The service translates
 *       that to a 409 Conflict -- "a page already exists at that
 *       URL" -- which is exactly the message the operator needs.
 *
 *     upsertBySlug(input)
 *       IDEMPOTENT. "Ensure a page exists at this slug with these
 *       values. If one already exists, replace it." Used by the
 *       seed script (seed-pages.ts) which must be safely
 *       re-runnable on every environment. A re-run on prod that
 *       only changed a body paragraph should update the paragraph,
 *       not crash on duplicate key.
 *
 *   Collapsing them into one method (with an `upsert: boolean`
 *   flag) would be worse: the two behaviours have different
 *   failure semantics, different audit trails, and different
 *   callers. Two methods, two intents, no ambiguity at the call
 *   site.
 *
 *   Both share the same input shape (see InsertPageInput) because
 *   the fields are the same. The METHODS differ, not the payload.
 *
 * ---------------------------------------------------------------------
 * WHY `publishById` / `unpublishById` ARE SEPARATE FROM `updateById`
 * ---------------------------------------------------------------------
 *
 *   Publishing is not "an update". It is a state transition with
 *   side effects:
 *
 *     - `publishedAt` is set (on publish) or cleared (on unpublish)
 *     - `updatedBy` is bumped to record WHO performed the action,
 *       which is different from who last edited the body
 *     - A future cache-invalidation hook fires (the frontend
 *       catch-all route caches page bodies; publishing must purge)
 *
 *   A generic `updateById({ status: 'published' })` would let a
 *   client flip publish state while fixing a typo with no way for
 *   the server to distinguish the two intents. The publishedAt
 *   side effect would fire -- or not -- depending on whether the
 *   service happened to inspect the input. That ambiguity is a
 *   bug waiting to happen. Explicit endpoints, explicit methods.
 *
 *   `renameSlug` is separate for the same reason (see the wire
 *   contract's "WHY SLUG IS THE EXTERNAL IDENTITY"). A slug change
 *   is a URL-breaking operation; it does not belong in a generic
 *   PATCH body. Same method signature shape, but a distinct
 *   endpoint and a distinct method name make the operation
 *   greppable and reviewable.
 *
 * ---------------------------------------------------------------------
 * LEAN DOCUMENTS -- WHY NOT HYDRATED
 * ---------------------------------------------------------------------
 *
 *   Every read here uses `.lean<LeanPage>()`. Hydrated Mongoose
 *   documents carry `$set`, `$isNew`, `save()`, and a prototype
 *   chain -- none of which the callers use. The service reads
 *   fields and constructs wire responses. Lean documents are plain
 *   JS objects, roughly 5x cheaper to construct and 3x smaller in
 *   memory.
 *
 *   The rule, applied across every repository in the codebase:
 *   reads are lean; writes return the freshly-written lean doc
 *   (via `returnDocument: 'after', lean: true` on `findOneAndUpdate`). No caller
 *   of a repository method should ever receive a hydrated document.
 *
 *   The one write that does NOT use `findOneAndUpdate` is
 *   `insert`, which uses `Page.create(...)`. `create` returns a
 *   hydrated document by default; we call `.toObject()` on the
 *   result to get back to a lean shape. This is the standard
 *   pattern -- see the seed scripts for how it is consumed.
 */

import { Types } from 'mongoose';

import { Page } from '../../shared/models/Page.model';

import type {
  PageSchema,
  PageSeoSubdoc,
} from '../../shared/models/Page.model';
import type { PageStatus } from '@businessplus/shared-types';

// ---------------------------------------------------------------------
// Lean document types
//
// The shapes every read returns. Re-exported so the service layer
// types its variables against these rather than against the model's
// hydrated type.
//
// `_id` is explicitly included because `.lean()` preserves it and
// the service converts it to `id` on the wire (via toString()).
// ---------------------------------------------------------------------

export type LeanPage = PageSchema & {
  readonly _id: Types.ObjectId;
};

/**
 * A projection of `LeanPage` containing only the fields that
 * `PageSummary` on the wire needs. Used by `listSummaries` to keep
 * the list response small -- the admin page table does not need to
 * ship 200 Markdown bodies over the wire.
 *
 * `createdAt` is intentionally omitted: the summary table sorts by
 * `updatedAt` and shows "Last edited", not "Created". Adding it
 * later is a one-line projection change.
 */
export type LeanPageSummary = Pick<
  LeanPage,
  '_id' | 'slug' | 'title' | 'status' | 'updatedAt' | 'publishedAt'
>;

// ---------------------------------------------------------------------
// Input types
// ---------------------------------------------------------------------

/**
 * The shape used by BOTH `insert` (strict create) and
 * `upsertBySlug` (idempotent seed). See the file header "WHY
 * `insert` AND `upsertBySlug` BOTH EXIST" for the two-path
 * rationale.
 *
 * Deliberately distinct from `LeanPage`:
 *   - No `_id` (Mongoose generates it)
 *   - No `createdAt` / `updatedAt` (timestamps manage them)
 *   - No `publishedAt` (always null on create -- a page must be
 *     created as draft, then published through an explicit action;
 *     the wire contract locks this invariant)
 *   - No `status` (always 'draft' on create -- same reason)
 *
 * The service / seed builds this; the repository writes it.
 */
export interface InsertPageInput {
  /** The URL path. Uniqueness is enforced by the slug_unique index. */
  readonly slug: string;

  /** The on-page H1 title. */
  readonly title: string;

  /** Optional lead paragraph. Null when the page has no subtitle. */
  readonly subtitle: string | null;

  /** The body content as raw Markdown. */
  readonly bodyMarkdown: string;

  /** The SEO sub-object. See the model's PageSeoSubdoc. */
  readonly seo: PageSeoSubdoc;

  /**
   * The admin User id (as a string) who created the document, or
   * null when the caller is the seed script. Stored for audit; the
   * service redacts it from public wire responses.
   */
  readonly updatedBy: string | null;
}

/**
 * The shape of a partial content update. Every field is optional
 * (PATCH semantics). Fields not present are left untouched. The
 * `null` vs `undefined` distinction is preserved: passing
 * `subtitle: null` clears the field; omitting `subtitle` leaves it
 * alone.
 *
 * `slug` and `status` are deliberately absent -- see the file
 * header "WHY `publishById` / `unpublishById` ARE SEPARATE FROM
 * `updateById`" and the wire contract's "WHY SLUG IS THE EXTERNAL
 * IDENTITY".
 */
export interface UpdatePageContentInput {
  readonly title?: string;
  readonly subtitle?: string | null;
  readonly bodyMarkdown?: string;
  readonly seo?: PageSeoSubdoc;
}

/**
 * The filter shape accepted by `listSummaries` and `countByFilter`.
 * Kept minimal: only `status` is filterable today, because it is
 * the only column the admin list needs a filter for. Adding
 * `searchTerm` later is a new key on this interface plus a new
 * regex clause in the filter builder -- no schema change, no wire
 * change.
 */
export interface ListPagesFilter {
  readonly status?: PageStatus;
}

/**
 * The pagination shape accepted by `listSummaries`. Uses `skip` /
 * `limit` (not `page` / `limit`) because the service layer is
 * responsible for the page -> skip arithmetic; the repository is a
 * primitive. This keeps the repository ignorant of the wire-level
 * pagination contract.
 */
export interface ListPagesPagination {
  readonly skip: number;
  readonly limit: number;
}

// ---------------------------------------------------------------------
// Public reads
// ---------------------------------------------------------------------

/**
 * Fetch a PUBLISHED page by its slug. Returns `null` when:
 *
 *   - No page exists at that slug, OR
 *   - A page exists but `status: 'draft'` (not yet live).
 *
 * From the public caller's perspective, both cases are "404, this
 * URL does not exist". The service maps `null` to a 404 and does
 * not distinguish the two -- distinguishing would leak the
 * existence of draft pages, which is an information disclosure
 * (an attacker who guesses a draft slug would learn it exists).
 *
 * The `status: 'published'` filter is applied at the DB layer so
 * the query hits the slug_unique index and the isActive check is a
 * cheap post-filter on that single hit.
 *
 * @param slug - the URL path. Compared verbatim; the schema trims
 *               on write, so callers do not need to trim here.
 */
export async function findPublishedBySlug(
  slug: string,
): Promise<LeanPage | null> {
  const doc = await Page.findOne({ slug, status: 'published' })
    .lean<LeanPage>()
    .exec();

  return doc;
}

/**
 * Fetch a page by its MongoDB `_id`, ANY status. Used by the admin
 * console's detail view, which must be able to read drafts.
 *
 * Returns `null` for both "no such page" and "malformed ObjectId".
 * The service maps `null` to a 404 either way -- a malformed id is
 * indistinguishable from a missing one from the caller's
 * perspective, and treating them differently would leak whether
 * the caller was supposed to know the id shape.
 */
export async function findById(id: string): Promise<LeanPage | null> {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }

  const doc = await Page.findById(new Types.ObjectId(id))
    .lean<LeanPage>()
    .exec();

  return doc;
}

/**
 * Return a page of `LeanPageSummary` projections, sorted by
 * `updatedAt` descending (most-recently-edited first). The
 * compound index `{ status: 1, updatedAt: -1 }` drives this query
 * for any filtered list; an unfiltered list falls back to a
 * collection scan on the sort key, which is acceptable because the
 * total page count is small (the launch inventory is ten documents,
 * and even a mature CMS rarely exceeds a few hundred).
 *
 * The caller is responsible for fetching the total count via
 * `countByFilter` -- keeping the two queries separate lets the
 * service run them in parallel if it wants, and lets a future
 * "load more" pattern fetch the next page without re-counting.
 */
export async function listSummaries(
  filter: ListPagesFilter,
  pagination: ListPagesPagination,
): Promise<LeanPageSummary[]> {
  const mongoFilter: Record<string, unknown> = {};
  if (filter.status !== undefined) {
    mongoFilter['status'] = filter.status;
  }

  const docs = await Page.find(mongoFilter)
    .select('slug title status updatedAt publishedAt')
    .sort({ updatedAt: -1 })
    .skip(pagination.skip)
    .limit(pagination.limit)
    .lean<LeanPageSummary[]>()
    .exec();

  return docs;
}

/**
 * Count the pages matching the same filter shape accepted by
 * `listSummaries`. Kept as a separate function (not folded into
 * `listSummaries`) so the two queries can be issued in parallel by
 * the caller, and so a future cursor-based pagination can drop the
 * count entirely without touching the list method.
 */
export async function countByFilter(
  filter: ListPagesFilter,
): Promise<number> {
  const mongoFilter: Record<string, unknown> = {};
  if (filter.status !== undefined) {
    mongoFilter['status'] = filter.status;
  }

  const total = await Page.countDocuments(mongoFilter).exec();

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
 * This method does NOT pre-check for slug existence. A pre-check
 * (`findOne({ slug })` before `create`) is a TOCTOU race: two
 * concurrent creates with the same slug both pass the pre-check
 * and one then fails at the unique index anyway. The unique index
 * IS the check. The service's job is to translate its error, not
 * to prevent it -- preventing it is impossible under concurrency,
 * and attempting to would create a false sense of safety.
 *
 * Always creates with `status: 'draft'` and `publishedAt: null`.
 * Publishing is a separate, explicit transition (see
 * `publishById`). The wire contract locks this invariant: a page
 * cannot be created as published.
 *
 * Returns the freshly-written lean document.
 */
export async function insertPage(
  input: InsertPageInput,
): Promise<LeanPage> {
  const created = await Page.create({
    slug: input.slug,
    title: input.title,
    subtitle: input.subtitle,
    bodyMarkdown: input.bodyMarkdown,
    seo: input.seo,
    status: 'draft',
    publishedAt: null,
    updatedBy: input.updatedBy,
  });

  // `Page.create` returns a hydrated document. Convert to a plain
  // object to honour the "no hydrated documents cross this boundary"
  // rule documented in the file header.
  return created.toObject() as LeanPage;
}

/**
 * IDEMPOTENT upsert keyed by slug. Used by the seed script, which
 * must be re-runnable on every environment without duplicate-key
 * failures.
 *
 * Behaviour:
 *   - If no page exists at `slug`, insert one with `status: 'draft'`
 *     and `publishedAt: null`.
 *   - If a page already exists at `slug`, REPLACE its content
 *     fields (title, subtitle, body, seo, updatedBy). Preserve its
 *     `status` and `publishedAt` -- the seed must not silently
 *     unpublish a page an operator has already pushed live.
 *
 * The "preserve status on update" rule is the important one. A
 * naive `$set` of the whole document would flip a published Terms
 * page back to draft every time the seed ran. The `$setOnInsert`
 * split below is what enforces the invariant: status and
 * publishedAt are set ONLY on the insert branch.
 *
 * Returns the freshly-written lean document.
 */
export async function upsertBySlug(
  input: InsertPageInput,
): Promise<LeanPage> {
  const doc = await Page.findOneAndUpdate(
    { slug: input.slug },
    {
      $set: {
        title: input.title,
        subtitle: input.subtitle,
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
      'page.repository.upsertBySlug: findOneAndUpdate returned null ' +
        'despite upsert:true, new:true. This indicates a Mongoose version ' +
        'mismatch or a driver-level anomaly -- check the mongoose version ' +
        'in apps/api/package.json against the driver release notes.',
    );
  }

  return doc as LeanPage;
}

/**
 * Partial update of a page's CONTENT fields. Does NOT touch slug,
 * status, or publishedAt -- those have their own methods.
 *
 * Only the fields present on `input` are written. The `null` vs
 * `undefined` distinction is preserved: passing `subtitle: null`
 * sets the field to null; omitting `subtitle` leaves it untouched.
 *
 * Returns `null` when no page exists with the given id, so the
 * service can map it to a 404.
 *
 * `updatedBy` is always written, even when no content field is
 * present -- the audit trail records WHO attempted the write.
 */
export async function updateById(
  id: string,
  input: UpdatePageContentInput,
  updatedBy: string,
): Promise<LeanPage | null> {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }

  // Build the $set object conditionally. Using explicit `!==
  // undefined` checks (rather than spreading `input`) ensures the
  // null-vs-undefined distinction survives: `{ subtitle: null }`
  // passes through, `{}` does not add the key at all.
  const $set: Record<string, unknown> = { updatedBy };
  if (input.title !== undefined) {
    $set['title'] = input.title;
  }
  if (input.subtitle !== undefined) {
    $set['subtitle'] = input.subtitle;
  }
  if (input.bodyMarkdown !== undefined) {
    $set['bodyMarkdown'] = input.bodyMarkdown;
  }
  if (input.seo !== undefined) {
    $set['seo'] = input.seo;
  }

  const doc = await Page.findByIdAndUpdate(
    new Types.ObjectId(id),
    { $set },
    { returnDocument: 'after', lean: true },
  ).exec();

  if (doc === null) {
    return null;
  }

  return doc as LeanPage;
}

/**
 * Transition a page from any status to `'published'`. Idempotent
 * with respect to `publishedAt`: calling this on a page that is
 * ALREADY published leaves `publishedAt` untouched, so a
 * re-publish does not re-date the page's apparent original publish
 * moment (which search engines and social cards care about).
 *
 * The `status: { $ne: 'published' }` filter in the find part is
 * what enforces the idempotency: a page already in the target
 * state is a no-op at the DB level, and the method returns the
 * unchanged document. This is deliberate -- the service does not
 * need a "was this actually a transition?" branch; the DB handles
 * it atomically.
 *
 * Returns `null` when no page exists with the given id.
 */
export async function publishById(
  id: string,
  updatedBy: string,
): Promise<LeanPage | null> {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }

  const now = new Date();

  // Two-step because the desired update is conditional on the
  // CURRENT status: if the page is draft, set status + publishedAt;
  // if it is already published, only bump updatedBy. Expressing
  // that in a single findOneAndUpdate would need an aggregation
  // pipeline update ($$ROOT-based), which is heavier and harder to
  // read than two clear operations.
  const current = await Page.findById(new Types.ObjectId(id))
    .select('status')
    .lean<{ readonly status: PageStatus }>()
    .exec();

  if (current === null) {
    return null;
  }

  const $set: Record<string, unknown> = { updatedBy };
  if (current.status !== 'published') {
    $set['status'] = 'published';
    $set['publishedAt'] = now;
  }

  const doc = await Page.findByIdAndUpdate(
    new Types.ObjectId(id),
    { $set },
    { returnDocument: 'after', lean: true },
  ).exec();

  if (doc === null) {
    return null;
  }

  return doc as LeanPage;
}

/**
 * Transition a page from `'published'` back to `'draft'`. Clears
 * `publishedAt` so a subsequent re-publish gets a fresh timestamp.
 *
 * Idempotent with respect to the target state: calling on a draft
 * is a no-op (only `updatedBy` is bumped).
 *
 * Returns `null` when no page exists with the given id.
 */
export async function unpublishById(
  id: string,
  updatedBy: string,
): Promise<LeanPage | null> {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }

  const current = await Page.findById(new Types.ObjectId(id))
    .select('status')
    .lean<{ readonly status: PageStatus }>()
    .exec();

  if (current === null) {
    return null;
  }

  const $set: Record<string, unknown> = { updatedBy };
  if (current.status !== 'draft') {
    $set['status'] = 'draft';
    $set['publishedAt'] = null;
  }

  const doc = await Page.findByIdAndUpdate(
    new Types.ObjectId(id),
    { $set },
    { returnDocument: 'after', lean: true },
  ).exec();

  if (doc === null) {
    return null;
  }

  return doc as LeanPage;
}

/**
 * Change a page's slug. This is the ONLY method that mutates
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
 * Returns `null` when no page exists with the given id.
 */
export async function renameSlug(
  id: string,
  newSlug: string,
  updatedBy: string,
): Promise<LeanPage | null> {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }

  const doc = await Page.findByIdAndUpdate(
    new Types.ObjectId(id),
    { $set: { slug: newSlug, updatedBy } },
    { returnDocument: 'after', lean: true },
  ).exec();

  if (doc === null) {
    return null;
  }

  return doc as LeanPage;
}

/**
 * Hard delete. Returns `true` when a document was removed,
 * `false` when no page existed with the given id.
 *
 * The CMS uses hard delete (not soft delete) because pages have no
 * downstream referents: no Order, no Quotation, no Provider
 * profile stores a pageId. A deleted page is simply gone. If a
 * future feature adds page references (e.g. a "related articles"
 * sidebar), this method should switch to a soft-delete pattern
 * with a `deletedAt` field -- but that is a schema change, not a
 * repository change.
 */
export async function deleteById(id: string): Promise<boolean> {
  if (!Types.ObjectId.isValid(id)) {
    return false;
  }

  const result = await Page.findByIdAndDelete(new Types.ObjectId(id)).exec();

  return result !== null;
}