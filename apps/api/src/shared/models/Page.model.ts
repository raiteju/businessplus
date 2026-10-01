/**
 * @businessplus/api -- Page model
 *
 * Mongoose schema and model for the `pages` collection.
 * ONE document per public CMS page. Holds the URL slug, the
 * on-page title and subtitle, the Markdown body, the SEO
 * sub-object, and the draft-vs-published lifecycle state that
 * gates whether the page is reachable at its URL.
 *
 * ---------------------------------------------------------------------
 * WHY A COLLECTION (NOT STATIC REACT FILES)
 * ---------------------------------------------------------------------
 *
 *   See the wire contract in `packages/shared-types/src/page.ts`
 *   for the full rationale. Short version: content is data, the
 *   same way prices are data (Lesson 364). Ten static .tsx files
 *   under app/legal/, app/about/, etc. would require a developer
 *   for every legal revision. A `pages` collection lets the
 *   admin console ship the first 10 footer pages as seeded drafts,
 *   then puts every future edit in the hands of an operator.
 *
 *   The model exists BEFORE the 10 pages are seeded because the
 *   seed script (`seed-pages.ts`) will need it, and because the
 *   admin console backend needs a schema to write against.
 *
 * ---------------------------------------------------------------------
 * WHY ONE DOCUMENT PER SLUG (THE UNIQUE INDEX)
 * ---------------------------------------------------------------------
 *
 *   A `slug` is a URL path. `/about` must resolve to exactly one
 *   page. Two Page documents claiming the slug `about` is a
 *   data-integrity error, not a state the application layer
 *   defends against -- exactly the same reasoning that puts a
 *   unique index on `PricingCatalog.countryId` (one catalog per
 *   country) and on `User.email` (one account per address).
 *
 *   The unique index is therefore a database-level guarantee, not
 *   a service-level convention. A racing pair of concurrent POSTs
 *   to `/admin/pages` with the same slug will have exactly one
 *   winner at the database; the loser gets a duplicate-key error,
 *   which the service translates to a 409 Conflict. The service
 *   does NOT pre-check with a findOne -- that pattern is a
 *   TOCTOU race waiting to happen. See page.service.ts.
 *
 *   FUTURE CONCERN -- THE ARCHIVED STATUS
 *
 *     When `'archived'` ships as a PageStatus (see the wire
 *     contract), an archived page still occupies its slug at the
 *     database level. If an operator later wants to publish a
 *     NEW page at `/about`, the unique index blocks it.
 *
 *     The correct migration at that point is a PARTIAL unique
 *     index scoped to the live statuses:
 *
 *       schema.index(
 *         { slug: 1 },
 *         {
 *           unique: true,
 *           partialFilterExpression: {
 *             status: { $in: ['draft', 'published'] },
 *           },
 *           name: 'slug_unique_live',
 *         },
 *       );
 *
 *     That lets an archived `/about` coexist with a fresh
 *     `/about` that is being drafted. It is NOT shipped now
 *     because 'archived' has no producer -- writing a partial
 *     index for a status that cannot occur is dead code that
 *     rots and misleads readers. When archived ships, this
 *     index is dropped and rebuilt as partial in one migration.
 *
 * ---------------------------------------------------------------------
 * WHY BODY IS A MARKDOWN STRING (NOT HTML, NOT STRUCTURED JSON)
 * ---------------------------------------------------------------------
 *
 *   See the wire contract's "WHY MARKDOWN" section for the full
 *   rationale. Storage-level summary:
 *
 *     - HTML -- rejected. Arbitrary markup in a database is an
 *       XSS surface that sanitizing never fully closes.
 *     - Rich-text JSON (ProseMirror / Lexical / Slate) --
 *       rejected for v1. Unreadable in the DB, undiffable, and
 *       coupled to the specific editor library.
 *     - Markdown -- chosen. Human-readable in `db.pages.findOne`,
 *       git-diffable, safe to render through a small sanitizer,
 *       paste-from-anywhere works.
 *
 *   The schema stores the raw Markdown. Rendering to HTML happens
 *   in the frontend (apps/web), NOT here. The API has no opinion
 *   about how Markdown becomes pixels; that is a presentation
 *   concern.
 *
 * ---------------------------------------------------------------------
 * WHY STATUS IS AN ENUM (NOT A BOOLEAN)
 * ---------------------------------------------------------------------
 *
 *   See the wire contract's "WHY STATUS IS A STRING UNION" section.
 *   Short version: `isPublished: boolean` cannot express
 *   'archived' later without a second boolean and a nonsense
 *   state. A string union with a schema-level enum makes the
 *   state machine explicit and the illegal combinations
 *   unrepresentable.
 *
 *   The schema-level enum rejects unknown values at write time.
 *   A typo like 'publish' (missing 'ed') fails the save with a
 *   Mongoose ValidationError, not a silent write of garbage.
 *
 * ---------------------------------------------------------------------
 * WHY SEO IS AN EMBEDDED SUB-DOCUMENT
 * ---------------------------------------------------------------------
 *
 *   `PageSeo` is a value object: `title`, `description`, and
 *   `ogImageUrl` travel together, are always edited together in
 *   the admin UI, and have no identity or lifecycle independent
 *   of the parent Page. Embedding is correct -- the same
 *   reasoning that embeds `TaxConfiguration` inside
 *   `PricingCatalog`.
 *
 *   The sub-schema uses `_id: false`. Value objects do not get
 *   their own `_id`; they are not addressable as resources.
 *
 *   Two SEO fields are `required` (title, description) and one is
 *   nullable (ogImageUrl). The nullable field is deliberate: a
 *   missing OG image has a meaningful fallback (the site-wide
 *   default share card), unlike a missing title which would
 *   render an empty `<title>` tag -- strictly worse than any
 *   reasonable default.
 *
 * ---------------------------------------------------------------------
 * WHY `publishedAt` IS SEPARATE FROM `updatedAt`
 * ---------------------------------------------------------------------
 *
 *   `timestamps: true` bumps `updatedAt` on EVERY write -- a
 *   typo fix, a subtitle tweak, a status flip. That is correct
 *   for `updatedAt` (it means "last write").
 *
 *   But "last write" is not the same question as "when was this
 *   page originally published?" Search engines, social share
 *   cards, and legal audits all care about the ORIGINAL publish
 *   date. If we only had `updatedAt`, fixing a typo on a Terms
 *   of Service page would silently change the page's apparent
 *   publish date, which is exactly the wrong signal.
 *
 *   `publishedAt` is therefore a distinct field, set by the
 *   service ONLY on the draft -> published transition. Subsequent
 *   edits do not touch it. Unpublishing (should 'archived' ship)
 *   will set it back to null; re-publishing will set a new date.
 *
 *   The schema enforces that `publishedAt` is null while
 *   `status: 'draft'` is NOT enforced here -- cross-field
 *   validation belongs in the service, per the same convention
 *   PricingCatalog uses for `isActive` vs `activatedAt`. The
 *   schema validates fields in isolation; the service validates
 *   the combinations.
 *
 * ---------------------------------------------------------------------
 * WHY `updatedBy` IS A STRING (NOT AN ObjectId)
 * ---------------------------------------------------------------------
 *
 *   Mirrors `PricingCatalog.updatedBy`. See that file's header
 *   for the full rationale. Short version: this is an AUDIT
 *   field, not a foreign key. We never `populate()` it, never
 *   query by it, never join on it. Storing it as a string keeps
 *   the schema independent of the User collection's _id type
 *   (currently ObjectId, but not a contract this collection
 *   should hard-depend on). The service is responsible for
 *   having the current admin's user ID as a string when it
 *   writes.
 *
 *   `null` is a legitimate value: pages created by the seed
 *   script (the 10 launch footer pages) have no admin author.
 *
 * ---------------------------------------------------------------------
 * INDEXES
 * ---------------------------------------------------------------------
 *
 *   - { slug: 1 } unique    -- the primary lookup. Every public
 *                              read (`GET /pages/:slug`), every
 *                              admin edit-by-slug, and the
 *                              footer's title batch-fetch all
 *                              hit this index.
 *
 *   - { status: 1, updatedAt: -1 }
 *                           -- the admin console's page list,
 *                              sorted by most-recently-edited,
 *                              filterable by status. The compound
 *                              order matches the query: equality
 *                              on `status`, sort on `updatedAt`.
 *
 *   Built explicitly by `seed-pages.ts` via `Page.createIndexes()`.
 *   With `autoIndex: false` in production, Mongoose does NOT
 *   build them at boot. Adding an index here means re-running the
 *   seed or calling `Page.createIndexes()` manually.
 *
 * ---------------------------------------------------------------------
 * ESM IMPORT NOTE
 * ---------------------------------------------------------------------
 *
 *   See User.model.ts. Access `models` via the default mongoose
 *   import; the named `models` export is type-only in Mongoose 8.
 */

