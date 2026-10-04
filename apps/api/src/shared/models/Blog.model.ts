/**
 * @businessplus/api -- Blog model
 *
 * Mongoose schema and model for the `blogs` collection.
 * ONE document per blog post. Holds the URL slug, the excerpt and
 * cover image, the author byline, the freeform tags, the Markdown
 * body, the SEO sub-object, and the draft-vs-published lifecycle
 * state that gates whether the post is reachable at its URL.
 *
 * ---------------------------------------------------------------------
 * WHY BLOG MIRRORS PAGE
 * ---------------------------------------------------------------------
 *
 *   Blog and Page are structurally near-identical domains. Every
 *   design decision that carries over from `Page.model.ts` is
 *   COPIED, not re-derived, so the two CMS slices stay siblings:
 *
 *     - The unique index on `slug` is a database-level guarantee
 *       that two posts cannot claim the same URL. See
 *       Page.model.ts "WHY ONE DOCUMENT PER SLUG" -- the reasoning
 *       and the future archived-status migration plan apply
 *       verbatim.
 *
 *     - `bodyMarkdown` is a plain string. HTML is rejected for
 *       XSS reasons; rich-text JSON is rejected for readability
 *       and coupling. Markdown wins on the same four criteria.
 *       See Page.model.ts "WHY BODY IS A MARKDOWN STRING".
 *
 *     - `status` is an enum, not a boolean. `isPublished: boolean`
 *       cannot express the future 'archived' state without a
 *       second boolean and a nonsense combination. See
 *       Page.model.ts "WHY STATUS IS AN ENUM".
 *
 *     - `seo` is an embedded value-object sub-schema with
 *       `_id: false`. See Page.model.ts "WHY SEO IS AN EMBEDDED
 *       SUB-DOCUMENT".
 *
 *     - `publishedAt` is distinct from `updatedAt`. Timestamps
 *       cover "last write"; `publishedAt` covers "originally
 *       published" -- the date search engines and social cards
 *       actually care about. See Page.model.ts "WHY `publishedAt`
 *       IS SEPARATE FROM `updatedAt`".
 *
 *     - `updatedBy` is a String, not an ObjectId. Audit field,
 *       never populated, never joined on. See Page.model.ts
 *       "WHY `updatedBy` IS A STRING".
 *
 *   Where Blog DIVERGES from Page is where the domain diverges --
 *   author attribution, cover images, editorial tags, and a
 *   required excerpt. Each divergence is documented inline below.
 *
 * ---------------------------------------------------------------------
 * WHY AUTHOR IS STORED VERBATIM (NOT A JOIN)
 * ---------------------------------------------------------------------
 *
 *   `authorName` and `authorBio` are plain strings, and
 *   `authorAvatarPublicId` is a Cloudinary public ID (NOT a URL
 *   -- see below). There is NO foreign key into the `users`
 *   collection.
 *
 *   See the wire contract in
 *   `packages/shared-types/src/blog.ts` for the full reasoning.
 *   Short version: a blog author is editorial copy, not profile
 *   data. The person who writes a post does not need a platform
 *   account -- a freelance contributor writing one article should
 *   not have to register to be credited. Coupling the byline to
 *   the auth system would block the common case for no benefit.
 *
 *   When a user-id linkage is genuinely needed (e.g. linking posts
 *   to a provider's public profile), it is an ADDITIVE change: add
 *   `authorUserId: string | null`, populate it for new posts, and
 *   fall back to `authorName` when null. This schema does not
 *   pre-commit to that shape.
 *
 * ---------------------------------------------------------------------
 * WHY coverImagePublicId IS A PUBLIC ID (NOT A URL)
 * ---------------------------------------------------------------------
 *
 *   Same discipline as `Country.skylinePublicId`,
 *   `Service.mediaPublicIds`, and
 *   `HomepageConfig.howItWorksImagePublicId`: storage holds the
 *   Cloudinary PUBLIC ID; the render component builds the CDN URL
 *   via `buildCloudinaryUrl` at render time. A future CDN change
 *   is a helper swap, not a data migration.
 *
 *   `null` when no cover has been uploaded -- the card falls back
 *   to the placeholder that `<BlogsRow>` already renders today
 *   (see its `styles.imagePlaceholder` div). Same for
 *   `authorAvatarPublicId`: null means the byline renders name
 *   without an avatar.
 *
 *   THE THREE-STATE PATTERN ON WRITE. On PATCH, both fields are
 *   three-state: omit to leave untouched, `null` to clear (revert
 *   to placeholder), a string to set. The service's `buildPatch`
 *   handles this with `!== undefined` checks. See
 *   `admin-country.service.ts` "THE ONE THREE-STATE FIELD" for
 *   the pattern and the reasoning.
 *
 * ---------------------------------------------------------------------
 * WHY TAGS ARE A STRING ARRAY (NOT AN FK)
 * ---------------------------------------------------------------------
 *
 *   `tags: string[]` -- freeform editorial labels. NOT a foreign
 *   key into the `categories` collection, which is a SERVICE
 *   taxonomy ("what services does a provider offer?") and a
 *   different vocabulary from editorial topics ("how do I choose
 *   a plumber?"). See the wire contract for the full argument and
 *   the "when to promote to a first-class entity" note.
 *
 *   The schema enforces:
 *     - Max 20 tags per post (a scroll-stopping tag wall is a
 *       smell, and 20 is well past any legitimate use).
 *     - Each tag 1-50 characters after trim.
 *     - `default: []` so a post created without tags has an empty
 *       array, not `undefined` (which would break the wire
 *       contract's `readonly string[]`).
 *
 *   The schema does NOT enforce:
 *     - Lowercase normalization -- a SERVICE concern. The service
 *       lowercases and de-duplicates on write so "Plumbing" and
 *       "plumbing" are the same tag.
 *     - A closed vocabulary -- tags are freeform by design.
 *
 * ---------------------------------------------------------------------
 * WHY EXCERPT IS A REQUIRED FIELD
 * ---------------------------------------------------------------------
 *
 *   The card on the homepage, the card on /blog, and the meta
 *   description fallback all render the excerpt. An auto-derived
 *   excerpt (first N characters of `bodyMarkdown`) frequently
 *   cuts mid-sentence and never reads as well as a hand-written
 *   hook. Storing it explicitly makes the operator commit to the
 *   teaser -- the same reasoning that makes `title` required
 *   rather than derived from the body's first heading.
 *
 *   The admin form can offer a "derive from body" convenience
 *   button; the STORED value is always what the operator
 *   committed, never a runtime slice.
 *
 * ---------------------------------------------------------------------
 * INDEXES
 * ---------------------------------------------------------------------
 *
 *   Four indexes, each tied to a specific query:
 *
 *   - { slug: 1 } unique
 *       The primary lookup. Every public read
 *       (`GET /blogs/:slug`) and every admin edit-by-slug hits
 *       this. See Page.model.ts "WHY ONE DOCUMENT PER SLUG" for
 *       the future archived-status migration plan.
 *
 *   - { status: 1, publishedAt: -1 }
 *       The PUBLIC list at /blog: published posts, newest first.
 *       The sort order is publish date, not updatedAt -- a typo
 *       fix on an old post does not resurface it on the list.
 *
 *   - { status: 1, tags: 1, publishedAt: -1 }
 *       The tag-filtered public list: /blog?tag=plumbing, still
 *       sorted by publish date. MongoDB needs the intervening
 *       `tags` field to be present in the query for this index
 *       to serve the sort -- hence a separate index from the
 *       unfiltered case above.
 *
 *   - { status: 1, updatedAt: -1 }
 *       The ADMIN console's post list: filter by status, sort by
 *       most-recently-edited (so a stale draft about to be
 *       published floats to the top). Mirrors Page's admin index
 *       exactly.
 *
 *   Built explicitly by `seed-blogs.ts` via `Blog.createIndexes()`.
 *   With `autoIndex: false` in production, Mongoose does NOT
 *   build them at boot. Adding an index here means re-running
 *   the seed or calling `Blog.createIndexes()` manually.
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

import type { BlogStatus } from '@businessplus/shared-types';

// ---------------------------------------------------------------------
// Enumerations
//
// Declared as literals so runtime validation works even if
// shared-types is mid-refactor. `satisfies` catches typos against
// the canonical union at compile time.
// ---------------------------------------------------------------------

const BLOG_STATUSES = ['draft', 'published'] as const satisfies readonly BlogStatus[];

// ---------------------------------------------------------------------
// Sub-schema: BlogSeo
//
// Value object -- no identity. `_id: false`.
//
// Structurally identical to `PageSeoSubdoc`. Kept separate because
// the two domains may diverge (a blog post may later want
// `article:published_time` OG metadata or a canonical URL for
// cross-posted content). Duplicating the shape now is cheaper than
// refactoring two consumers later.
// ---------------------------------------------------------------------

export interface BlogSeoSubdoc {
  readonly title: string;
  readonly description: string;
  readonly ogImageUrl: string | null;
}

const blogSeoSchema = new Schema<BlogSeoSubdoc>(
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

export interface BlogSchema {
  /** MongoDB primary key. Serialized to `id` via the id virtual. */
  _id: Types.ObjectId;

  /**
   * The URL path of the post. Unique across all Blog documents.
   * See the file header "WHY BLOG MIRRORS PAGE" and
   * Page.model.ts "WHY ONE DOCUMENT PER SLUG" for the unique-index
   * contract and the future archived-status migration plan.
   *
   * Format rules (validated by the service, not the schema):
   *   - lowercase letters, digits, hyphens, forward slashes
   *   - must start and end with a letter or digit
   *   - examples: 'how-to-prepare-your-home-for-a-deep-clean',
   *               'guides/pricing-2026'
   *
   * The schema enforces presence, trim, and length bounds only.
   */
  slug: string;

  /**
   * The on-page H1 title. See `BlogView.title` in the wire
   * contract. Distinct from `seo.title`.
   */
  title: string;

  /**
   * The short teaser rendered on every card and used as the
   * `meta description` fallback. See the file header "WHY EXCERPT
   * IS A REQUIRED FIELD".
   */
  excerpt: string;

  /**
   * The Cloudinary public ID of the cover image, or `null` when
   * no cover has been uploaded. See the file header
   * "WHY coverImagePublicId IS A PUBLIC ID".
   */
  coverImagePublicId: string | null;

  /**
   * The author's display name as typed by the operator. See the
   * file header "WHY AUTHOR IS STORED VERBATIM".
   */
  authorName: string;

  /**
   * The author's short bio rendered in the article byline block.
   * `null` when not set -- the byline renders name + avatar only.
   */
  authorBio: string | null;

  /**
   * The Cloudinary public ID of the author's avatar, or `null`
   * when none is set.
   */
  authorAvatarPublicId: string | null;

  /**
   * Freeform editorial tags. See the file header
   * "WHY TAGS ARE A STRING ARRAY".
   *
   * Lowercase-normalized and de-duplicated by the service on
   * write. Empty array when no tags have been assigned.
   */
  tags: string[];

  /**
   * The body content as raw Markdown. No upper length bound --
   * a long-form article can legitimately run to tens of
   * thousands of characters. See Page.model.ts "WHY BODY IS A
   * MARKDOWN STRING".
   */
  bodyMarkdown: string;

  /**
   * The per-post SEO metadata. See `BlogSeoSubdoc`.
   */
  seo: BlogSeoSubdoc;

  /**
   * The lifecycle state. Defaults to 'draft' on insert. The
   * service enforces the workflow invariant "a post must be
   * created as draft, then published through an explicit action"
   * -- the schema only enforces that the value is one of the
   * known statuses.
   */
  status: BlogStatus;

  /**
   * When the post transitioned to `status: 'published'`. `null`
   * while the post is a draft. Set by the service on the
   * draft -> published transition ONLY, never on subsequent
   * edits. See Page.model.ts "WHY `publishedAt` IS SEPARATE FROM
   * `updatedAt`".
   */
  publishedAt: Date | null;

  /**
   * The admin User `_id` (as a String) who last wrote the
   * document. `null` when the post was created by a seed script
   * or when the field has never been set. See Page.model.ts
   * "WHY `updatedBy` IS A STRING".
   */
  updatedBy: string | null;

  /** Auto-populated by Mongoose `timestamps: true`. */
  createdAt: Date;

  /** Auto-populated by Mongoose `timestamps: true`. */
  updatedAt: Date;
}

