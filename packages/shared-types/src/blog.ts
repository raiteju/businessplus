/**
 * Blog wire contracts.
 *
 * One Blog document per article at /blog/<slug>. The current consumer
 * is the marketing homepage's `<BlogsRow>` (three cards), but the
 * shape is designed for the full lifecycle: a public list at /blog, a
 * public detail page at /blog/<slug>, and an admin CRUD console at
 * /admin/blogs.
 *
 * ---------------------------------------------------------------------
 * WHY BLOG MIRRORS PAGE
 * ---------------------------------------------------------------------
 *
 *   Blog and Page are structurally near-identical domains: both are
 *   CMS-authored content, slug-addressed, markdown-bodied, with a
 *   draft/publish lifecycle and a grouped SEO sub-object.
 *
 *   Everything shared with Page is DElIBERATELY COPIED, not
 *   re-derived:
 *
 *     - Status is a string union ('draft' | 'published'), not a
 *       boolean. See `PageStatus` in ./page.ts "WHY STATUS IS A
 *       STRING UNION, NOT A BOOLEAN" -- the reasoning is identical
 *       and applies verbatim.
 *
 *     - Slug is the external identity. Same format rules (lowercase
 *       letters, digits, hyphens, forward slashes; start and end
 *       with a letter or digit). Same uniqueness contract. Same
 *       separate `/rename` endpoint so a PATCH cannot accidentally
 *       break every inbound link. See ./page.ts "WHY SLUG IS THE
 *       EXTERNAL IDENTITY".
 *
 *     - SEO is a grouped sub-object. Same shape, same reasoning:
 *       four or five fields will eventually live there and a flat
 *       shape would grow the document without bound. See ./page.ts
 *       "WHY SEO IS A GROUPED SUB-OBJECT".
 *
 *     - Body is markdown, not HTML, not rich-text JSON. See ./page.ts
 *       "WHY MARKDOWN (NOT HTML, NOT RICH-TEXT JSON)" -- the
 *       sanitization, diffability, and paste-from-anywhere arguments
 *       all apply identically.
 *
 *   Where Blog DIVERGES from Page is where the domain diverges --
 *   author attribution, cover images, editorial tags, and a required
 *   excerpt. Each divergence is documented inline below.
 *
 * ---------------------------------------------------------------------
 * WHY AUTHOR IS ON THE DOCUMENT (NOT A JOIN)
 * ---------------------------------------------------------------------
 *
 *   Three possible shapes for author attribution:
 *
 *     1. NO AUTHOR. The byline is a hardcoded "BusinessPlus Team"
 *        string in the card component. Cheapest, but a coin-flip on
 *        whether the platform ever wants a real name on a post.
 *
 *     2. AUTHOR FIELDS ON THE DOCUMENT. `authorName`, `authorBio`,
 *        `authorAvatarPublicId` -- stored verbatim, no join, no
 *        foreign key. The operator types "Jane Doe, Founder" and it
 *        renders.
 *
 *     3. AUTHOR USER ID (FK to `users`). Real join; the author must
 *        have a platform account; guest contributors need accounts
 *        first.
 *
 *   (2) is chosen. Blogs are marketing content. The person who
 *   writes a post does not need a customer account, and the author's
 *   bio is editorial copy, not profile data. Coupling the byline to
 *   the platform's auth system would create a dependency where none
 *   is needed -- and (3) blocks the common case (a freelancer who
 *   contributes one article).
 *
 *   When (3) becomes necessary (if ever -- e.g. linking articles to
 *   a provider's public profile), it is an ADDITIVE change: add an
 *   `authorUserId: string | null` field, populate it for future
 *   posts, and the display name falls back to `authorName` when
 *   null. This contract does not pre-commit to that shape.
 *
 * ---------------------------------------------------------------------
 * WHY TAGS ARE FREEFORM (NOT A CATEGORY FK)
 * ---------------------------------------------------------------------
 *
 *   The platform already has a `categories` collection -- the
 *   taxonomy that SERVICES belong to (Cleaning, Plumbing, etc.).
 *   Reusing it for blog topics is tempting but wrong:
 *
 *     - Service categories describe the MARKETPLACE OFFERING
 *       ("what services does a provider offer?"). Blog tags describe
 *       EDITORIAL TOPICS ("how do I choose a plumber?"). The two
 *       vocabularies overlap at the edges and diverge at the core.
 *
 *     - A blog post tagged "pricing" does not belong to a "Pricing"
 *       service category -- there is no such service.
 *
 *     - A service category deleted from the admin console should not
 *       silently orphan blog posts. Freeform tags have no such
 *       coupling.
 *
 *   `tags: readonly string[]` -- freeform labels, stored verbatim,
 *   filtered at the application layer. Lowercase-normalized by the
 *   service on write so "Plumbing" and "plumbing" are the same tag.
 *   No length bound per tag beyond a reasonable server-side cap
 *   (enforced at the model + controller, not here).
 *
 *   WHEN TO PROMOTE TAGS TO A FIRST-CLASS ENTITY: when an operator
 *   wants a curated tag page (/blog/tag/plumbing) with hand-written
 *   copy, or a tag needs its own SEO metadata. That is a separate
 *   `blog_tags` collection keyed by slug, added additively. This
 *   contract does not pre-commit to that shape.
 *
 * ---------------------------------------------------------------------
 * WHY EXCERPT IS EXPLICIT (NOT AUTO-DERIVED)
 * ---------------------------------------------------------------------
 *
 *   Two ways to populate the short teaser on a blog card:
 *
 *     A. AUTO-DERIVE from the first N characters of `bodyMarkdown`.
 *        Zero admin work, but the result is often mid-sentence and
 *        never reads as well as a hand-written hook.
 *
 *     B. EXPLICIT FIELD. The operator writes the excerpt -- the
 *        first thing a reader sees when deciding whether to click.
 *        The best excerpts are deliberately different from the
 *        article's opening line.
 *
 *   (B) is chosen. Required on create (non-null, non-empty), like
 *   `title`. A blog card without a teaser is broken; the wire does
 *   not permit one.
 *
 *   The admin form can OFFER a "derive from body" convenience
 *   button that fills the field with the first 200 characters for
 *   editing -- but the stored value is always what the operator
 *   committed, not a runtime slice.
 *
 * ---------------------------------------------------------------------
 * WHY coverImagePublicId IS NULLABLE, AND WHAT NULL MEANS
 * ---------------------------------------------------------------------
 *
 *   A Cloudinary public ID (NOT a URL). `null` when no cover image
 *   has been uploaded -- the card falls back to the placeholder
 *   that `<BlogsRow>` already renders today (see its
 *   `styles.imagePlaceholder` div).
 *
 *   Storing a public ID rather than a URL follows the same
 *   discipline as `Country.skylinePublicId`, `Service.mediaPublicIds`,
 *   and `HomepageConfig.howItWorksImagePublicId`: the CDN URL is
 *   constructed at render time by `buildCloudinaryUrl`, so a change
 *   of CDN provider does not require a data migration.
 *
 *   THREE-STATE ON UPDATE. Same pattern as every nullable public ID
 *   in this codebase -- omit to leave untouched, `null` to clear
 *   (revert to placeholder), a string to set. See
 *   `admin-country.service.ts` "THE ONE THREE-STATE FIELD" for the
 *   full pattern and the `!== undefined` check that makes it work.
 *
 * ---------------------------------------------------------------------
 * WHAT IS DELIBERATELY NOT HERE (YAGNI)
 * ---------------------------------------------------------------------
 *
 *   - COMMENTS. Would need their own collection, moderation queue,
 *     and notification wiring. Not modelled today. When it ships,
 *     a `blog_comments` collection keyed by `blogId`, with no change
 *     to this contract.
 *
 *   - RELATED POSTS. A "you might also like" surface is a query
 *     concern (tag overlap, recency), not a stored relationship.
 *     Not modelled.
 *
 *   - VERSION HISTORY. Same reasoning as ./page.ts "WHAT IS
 *     DELIBERATELY NOT HERE": the audit fields cover the support
 *     case; a full revision history is a separate feature.
 *
 *   - LOCALIZATION. Same posture as Page -- a `locale` field and a
 *     translation workflow are a future slice.
 *
 *   - SCHEDULED PUBLISHING. A `publishAt: Date` field for
 *     "publish on Tuesday at 9am" is a real feature request but
 *     requires a worker-driven publish job. Not modelled today;
 *     the transition is manual via `/publish`. When scheduled
 *     publishing ships, it is an additive field plus a queue job.
 *
 *   - READING TIME. Derivable from `bodyMarkdown` length in one
 *     line at render time. Storing it invites drift when the body
 *     is edited without re-computing.
 */