import mongoose, {
  model,
  Schema,
  type HydratedDocument,
  type Model,
  type Types,
} from 'mongoose';

import type { PageStatus } from '@businessplus/shared-types';

// ---------------------------------------------------------------------
// Enumerations
//
// Declared as literals so runtime validation works even if
// shared-types is mid-refactor. `satisfies` catches typos against
// the canonical union at compile time.
// ---------------------------------------------------------------------

const PAGE_STATUSES = ['draft', 'published'] as const satisfies readonly PageStatus[];

// ---------------------------------------------------------------------
// Sub-schema: PageSeo
//
// Value object -- no identity. `_id: false`.
//
// See the file header "WHY SEO IS AN EMBEDDED SUB-DOCUMENT" for
// the rationale on embedding and on the two-required-one-nullable
// field distribution.
// ---------------------------------------------------------------------

export interface PageSeoSubdoc {
  readonly title: string;
  readonly description: string;
  readonly ogImageUrl: string | null;
}

const pageSeoSchema = new Schema<PageSeoSubdoc>(
  {
    title: {
      type: String,
      required: [true, 'seo.title is required'],
      trim: true,
      minlength: [1, 'seo.title cannot be empty'],
      maxlength: [200, 'seo.title must be at most 200 characters'],
    },
    description: {
      type: String,
      required: [true, 'seo.description is required'],
      trim: true,
      minlength: [1, 'seo.description cannot be empty'],
      maxlength: [500, 'seo.description must be at most 500 characters'],
    },
    ogImageUrl: {
      type: String,
      default: null,
      trim: true,
      maxlength: [500, 'seo.ogImageUrl must be at most 500 characters'],
    },
  },
  { _id: false },
);

