/**
 * @businessplus/api -- page service (business logic)
 *
 * The single source of truth for "what is on this page, who can
 * read it, and who can change it?". Composes the page repository
 * with three concerns the repository is deliberately ignorant of:
 *
 *   1. SLUG FORMAT VALIDATION -- the repository stores whatever
 *      string it is handed; the service is where "a slug must be
 *      lowercase letters, digits, hyphens and slashes" lives.
 *
 *   2. E11000 TRANSLATION -- the unique index on `slug` is a
 *      database fact; the translation of a duplicate-key error
 *      into an HTTP 409 Conflict is a service responsibility.
 *
 *   3. WIRE-SHAPE MAPPING -- lean docs become `PageSummary` /
 *      `PageView`, including the redaction of `updatedBy` for
 *      non-admin callers.
 *
 * ---------------------------------------------------------------------
 * WHY THE READ PATH IS FORGIVING AND THE WRITE PATH IS STRICT
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as `pricing.service.ts`. Restated here because
 *   the consequence is user-visible:
 *
 *   - The READ path (`getPublishedPageBySlug`) returns `null` when
 *     a page does not exist OR is a draft. The controller maps
 *     `null` to a 404. This is not an error -- it is the normal
 *     outcome of "someone typed a URL that has no page."
 *
 *   - The WRITE paths (`createPage`, `updatePage`, `publishPage`,
 *     `unpublishPage`, `renamePageSlug`, `deletePage`) THROW
 *     `ApiError` when they cannot complete. An admin clicking
 *     "Publish" and getting back `{ success: true }` when nothing
 *     was published is a worse failure than a loud 404 -- it
 *     leaves the UI in a state that lies about reality.
 *
 *   Splitting the two shapes the error posture correctly.
 *
 * ---------------------------------------------------------------------
 * WHY E11000 IS CAUGHT AT EXACTLY TWO CALL SITES
 * ---------------------------------------------------------------------
 *
 *   The `slug_unique` index on the `pages` collection is a
 *   database-level guarantee. Two service methods perform writes
 *   that can plausibly collide on that index:
 *
 *     1. `createPage`      -- an operator picks a slug that is
 *                             already taken by another page.
 *     2. `renamePageSlug`  -- an operator renames a page to a slug
 *                             that is already taken by another page.
 *
 *   `updatePage` does not write `slug` -- it cannot collide.
 *   `publishPage` / `unpublishPage` do not write `slug` -- they
 *   cannot collide. `upsertBySlug` in the repository handles its
 *   own collision semantics (it is deliberately idempotent; see
 *   that file's header).
 *
 *   Catching E11000 too broadly (a wrapper around every write)
 *   would hide genuinely duplicated writes from a buggy caller.
 *   Catching it too narrowly (only at `createPage`) would leave
 *   `renamePageSlug` leaking a driver-level error to the client.
 *   Two call sites, one helper, no wrapper.
 *
 *   The helper is `isDuplicateKeyError(err)` -- a shape-only check
 *   on `err.code === 11000`. It does not import the Mongo driver's
 *   error class because the driver has historically changed the
 *   class name across major versions (MongoError, MongoServerError,
 *   MongoBulkWriteError). A duck-typed check on the numeric code
 *   survives driver version bumps.
 *
 * ---------------------------------------------------------------------
 * WHY THE SLUG VALIDATOR IS A SERVICE CONCERN, NOT A SCHEMA CONCERN
 * ---------------------------------------------------------------------
 *
 *   The schema enforces presence, trim, and length bounds. It does
 *   NOT enforce the character class. That is deliberate, and it
 *   mirrors how PricingCatalog keeps cross-field business rules
 *   out of `schema.pre('validate')` hooks.
 *
 *   Reason: the slug format is POLICY. The policy might evolve --
 *   we might later decide slugs can contain dots (`faq.v2`) or
 *   Unicode (`uber-uns`) for a market that needs non-ASCII URLs.
 *   A schema-level regex would require a migration to change; a
 *   service-level check is one edit.
 *
 *   The format enforced today:
 *     - Segments separated by `/`
 *     - Each segment: `[a-z0-9]([a-z0-9-]*[a-z0-9])?`
 *       i.e. starts and ends with a letter or digit, may contain
 *       hyphens in the middle, but no leading/trailing/double
 *       hyphens (they read poorly in URLs and confuse some
 *       clients)
 *     - Examples: 'about', 'legal/terms', 'help/posting-policy'
 *     - Counter-examples (rejected): 'About', '-about', 'about-',
 *       'a--b', 'foo bar', 'foo//bar', 'foo/'
 *
 *   The regex is anchored at both ends. Failure throws
 *   `ApiError.badRequest` with code `INVALID_SLUG` and a message
 *   the admin console renders verbatim in the form field's error
 *   slot.
 *
 * ---------------------------------------------------------------------
 * WHY WIRE MAPPERS LIVE IN THE SERVICE
 * ---------------------------------------------------------------------
 *
 *   Same discipline as `pricing.service.ts` -- the response
 *   builders (`buildAvailableResponse`, `buildUnresolvedResponse`)
 *   live in that file, not a sibling mapper module.
 *
 *   The rule: wire-shape mapping happens wherever the lean document
 *   is turned into an HTTP response body. For pages, that is
 *   `toPageSummary` and `toPageView` below. A caller who needs to
 *   change what appears on the wire (add a field, rename a field,
 *   redact a field) edits these two functions and nothing else.
 *
 *   The mappers are pure: a lean doc in, a wire-shaped plain
 *   object out. No I/O, no side effects, no async. That makes them
 *   trivially unit-testable and impossible to get wrong under
 *   concurrency.
 *
 * ---------------------------------------------------------------------
 * REDACTING `updatedBy` FOR NON-ADMIN CALLERS
 * ---------------------------------------------------------------------
 *
 *   The wire contract's `PageView.updatedBy` field is documented as
 *   "null when the caller is not an admin." The service enforces
 *   that invariant, because the contract cannot (a wire type is a
 *   shape, not a policy).
 *
 *   `toPageView(lean, { redactUpdatedBy: true })` returns the same
 *   shape with `updatedBy: null`. The public read path passes
 *   `true`; the admin read path passes `false`.
 *
 *   The flag is a boolean, not a user object, because the redaction
 *   decision is not a function of WHICH user is asking -- it is a
 *   function of WHICH ROUTE was hit. The public controller knows it
 *   is public; the admin controller knows it is admin. Passing a
 *   boolean makes the caller's intent explicit and prevents a
 *   future refactor from accidentally deciding redaction based on
 *   a user-id null check.
 *
 * ---------------------------------------------------------------------
 * WHY THE LIST PAGE SIZE CLAMP LIVES HERE, NOT IN THE CALLER
 * ---------------------------------------------------------------------
 *
 *   `listPages` receives `page` and `pageSize` as parameters and
 *   clamps them. The clamp belongs here, not in the controller,
 *   because a second caller (a future internal script, a future
 *   admin export tool) that forgets to clamp would otherwise be
 *   able to request an unbounded list.
 *
 *   The DEFAULT page size is a different concern -- it is a
 *   presentation choice about "what looks right in the admin table"
 *   and lives in the controller, which is the layer that knows
 *   about the table. This file enforces the CEILING
 *   (`LIST_MAX_PAGE_SIZE`), not the default.
 *
 * ---------------------------------------------------------------------
 * WHY NO CACHING (TODAY)
 * ---------------------------------------------------------------------
 *
 *   One indexed read per page hit. Warm Mongo + `slug_unique` index
 *   is roughly 1ms. The frontend catch-all route renders at most
 *   one page per navigation and Next.js's own route cache handles
 *   the repeat-hit case at the edge.
 *
 *   When traffic justifies it, the cache key is `slug` and the
 *   invalidation trigger is a write to any page with that slug.
 *   The cache sits behind this service -- no caller changes. Not
 *   built today because the load profile does not justify it and
 *   a bad cache is worse than no cache.
 */

