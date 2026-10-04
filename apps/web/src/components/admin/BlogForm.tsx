'use client';

/**
 * @businessplus/web -- BlogForm
 *
 * The shared Client Component behind BOTH admin blog write surfaces:
 *
 *   /admin/blogs/new       -> <BlogForm />                    (create mode)
 *   /admin/blogs/[id]      -> <BlogForm initial={post} />     (edit mode)
 *
 * The presence or absence of `initial` IS the mode. Same discipline
 * as `PageForm.tsx` -- see that file's header for why a
 * discriminated `mode` prop is worse than an optional `initial`.
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE MIRRORS PageForm.tsx
 * ---------------------------------------------------------------------
 *
 *   Blog and Page share the same admin form shape: a status badge
 *   header with lifecycle actions, a URL section (slug, editable in
 *   create mode, "Rename URL" panel in edit mode), a Content
 *   section, an SEO section, and a submit-only footer. Every
 *   convention `PageForm.tsx` settled is COPIED verbatim -- see
 *   that file for the fuller reasoning:
 *
 *     - SAVE is the only form submit. Publish / Unpublish / Rename /
 *       Delete are `type="button"` and fire their own Server
 *       Actions directly. See "WHY PUBLISH / UNPUBLISH / DELETE /
 *       RENAME ARE NOT FORM SUBMITS" in PageForm.tsx.
 *
 *     - THE MARKDOWN EDITOR IS @mdxeditor/editor, DYNAMICALLY
 *       IMPORTED with `ssr: false` at module scope in this
 *       'use client' file. Lexical touches `document` during module
 *       init and cannot be server-rendered.
 *
 *     - LOCAL STATE IS INITIALIZED FROM `initial` ONCE AND NEVER
 *       RE-SYNCED. A router.refresh() after a Publish must not
 *       silently discard in-flight body edits.
 *
 *     - PENDING FLAGS ARE useState<boolean>, NOT useTransition.
 *       Five independent flags (save, publish, rename, delete, and
 *       the aggregate `editorDisabled`).
 *
 *   Where Blog DIVERGES from Page is where the domain diverges:
 *   more fields, a chip-editor for tags, three three-state nullable
 *   fields, NO seo auto-sync, image fields that use a proper
 *   upload-or-pick component instead of a text input, and author
 *   fields that are never derived from anything. Each divergence is
 *   documented inline below.
 *
 * ---------------------------------------------------------------------
 * WHICH SERVER ACTIONS THIS FORM CALLS
 * ---------------------------------------------------------------------
 *
 *   create mode:
 *     createBlog(input)          - Save button (submit)
 *
 *   edit mode:
 *     updateBlog(id, input)      - Save button (submit)
 *     publishBlog(id)            - Publish button (status: draft)
 *     unpublishBlog(id)          - Unpublish button (status: published)
 *     renameBlogSlug(id, slug)   - Rename URL confirm button
 *     deleteBlog(id)             - Delete confirm button
 *
 * All six are imported from `lib/actions/admin-blogs.action.ts`.
 *
 * ---------------------------------------------------------------------
 * IMAGE FIELDS USE BlogImagePicker, NOT TEXT INPUTS
 * ---------------------------------------------------------------------
 *
 *   The two image fields -- `coverImagePublicId` (Media section) and
 *   `authorAvatarPublicId` (Author section) -- are edited through
 *   `<BlogImagePicker />`, not through plain text inputs.
 *
 *   WHY: the sibling PageForm uses a plain text input for its
 *   `seo.ogImageUrl` field, and the sibling BlogForm's first
 *   revision copied that pattern. That was a mistake -- PageForm
 *   predates the picker components that shipped in v35 and v36
 *   (`SkylinePicker`, `HowItWorksImagePicker`, `ServiceMediaManager`).
 *   The correct pattern for ANY admin image field today is the
 *   picker: pick from library OR upload a new file, with a live
 *   preview.
 *
 *   See `BlogImagePicker.tsx` for the component contract. The state
 *   adapter is one line per field -- the picker's onChange receives
 *   `string | null`, and the form's setter coalesces `null` to `''`
 *   so the rest of the form's string-based state machine is unchanged.
 *
 * ---------------------------------------------------------------------
 * NO SEO AUTO-SYNC -- DIVERGENCE FROM PageForm
 * ---------------------------------------------------------------------
 *
 *   `PageForm.tsx` auto-syncs `seoTitle` from `title` and
 *   `seoDescription` from `subtitle` in create mode until the
 *   operator touches the SEO field directly. That pattern exists
 *   because Page documents (legal, about, faq) usually want the
 *   SEO metadata to mirror the on-page copy -- the H1 is often
 *   literally the best SEO title.
 *
 *   Blog posts are different. An article's on-page title is
 *   editorial ("How to prepare your home for a deep clean") and
 *   its SEO title is a search-optimized variant ("Deep Clean
 *   Checklist: Prepare Your Home | BusinessPlus"). Auto-syncing
 *   would produce a worse default and train operators to leave
 *   the SEO field alone.
 *
 *   Therefore: NO auto-sync. The operator fills the SEO fields
 *   deliberately. Same in both create and edit mode.
 *
 * ---------------------------------------------------------------------
 * THE TAGS CHIP EDITOR
 * ---------------------------------------------------------------------
 *
 *   Tags are managed as chips, not as a comma-separated text input.
 *   The chip editor is the industry standard for editorial tools
 *   (Notion, Ghost, Substack, WordPress all use it) because it
 *   makes each tag a discrete, removable object -- the alternative
 *   (parsing a comma-separated string) invites ambiguity ("is
 *   'home,clean' one tag or two?") that the chip UI eliminates by
 *   construction.
 *
 *   BEHAVIORS:
 *
 *     - Typing and pressing Enter OR comma commits the current
 *       input as a tag.
 *     - Clicking the "Add" button commits the current input.
 *     - Clicking a chip's "x" removes that tag.
 *     - Pressing Backspace on an EMPTY input removes the last
 *       chip. This is the WordPress / Ghost idiom -- it lets an
 *       operator correct a mistyped tag without reaching for the
 *       mouse.
 *     - Blurring the input commits any pending text (defensive:
 *       an operator who types "plumbing" and clicks Save without
 *       pressing Enter should not lose the tag).
 *     - Pasting a comma-separated list splits on commas and
 *       commits each part as its own tag.
 *
 *   NORMALIZATION IS DONE LOCALLY (trim + lowercase + dedupe), so
 *   the operator sees immediately what will be stored. The service
 *   layer normalizes AGAIN on write -- this is not redundant; it
 *   is defense-in-depth. The service normalizes because a seed
 *   script, a future CLI, or a direct API call must all produce
 *   the same stored form. The form normalizes because the operator
 *   should see the same form they are about to store.
 *
 *   THE 20-TAG LIMIT IS ENFORCED LOCALLY with a soft warning. The
 *   server rejects tag 21 with a 400; the form prevents the
 *   attempt before it reaches the network.
 *
 * ---------------------------------------------------------------------
 * THREE THREE-STATE FIELDS
 * ---------------------------------------------------------------------
 *
 *   `coverImagePublicId`, `authorBio`, and `authorAvatarPublicId`
 *   are three-state on the wire: absent = leave untouched, `null`
 *   = clear, string = set.
 *
 *   THE FORM ALWAYS SENDS THE CURRENT VALUE OF EACH FIELD (empty
 *   string -> `null`), which is a simpler contract than trying to
 *   distinguish "omitted" from "present but empty" in the TSX. This
 *   works because the form's own state IS the desired state -- the
 *   operator sees the field, and whatever is in the field is what
 *   they want stored. No "did this field change?" tracking is
 *   needed.
 *
 *   Same shape as PageForm's `subtitle: trimmed === '' ? null :
 *   trimmed` handling.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS COMPONENT DOES NOT DO (v1)
 * ---------------------------------------------------------------------
 *
 *   - No revision history. Same YAGNI reasoning as Page and Blog's
 *     wire contracts.
 *
 *   - No scheduled publishing. `publishAt` does not exist in the
 *     Blog wire contract today; if it lands, it lands as a field
 *     here and a worker job.
 */