// ---------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------

/**
 * The lifecycle state of a Blog post.
 *
 *   'draft'     -- being written or revised. Not reachable at its
 *                  URL. Public GET /blogs/:slug returns 404. Only
 *                  visible in the admin console.
 *
 *   'published' -- live. Reachable at its URL. Public GET
 *                  /blogs/:slug returns the post.
 *
 *   The set is small, closed, and enforced at the schema level
 *   (see Blog.model.ts). A typo in a service call site fails at
 *   compile time via this union.
 *
 *   'archived' is NOT a member today. The reasoning mirrors Page's:
 *   add it when a post actually needs retirement. See ./page.ts
 *   "WHY STATUS IS A STRING UNION, NOT A BOOLEAN" for the full
 *   argument for string unions over booleans, and for the
 *   'archived' extension path.
 */
export type BlogStatus = 'draft' | 'published';

// ---------------------------------------------------------------------
// SEO sub-object
// ---------------------------------------------------------------------

/**
 * Per-post SEO metadata. Grouped as a sub-object -- same reasoning
 * as `PageSeo`; see ./page.ts "WHY SEO IS A GROUPED SUB-OBJECT".
 *
 * Structurally identical to `PageSeo` today. Kept as a separate
 * type rather than reusing `PageSeo` because the two domains may
 * diverge (a blog post may later want `article:published_time`
 * Open Graph metadata, a `noIndex` flag for unlisted posts, or a
 * canonical URL for cross-posted content). Duplicating the shape
 * once now is cheaper than refactoring two consumers later when
 * either shape grows.
 */
