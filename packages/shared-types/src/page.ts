/**
 * Page wire contracts.
 *
 * One Page document per public URL that is NOT a dynamic route:
 * /about, /legal/terms, /faq, /help, /contact, /advertise, /join-us,
 * /member-benefits, /legal/privacy, /legal/posting-policy. These are
 * exactly the 10 footer links that currently 404 (see handoff v26
 * Section 29.1) -- they are the first consumers of this contract.
 *
 * ---------------------------------------------------------------------
 * WHY A CMS, NOT 10 STATIC REACT FILES
 * ---------------------------------------------------------------------
 *
 *   The fast path is to hand-write 10 .tsx files under app/legal/,
 *   app/about/, etc. That path is a dead end. Every future legal
 *   edit (Terms of Use update, Privacy Policy revision, Contact
 *   email change) would require a developer, a PR, a review, a
 *   deploy. Every marketing tweak to /about would go through the
 *   same queue.
 *
 *   The correct model is the one v26 already proved for prices:
 *   content is DATA. Admin edits a field. No developer. No deploy.
 *
 *   This is the same lesson as Lesson 364 ("Prices are data. Full
 *   stop.") applied to prose instead of numbers. The mechanism
 *   differs (Markdown instead of integer minor units) but the
 *   discipline is identical.
 *
 * ---------------------------------------------------------------------
 * WHY MARKDOWN (NOT HTML, NOT RICH-TEXT JSON)
 * ---------------------------------------------------------------------
 *
 *   Three candidate body formats, three trade-offs:
 *
 *   1. RAW HTML
 *      - Renders trivially.
 *      - But: a malicious or careless admin can inject <script>,
 *        <iframe>, or an onerror attribute. Sanitizing arbitrary
 *        HTML is a moving target -- every new browser feature is a
 *        new bypass. Rejected.
 *
 *   2. RICH-TEXT JSON (ProseMirror / Lexical / Slate document tree)
 *      - Structured, safe to render through a whitelist of node
 *        types, and the natural fit for a WYSIWYG editor.
 *      - But: the JSON is unreadable in the database, diffing two
 *        versions is meaningless, and the schema is coupled to the
 *        specific editor library. Switching editors later is a
 *        data migration. Rejected for v1.
 *
 *   3. MARKDOWN
 *      - Human-readable in the raw database row. Support can
 *        `db.pages.findOne({ slug: 'legal/terms' })` and read the
 *        content directly without a parser.
 *      - Trivially diffable: git-style diffs work on Markdown.
 *      - Safe to render through a sanitizing Markdown renderer
 *        (remark + rehype-sanitize, or marked + DOMPurify). The
 *        sanitizer has a small, well-understood attack surface.
 *      - Paste-from-anywhere works: admins can draft in Notion,
 *        Google Docs, Obsidian, or a text file and paste into the
 *        editor. No format-mangling.
 *      - Universal tooling: every editor, every IDE, every
 *        Markdown-aware LLM can produce and consume it.
 *      - Chosen.
 *
 *   If the admin console later demands WYSIWYG blocks (image
 *   galleries, embedded forms, callout boxes), the correct
 *   migration is to add a structured `blocks` field ALONGSIDE
 *   `bodyMarkdown`. Markdown stays as the fallback for legacy
 *   content; new content uses blocks. This contract does NOT
 *   pre-commit to that shape -- see the "WHAT IS DELIBERATELY NOT
 *   HERE" section below.
 *
 * ---------------------------------------------------------------------
 * WHY SLUG IS THE EXTERNAL IDENTITY
 * ---------------------------------------------------------------------
 *
 *   Every Page document has TWO identifiers:
 *
 *     _id   -- the MongoDB primary key. Opaque, internal, never
 *              appears in a URL or a wire response beyond `id` for
 *              admin CRUD.
 *
 *     slug  -- the URL path. 'about', 'legal/terms', 'faq'. This
 *              is what the outside world refers to the page by.
 *
 *   URLs are a CONTRACT WITH THE OUTSIDE WORLD. Every inbound link,
 *   every search-engine index, every bookmark references a slug,
 *   not an _id. If we ever rename /about to /company, the correct
 *   migration is a 301 redirect at the slug level:
 *
 *     GET /about  ->  301  GET /company
 *
 *   The _id never changes. Renaming at the _id level would mean
 *   rebuilding the redirect map every time -- and the redirect map
 *   is what search engines and browsers actually consume.
 *
 *   The unique index on `slug` (see Page.model.ts) is therefore a
 *   database-level guarantee: "two pages cannot claim the same
 *   URL." A collision is a data-integrity error, not a state the
 *   application layer defends against.
 *
 *   Slug format (validated by the service, not the schema):
 *     lowercase letters, digits, hyphens, and forward slashes.
 *     Must start and end with a letter or digit.
 *     Examples: 'about', 'legal/terms', 'help/posting-policy'.
 *   Forward slashes are legal because they let the CMS serve
 *   nested paths (/legal/terms, /legal/privacy) without a nested
 *   route structure in the frontend -- one catch-all route reads
 *   the slug and looks up the page.
 *
 * ---------------------------------------------------------------------
 * WHY STATUS IS A STRING UNION, NOT A BOOLEAN
 * ---------------------------------------------------------------------
 *
 *   The obvious encoding for publish state is `isPublished: boolean`.
 *   It is also the wrong encoding, for a reason Lesson 365 already
 *   established for pricing: a per-product feature toggle is a
 *   better primitive than a boolean when the state has room to
 *   grow.
 *
 *   Content lifecycle has at least three states we will eventually
 *   want:
 *
 *     'draft'      -- being written; not reachable at its URL
 *     'published'  -- live; reachable at its URL
 *     'archived'   -- deliberately retired; 410 Gone at its URL,
 *                     but the document is preserved (legal /
 *                     audit / SEO-friendly retirement)
 *
 *   A boolean cannot express 'archived' without adding a second
 *   boolean (`isArchived`), which then allows the nonsense state
 *   `{ isPublished: true, isArchived: true }`. A string union
 *   makes the state machine explicit and the illegal combinations
 *   unrepresentable.
 *
 *   Adding 'archived' later is one union member added to this file.
 *   No other type in the codebase changes. Compare that to the
 *   blast radius of refactoring `isPublished: boolean` to
 *   `status: 'draft' | 'published' | 'archived'` across every
 *   consumer once the feature ships.
 *
 * ---------------------------------------------------------------------
 * WHY SEO IS A GROUPED SUB-OBJECT
 * ---------------------------------------------------------------------
 *
 *   Page-level SEO fields travel together:
 *
 *     - seoTitle         -- the <title> tag (often different from
 *                           the H1 for keyword targeting)
 *     - seoDescription   -- the <meta name="description"> text
 *     - seoOgImageUrl    -- the Open Graph share card image
 *     - (future) canonicalUrl, noIndex, structuredData
 *
 *   Two shapes are possible:
 *
 *     A) Flat: `page.seoTitle`, `page.seoDescription`, ...
 *        Every page has three new top-level fields. Adding
 *        `noIndex` later is a fourth. Adding structuredData is a
 *        fifth. The Page document grows without bound.
 *
 *     B) Grouped: `page.seo.title`, `page.seo.description`, ...
 *        Every page has ONE new field (`seo`). The shape of `seo`
 *        evolves independently. Adding `noIndex` is one line in
 *        the PageSeo interface. The Page document stays small.
 *
 *   Grouped (B) is chosen. The cost is one extra level of nesting;
 *   the benefit is a clean extension seam for the four or five
 *   SEO fields the admin console will eventually want. This is the
 *   same reasoning that put tax config in a sub-object on
 *   PricingCatalog rather than three flat fields.
 *
 * ---------------------------------------------------------------------
 * WHAT IS DELIBERATELY NOT HERE (YAGNI)
 * ---------------------------------------------------------------------
 *
 *   - VERSION HISTORY. The audit fields (`updatedBy`, `updatedAt`,
 *     `publishedAt`) cover the 90% support case ("who changed the
 *     Terms page last Tuesday?"). A full git-style version history
 *     is a substantial feature -- a `page_revisions` collection,
 *     a diff UI, a restore flow. Add it when someone actually
 *     asks. The current shape does not block it: revisions would
 *     be a sibling collection keyed by `pageId`, with no change to
 *     this contract.
 *
 *   - LOCALIZATION. Multi-language pages need a `locale` field on
 *     the document AND a translation workflow in the admin
 *     console. Not modelled until a non-English market goes live.
 *
 *   - ACCESS CONTROL. Every page in this CMS is public. If a
 *     future page needs gating (a logged-in-only pricing page, a
 *     provider-only onboarding guide), add an `access` field with
 *     a discriminated union. Not modelled today because no page
 *     needs it.
 *
 *   - FOOTER PLACEMENT. "Which pages appear in the footer, in
 *     which column, in what order" is a NAVIGATION concern, not a
 *     CONTENT concern. The footer component continues to
 *     hard-code its structure (10 links, 3 columns). It fetches
 *     each page's TITLE from this CMS but keeps its own link
 *     layout. When footer configuration becomes data-driven, a
 *     separate `FooterConfig` model handles it -- not this
 *     contract.
 *
 *   - BLOCKS / WIDGETS. See "WHY MARKDOWN" -- the body is a
 *     Markdown string. Structured content blocks are a future
 *     field, not a v1 shape.
 *
 * ---------------------------------------------------------------------
 * CONSUMERS OF THIS CONTRACT
 * ---------------------------------------------------------------------
 *
 *   Backend:
 *     - Page.model.ts              (Mongoose schema)
 *     - page.repository.ts         (data access)
 *     - page.service.ts            (business logic + slug validation)
 *     - page.controller.ts         (HTTP handlers)
 *     - page.routes.ts             (public GET /pages/:slug)
 *     - admin-page.controller.ts   (admin CRUD)  -- future file
 *     - admin-page.routes.ts       (admin CRUD)  -- future file
 *
 *   Frontend:
 *     - apps/web/src/lib/pages.ts             (fetch helpers)
 *     - apps/web/src/app/(marketing)/[...slug]/page.tsx
 *                                             (catch-all renderer)
 *     - apps/web/src/components/marketing/SiteFooter.tsx
 *                                             (fetches titles)
 *     - apps/web/src/app/(admin)/admin/pages/* (admin console UI)
 */