// ---------------------------------------------------------------------
// Document interface
// ---------------------------------------------------------------------

export interface PageSchema {
  /** MongoDB primary key. Serialized to `id` via the id virtual. */
  _id: Types.ObjectId;

  /**
   * The URL path of the page. Unique across all Page documents.
   * See the file header "WHY ONE DOCUMENT PER SLUG" for the
   * unique-index contract and the future archived-status
   * migration plan.
   *
   * Format rules (validated by the service, not the schema):
   *   - lowercase letters, digits, hyphens, forward slashes
   *   - must start and end with a letter or digit
   *   - examples: 'about', 'legal/terms', 'help/posting-policy'
   *
   * The schema enforces presence, trim, and length bounds only.
   * Format is a business rule that belongs in the service -- the
   * schema should reject garbage, not express policy.
   */
  slug: string;

  /**
   * The on-page H1 title. See `PageView.title` in the wire
   * contract. Distinct from `seo.title` -- this is what a human
   * reads on the page; `seo.title` is what a search engine reads
   * in the tab / result snippet.
   */
  title: string;

  /**
   * An optional lead paragraph rendered below the H1. `null` when
   * the page has no subtitle. See `PageView.subtitle`.
   */
  subtitle: string | null;

  /**
   * The body content as raw Markdown. See the file header "WHY
   * BODY IS A MARKDOWN STRING". No upper length bound -- a Terms
   * of Service page can legitimately run to tens of thousands of
   * characters.
   */
  bodyMarkdown: string;

  /**
   * The per-page SEO metadata. See `PageSeoSubdoc`.
   */
  seo: PageSeoSubdoc;