export type BlogDocument = HydratedDocument<BlogSchema>;
export type BlogModel = Model<BlogSchema>;

// ---------------------------------------------------------------------
// Schema definition
// ---------------------------------------------------------------------

const blogSchema = new Schema<BlogSchema>(
  {
    slug: {
      type: String,
      required: [true, 'slug is required'],
      trim: true,
      minlength: [1, 'slug cannot be empty'],
      // 200 chars matches Page. A blog slug ('how-to-prepare-your-
      // home-for-a-deep-clean' is 38) rarely runs past 100; 200 is
      // a generous ceiling that still catches copy-paste accidents.
      maxlength: [200, 'slug must be at most 200 characters'],
    },
    title: {
      type: String,
      required: [true, 'title is required'],
      trim: true,
      minlength: [1, 'title cannot be empty'],
      maxlength: [200, 'title must be at most 200 characters'],
    },
    excerpt: {
      type: String,
      required: [true, 'excerpt is required'],
      trim: true,
      minlength: [1, 'excerpt cannot be empty'],
      // 500 matches Page.subtitle and PageSeo.description -- the
      // teaser is the same length class as those fields.
      maxlength: [500, 'excerpt must be at most 500 characters'],
    },
    coverImagePublicId: {
      type: String,
      default: null,
      trim: true,
      // Cloudinary public IDs are typically <100 chars; 300 matches
      // the cap on `Country.skylinePublicId` and
      // `HomepageConfig.howItWorksImagePublicId`.
      maxlength: [300, 'coverImagePublicId must be at most 300 characters'],
    },
    authorName: {
      type: String,
      required: [true, 'authorName is required'],
      trim: true,
      minlength: [1, 'authorName cannot be empty'],
      maxlength: [200, 'authorName must be at most 200 characters'],
    },
    authorBio: {
      type: String,
      default: null,
      trim: true,
      maxlength: [1000, 'authorBio must be at most 1000 characters'],
    },
    authorAvatarPublicId: {
      type: String,
      default: null,
      trim: true,
      maxlength: [300, 'authorAvatarPublicId must be at most 300 characters'],
    },
    tags: {
      type: [String],
      default: [],
      validate: [
        {
          // A 20-tag post is already a wall; beyond that, the tag
          // list stops being editorial and starts being noise.
          validator: (tags: string[]): boolean => tags.length <= 20,
          message: 'tags must contain at most 20 entries',
        },
        {
          // Trim before length check happens at the sub-field
          // level; here we check the raw value's visible length.
          // The service additionally trims + lowercases + dedupes.
          validator: (tags: string[]): boolean =>
            tags.every((t) => t.trim().length >= 1 && t.trim().length <= 50),
          message: 'each tag must be 1-50 characters after trim',
        },
      ],
    },
    bodyMarkdown: {
      type: String,
      required: [true, 'bodyMarkdown is required'],
      minlength: [1, 'bodyMarkdown cannot be empty'],
    },
    seo: {
      type: blogSeoSchema,
      required: [true, 'seo configuration is required'],
    },
    status: {
      type: String,
      required: true,
      enum: {
        values: BLOG_STATUSES,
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
    collection: 'blogs',
    toJSON: {
      virtuals: true,
    },
  },
);

// ---------------------------------------------------------------------
// Indexes
//
// Every index here is required by a specific query in
// blog.repository.ts, admin-blog.repository.ts, or the seed
// script's index-creation step. See the file header "INDEXES" for
// the mapping.
//
// With `autoIndex: false` in production, these are built once by
// seed-blogs.ts on first run. Adding an index here means re-running
// the seed or running `Blog.createIndexes()` manually.
// ---------------------------------------------------------------------

// One post per slug. See Page.model.ts "WHY ONE DOCUMENT PER SLUG"
// for the future archived-status migration plan.
blogSchema.index(
  { slug: 1 },
  { unique: true, name: 'slug_unique' },
);

// The public list at /blog: published posts, newest-published first.
blogSchema.index(
  { status: 1, publishedAt: -1 },
  { name: 'status_published' },
);

// The tag-filtered public list: /blog?tag=plumbing, still sorted by
// publish date. Separate from the index above because MongoDB
// cannot use `{ status, publishedAt }` to serve a sort when the
// query includes an intervening field -- the compound needs `tags`
// in the middle position.
blogSchema.index(
  { status: 1, tags: 1, publishedAt: -1 },
  { name: 'status_tags_published' },
);

// The admin console's post list: filter by status, sort by
// most-recently-edited. Mirrors Page's admin index exactly.
blogSchema.index(
  { status: 1, updatedAt: -1 },
  { name: 'status_updated' },
);

// ---------------------------------------------------------------------
// Model export
//
// Re-registration guard against OverwriteModelError on Vercel warm
// invocations. See User.model.ts for the pattern rationale.
// ---------------------------------------------------------------------

export const Blog: BlogModel =
  (mongoose.models.Blog as BlogModel | undefined) ??
  model<BlogSchema>('Blog', blogSchema);