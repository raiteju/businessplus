'use client';

/**
 * @businessplus/web -- PageForm
 *
 * The shared Client Component behind BOTH admin CMS write surfaces:
 *
 *   /admin/pages/new       -> <PageForm />              (create mode)
 *   /admin/pages/[id]      -> <PageForm initial={page} /> (edit mode)
 *
 * The presence or absence of `initial` IS the mode. There is no
 * `mode="create" | "edit"` prop -- an undefined `initial` can only
 * mean "no existing document", and a defined one can only mean
 * "here is the document". A discriminated mode prop would let a
 * caller pass `mode="edit"` without an initial page, which is an
 * illegal state the type system should forbid. Omitting the prop
 * forbids it.
 *
 * ---------------------------------------------------------------------
 * WHICH SERVER ACTIONS THIS FORM CALLS
 * ---------------------------------------------------------------------
 *
 *   create mode:
 *     createPage(input)         - Save button (submit)
 *
 *   edit mode:
 *     updatePage(id, input)     - Save button (submit)
 *     publishPage(id)           - Publish button (status: draft)
 *     unpublishPage(id)         - Unpublish button (status: published)
 *     renamePageSlug(id, slug)  - Rename URL confirm button
 *     deletePage(id)            - Delete confirm button
 *
 * All six are imported from `lib/actions/admin-pages.action.ts`.
 *
 * ---------------------------------------------------------------------
 * WHY PUBLISH / UNPUBLISH / DELETE / RENAME ARE *NOT* FORM SUBMITS
 * ---------------------------------------------------------------------
 *
 *   The <form> element's onSubmit handler drives the SAVE path only.
 *   Publish, Unpublish, Rename, and Delete each fire their own
 *   Server Action directly from a button's onClick, bypassing form
 *   submission entirely.
 *
 *   This is not a style preference -- it is the only correct
 *   modeling. A <form> submit means "apply the current field
 *   values to the document". Publishing is a lifecycle transition
 *   that has nothing to do with the field values in the form. If
 *   Publish were a submit, then a user who had edited the body but
 *   not saved could accidentally publish stale drafts by clicking
 *   the wrong button. Keeping the two paths separate means the
 *   user's mental model -- "these buttons do different things" --
 *   is enforced by the code, not by documentation.
 *
 *   The buttons that fire their own actions are therefore marked
 *   `type="button"`, not `type="submit"`. That is the HTML signal
 *   that a button inside (or next to) a form does NOT submit it.
 *
 * ---------------------------------------------------------------------
 * SEO FIELD AUTO-SYNC (CREATE MODE ONLY)
 * ---------------------------------------------------------------------
 *
 *   CreatePageInput.seo is a REQUIRED sub-object; the server does
 *   NOT invent missing SEO fields. But requiring an admin to type
 *   the SEO title twice (once as the H1, once as the SEO title) on
 *   a page they have just created is a needless tax.
 *
 *   The form therefore AUTO-SYNCS in create mode:
 *
 *     - While `seoTitleTouched` is false, every keystroke in the
 *       Title field is mirrored into SEO Title.
 *     - While `seoDescriptionTouched` is false, every keystroke in
 *       the Subtitle field is mirrored into SEO Description.
 *     - The first manual edit to a given SEO field sets its
 *       `...Touched` flag to true and permanently stops the mirror
 *       for that field. The admin's edit is never overwritten.
 *
 *   In EDIT MODE both flags START true. The initial values are the
 *   existing document's SEO fields, and the form must never silently
 *   re-derive them from the title/subtitle.
 *
 *   The sync runs inside the onChange handlers, NOT inside a
 *   useEffect. React guarantees onChange fires before the next
 *   render, so mirroring `setTitle(v)` with `setSeoTitle(v)` in the
 *   same handler is atomic from the user's perspective. A useEffect
 *   watching `title` would work but would introduce a render pass
 *   where the two values disagree -- and a dropped keystroke if
 *   React batches oddly. The explicit handler is smaller and
 *   strictly correct.
 *
 * ---------------------------------------------------------------------
 * THE BODY EDITOR IS @mdxeditor/editor, DYNAMICALLY IMPORTED
 * ---------------------------------------------------------------------
 *
 *   The Body field is now a rich Markdown editor (MarkdownEditor.tsx,
 *   wrapping @mdxeditor/editor) instead of a plain <textarea>.
 *
 *   The editor is loaded via `next/dynamic` with `ssr: false`.
 *   Lexical -- MDXEditor's underlying engine -- touches `document`
 *   during module initialization and throws if server-rendered.
 *   Declaring the dynamic import HERE, at module scope in a 'use
 *   client' file, is the only correct place: Next.js 15+ forbids
 *   `ssr: false` inside a Server Component, and this file is a
 *   Client Component by virtue of its top 'use client' directive.
 *
 *   Consequence: a brief loading placeholder on first paint of the
 *   admin edit/new routes. Acceptable for an admin tool; this
 *   component is never rendered on a public route.
 *
 * ---------------------------------------------------------------------
 * LOCAL STATE IS INITIALIZED FROM `initial` ONCE AND NEVER RE-SYNCED
 * ---------------------------------------------------------------------
 *
 *   Every text field is a controlled input backed by useState, and
 *   that state is seeded from `initial` on first mount. It is NOT
 *   re-synced when the parent re-renders with fresh data.
 *
 *   This is deliberate. Consider the sequence:
 *
 *     1. Admin opens /admin/pages/[id].  Server Component fetches
 *        the page and renders <PageForm initial={page} />.  Local
 *        state = page's fields.
 *
 *     2. Admin types into the Body field.  Local state diverges
 *        from the server document.
 *
 *     3. Admin clicks Publish.  publishPage() succeeds and the
 *        Server Action's `revalidatePath('/', 'layout')` marks the
 *        RSC cache stale.  This component calls router.refresh(),
 *        which re-renders the parent Server Component.  The parent
 *        fetches the page again and passes a NEW `initial` prop.
 *
 *   If local state re-synced to `initial` on step 3, the admin's
 *   in-flight body edits would be silently discarded -- the worst
 *   possible outcome of clicking an unrelated button.
 *
 *   The correct React idiom is "initial value only". Re-syncing is
 *   the caller's job when the identity of the entity changes (see
 *   the `key={page.id}` note in the edit page file).
 *
 * ---------------------------------------------------------------------
 * WHAT THIS COMPONENT DOES NOT DO (v1)
 * ---------------------------------------------------------------------
 *
 *   - No OG image upload widget.  The field is a plain text input
 *     for an absolute URL.  Wiring it to the Cloudinary signed-
 *     upload flow (which already exists in `lib/cloudinary.ts`)
 *     is a follow-up slice.
 *
 *   - No revision history.  See the "WHAT IS DELIBERATELY NOT
 *     HERE" section in shared-types/page.ts.
 *
 * ---------------------------------------------------------------------
 * PENDING FLAGS USE useState<boolean>, NOT useTransition
 * ---------------------------------------------------------------------
 *
 *   Codebase rule (handoff v27 Section 18, "Web-specific Rules"):
 *   use useState<boolean> for pending flags in forms, not
 *   useTransition.  This component follows the rule: four boolean
 *   flags for the four mutating operations (save, publish,
 *   rename, delete), each independent so that clicking Save does
 *   not disable the Publish button and vice versa.
 */