import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import type {
  BlogStatus,
  BlogView,
  CreateBlogInput,
  UpdateBlogInput,
} from '@businessplus/shared-types';

import {
  createBlog,
  deleteBlog,
  publishBlog,
  renameBlogSlug,
  unpublishBlog,
  updateBlog,
} from '../../lib/actions/admin-blogs.action';

import { BlogImagePicker } from './BlogImagePicker';

import styles from './BlogForm.module.css';

// -----------------------------------------------------------------------------
// Dynamic import of the rich Markdown editor
// -----------------------------------------------------------------------------

/**
 * @mdxeditor/editor is loaded only when the Body field first
 * renders, and never on the server. Same dynamic-import shape as
 * PageForm.tsx -- see that file for the Lexical-touches-document
 * reasoning.
 *
 * The `.then(m => m.MarkdownEditor)` unwraps the named export.
 */
const MarkdownEditor = dynamic(
  () => import('./MarkdownEditor').then((m) => m.MarkdownEditor),
  {
    ssr: false,
    loading: () => (
      <div className={styles.editorLoading}>Loading editor...</div>
    ),
  },
);

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * The maximum number of tags a post may carry. Matches
 * `MAX_TAGS_PER_POST` in `blog.service.ts` and the model's
 * validator. Enforced locally with a soft warning so the operator
 * sees the limit before the server returns a 400.
 */