export interface BlogSeo {
  /**
   * The <title> tag content. Often different from the on-page H1
   * (`BlogView.title`) for keyword targeting.
   *
   * Recommended length: 50-60 characters. Soft validation in the
   * admin UI, not here.
   */
  readonly title: string;

  /**
   * The <meta name="description"> content. Rendered by search
   * engines and social share previews.
   *
   * Recommended length: 150-160 characters. Soft validation in the
   * admin UI, not here.
   */
  readonly description: string;

  /**
   * The Open Graph share card image URL. `null` when no image has
   * been set -- the share preview falls back to a site-wide default.
   *
   * When non-null, MUST be an absolute URL (https://...). The admin
   * console uploads through Cloudinary and stores the resulting CDN
   * URL. The service layer rejects relative paths at write time.
   */
  readonly ogImageUrl: string | null;
}

// ---------------------------------------------------------------------
// Summary (list-row shape)
// ---------------------------------------------------------------------

/**
 * The minimum shape needed to render a Blog post in a list view.
 *
 * TWO CONSUMERS:
 *
 *   - The public list at /blog (paginated grid of cards, same look
 *     as the homepage's `<BlogsRow>` but with N posts instead of
 *     three).
 *
 *   - The admin console's blog table at /admin/blogs (rows with
 *     title, status, tags, updated date).
 *
 * Deliberately omits `bodyMarkdown`, `seo`, and `authorBio` -- a
 * list of 200 posts does not need to ship 200 full article bodies
 * over the wire. The admin console and the public detail page both
 * fetch `BlogView` on navigation, not on list load.
 *
 * CARRIES what a card renders: title, excerpt, cover image, author
 * byline, tags, publish date. This is the "everything except the
 * heavy body and the SEO block" shape.
 */