// ---------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------

/**
 * The lifecycle state of a Page.
 *
 *   'draft'     -- being written or revised. Not reachable at its
 *                  URL. Public GET /pages/:slug returns 404.
 *
 *   'published' -- live. Reachable at its URL. Public GET
 *                  /pages/:slug returns the page.
 *
 *   'archived' is a planned future member. When it ships, archived
 *   pages return 410 Gone at their URL and the admin console shows
 *   them in a separate tab. Not added today because no page has
 *   needed retirement yet, and adding a union member with no
 *   producer or consumer is dead code.
 *
 *   The set of allowed values is small, closed, and enforced at the
 *   schema level (see Page.model.ts). A typo in a service call site
 *   fails at compile time via this union.
 */
export type PageStatus = 'draft' | 'published';

// ---------------------------------------------------------------------
// SEO sub-object
// ---------------------------------------------------------------------

/**
 * Per-page SEO metadata. Grouped as a sub-object -- see the file
 * header "WHY SEO IS A GROUPED SUB-OBJECT" for the rationale.
 *
 * All three fields are required on the document, but their VALUES
 * are free-form strings. The admin console will provide sensible
 * defaults derived from the page's `title` and `subtitle` on
 * create; the fields are editable from there.
 */
export interface PageSeo {
  /**
   * The <title> tag content. Often different from the on-page H1
   * (`PageView.title`) for keyword targeting -- e.g. the H1 might
   * read "About BusinessPlus" while the SEO title reads
   * "About BusinessPlus | Dubai Service Marketplace".
   *
   * Recommended length: 50-60 characters for search-result display.
   * Longer titles get truncated by Google and other engines.
   * Enforced as a soft validation in the admin UI, not here -- the
   * wire contract accepts any non-empty string.
   */
  readonly title: string;