const MAX_TAGS_PER_POST = 20;

/**
 * The maximum length of a single tag. Matches `MAX_TAG_LENGTH` in
 * `blog.service.ts` and the model.
 */
const MAX_TAG_LENGTH = 50;

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

interface BlogFormProps {
  /**
   * The existing post to edit. When `undefined`, the form runs in
   * create mode. See the file header for the mode semantics.
   */
  readonly initial?: BlogView;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function BlogForm({ initial }: BlogFormProps) {
  const router = useRouter();

  const isEdit = initial !== undefined;

  // -- Field state (seeded once from `initial`) -----------------------------

  const [slug, setSlug] = useState<string>(initial?.slug ?? '');
  const [title, setTitle] = useState<string>(initial?.title ?? '');
  const [excerpt, setExcerpt] = useState<string>(initial?.excerpt ?? '');
  const [coverImagePublicId, setCoverImagePublicId] = useState<string>(
    initial?.coverImagePublicId ?? '',
  );
  const [authorName, setAuthorName] = useState<string>(
    initial?.authorName ?? '',
  );
  const [authorBio, setAuthorBio] = useState<string>(
    initial?.authorBio ?? '',
  );
  const [authorAvatarPublicId, setAuthorAvatarPublicId] = useState<string>(
    initial?.authorAvatarPublicId ?? '',
  );
  const [tags, setTags] = useState<readonly string[]>(initial?.tags ?? []);
  const [tagInput, setTagInput] = useState<string>('');
  const [bodyMarkdown, setBodyMarkdown] = useState<string>(
    initial?.bodyMarkdown ?? '',
  );
  const [seoTitle, setSeoTitle] = useState<string>(initial?.seo.title ?? '');
  const [seoDescription, setSeoDescription] = useState<string>(
    initial?.seo.description ?? '',
  );
  const [seoOgImageUrl, setSeoOgImageUrl] = useState<string>(
    initial?.seo.ogImageUrl ?? '',
  );

  // -- Lifecycle state -------------------------------------------------------

  const [status, setStatus] = useState<BlogStatus>(initial?.status ?? 'draft');

  // -- Pending flags (one per in-flight mutation) ----------------------------

  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isPublishing, setIsPublishing] = useState<boolean>(false);
  const [isRenaming, setIsRenaming] = useState<boolean>(false);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  // -- Transient UI state ----------------------------------------------------

  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  const [renameOpen, setRenameOpen] = useState<boolean>(false);
  const [renameValue, setRenameValue] = useState<string>(initial?.slug ?? '');