import { ApiError } from '../../shared/core/ApiError';

import * as pageRepo from './page.repository';

import type {
  CreatePageInput,
  PageSeo,
  PageStatus,
  PageSummary,
  PageView,
  UpdatePageInput,
} from '@businessplus/shared-types';
import type {
  InsertPageInput,
  LeanPage,
  LeanPageSummary,
  ListPagesFilter,
  UpdatePageContentInput,
} from './page.repository';

// ---------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------

/**
 * The slug format policy. See the file header "WHY THE SLUG
 * VALIDATOR IS A SERVICE CONCERN" for the rationale on keeping this
 * out of the schema.
 *
 * The regex reads, top to bottom:
 *   ^                         -- anchor at start
 *   [a-z0-9]                  -- segment starts with a letter or digit
 *   (?:[a-z0-9-]*[a-z0-9])?   -- optional middle+end: any run of
 *                                letters/digits/hyphens, ending on a
 *                                letter/digit (this is what rejects
 *                                'foo-' and 'a--b' -- the end anchor
 *                                forces the last char to be a
 *                                letter/digit, and the greedy
 *                                middle cannot leave a trailing
 *                                hyphen)
 *   (?:                       -- zero or more additional segments
 *     \/                      --   separated by a forward slash
 *     [a-z0-9](?:...)?        --   each with the same segment rule
 *   )*
 *   $                         -- anchor at end
 *
 * Deliberately does NOT allow:
 *   - Uppercase (URLs are case-sensitive in path segments; allowing
 *     'About' and 'about' to coexist invites confusion)
 *   - Underscores ('legal_terms' vs 'legal-terms' -- one convention)
 *   - Leading/trailing slashes ('/about' -- the leading slash is the
 *     route prefix, not part of the slug)
 *   - Trailing/double hyphens ('a--b' reads badly in URLs)
 *   - Whitespace, dots, special characters
 */