  /**
   * The <meta name="description"> content. Rendered by search
   * engines and social share previews.
   *
   * Recommended length: 150-160 characters. Enforced as a soft
   * validation in the admin UI, not here.
   */
  readonly description: string;

  /**
   * The Open Graph share card image URL. Rendered when a link to
   * this page is shared on WhatsApp, Twitter/X, LinkedIn, Slack,
   * iMessage, etc.
   *
   * `null` when no image has been set -- the share preview falls
   * back to a site-wide default (the marketing OG image). This is
   * the only nullable field in `PageSeo` because the fallback is
   * meaningful (unlike a missing title, which would render an
   * empty <title> tag -- worse than a fallback).
   *
   * When non-null, MUST be an absolute URL (https://...). The admin
   * console uploads through Cloudinary and stores the resulting
   * CDN URL, so this is typically a res.cloudinary.com URL. The
   * service layer rejects relative paths at write time.
   */
  readonly ogImageUrl: string | null;
}

// ---------------------------------------------------------------------
// Summary (list-row shape)
// ---------------------------------------------------------------------

/**
 * The minimum shape needed to render a Page in a list view (the
 * admin console's page table). Deliberately omits the body and the
 * SEO sub-object -- a list of 200 pages does not need to ship
 * 200 Markdown bodies over the wire.
 *
 * The admin console fetches `PageView` on row click, not on list
 * load. This mirrors how the Order list works (OrderRow -> detail
 * fetch) and keeps the list endpoint cheap.
 */