  const [confirmDelete, setConfirmDelete] = useState<boolean>(false);

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  /**
   * Clear the transient banners as soon as the operator touches the
   * form so neither message is ever stale by the time it is read.
   */
  function clearTransientMessages(): void {
    if (savedAt !== null) {
      setSavedAt(null);
    }
    if (error !== null) {
      setError(null);
    }
  }

  /**
   * Build the wire `seo` sub-object. An empty OG URL is sent as
   * `null` -- the wire contract's "no image, use site default"
   * signal. Same shape as PageForm's `buildSeo`.
   */
  function buildSeo() {
    const trimmedOg = seoOgImageUrl.trim();
    return {
      title: seoTitle.trim(),
      description: seoDescription.trim(),
      ogImageUrl: trimmedOg === '' ? null : trimmedOg,
    };
  }

  /**
   * The Markdown editor does not accept HTML5 `required` (it is a
   * contenteditable div). This guard replaces the `required`
   * attribute the old textarea would have carried; the server
   * STILL validates -- this is defense-in-depth.
   */
  function isBodyEmpty(): boolean {
    return bodyMarkdown.trim() === '';
  }

  // ---------------------------------------------------------------------------
  // Tag chip editor
  // ---------------------------------------------------------------------------

  /**
   * Commit the current `tagInput` value as one or more tags. Splits
   * on commas (for paste), trims, lowercases, dedupes, and enforces
   * both the length and the count caps. Silent no-op on an
   * empty/whitespace input.
   *
   * Called from four places:
   *   - Enter keydown on the tag input
   *   - Comma keydown on the tag input
   *   - "Add" button click
   *   - Input blur (defensive -- see the file header)
   */
  function commitTagInput(): void {
    const raw = tagInput;
    if (raw.trim().length === 0) {
      return;
    }

    const candidates = raw
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.length > 0);

    const next: string[] = [...tags];
    for (const candidate of candidates) {
      if (candidate.length > MAX_TAG_LENGTH) {
        continue;
      }
      if (next.length >= MAX_TAGS_PER_POST) {
        break;
      }
      if (!next.includes(candidate)) {
        next.push(candidate);
      }
    }