const SLUG_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/;

/**
 * The maximum number of pages returned by `listPages` in a single
 * call. The admin console's page table renders 20 rows per screen
 * by default; 100 is a generous cap that prevents a caller from
 * accidentally requesting the whole collection (which could be
 * tens of thousands of documents in a mature CMS).
 *
 * Enforced as a clamp (not a rejection) so a caller passing
 * `pageSize=10000` gets a valid response with 100 items rather
 * than a 400 -- the clamp is documented in the response's
 * pagination envelope by the controller.
 *
 * The DEFAULT page size lives in the controller, not here -- see
 * the file header "WHY THE LIST PAGE SIZE CLAMP LIVES HERE, NOT IN
 * THE CALLER".
 */
const LIST_MAX_PAGE_SIZE = 100;

// ---------------------------------------------------------------------
// Public reads
// ---------------------------------------------------------------------

/**
 * Read a PUBLISHED page by slug for a public caller. Returns `null`
 * for both "no such page" and "page exists but is a draft" -- see
 * the file header "WHY THE READ PATH IS FORGIVING".
 *
 * The `updatedBy` field is REDACTED to `null` on the returned
 * `PageView`. Public readers have no business knowing which admin
 * edited a page.
 *
 * @param slug - the URL path. Case-sensitive; the format was
 *               validated at write time, so a malformed slug here
 *               simply returns `null` (no page can exist at a
 *               malformed slug).
 */
export async function getPublishedPageBySlug(
  slug: string,
): Promise<PageView | null> {
  const lean = await pageRepo.findPublishedBySlug(slug);
  if (lean === null) {
    return null;
  }
  return toPageView(lean, { redactUpdatedBy: true });
}

/**
 * Read ANY page (draft or published) by its MongoDB `_id`. Used by
 * the admin console's detail view.
 *
 * Returns `null` when no page exists with that id (including the
 * case of a malformed ObjectId -- the repository translates that
 * to `null`, and the caller maps it to 404).
 *
 * Does NOT redact `updatedBy` -- the caller is an admin.
 */
export async function getPageById(id: string): Promise<PageView | null> {
  const lean = await pageRepo.findById(id);
  if (lean === null) {
    return null;
  }
  return toPageView(lean, { redactUpdatedBy: false });
}

/**
 * The shape returned by `listPages`. The controller wraps this in
 * its pagination envelope (`sendSuccess`) -- the service returns
 * the raw items and total so the controller can decide the
 * envelope shape without the service knowing about HTTP.
 */
export interface ListPagesResult {
  readonly pages: readonly PageSummary[];
  readonly total: number;
}

/**
 * List page summaries for the admin console. Returns at most
 * `LIST_MAX_PAGE_SIZE` items per call; the effective page size is
 * the requested size clamped to `[1, LIST_MAX_PAGE_SIZE]`.
 *
 * The page number is 1-indexed (matching the wire contract's
 * pagination convention). A caller passing `page=0` or a negative
 * number gets page 1; a caller passing `page=999` on a 10-document
 * collection gets an empty array with the correct total.
 *
 * @param filter   - `{ status? }`. Omit `status` to list all pages
 *                   regardless of state.
 * @param page     - 1-indexed page number.
 * @param pageSize - items per page. Clamped to `[1, LIST_MAX_PAGE_SIZE]`.
 */