export interface PageSummary {
  /**
   * The MongoDB `_id` as a string. Used by the admin console for
   * row identity and for the detail fetch URL
   * (GET /admin/pages/:id). NEVER used in a public URL -- public
   * reads go through `slug`.
   */
  readonly id: string;

  /**
   * The URL path of the page. See the file header "WHY SLUG IS THE
   * EXTERNAL IDENTITY" for the format rules.
   */
  readonly slug: string;

  /**
   * The on-page H1 title. Rendered in the admin list so an operator
   * can recognize a row at a glance -- "About BusinessPlus" is more
   * readable than "about".
   */
  readonly title: string;

  /**
   * The lifecycle state. Rendered as a badge in the admin list
   * (green "Published" / gray "Draft"). See `PageStatus` for the
   * full state machine.
   */
  readonly status: PageStatus;

  /**
   * ISO 8601 timestamp of the last write to the document. Bumped
   * automatically by Mongoose `timestamps: true` on every save
   * (including a status flip). Displayed in the admin list so an
   * operator can sort by "recently edited."
   */
  readonly updatedAt: string;

  /**
   * ISO 8601 timestamp of when the page transitioned to
   * `status: 'published'`. `null` while the page is a draft.
   *
   * Distinct from `updatedAt`: a published page can be edited
   * without changing `publishedAt` (fixing a typo should not
   * re-date the page's "originally published" timestamp, which
   * search engines and social cards care about). The service
   * updates `publishedAt` ONLY on the draft -> published
   * transition, never on subsequent edits.
   */
  readonly publishedAt: string | null;
}

// ---------------------------------------------------------------------
// Full page view
// ---------------------------------------------------------------------