export interface BlogSummary {
  /**
   * The MongoDB `_id` as a string. Used by the admin console for
   * row identity and the detail fetch URL (GET /admin/blogs/:id).
   * NEVER used in a public URL -- public reads go through `slug`.
   */
  readonly id: string;

  /**
   * The URL path of the post. Matches `/blog/<slug>`. See the file
   * header "WHY BLOG MIRRORS PAGE" for the format rules.
   */
  readonly slug: string;

  /**
   * The on-page H1 title. Rendered in the card, the admin list,
   * and as the article's primary heading.
   *
   * NOT the same as `seo.title` -- see `BlogSeo.title`.
   */
  readonly title: string;

  /**
   * The short teaser rendered under the title on every card. See
   * the file header "WHY EXCERPT IS EXPLICIT" for the required-not-
   * derived rationale.
   *
   * Required and non-empty. The card layout depends on it.
   */
  readonly excerpt: string;

  /**
   * The Cloudinary public ID of the cover image, or `null` when
   * no cover has been uploaded. See the file header
   * "WHY coverImagePublicId IS NULLABLE".
   *
   * NOT a URL. The render component resolves it via
   * `buildCloudinaryUrl`.
   */
  readonly coverImagePublicId: string | null;

  /**
   * The author's display name as typed by the operator. Free-form,
   * not tied to a user account. See the file header "WHY AUTHOR IS
   * ON THE DOCUMENT".
   */
  readonly authorName: string;

  /**
   * The Cloudinary public ID of the author's avatar, or `null` when
   * none is set -- the card renders the byline without an avatar.
   *
   * NOT a URL. Same resolution discipline as `coverImagePublicId`.
   */
  readonly authorAvatarPublicId: string | null;

  /**
   * Freeform editorial tags. See the file header "WHY TAGS ARE
   * FREEFORM" for the reasoning and the "when to promote to a
   * first-class entity" note.
   *
   * Lowercase-normalized by the service on write. Empty array when
   * no tags have been assigned.
   */
  readonly tags: readonly string[];

  /**
   * The lifecycle state. See `BlogStatus`.
   */
  readonly status: BlogStatus;

  /**
   * ISO 8601 timestamp of the draft -> published transition. `null`
   * while the post is a draft.
   *
   * DISTINCT FROM `updatedAt`. A published post can be edited
   * (fixing a typo) without changing `publishedAt` -- search
   * engines and social cards care about the original publication
   * date. The service updates `publishedAt` ONLY on the
   * draft -> published transition.
   */
  readonly publishedAt: string | null;

  /**
   * ISO 8601 timestamp of the last write to the document. Bumped
   * automatically by Mongoose `timestamps: true` on every save.
   */
  readonly updatedAt: string;
}

// ---------------------------------------------------------------------
// Full blog view
// ---------------------------------------------------------------------

/**
 * The complete Blog document as returned on the wire, for both
 * public detail reads (GET /blogs/:slug) and admin reads
 * (GET /admin/blogs/:id).
 *
 * The shape is IDENTICAL for both callers. The difference is what
 * the service returns, not what the type declares:
 *
 *   - Public read: `status` is always 'published' (the service
 *     filters drafts out before they reach the response). The
 *     `updatedBy` field is nulled out.
 *
 *   - Admin read: any `status` is possible. `updatedBy` carries
 *     the admin user's ID.
 *
 * Same single-shape discipline as `PageView` -- one type, many
 * callers, one source of truth for the field list.
 */