  /**
   * The lifecycle state. Defaults to 'draft' on insert. The
   * service is responsible for enforcing the workflow invariant
   * "a page must be created as draft, then published through an
   * explicit action" -- the schema only enforces that the value
   * is one of the known statuses.
   */
  status: PageStatus;

  /**
   * When the page transitioned to `status: 'published'`. `null`
   * while the page is a draft. Set by the service on the draft ->
   * published transition ONLY, never on subsequent edits. See the
   * file header "WHY `publishedAt` IS SEPARATE FROM `updatedAt`".
   */
  publishedAt: Date | null;

  /**
   * The admin User `_id` (as a String -- see the file header) who
   * last wrote the document. `null` when the page was created by
   * a seed script or when the field has never been set.
   */
  updatedBy: string | null;

  /** Auto-populated by Mongoose `timestamps: true`. */
  createdAt: Date;

  /** Auto-populated by Mongoose `timestamps: true`. */
  updatedAt: Date;
}

export type PageDocument = HydratedDocument<PageSchema>;
export type PageModel = Model<PageSchema>;

// ---------------------------------------------------------------------
// Schema definition
// ---------------------------------------------------------------------

const pageSchema = new Schema<PageSchema>(
  {
    slug: {
      type: String,
      required: [true, 'slug is required'],
      trim: true,
      minlength: [1, 'slug cannot be empty'],
      // 200 chars is generous for a URL path ('legal/posting-policy'
      // is 20). A longer slug is almost certainly a copy-paste
      // accident, not an intentional URL.
      maxlength: [200, 'slug must be at most 200 characters'],
    },
    title: {
      type: String,
      required: [true, 'title is required'],
      trim: true,
      minlength: [1, 'title cannot be empty'],
      maxlength: [200, 'title must be at most 200 characters'],
    },
    subtitle: {
      type: String,
      default: null,
      trim: true,
      maxlength: [500, 'subtitle must be at most 500 characters'],
    },
    bodyMarkdown: {
      type: String,
      required: [true, 'bodyMarkdown is required'],
      minlength: [1, 'bodyMarkdown cannot be empty'],
    },
    seo: {
      type: pageSeoSchema,
      required: [true, 'seo configuration is required'],
    },
    status: {
      type: String,
      required: true,
      enum: {
        values: PAGE_STATUSES,
        message: 'status must be one of: {VALUES}',
      },
      default: 'draft',
    },
    publishedAt: {
      type: Date,
      default: null,
    },
    updatedBy: {
      type: String,
      default: null,
      trim: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: 'pages',
    toJSON: {
      virtuals: true,
    },
  },
);

// ---------------------------------------------------------------------
// Indexes
//
// Every index here is required by a specific query in
// page.repository.ts or by the seed script's index-creation step
// (`Page.createIndexes()` -- see seed-pages.ts). See the file
// header "INDEXES" section for the mapping.
//
// With `autoIndex: false` in production, these are built once by
// seed-pages.ts on first run. Adding an index here means
// re-running the seed or running `Page.createIndexes()` manually
// -- Mongoose will NOT build it at boot.
// ---------------------------------------------------------------------

// One page per slug. The primary lookup key for every public read
// and every admin edit-by-slug. See the file header "WHY ONE
// DOCUMENT PER SLUG" for the future archived-status migration
// plan (drop this index, rebuild as partial).
pageSchema.index(
  { slug: 1 },
  { unique: true, name: 'slug_unique' },
);

// The admin console's page list: filter by status, sort by
// most-recently-edited. Compound order matches the query shape
// (equality on status, sort on updatedAt descending).
pageSchema.index(
  { status: 1, updatedAt: -1 },
  { name: 'status_updated' },
);

// ---------------------------------------------------------------------
// Model export
//
// Re-registration guard against OverwriteModelError on Vercel warm
// invocations. See User.model.ts for the pattern rationale.
// ---------------------------------------------------------------------

export const Page: PageModel =
  (mongoose.models.Page as PageModel | undefined) ??
  model<PageSchema>('Page', pageSchema);