/**
 * The complete Page document as returned on the wire, for both
 * public reads (GET /pages/:slug) and admin reads
 * (GET /admin/pages/:id).
 *
 * The shape is IDENTICAL for both callers. The difference is what
 * the service returns, not what the type declares:
 *
 *   - Public read: `status` is always 'published' (the service
 *     filters drafts out before they reach the response). The
 *     `updatedBy` field is nulled out -- see below.
 *
 *   - Admin read: any `status` is possible. `updatedBy` carries
 *     the admin user's ID.
 *
 * The single-shape discipline is the same one the wire contracts
 * for Orders and Quotations use: one type, many callers, one
 * source of truth for the field list.
 */
export interface PageView {
  /**
   * The MongoDB `_id` as a string. Used by the admin console for
   * edit-in-place operations. Public callers receive it too (it is
   * not a secret) but should not build URLs from it -- `slug` is
   * the public identity.
   */
  readonly id: string;

  /**
   * The URL path of the page. See the file header for the format
   * rules.
   */
  readonly slug: string;

  /**
   * The on-page H1 title. Rendered as the primary heading of the
   * page.
   *
   * NOT the same as `seo.title` -- see `PageSeo.title` for the
   * distinction. The H1 is what a human reads on the page; the
   * SEO title is what a search engine reads in the tab / result
   * snippet.
   */
  readonly title: string;

  /**
   * An optional secondary heading rendered below the H1 -- a
   * one-line lead paragraph. `null` when not set.
   *
   * Stored separately from `bodyMarkdown` (rather than as the
   * first paragraph of the body) so the marketing template can
   * style it differently from body prose without parsing the
   * Markdown to find "the first paragraph."
   */
  readonly subtitle: string | null;

  /**
   * The body content as raw Markdown. NOT pre-rendered to HTML --
   * the frontend is responsible for rendering. See the file header
   * "WHY MARKDOWN" for the full rationale and the sanitization
   * requirements that follow.
   *
   * The wire contract accepts any non-empty string. Length is not
   * bounded -- a Terms of Service page can legitimately run to
   * tens of thousands of characters.
   */
  readonly bodyMarkdown: string;

  /**
   * The per-page SEO metadata. See `PageSeo` for field-level
   * details and the file header for why this is grouped.
   */
  readonly seo: PageSeo;

  /**
   * The lifecycle state. See `PageStatus`.
   */
  readonly status: PageStatus;

  /**
   * ISO 8601 timestamp of the draft -> published transition. `null`
   * while the page is a draft. See `PageSummary.publishedAt` for
   * why this is distinct from `updatedAt`.
   */
  readonly publishedAt: string | null;

  /**
   * The admin User `_id` (as a string) who last wrote the
   * document. `null` when the page was created by a seed script
   * (the 10 launch pages will be seeded) or when the caller is not
   * an admin.
   *
   * The service REDACTES this to null for non-admin callers. The
   * field is on the wire because the admin console needs it
   * ("Last edited by Aisha Al Mansoori"), but leaking which admin
   * touched a page to anonymous public readers is an unnecessary
   * information disclosure. See Page.service.ts -- the redaction
   * is one line, and it is the service's job, not the contract's.
   */
  readonly updatedBy: string | null;

  /**
   * ISO 8601 timestamp of the last write to the document. Bumped
   * by Mongoose `timestamps: true` on every save. See
   * `PageSummary.updatedAt`.
   */
  readonly updatedAt: string;

  /**
   * ISO 8601 timestamp of the document's first insert. Set once,
   * never changes. Displayed in the admin console as "Created"
   * alongside "Last updated".
   */
  readonly createdAt: string;
}

// ---------------------------------------------------------------------
// Create input (admin console)
// ---------------------------------------------------------------------