export interface BlogView extends BlogSummary {
  /**
   * The body content as raw Markdown. NOT pre-rendered to HTML --
   * the frontend is responsible for rendering through
   * `react-markdown` + `remark-gfm` (already installed per the
   * stack notes). See ./page.ts "WHY MARKDOWN" for the full
   * rationale and the sanitization requirements.
   *
   * Length is not bounded -- a long-form article can run to tens
   * of thousands of characters.
   */
  readonly bodyMarkdown: string;

  /**
   * The author's short bio rendered in the article byline block.
   * `null` when not set -- the byline renders name + avatar only.
   *
   * Lives on the View (not Summary) because a list card does not
   * have room for a bio; only the article detail page renders it.
   */
  readonly authorBio: string | null;

  /**
   * The per-post SEO metadata. See `BlogSeo`.
   *
   * Lives on the View (not Summary) because list endpoints do not
   * need SEO fields -- only the detail page's `generateMetadata`
   * reads them.
   */
  readonly seo: BlogSeo;

  /**
   * The admin User `_id` (as a string) who last wrote the document.
   * `null` when the post was created by a seed script, OR when the
   * caller is not an admin.
   *
   * The service REDACTES this to null for non-admin callers -- same
   * discipline as `PageView.updatedBy`. See that field's doc for the
   * full reasoning.
   */
  readonly updatedBy: string | null;

  /**
   * ISO 8601 timestamp of the document's first insert. Set once,
   * never changes.
   */
  readonly createdAt: string;
}

// ---------------------------------------------------------------------
// Create input (admin console)
// ---------------------------------------------------------------------

/**
 * The shape of a Blog creation request body. Used by the admin
 * console (POST /admin/blogs).
 *
 * All fields the admin must consciously provide are REQUIRED.
 * Optional fields carry an explicit `| null` so the intent -- "this
 * is deliberately unset, not accidentally forgotten" -- is visible
 * at every call site.
 *
 * The server generates the document `_id`, `createdAt`, `updatedAt`,
 * and enforces `status: 'draft'` on creation. A post cannot be
 * created as published -- it must be created as draft, then
 * published through an explicit action (same draft-then-activate
 * workflow as PricingCatalog and Page). `status` is therefore NOT
 * on this input type.
 */
export interface CreateBlogInput {
  /**
   * The URL path. Must be unique across all Blog documents.
   * Validated by the service against the slug format rules. A
   * collision returns a 409 Conflict, not a 500.
   */
  readonly slug: string;

  /**
   * The on-page H1 title. Must be non-empty. The service trims
   * whitespace.
   */
  readonly title: string;

  /**
   * The short teaser. Must be non-empty -- see the file header
   * "WHY EXCERPT IS EXPLICIT".
   */
  readonly excerpt: string;

  /**
   * The Cloudinary public ID of the cover image. `null` to create
   * without one (the card falls back to the placeholder).
   */
  readonly coverImagePublicId: string | null;

  /**
   * The author's display name. Must be non-empty.
   */
  readonly authorName: string;

  /**
   * The author's short bio. `null` to omit.
   */
  readonly authorBio: string | null;

  /**
   * The Cloudinary public ID of the author's avatar. `null` to
   * omit (the byline renders without an avatar).
   */
  readonly authorAvatarPublicId: string | null;

  /**
   * Freeform editorial tags. Empty array is legal (an untagged
   * post). The service lowercases and de-duplicates on write.
   */
  readonly tags: readonly string[];

  /**
   * The body as raw Markdown. Must be non-empty.
   */
  readonly bodyMarkdown: string;

  /**
   * The SEO sub-object. Required on create -- the admin console
   * pre-fills sensible defaults derived from `title` and `excerpt`,
   * but the caller is responsible for providing the full object.
   */
  readonly seo: BlogSeo;
}

// ---------------------------------------------------------------------
// Update input (admin console)
// ---------------------------------------------------------------------