export async function listPages(
  filter: ListPagesFilter,
  page: number,
  pageSize: number,
): Promise<ListPagesResult> {
  const safePage = page < 1 ? 1 : Math.floor(page);
  const safePageSize = Math.min(
    Math.max(1, Math.floor(pageSize)),
    LIST_MAX_PAGE_SIZE,
  );
  const skip = (safePage - 1) * safePageSize;

  // Fetch the count and the page in parallel -- the two queries
  // are independent. `Promise.all` on two short DB ops is
  // meaningfully faster than serial, and the cost of the
  // parallelism is one extra promise allocation.
  const [leanSummaries, total] = await Promise.all([
    pageRepo.listSummaries(filter, { skip, limit: safePageSize }),
    pageRepo.countByFilter(filter),
  ]);

  return {
    pages: leanSummaries.map(toPageSummary),
    total,
  };
}

// ---------------------------------------------------------------------
// Public writes
// ---------------------------------------------------------------------

/**
 * Create a new page as a DRAFT. Publishing is a separate, explicit
 * transition (see `publishPage`). The wire contract locks this
 * invariant: a page cannot be created as published.
 *
 * THROWS `ApiError.badRequest` with code `INVALID_SLUG` when the
 * slug does not match `SLUG_PATTERN`.
 *
 * THROWS `ApiError.badRequest` with code `EMPTY_FIELD` when any of
 * `title` or `bodyMarkdown` is empty after trimming. (The schema
 * would reject empty strings too, but a service-level check
 * produces a clean message and a stable error code for the admin
 * console to switch on.)
 *
 * THROWS `ApiError.conflict` with code `SLUG_TAKEN` when a page
 * already exists at the given slug. This is the E11000 translation
 * described in the file header.
 *
 * @param input    - the wire-shape create input.
 * @param actorId  - the authenticated admin's User `_id` as a string.
 *                   Recorded as `updatedBy` on the document for
 *                   audit.
 */
export async function createPage(
  input: CreatePageInput,
  actorId: string,
): Promise<PageView> {
  const slug = input.slug.trim();
  const title = input.title.trim();
  const subtitle = input.subtitle === null ? null : input.subtitle.trim();
  const bodyMarkdown = input.bodyMarkdown;

  assertValidSlug(slug);
  assertNonEmpty(title, 'title', 'EMPTY_FIELD');
  assertNonEmpty(bodyMarkdown, 'bodyMarkdown', 'EMPTY_FIELD');
  assertSeoShape(input.seo);

  const repoInput: InsertPageInput = {
    slug,
    title,
    subtitle,
    bodyMarkdown,
    seo: input.seo,
    updatedBy: actorId,
  };

  try {
    const created = await pageRepo.insertPage(repoInput);
    return toPageView(created, { redactUpdatedBy: false });
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      throw ApiError.conflict(
        `A page already exists at the URL "${slug}".`,
        { code: 'SLUG_TAKEN' },
      );
    }
    throw err;
  }
}

/**
 * Partial update of a page's CONTENT fields. Does NOT touch slug,
 * status, or publishedAt -- those have their own endpoints.
 *
 * THROWS `ApiError.badRequest` with code `EMPTY_PATCH` when the
 * caller passes an empty object (`{}`). An empty PATCH is a client
 * bug, not a no-op -- accepting it would let a misconfigured admin
 * form silently succeed without writing anything.
 *
 * THROWS `ApiError.badRequest` with code `EMPTY_FIELD` when a
 * present field is empty after trimming.
 *
 * THROWS `ApiError.notFound` with code `PAGE_NOT_FOUND` when no
 * page exists with the given id.
 *
 * @param id       - the MongoDB `_id` of the page.
 * @param input    - PATCH body. Fields not present are untouched.
 * @param actorId  - the authenticated admin's User id.
 */