/**
 * The shape of a Page creation request body. Used by the admin
 * console (POST /admin/pages).
 *
 * All fields the admin must consciously provide are REQUIRED, per
 * Lesson 367 ("A change to the shape of insert input should be
 * REQUIRED, not optional"). Optional fields carry an explicit
 * `| null` so the intent -- "this is deliberately unset, not
 * accidentally forgotten" -- is visible at every call site.
 *
 * The server generates the document `_id`, `createdAt`, `updatedAt`,
 * and enforces `status: 'draft'` on creation (a page cannot be
 * created as published -- it must be created as draft, then
 * published through an explicit action; this is the same
 * "draft-then-activate" workflow as PricingCatalog). The `status`
 * field is therefore NOT on this input type.
 */
export interface CreatePageInput {
  /**
   * The URL path. Must be unique across all Page documents.
   * Validated by the service against the slug format rules in the
   * file header. A collision returns a 409 Conflict, not a 500.
   */
  readonly slug: string;

  /**
   * The on-page H1 title. Must be non-empty. The service trims
   * whitespace.
   */
  readonly title: string;

  /**
   * Optional lead paragraph. `null` when the page should have no
   * subtitle rendered.
   */
  readonly subtitle: string | null;

  /**
   * The body as raw Markdown. Must be non-empty (an empty body
   * renders as a blank page -- worse than a 404).
   */
  readonly bodyMarkdown: string;

  /**
   * The SEO sub-object. The admin console pre-fills sensible
   * defaults derived from `title` and `subtitle` on create, but
   * the caller is responsible for providing the full object --
   * the server does not silently invent SEO fields. Every field
   * on the wire is what the caller sent.
   */
  readonly seo: PageSeo;
}

// ---------------------------------------------------------------------
// Update input (admin console)
// ---------------------------------------------------------------------

/**
 * The shape of a Page update request body. Used by the admin
 * console (PATCH /admin/pages/:id).
 *
 * EVERY field is optional -- PATCH semantics, partial update. Only
 * the fields present in the request body are written. Fields NOT
 * present are left untouched.
 *
 * `slug` is deliberately OMITTED from this type. Renaming a slug is
 * a URL-breaking operation that must go through a redirect
 * workflow (see the file header "WHY SLUG IS THE EXTERNAL
 * IDENTITY"). The admin console will surface slug changes as a
 * distinct "Rename URL" action with a warning that inbound links
 * will break. Modelled as a separate future endpoint
 * (POST /admin/pages/:id/rename), not as a field on this generic
 * update. If this type carried `slug?: string`, every PATCH would
 * silently be a URL-rename risk.
 *
 * `status` is also deliberately OMITTED. Publishing and unpublishing
 * are explicit actions (POST /admin/pages/:id/publish and
 * POST /admin/pages/:id/unpublish) with side effects -- the
 * publishedAt timestamp, cache invalidation, potentially a
 * notification. Modelling them as a status field on a generic
 * update would let a client accidentally publish a draft by
 * sending `{ status: 'published' }` while updating a typo, with
 * no way for the server to distinguish intent. Explicit endpoints
 * are unambiguous.
 */
export interface UpdatePageInput {
  /**
   * The on-page H1 title. Omit to leave unchanged. Must be
   * non-empty when present -- the service rejects `""`.
   */
  readonly title?: string;

  /**
   * The lead paragraph. Omit to leave unchanged. Pass `null` to
   * explicitly CLEAR the subtitle (set it back to null). The
   * distinction between "omit" (leave alone) and "null" (clear)
   * is the standard PATCH semantics and the service honors it.
   */
  readonly subtitle?: string | null;

  /**
   * The body as raw Markdown. Omit to leave unchanged. Must be
   * non-empty when present.
   */
  readonly bodyMarkdown?: string;

  /**
   * The SEO sub-object. Omit to leave unchanged. When present,
   * the ENTIRE sub-object is replaced -- the service does not
   * merge field-by-field within `seo`. This is deliberate: SEO
   * fields are always edited together in the admin UI (a single
   * form section), so partial-within-seo semantics add complexity
   * for no real workflow benefit. If future workflows need
   * field-level SEO patches, split `seo` into its own endpoint.
   */
  readonly seo?: PageSeo;
}