import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import type {
  CreatePageInput,
  PageStatus,
  PageView,
  UpdatePageInput,
} from '@businessplus/shared-types';

import {
  createPage,
  deletePage,
  publishPage,
  renamePageSlug,
  unpublishPage,
  updatePage,
} from '../../lib/actions/admin-pages.action';

import styles from './PageForm.module.css';

// -----------------------------------------------------------------------------
// Dynamic import of the rich Markdown editor
// -----------------------------------------------------------------------------

/**
 * @mdxeditor/editor is loaded only when the Body field first
 * renders, and never on the server. See "THE BODY EDITOR IS
 * @mdxeditor/editor, DYNAMICALLY IMPORTED" in the file header.
 *
 * The `.then(m => m.MarkdownEditor)` unwraps the named export --
 * MarkdownEditor.tsx exports the component as a named export
 * (not default), and `next/dynamic` requires the loader to resolve
 * to `{ default: Component }` or a promise of the component. This
 * `.then` is the documented pattern for wrapping a named export.
 *
 * `loading` renders while the module graph (including Lexical and
 * MDXEditor) is fetched and evaluated. Sized to roughly match the
 * editor's min-height so the layout does not jump when the real
 * component mounts.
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
// Props
// -----------------------------------------------------------------------------

interface PageFormProps {
  /**
   * The existing page to edit. When `undefined`, the form runs in
   * create mode. See the file header "WHICH SERVER ACTIONS THIS
   * FORM CALLS" for the mode-specific behavior.
   */
  readonly initial?: PageView;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function PageForm({ initial }: PageFormProps) {
  const router = useRouter();

  const isEdit = initial !== undefined;

  // -- Field state (seeded once from `initial`) -----------------------------

  const [slug, setSlug] = useState<string>(initial?.slug ?? '');
  const [title, setTitle] = useState<string>(initial?.title ?? '');
  const [subtitle, setSubtitle] = useState<string>(initial?.subtitle ?? '');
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

  // -- Lifecycle state (mirrored from the server via action responses) ------

  const [status, setStatus] = useState<PageStatus>(initial?.status ?? 'draft');

  // -- SEO sync flags. True means "do not auto-mirror from title/subtitle".
  //    Edit mode starts true so initial values are never clobbered.
  //    Create mode starts false so typing mirrors into SEO until touched.

  const [seoTitleTouched, setSeoTitleTouched] = useState<boolean>(
    initial !== undefined,
  );
  const [seoDescriptionTouched, setSeoDescriptionTouched] = useState<boolean>(
    initial !== undefined,
  );

  // -- Pending flags (one per in-flight mutation) ---------------------------

  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isPublishing, setIsPublishing] = useState<boolean>(false);
  const [isRenaming, setIsRenaming] = useState<boolean>(false);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  // -- Transient UI state ---------------------------------------------------

  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  const [renameOpen, setRenameOpen] = useState<boolean>(false);
  const [renameValue, setRenameValue] = useState<string>(initial?.slug ?? '');

  const [confirmDelete, setConfirmDelete] = useState<boolean>(false);

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  /**
   * Called by every onChange handler BEFORE the field's own state
   * update. Clears the transient "Saved" confirmation and any
   * lingering error banner as soon as the user touches the form,
   * so neither message is ever stale by the time it is read.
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
   * Build the wire `seo` sub-object from the three form fields.
   * An empty OG URL is sent as `null` -- the wire contract's
   * "no image, fall back to site default" value.  See the
   * `PageSeo.ogImageUrl` JSDoc in shared-types.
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
   * The Markdown editor does not accept HTML5 `required` (that is
   * an attribute of form controls, and the editor renders as a
   * contenteditable div). This guard replaces the `required`
   * attribute the previous <textarea> carried, so a submission
   * with an empty body is caught client-side before it reaches
   * the server's 422. The server STILL validates -- this is
   * defense-in-depth, not a replacement.
   */
  function isBodyEmpty(): boolean {
    return bodyMarkdown.trim() === '';
  }

  // ---------------------------------------------------------------------------
  // Submit handler (create OR update)
  // ---------------------------------------------------------------------------

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();

    setError(null);
    setSavedAt(null);

    if (isBodyEmpty()) {
      setError('Body cannot be empty.');
      return;
    }

    const trimmedSubtitle = subtitle.trim();
    const seo = buildSeo();

    if (isEdit) {
      setIsSaving(true);

      const input: UpdatePageInput = {
        title: title.trim(),
        subtitle: trimmedSubtitle === '' ? null : trimmedSubtitle,
        bodyMarkdown,
        seo,
      };

      const result = await updatePage(initial.id, input);
      setIsSaving(false);

      if (!result.success) {
        setError(result.error);
        return;
      }

      setSavedAt(Date.now());
      // Parent Server Component re-fetches so any cached RSC payload
      // under the root layout is refreshed.  See the file header
      // "LOCAL STATE IS INITIALIZED FROM `initial` ONCE".
      router.refresh();
      return;
    }

    // -- Create mode --------------------------------------------------------

    setIsSaving(true);

    const input: CreatePageInput = {
      slug: slug.trim(),
      title: title.trim(),
      subtitle: trimmedSubtitle === '' ? null : trimmedSubtitle,
      bodyMarkdown,
      seo,
    };

    const result = await createPage(input);
    setIsSaving(false);

    if (!result.success) {
      setError(result.error);
      return;
    }

    // Navigate to the new page's edit view.  The Server Action's
    // revalidatePath is enough; no router.refresh() is needed because
    // the push lands on a fresh route.
    router.push(`/admin/pages/${result.page.id}`);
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
        ? await unpublishPage(initial.id)
        : await publishPage(initial.id);

    setIsPublishing(false);

    if (!result.success) {
      setError(result.error);
      return;
    }

    setStatus(result.page.status);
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

    const result = await renamePageSlug(initial.id, trimmed);
    setIsRenaming(false);

    if (!result.success) {
      setError(result.error);
      return;
    }

    setSlug(result.page.slug);
    setRenameValue(result.page.slug);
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

    const result = await deletePage(initial.id);
    setIsDeleting(false);

    if (!result.success) {
      setError(result.error);
      setConfirmDelete(false);
      return;
    }

    router.push('/admin/pages');
  }

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  const saveLabel = isEdit ? 'Save changes' : 'Create page';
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
   * True while any mutation is in flight. Used to make the Markdown
   * editor read-only during those windows -- a user should not be
   * typing into a document that is about to be published, renamed,
   * or deleted out from under them. The individual Save / Publish /
   * Delete buttons use their OWN pending flags for their own labels
   * (see the "PENDING FLAGS" section of the file header); this one
   * flag is for the editor only.
   */
  const editorDisabled = isSaving || isPublishing || isRenaming || isDeleting;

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
        <div className={styles.confirmPanel} role="alertdialog" aria-modal="false">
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
              <span className={styles.label}>Page slug</span>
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
              <label className={styles.label} htmlFor="page-slug">
                Page slug
              </label>
              <input
                id="page-slug"
                type="text"
                className={styles.input}
                value={slug}
                onChange={(e) => {
                  clearTransientMessages();
                  setSlug(e.target.value);
                }}
                placeholder="about"
                autoComplete="off"
                spellCheck={false}
                required
              />
              <p className={styles.inputHint}>
                Lowercase letters, digits, hyphens, and forward slashes. Must
                start and end with a letter or digit. Example: legal/terms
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
            <label className={styles.label} htmlFor="page-title">
              Title (H1)
            </label>
            <input
              id="page-title"
              type="text"
              className={styles.input}
              value={title}
              onChange={(e) => {
                clearTransientMessages();
                const v = e.target.value;
                setTitle(v);
                if (!seoTitleTouched) {
                  setSeoTitle(v);
                }
              }}
              required
            />
          </div>

          <div className={styles.field}>
            <label className={styles.label} htmlFor="page-subtitle">
              Subtitle (lead paragraph)
            </label>
            <input
              id="page-subtitle"
              type="text"
              className={styles.input}
              value={subtitle}
              onChange={(e) => {
                clearTransientMessages();
                const v = e.target.value;
                setSubtitle(v);
                if (!seoDescriptionTouched) {
                  setSeoDescription(v);
                }
              }}
              placeholder="Optional. Leave blank for no lead paragraph."
            />
          </div>

          <div className={styles.field}>
            {/*
              The label is a <div>, not a <label htmlFor>, because
              the editor below is not a native form control with an
              id. Clicking this label cannot focus the editor; the
              aria wiring lives on the MDXEditor root via its own
              props. See "THE BODY EDITOR IS @mdxeditor/editor"
              in the file header.
            */}
            <div className={styles.label}>Body (Markdown)</div>
            <MarkdownEditor
              value={bodyMarkdown}
              onChange={(md) => {
                clearTransientMessages();
                setBodyMarkdown(md);
              }}
              placeholder="Write the page content..."
              disabled={editorDisabled}
            />
            <p className={styles.inputHint}>
              Rich Markdown. Rendered through react-markdown with
              remark-gfm; raw HTML is not executed.
            </p>
          </div>
        </section>

        {/* ---------------------------------------------------------------- */}
        {/* SEO section                                                       */}
        {/* ---------------------------------------------------------------- */}
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>SEO</h2>

          <div className={styles.field}>
            <label className={styles.label} htmlFor="page-seo-title">
              SEO title
            </label>
            <input
              id="page-seo-title"
              type="text"
              className={styles.input}
              value={seoTitle}
              onChange={(e) => {
                clearTransientMessages();
                setSeoTitle(e.target.value);
                setSeoTitleTouched(true);
              }}
              required
            />
            <p className={styles.inputHint}>
              Recommended: 50-60 characters. Auto-synced with the page title
              until you edit this field.
            </p>
          </div>

          <div className={styles.field}>
            <label className={styles.label} htmlFor="page-seo-description">
              SEO description
            </label>
            <textarea
              id="page-seo-description"
              className={styles.textarea}
              value={seoDescription}
              onChange={(e) => {
                clearTransientMessages();
                setSeoDescription(e.target.value);
                setSeoDescriptionTouched(true);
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
            <label className={styles.label} htmlFor="page-seo-og-image">
              OG image URL
            </label>
            <input
              id="page-seo-og-image"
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
              Optional. Must be an absolute https:// URL. Leave blank to use
              the site-wide default share image.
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