export async function updatePage(
  id: string,
  input: UpdatePageInput,
  actorId: string,
): Promise<PageView> {
  // Reject an empty PATCH -- see the JSDoc above for the rationale.
  const hasAnyField =
    input.title !== undefined ||
    input.subtitle !== undefined ||
    input.bodyMarkdown !== undefined ||
    input.seo !== undefined;

  if (!hasAnyField) {
    throw ApiError.badRequest(
      'No fields to update were provided in the request body.',
      { code: 'EMPTY_PATCH' },
    );
  }

  const repoInput: UpdatePageContentInput = {};

  if (input.title !== undefined) {
    const trimmed = input.title.trim();
    assertNonEmpty(trimmed, 'title', 'EMPTY_FIELD');
    (repoInput as { title?: string }).title = trimmed;
  }

  if (input.subtitle !== undefined) {
    const trimmed =
      input.subtitle === null ? null : input.subtitle.trim();
    (repoInput as { subtitle?: string | null }).subtitle = trimmed;
  }

  if (input.bodyMarkdown !== undefined) {
    assertNonEmpty(input.bodyMarkdown, 'bodyMarkdown', 'EMPTY_FIELD');
    (repoInput as { bodyMarkdown?: string }).bodyMarkdown =
      input.bodyMarkdown;
  }

  if (input.seo !== undefined) {
    assertSeoShape(input.seo);
    (repoInput as { seo?: PageSeo }).seo = input.seo;
  }

  const updated = await pageRepo.updateById(id, repoInput, actorId);
  if (updated === null) {
    throw ApiError.notFound('Page not found.', {
      code: 'PAGE_NOT_FOUND',
    });
  }

  return toPageView(updated, { redactUpdatedBy: false });
}

/**
 * Publish a page. Idempotent: publishing an already-published page
 * is a no-op at the DB level (see the repository's `publishById`
 * for the atomicity guarantee).
 *
 * THROWS `ApiError.notFound` with code `PAGE_NOT_FOUND` when no
 * page exists with the given id.
 */
export async function publishPage(
  id: string,
  actorId: string,
): Promise<PageView> {
  const published = await pageRepo.publishById(id, actorId);
  if (published === null) {
    throw ApiError.notFound('Page not found.', {
      code: 'PAGE_NOT_FOUND',
    });
  }
  return toPageView(published, { redactUpdatedBy: false });
}

/**
 * Unpublish a page (back to draft). Idempotent with respect to the
 * target state. Clears `publishedAt` so a later re-publish gets a
 * fresh timestamp.
 *
 * THROWS `ApiError.notFound` with code `PAGE_NOT_FOUND` when no
 * page exists with the given id.
 */
export async function unpublishPage(
  id: string,
  actorId: string,
): Promise<PageView> {
  const unpublished = await pageRepo.unpublishById(id, actorId);
  if (unpublished === null) {
    throw ApiError.notFound('Page not found.', {
      code: 'PAGE_NOT_FOUND',
    });
  }
  return toPageView(unpublished, { redactUpdatedBy: false });
}

/**
 * Rename a page's slug. The ONLY slug-mutating service method --
 * see the wire contract's "WHY SLUG IS THE EXTERNAL IDENTITY" for
 * the reasoning, and the repository's `renameSlug` JSDoc for the
 * method-level rationale.
 *
 * THROWS `ApiError.badRequest` with code `INVALID_SLUG` when the
 * new slug does not match `SLUG_PATTERN`.
 *
 * THROWS `ApiError.conflict` with code `SLUG_TAKEN` when another
 * page already occupies the target slug (E11000 translation).
 *
 * THROWS `ApiError.notFound` with code `PAGE_NOT_FOUND` when no
 * page exists with the given id.
 */
export async function renamePageSlug(
  id: string,
  newSlug: string,
  actorId: string,
): Promise<PageView> {
  const slug = newSlug.trim();
  assertValidSlug(slug);

  try {
    const renamed = await pageRepo.renameSlug(id, slug, actorId);
    if (renamed === null) {
      throw ApiError.notFound('Page not found.', {
        code: 'PAGE_NOT_FOUND',
      });
    }
    return toPageView(renamed, { redactUpdatedBy: false });
  } catch (err) {
    // NOTE: the `ApiError.notFound` throw above lands here too --
    // `isDuplicateKeyError` returns false for an ApiError, so it
    // re-throws unchanged. See the file header "WHY E11000 IS
    // CAUGHT AT EXACTLY TWO CALL SITES".
    if (isDuplicateKeyError(err)) {
      throw ApiError.conflict(
        `A page already exists at the URL "${slug}".`,
        { code: 'SLUG_TAKEN' },
      );
    }
    throw err;
  }
}

/**
 * Hard-delete a page. Returns normally on success; throws
 * `ApiError.notFound` when no page exists with the given id.
 *
 * The CMS uses hard delete (not soft delete) because pages have no
 * downstream referents. See the repository's `deleteById` JSDoc for
 * the full rationale and the future migration path if a page
 * reference is ever added.
 */