/**
 * The shape of a Blog update request body. Used by the admin
 * console (PATCH /admin/blogs/:id).
 *
 * EVERY field is optional -- PATCH semantics, partial update. Only
 * the fields present in the request body are written.
 *
 * THREE FIELDS ARE DELIBERATELY OMITTED:
 *
 *   - `slug` -- renaming a slug is a URL-breaking operation that
 *     must go through a redirect workflow. Modelled as a separate
 *     endpoint (POST /admin/blogs/:id/rename), same as Page. See
 *     ./page.ts "UpdatePageInput" for the full reasoning.
 *
 *   - `status` -- publishing and unpublishing are explicit actions
 *     (POST /admin/blogs/:id/publish and /unpublish) with side
 *     effects (publishedAt timestamp, cache invalidation). Modelling
 *     them as a status field on a generic update would let a client
 *     accidentally publish a draft while fixing a typo.
 *
 *   - `updatedBy` / `createdAt` / `updatedAt` / `publishedAt` --
 *     server-managed audit fields. Never settable by the client.
 *
 * THREE-STATE FIELDS (null clears, omit leaves, string sets):
 *   - `coverImagePublicId`
 *   - `authorBio`
 *   - `authorAvatarPublicId`
 *   - `seo.ogImageUrl` (nested -- when `seo` is present, the whole
 *     sub-object is replaced)
 *
 * TWO-STATE FIELDS (omit leaves, string sets non-empty -- cannot
 * be cleared back to null):
 *   - `title`, `excerpt`, `authorName`, `bodyMarkdown`
 *
 * REPLACEMENT FIELDS (omit leaves, present replaces wholesale):
 *   - `tags` -- not merged, not appended. The array on the wire is
 *     exactly what the document stores after the write.
 *   - `seo` -- the entire sub-object is replaced. See
 *     `UpdatePageInput.seo` for the reasoning.
 */
export interface UpdateBlogInput {
  /**
   * The on-page H1 title. Omit to leave unchanged. Must be
   * non-empty when present.
   */
  readonly title?: string;

  /**
   * The short teaser. Omit to leave unchanged. Must be non-empty
   * when present.
   */
  readonly excerpt?: string;

  /**
   * The Cloudinary public ID of the cover image.
   *
   * THREE-STATE:
   *   omit   -- leave the current image untouched
   *   `null` -- CLEAR the image (revert to placeholder)
   *   string -- set the image to this public ID
   *
   * See the file header for the three-state pattern and
   * `admin-country.service.ts` for the `!== undefined` check that
   * makes `null` work correctly.
   */
  readonly coverImagePublicId?: string | null;

  /**
   * The author's display name. Omit to leave unchanged. Must be
   * non-empty when present -- the byline is not clearable.
   */
  readonly authorName?: string;

  /**
   * The author's short bio. THREE-STATE -- omit leaves, `null`
   * clears, string sets.
   */
  readonly authorBio?: string | null;

  /**
   * The Cloudinary public ID of the author's avatar. THREE-STATE --
   * omit leaves, `null` clears, string sets.
   */
  readonly authorAvatarPublicId?: string | null;

  /**
   * Freeform editorial tags. Omit to leave unchanged. When present,
   * the array REPLACES the stored one wholesale -- not merged, not
   * appended. Same discipline as `PricingCatalog.creditPacks` and
   * `Service.mediaPublicIds`.
   */
  readonly tags?: readonly string[];

  /**
   * The body as raw Markdown. Omit to leave unchanged. Must be
   * non-empty when present.
   */
  readonly bodyMarkdown?: string;

  /**
   * The SEO sub-object. Omit to leave unchanged. When present, the
   * ENTIRE sub-object is replaced -- the service does not merge
   * field-by-field within `seo`. Same reasoning as
   * `UpdatePageInput.seo`.
   */
  readonly seo?: BlogSeo;
}