    setTags(next);
    setTagInput('');
  }

  function removeTag(tagToRemove: string): void {
    clearTransientMessages();
    setTags(tags.filter((t) => t !== tagToRemove));
  }

  function handleTagKeyDown(e: React.KeyboardEvent<HTMLInputElement>): void {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      clearTransientMessages();
      commitTagInput();
      return;
    }
    if (
      e.key === 'Backspace' &&
      tagInput.length === 0 &&
      tags.length > 0
    ) {
      e.preventDefault();
      clearTransientMessages();
      setTags(tags.slice(0, -1));
    }
  }

  // ---------------------------------------------------------------------------
  // Submit handler (create OR update)
  // ---------------------------------------------------------------------------

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();

    setError(null);
    setSavedAt(null);

    // Flush any pending tag input before building the payload, so an
    // operator who types a tag and clicks Save without pressing
    // Enter does not lose it. This mirrors the input's onBlur handler.
    let effectiveTags = tags;
    if (tagInput.trim().length > 0) {
      const candidates = tagInput
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter((s) => s.length > 0);
      const merged = [...tags];
      for (const candidate of candidates) {
        if (candidate.length > MAX_TAG_LENGTH) continue;
        if (merged.length >= MAX_TAGS_PER_POST) break;
        if (!merged.includes(candidate)) merged.push(candidate);
      }
      effectiveTags = merged;
      setTags(merged);
      setTagInput('');
    }

    if (isBodyEmpty()) {
      setError('Body cannot be empty.');
      return;
    }

    const trimmedAuthorBio = authorBio.trim();
    const trimmedCover = coverImagePublicId.trim();
    const trimmedAvatar = authorAvatarPublicId.trim();
    const seo = buildSeo();

    if (isEdit) {
      setIsSaving(true);

      const input: UpdateBlogInput = {
        title: title.trim(),
        excerpt: excerpt.trim(),
        coverImagePublicId:
          trimmedCover === '' ? null : trimmedCover,
        authorName: authorName.trim(),
        authorBio: trimmedAuthorBio === '' ? null : trimmedAuthorBio,
        authorAvatarPublicId:
          trimmedAvatar === '' ? null : trimmedAvatar,
        tags: effectiveTags,
        bodyMarkdown,
        seo,
      };

      const result = await updateBlog(initial.id, input);
      setIsSaving(false);

      if (!result.success) {
        setError(result.error);
        return;
      }

      setSavedAt(Date.now());
      router.refresh();
      return;
    }

    // -- Create mode --------------------------------------------------------

    setIsSaving(true);

    const input: CreateBlogInput = {
      slug: slug.trim(),
      title: title.trim(),
      excerpt: excerpt.trim(),
      coverImagePublicId: trimmedCover === '' ? null : trimmedCover,
      authorName: authorName.trim(),
      authorBio: trimmedAuthorBio === '' ? null : trimmedAuthorBio,
      authorAvatarPublicId:
        trimmedAvatar === '' ? null : trimmedAvatar,
      tags: effectiveTags,
      bodyMarkdown,
      seo,
    };

    const result = await createBlog(input);
    setIsSaving(false);

    if (!result.success) {
      setError(result.error);
      return;
    }

    router.push(`/admin/blogs/${result.blog.id}`);
  }

  // ---------------------------------------------------------------------------
  // Publish / Unpublish
  // ---------------------------------------------------------------------------

  async function handlePublishToggle() {
    if (!isEdit) {
      return;
    }

    setError(null);
    setSavedAt(null);
    setIsPublishing(true);

    const result =
      status === 'published'
        ? await unpublishBlog(initial.id)
        : await publishBlog(initial.id);

    setIsPublishing(false);

    if (!result.success) {
      setError(result.error);
      return;
    }

    setStatus(result.blog.status);
    setSavedAt(Date.now());
    router.refresh();
  }

  // ---------------------------------------------------------------------------
  // Rename slug
  // ---------------------------------------------------------------------------

  function openRename() {
    setRenameValue(slug);
    setRenameOpen(true);
    setError(null);
    setSavedAt(null);
  }

  function cancelRename() {
    setRenameOpen(false);
    setRenameValue(slug);
  }

  async function confirmRename() {
    if (!isEdit) {
      return;
    }

    const trimmed = renameValue.trim();
    if (trimmed === '' || trimmed === slug) {
      cancelRename();
      return;
    }

    setError(null);
    setIsRenaming(true);

    const result = await renameBlogSlug(initial.id, trimmed);
    setIsRenaming(false);

    if (!result.success) {
      setError(result.error);
      return;
    }

    setSlug(result.blog.slug);
    setRenameValue(result.blog.slug);
    setRenameOpen(false);
    setSavedAt(Date.now());
    router.refresh();
  }

  // ---------------------------------------------------------------------------
  // Delete
  // ---------------------------------------------------------------------------

  async function confirmDeleteNow() {
    if (!isEdit) {
      return;
    }

    setError(null);
    setIsDeleting(true);

    const result = await deleteBlog(initial.id);
    setIsDeleting(false);

    if (!result.success) {
      setError(result.error);
      setConfirmDelete(false);
      return;
    }

    router.push('/admin/blogs');
  }

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  const saveLabel = isEdit ? 'Save changes' : 'Create post';
  const savingLabel = isEdit ? 'Saving...' : 'Creating...';
  const publishLabel =
    status === 'published'
      ? isPublishing
        ? 'Unpublishing...'
        : 'Unpublish'
      : isPublishing
        ? 'Publishing...'
        : 'Publish';

  /**
   * True while any mutation is in flight. The Markdown editor, the
   * tag input, and the image pickers all honor this so the operator
   * is not typing into a document that is about to be written out
   * from under them.
   */
  const editorDisabled = isSaving || isPublishing || isRenaming || isDeleting;

  const tagsAtLimit = tags.length >= MAX_TAGS_PER_POST;

  return (
    <div className={styles.container}>
      {error !== null ? (
        <div className={`${styles.banner} ${styles.bannerError}`} role="alert">
          {error}
        </div>
      ) : null}

      {savedAt !== null ? (
        <div className={`${styles.banner} ${styles.bannerSuccess}`} role="status">
          Saved.
        </div>
      ) : null}

      <div className={styles.header}>
        <div className={styles.statusRow}>
          <span
            className={`${styles.statusBadge} ${
              status === 'published'
                ? styles.statusPublished
                : styles.statusDraft
            }`}
          >
            {status === 'published' ? 'Published' : 'Draft'}
          </span>
          {isEdit ? <span className={styles.headerSlug}>/{slug}</span> : null}
        </div>

        {isEdit ? (
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.button}
              onClick={handlePublishToggle}
              disabled={isPublishing || isDeleting || isRenaming}
            >
              {publishLabel}
            </button>
            <button
              type="button"
              className={`${styles.button} ${styles.buttonDanger}`}
              onClick={() => {
                setConfirmDelete(true);
                setError(null);
                setSavedAt(null);
              }}
              disabled={isPublishing || isDeleting || isRenaming}
            >
              Delete
            </button>
          </div>
        ) : null}
      </div>

      {confirmDelete ? (
        <div
          className={styles.confirmPanel}
          role="alertdialog"
          aria-modal="false"
        >
          <p className={styles.confirmText}>
            Permanently delete <strong>/{slug}</strong>? This cannot be undone.
          </p>
          <div className={styles.confirmActions}>
            <button
              type="button"
              className={`${styles.button} ${styles.buttonDanger}`}
              onClick={confirmDeleteNow}
              disabled={isDeleting}
            >
              {isDeleting ? 'Deleting...' : 'Yes, delete'}
            </button>
            <button
              type="button"
              className={styles.button}
              onClick={() => setConfirmDelete(false)}
              disabled={isDeleting}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      <form className={styles.form} onSubmit={handleSubmit}>
        {/* ---------------------------------------------------------------- */}
        {/* URL section                                                       */}
        {/* ---------------------------------------------------------------- */}
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>URL</h2>

          {isEdit ? (
            <div className={styles.field}>
              <span className={styles.label}>Post slug</span>
              {renameOpen ? (
                <div className={styles.renameRow}>
                  <input
                    type="text"
                    className={styles.input}
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                    disabled={isRenaming}
                  />
                  <button
                    type="button"
                    className={styles.button}
                    onClick={confirmRename}
                    disabled={isRenaming}
                  >
                    {isRenaming ? 'Renaming...' : 'Confirm'}
                  </button>
                  <button
                    type="button"
                    className={styles.button}
                    onClick={cancelRename}
                    disabled={isRenaming}
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <div className={styles.renameRow}>
                  <code className={styles.slugCode}>/{slug}</code>
                  <button
                    type="button"
                    className={styles.button}
                    onClick={openRename}
                  >
                    Rename URL
                  </button>
                </div>
              )}
              <p className={styles.renameWarning}>
                Changing the slug breaks existing inbound links. There is no
                redirect installed automatically.
              </p>
            </div>
          ) : (
            <div className={styles.field}>
              <label className={styles.label} htmlFor="blog-slug">
                Post slug
              </label>
              <input
                id="blog-slug"
                type="text"
                className={styles.input}
                value={slug}
                onChange={(e) => {
                  clearTransientMessages();
                  setSlug(e.target.value);
                }}
                placeholder="how-to-prepare-your-home-for-a-deep-clean"
                autoComplete="off"
                spellCheck={false}
                required
              />
              <p className={styles.inputHint}>
                Lowercase letters, digits, hyphens, and forward slashes. Must
                start and end with a letter or digit.
              </p>
            </div>
          )}
        </section>

        {/* ---------------------------------------------------------------- */}
        {/* Content section                                                   */}
        {/* ---------------------------------------------------------------- */}
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>Content</h2>

          <div className={styles.field}>
            <label className={styles.label} htmlFor="blog-title">
              Title (H1)
            </label>
            <input
              id="blog-title"
              type="text"
              className={styles.input}
              value={title}
              onChange={(e) => {
                clearTransientMessages();
                setTitle(e.target.value);
              }}
              required
            />
          </div>

          <div className={styles.field}>
            <label className={styles.label} htmlFor="blog-excerpt">
              Excerpt (short teaser)
            </label>
            <textarea
              id="blog-excerpt"
              className={styles.textarea}
              value={excerpt}
              onChange={(e) => {
                clearTransientMessages();
                setExcerpt(e.target.value);
              }}
              rows={2}
              placeholder="A one-or-two sentence hook that appears on cards and in share previews."
              required
            />
            <p className={styles.inputHint}>
              Recommended: 120-160 characters. Appears on the homepage strip
              and on every blog listing card.
            </p>
          </div>

          <div className={styles.field}>
            <div className={styles.label}>Body (Markdown)</div>
            <MarkdownEditor
              value={bodyMarkdown}
              onChange={(md) => {
                clearTransientMessages();
                setBodyMarkdown(md);
              }}
              placeholder="Write the post content..."
              disabled={editorDisabled}
            />
            <p className={styles.inputHint}>
              Rich Markdown. Rendered through react-markdown with remark-gfm;
              raw HTML is not executed.
            </p>
          </div>
        </section>

        {/* ---------------------------------------------------------------- */}
        {/* Author section                                                    */}
        {/* ---------------------------------------------------------------- */}
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>Author</h2>

          <div className={styles.field}>
            <label className={styles.label} htmlFor="blog-author-name">
              Author name
            </label>
            <input
              id="blog-author-name"
              type="text"
              className={styles.input}
              value={authorName}
              onChange={(e) => {
                clearTransientMessages();
                setAuthorName(e.target.value);
              }}
              placeholder="Jane Doe"
              required
            />
          </div>

          <div className={styles.field}>
            <label className={styles.label} htmlFor="blog-author-bio">
              Author bio
            </label>
            <textarea
              id="blog-author-bio"
              className={styles.textarea}
              value={authorBio}
              onChange={(e) => {
                clearTransientMessages();
                setAuthorBio(e.target.value);
              }}
              rows={3}
              placeholder="Optional. A sentence or two about the author, rendered beneath the byline on the post page."
            />
            <p className={styles.inputHint}>
              Optional. Leave blank to render name-only byline.
            </p>
          </div>

          <div className={styles.field}>
            {/*
              The label is a <span>, not a <label htmlFor>, because
              the picker is a compound control (upload button +
              library panel + remove button) rather than a single
              form input with an id. A <label> without a `htmlFor`
              or a wrapped control is dead markup -- it renders but
              carries no semantics. Same discipline as the Body
              field's label above and PageForm's SEO OG image field.
            */}
            <span className={styles.label}>Author avatar</span>
            <BlogImagePicker
              variant="avatar"
              publicId={
                authorAvatarPublicId.trim().length > 0
                  ? authorAvatarPublicId
                  : null
              }
              onChange={(next) => {
                clearTransientMessages();
                setAuthorAvatarPublicId(next ?? '');
              }}
              disabled={editorDisabled}
            />
          </div>
        </section>

        {/* ---------------------------------------------------------------- */}
        {/* Media section                                                     */}
        {/* ---------------------------------------------------------------- */}
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>Media</h2>

          <div className={styles.field}>
            <span className={styles.label}>Cover image</span>
            <BlogImagePicker
              variant="cover"
              publicId={
                coverImagePublicId.trim().length > 0
                  ? coverImagePublicId
                  : null
              }
              onChange={(next) => {
                clearTransientMessages();
                setCoverImagePublicId(next ?? '');
              }}
              disabled={editorDisabled}
            />
          </div>
        </section>

        {/* ---------------------------------------------------------------- */}
        {/* Tags section                                                      */}
        {/* ---------------------------------------------------------------- */}
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>Tags</h2>

          <div className={styles.field}>
            <div className={styles.label}>
              Editorial tags ({tags.length} / {MAX_TAGS_PER_POST})
            </div>

            {tags.length > 0 ? (
              <ul className={styles.tagList}>
                {tags.map((tag) => (
                  <li key={tag} className={styles.tagChip}>
                    <span className={styles.tagChipText}>{tag}</span>
                    <button
                      type="button"
                      className={styles.tagChipRemove}
                      onClick={() => removeTag(tag)}
                      aria-label={`Remove tag ${tag}`}
                      disabled={editorDisabled}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}

            <div className={styles.tagInputRow}>
              <input
                type="text"
                className={styles.input}
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={handleTagKeyDown}
                onBlur={commitTagInput}
                placeholder={
                  tagsAtLimit
                    ? `Tag limit reached (${MAX_TAGS_PER_POST})`
                    : 'Type a tag and press Enter or comma'
                }
                autoComplete="off"
                spellCheck={false}
                disabled={editorDisabled || tagsAtLimit}
              />
              <button
                type="button"
                className={styles.button}
                onClick={() => {
                  clearTransientMessages();
                  commitTagInput();
                }}
                disabled={
                  editorDisabled ||
                  tagsAtLimit ||
                  tagInput.trim().length === 0
                }
              >
                Add
              </button>
            </div>
            <p className={styles.inputHint}>
              Tags are lowercase and de-duplicated. Click a tag&apos;s × to
              remove it, or press Backspace on an empty input.
            </p>
          </div>
        </section>

        {/* ---------------------------------------------------------------- */}
        {/* SEO section                                                       */}
        {/* ---------------------------------------------------------------- */}
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>SEO</h2>

          <div className={styles.field}>
            <label className={styles.label} htmlFor="blog-seo-title">
              SEO title
            </label>
            <input
              id="blog-seo-title"
              type="text"
              className={styles.input}
              value={seoTitle}
              onChange={(e) => {
                clearTransientMessages();
                setSeoTitle(e.target.value);
              }}
              required
            />
            <p className={styles.inputHint}>
              Recommended: 50-60 characters. Unlike Pages, this field is NOT
              auto-synced from the article title — the SEO title is often a
              keyword-optimized variant.
            </p>
          </div>

          <div className={styles.field}>
            <label className={styles.label} htmlFor="blog-seo-description">
              SEO description
            </label>
            <textarea
              id="blog-seo-description"
              className={styles.textarea}
              value={seoDescription}
              onChange={(e) => {
                clearTransientMessages();
                setSeoDescription(e.target.value);
              }}
              rows={3}
              required
            />
            <p className={styles.inputHint}>
              Recommended: 150-160 characters. Rendered as the meta description
              in search results.
            </p>
          </div>

          <div className={styles.field}>
            <label className={styles.label} htmlFor="blog-seo-og-image">
              OG image URL
            </label>
            <input
              id="blog-seo-og-image"
              type="text"
              className={styles.input}
              value={seoOgImageUrl}
              onChange={(e) => {
                clearTransientMessages();
                setSeoOgImageUrl(e.target.value);
              }}
              placeholder="https://res.cloudinary.com/..."
              autoComplete="off"
            />
            <p className={styles.inputHint}>
              Optional. A full https:// URL. Leave blank to use the site-wide
              default share image. Distinct from the cover image above — this
              is a URL that appears in share cards, not the on-page hero.
            </p>
          </div>
        </section>

        {/* ---------------------------------------------------------------- */}
        {/* Footer                                                            */}
        {/* ---------------------------------------------------------------- */}
        <div className={styles.footer}>
          <button
            type="submit"
            className={`${styles.button} ${styles.buttonPrimary}`}
            disabled={isSaving || isDeleting || isRenaming || isPublishing}
          >
            {isSaving ? savingLabel : saveLabel}
          </button>
        </div>
      </form>
    </div>
  );
}