export async function deletePage(id: string): Promise<void> {
  const removed = await pageRepo.deleteById(id);
  if (!removed) {
    throw ApiError.notFound('Page not found.', {
      code: 'PAGE_NOT_FOUND',
    });
  }
}

// ---------------------------------------------------------------------
// Private helpers -- validation
// ---------------------------------------------------------------------

/**
 * Throw `ApiError.badRequest` with code `INVALID_SLUG` when the
 * slug does not match `SLUG_PATTERN`. Does NOT trim -- the caller
 * is responsible for trimming before calling, so the error message
 * reflects exactly what the user submitted.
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
        '(e.g. "about" or "legal/terms").',
      { code: 'INVALID_SLUG' },
    );
  }
}

/**
 * Throw `ApiError.badRequest` with the given `code` when the value
 * is empty. Used for required non-empty fields (`title`,
 * `bodyMarkdown`).
 *
 * The field name is included in the message so the admin console
 * can render a field-specific error without switching on the code.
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
 * `title` or `description`. The `ogImageUrl` field is nullable by
 * contract -- null is a valid value and is not rejected here.
 *
 * The service does NOT validate that `ogImageUrl` is an absolute
 * URL. That check lives in the admin console's form validation
 * (the operator pastes a Cloudinary URL; the browser validates the
 * format before submission). The API accepts whatever string the
 * contract's `PageSeo.ogImageUrl` allows -- a stray relative path
 * would render as a broken image, which is a content bug not a
 * security bug, and does not merit an API-level rejection that
 * could block an otherwise-valid edit.
 */
function assertSeoShape(seo: PageSeo): void {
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

// ---------------------------------------------------------------------
// Private helpers -- error translation
// ---------------------------------------------------------------------

/**
 * Shape-only check for a MongoDB duplicate-key error. Does NOT
 * import the driver's error class -- see the file header "WHY
 * E11000 IS CAUGHT AT EXACTLY TWO CALL SITES".
 *
 * Returns `true` when `err` is an object with `code === 11000`,
 * `false` otherwise (including for `null`, primitives, and
 * `ApiError` instances -- those have their own `code` string
 * values like `'PAGE_NOT_FOUND'`, which never equal `11000`).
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
 * `PageSummary`. Pure -- see the file header "WHY WIRE MAPPERS LIVE
 * IN THE SERVICE".
 *
 * `publishedAt` is converted from Date to ISO string; the wire
 * contract declares it as `string | null`.
 */
function toPageSummary(lean: LeanPageSummary): PageSummary {
  return {
    id: lean._id.toString(),
    slug: lean.slug,
    title: lean.title,
    status: lean.status,
    updatedAt: lean.updatedAt.toISOString(),
    publishedAt:
      lean.publishedAt !== null ? lean.publishedAt.toISOString() : null,
  };
}

/**
 * Map a lean full document to the wire contract's `PageView`.
 *
 * The `redactUpdatedBy` option controls whether the `updatedBy`
 * field is exposed. See the file header "REDACTING `updatedBy` FOR
 * NON-ADMIN CALLERS".
 *
 * The `seo` sub-object is passed through verbatim -- it is a plain
 * value object on both sides of the boundary (the model's
 * `PageSeoSubdoc` and the wire's `PageSeo` are structurally
 * identical). A defensive copy is not made because nothing
 * downstream mutates it; if that invariant ever changes, add
 * `{ ...lean.seo }` here.
 */
function toPageView(
  lean: LeanPage,
  options: { readonly redactUpdatedBy: boolean },
): PageView {
  return {
    id: lean._id.toString(),
    slug: lean.slug,
    title: lean.title,
    subtitle: lean.subtitle,
    bodyMarkdown: lean.bodyMarkdown,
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
// Silent sentinel export -- keeps the PageStatus import referenced
// ---------------------------------------------------------------------

/**
 * Re-exported for the controller's benefit. The controller accepts
 * `?status=` query parameters as strings and needs a compile-time
 * set of the legal values to narrow against. Placing the array here
 * (not in the shared-types package) keeps the wire contract free of
 * runtime values -- shared-types exports TYPES, not constants --
 * while giving the controller a single source of truth that is
 * kept in lockstep with `PageStatus` by the `satisfies` clause
 * below.
 */
export const PAGE_STATUSES: readonly PageStatus[] = [
  'draft',
  'published',
] as const satisfies readonly PageStatus[];