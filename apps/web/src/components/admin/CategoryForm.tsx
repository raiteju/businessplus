'use client';

/**
 * @businessplus/web -- CategoryForm
 *
 * Shared Client Component for creating and editing a category. Used
 * by BOTH:
 *
 *   /admin/categories/new       -> <CategoryForm mode="create" />
 *   /admin/categories/[id]      -> <CategoryForm mode="edit" category={c} />
 *
 * ---------------------------------------------------------------------
 * WHY A SHARED FORM FOR BOTH MODES
 * ---------------------------------------------------------------------
 *
 *   The two modes differ in exactly three ways:
 *
 *     1. The Server Action called on submit (createCategory vs
 *        updateCategory).
 *
 *     2. The presence of the `isActive` field (edit only -- new
 *        categories are always created active).
 *
 *     3. The post-submit navigation (create -> the new detail page;
 *        edit -> stay, the RSC tree re-renders in place).
 *
 *   Everything else -- field layout, validation attributes, error
 *   rendering, the delete path -- is identical. Two separate form
 *   components would duplicate that 90% and drift the moment one
 *   side gains a field. The discriminated-union props below make
 *   the mode difference explicit in the type system: an edit-mode
 *   render cannot compile without a category.
 *
 * ---------------------------------------------------------------------
 * WHY THE DELETE PATH LIVES HERE, NOT ON THE DETAIL PAGE
 * ---------------------------------------------------------------------
 *
 *   The form is the only Client Component in the category detail
 *   stack. The detail page is a Server Component that fetches and
 *   renders. If the delete button (with its confirm/cancel toggle
 *   state) lived on the detail page, that page would need to become
 *   a Client Component for no other reason -- regressing the RSC
 *   boundary for one affordance.
 *
 *   Keeping every mutation in the form keeps the pages thin.
 *
 * ---------------------------------------------------------------------
 * THE DIRTY CHECK ON EDIT
 * ---------------------------------------------------------------------
 *
 *   On edit, the submit button disables until at least one field
 *   differs from the initial category. This is not cosmetic.
 *
 *   The service short-circuits empty patches -- see
 *   `admin-category.service.ts` "WHY UPDATE SHORT-CIRCUITS ON AN
 *   EMPTY PATCH". That short-circuit only fires if the client
 *   actually sends an empty patch. If the form always serialized
 *   every field, an operator who opens the page, changes nothing,
 *   and clicks Save would send a full-shape patch and bump
 *   `updatedAt` for zero real change.
 *
 *   The dirty check closes that loop: the button is disabled and
 *   the submit handler guards, so a no-op Save is impossible from
 *   the UI.
 *
 *   The check is computed inline on every render, not tracked with
 *   an effect + boolean. Eight fields, evaluated once per render,
 *   is nothing. State would need its own reset logic; a pure
 *   computation does not.
 *
 * ---------------------------------------------------------------------
 * EMPTY STRING -> null FOR metaTitle / metaDescription
 * ---------------------------------------------------------------------
 *
 *   The wire contract defines three states for the meta overrides:
 *
 *     absent (undefined) -- leave the current value untouched
 *     null               -- clear the override
 *     string             -- set the override
 *
 *   The form's two text inputs cannot express "absent" -- an
 *   untouched `<input>` reports its current `value`, which is either
 *   a string or the empty string. The form maps the empty string to
 *   `null` (the "clear" signal) and any non-empty trimmed string to
 *   itself (the "set" signal).
 *
 *   This means an operator cannot express "leave untouched" from
 *   the UI -- every Save that touches the field sends either a
 *   value or a clear. That is CORRECT for a form: the operator is
 *   looking at the current value and choosing what it should be.
 *   The "untouched" case belongs to API consumers that PATCH a
 *   partial payload, not to a form that renders every field.
 *
 *   NOTE: the API's Zod schema REJECTS an empty string
 *   (`.min(1)`) with a message pointing at `null`. The client-side
 *   coercion means we never send one -- the empty-string rejection
 *   is the second line of defense, not the primary gate.
 *
 * ---------------------------------------------------------------------
 * NO CLIENT-SIDE Zod -- HTML5 VALIDATION ONLY
 * ---------------------------------------------------------------------
 *
 *   The form uses HTML5 `required`, `minLength`, `maxLength`, and
 *   `pattern` attributes for immediate per-field feedback. It does
 *   NOT re-implement the API's Zod schema in the browser.
 *
 *   Two reasons:
 *
 *     1. The server is the actual gate. The Zod schema in
 *        `admin-category.controller.ts` validates the body before
 *        the service runs; a client that matched it would still
 *        need the server rejection path for races and edge cases.
 *
 *     2. A duplicated schema is a second place to update. The
 *        moment the server's constraint loosens, the client's
 *        stale copy rejects valid input.
 *
 *   The HTML5 attributes cover the 80% case (empty required fields,
 *   obviously malformed slugs, over-long descriptions) for free and
 *   without drift. Anything subtler -- uniqueness, cross-field
 *   rules -- surfaces as a top-level error from the server.
 *
 * ---------------------------------------------------------------------
 * ERROR RENDERING -- TOP-LEVEL BANNER, NOT FIELD-LEVEL
 * ---------------------------------------------------------------------
 *
 *   Server-side validation failures arrive as a single message
 *   string ("description: description is required" or "A category
 *   with slug \"cleaning\" already exists."). Mapping that back to
 *   specific fields would require parsing the string, which is
 *   fragile and diverges the moment the API changes a message.
 *
 *   Instead: one banner at the top of the form. Field-level errors
 *   come from the browser's own HTML5 validation UI, which already
 *   exists for free.
 *
 *   The banner's `data-code` attribute carries the API's error code
 *   (`CATEGORY_SLUG_CONFLICT`, etc.), so a future polish pass can
 *   highlight specific fields by code without parsing the message.
 *
 * ---------------------------------------------------------------------
 * NO toast / NO LIBRARY -- INLINE FLASH MESSAGES
 * ---------------------------------------------------------------------
 *
 *   Success on edit renders an inline "Saved" flash that clears on
 *   the next field change. The codebase does not currently pull in
 *   a toast library and this form does not introduce one.
 *
 *   On create, there is no flash -- the form navigates away to the
 *   new detail page, which is its own confirmation.
 */

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import {
  createCategory,
  updateCategory,
  deleteCategory,
} from '../../lib/actions/admin-categories.action';

import styles from './CategoryForm.module.css';

import type { AdminCategoryView } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Props -- discriminated union so edit always carries a category
// -----------------------------------------------------------------------------

export type CategoryFormProps =
  | { readonly mode: 'create' }
  | { readonly mode: 'edit'; readonly category: AdminCategoryView };

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Coerce the free-text `metaTitle` / `metaDescription` input into
 * the wire contract's three-state form. See the file header for why
 * the empty string maps to `null` (clear) rather than being sent
 * as-is (which the API rejects).
 */
function metaValue(raw: string): string | null {
  const trimmed = raw.trim();
  return trimmed === '' ? null : trimmed;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function CategoryForm(props: CategoryFormProps) {
  const router = useRouter();
  const isEdit = props.mode === 'edit';
  const category = isEdit ? props.category : null;

  // ── Field state ────────────────────────────────────────────────────────
  //
  // Seeded from the category in edit mode; empty in create mode. The
  // `?? ''` fallbacks collapse null meta overrides into the empty
  // string the input needs to show "no value".

  const [name, setName] = useState(category?.name ?? '');
  const [slug, setSlug] = useState(category?.slug ?? '');
  const [description, setDescription] = useState(category?.description ?? '');
  const [icon, setIcon] = useState(category?.icon ?? '');
  const [order, setOrder] = useState(
    category !== null ? String(category.order) : '0',
  );
  const [isActive, setIsActive] = useState(category?.isActive ?? true);
  const [metaTitle, setMetaTitle] = useState(category?.metaTitle ?? '');
  const [metaDescription, setMetaDescription] = useState(
    category?.metaDescription ?? '',
  );

  // ── Submit state ───────────────────────────────────────────────────────

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [savedFlash, setSavedFlash] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  // ── Dirty check (edit only) ────────────────────────────────────────────
  //
  // Computed inline; see "THE DIRTY CHECK ON EDIT" in the file header
  // for why this is a pure derivation, not tracked state.

  const isDirty =
    isEdit &&
    category !== null &&
    (name.trim() !== category.name ||
      slug.trim() !== category.slug ||
      description.trim() !== category.description ||
      icon.trim() !== category.icon ||
      Number(order) !== category.order ||
      isActive !== category.isActive ||
      metaValue(metaTitle) !== category.metaTitle ||
      metaValue(metaDescription) !== category.metaDescription);

  // ── Submit ─────────────────────────────────────────────────────────────

  async function handleSubmit(e: FormEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault();

    // Clear any prior banner before the new attempt.
    setError(null);
    setErrorCode(null);
    setSavedFlash(false);

    // Guard: edit mode with no changes is a no-op. The button is
    // disabled in this case, but the guard also covers the race where
    // an impatient operator hits Enter while the disable flag is
    // still propagating.
    if (isEdit && !isDirty) {
      return;
    }

    setSubmitting(true);
    try {
      if (isEdit && category !== null) {
        // Send every field. The service compares and short-circuits
        // only on an EMPTY patch -- the dirty check above guarantees
        // the patch is non-empty whenever we reach this branch.
        const result = await updateCategory(category.id, {
          name: name.trim(),
          slug: slug.trim(),
          description: description.trim(),
          icon: icon.trim(),
          order: Number(order),
          isActive,
          metaTitle: metaValue(metaTitle),
          metaDescription: metaValue(metaDescription),
        });

        if (!result.success) {
          setError(result.error);
          setErrorCode(result.code);
          return;
        }

        // The action revalidates the RSC tree; no router.refresh()
        // needed. Show a flash so the operator gets acknowledgment.
        setSavedFlash(true);
      } else {
        const result = await createCategory({
          name: name.trim(),
          slug: slug.trim(),
          description: description.trim(),
          icon: icon.trim(),
          order: Number(order),
          metaTitle: metaValue(metaTitle),
          metaDescription: metaValue(metaDescription),
        });

        if (!result.success) {
          setError(result.error);
          setErrorCode(result.code);
          return;
        }

        router.push(`/admin/categories/${result.category.id}`);
      }
    } finally {
      setSubmitting(false);
    }
  }

  // ── Delete ─────────────────────────────────────────────────────────────

  async function handleDelete(): Promise<void> {
    if (!isEdit || category === null) {
      return;
    }

    setError(null);
    setErrorCode(null);
    setSavedFlash(false);
    setSubmitting(true);

    try {
      const result = await deleteCategory(category.id);

      if (!result.success) {
        setError(result.error);
        setErrorCode(result.code);
        setConfirmingDelete(false);
        return;
      }

      router.push('/admin/categories');
    } finally {
      setSubmitting(false);
    }
  }

  // ── Render ─────────────────────────────────────────────────────────────

  const serviceCount = category?.serviceCount ?? 0;
  const deleteBlocked = isEdit && serviceCount > 0;

  return (
    <form className={styles.form} onSubmit={handleSubmit} noValidate={false}>
      {error !== null && (
        <div className={styles.errorBanner} role="alert" data-code={errorCode ?? ''}>
          {error}
        </div>
      )}

      {savedFlash && (
        <div className={styles.successBanner} role="status">
          Saved.
        </div>
      )}

      {/* ---------------------------------------------------------------- */}
      {/* Identity                                                          */}
      {/* ---------------------------------------------------------------- */}

      <section className={styles.section}>
        <header className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>Identity</h2>
          <p className={styles.sectionDescription}>
            The name and slug appear on the customer-facing catalog. The
            icon is a free-form identifier resolved by the frontend's icon
            library.
          </p>
        </header>

        <div className={styles.grid}>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="category-name">
              Name <span className={styles.required}>*</span>
            </label>
            <input
              id="category-name"
              className={styles.input}
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              minLength={1}
              maxLength={120}
              autoComplete="off"
              disabled={submitting}
            />
          </div>

          <div className={styles.field}>
            <label className={styles.label} htmlFor="category-slug">
              Slug <span className={styles.required}>*</span>
            </label>
            <input
              id="category-slug"
              className={styles.input}
              type="text"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              required
              minLength={2}
              maxLength={80}
              pattern="[a-z0-9]+(-[a-z0-9]+)*"
              title="Lowercase letters, digits, and single hyphens between segments (e.g. 'home-cleaning')."
              autoComplete="off"
              disabled={submitting}
            />
            <p className={styles.helper}>
              Used in URLs and API paths. Lowercase, hyphens between words.
            </p>
          </div>

          <div className={styles.field}>
            <label className={styles.label} htmlFor="category-icon">
              Icon <span className={styles.required}>*</span>
            </label>
            <input
              id="category-icon"
              className={styles.input}
              type="text"
              value={icon}
              onChange={(e) => setIcon(e.target.value)}
              required
              minLength={1}
              maxLength={60}
              autoComplete="off"
              disabled={submitting}
            />
            <p className={styles.helper}>
              A slug like <code>sparkles</code>, <code>wrench</code>, or{' '}
              <code>tool</code>. The frontend maps known slugs to icons and
              falls back to a default for unknown ones.
            </p>
          </div>

          <div className={styles.field}>
            <label className={styles.label} htmlFor="category-order">
              Order <span className={styles.required}>*</span>
            </label>
            <input
              id="category-order"
              className={styles.input}
              type="number"
              value={order}
              onChange={(e) => setOrder(e.target.value)}
              required
              min={0}
              step={1}
              inputMode="numeric"
              disabled={submitting}
            />
            <p className={styles.helper}>
              Display order in lists. Lower numbers appear first.
            </p>
          </div>
        </div>
      </section>

      {/* ---------------------------------------------------------------- */}
      {/* Description                                                       */}
      {/* ---------------------------------------------------------------- */}

      <section className={styles.section}>
        <header className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>Description</h2>
          <p className={styles.sectionDescription}>
            Shown on the category landing page and used as the meta
            description fallback when no SEO override is set below.
          </p>
        </header>

        <div className={styles.field}>
          <label className={styles.label} htmlFor="category-description">
            Description <span className={styles.required}>*</span>
          </label>
          <textarea
            id="category-description"
            className={styles.textarea}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            required
            minLength={1}
            maxLength={2000}
            rows={4}
            disabled={submitting}
          />
        </div>
      </section>

      {/* ---------------------------------------------------------------- */}
      {/* SEO                                                               */}
      {/* ---------------------------------------------------------------- */}

      <section className={styles.section}>
        <header className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>SEO</h2>
          <p className={styles.sectionDescription}>
            Optional overrides. Leave empty to derive meta tags from the
            name and description above; enter a value to override.
          </p>
        </header>

        <div className={styles.field}>
          <label className={styles.label} htmlFor="category-meta-title">
            Meta title
          </label>
          <input
            id="category-meta-title"
            className={styles.input}
            type="text"
            value={metaTitle}
            onChange={(e) => setMetaTitle(e.target.value)}
            maxLength={200}
            autoComplete="off"
            disabled={submitting}
          />
        </div>

        <div className={styles.field}>
          <label className={styles.label} htmlFor="category-meta-description">
            Meta description
          </label>
          <textarea
            id="category-meta-description"
            className={styles.textarea}
            value={metaDescription}
            onChange={(e) => setMetaDescription(e.target.value)}
            maxLength={500}
            rows={3}
            disabled={submitting}
          />
        </div>
      </section>

      {/* ---------------------------------------------------------------- */}
      {/* Status -- edit only                                               */}
      {/* ---------------------------------------------------------------- */}

      {isEdit && (
        <section className={styles.section}>
          <header className={styles.sectionHeader}>
            <h2 className={styles.sectionTitle}>Status</h2>
            <p className={styles.sectionDescription}>
              An inactive category is hidden from the customer-facing
              catalog. Its services are not deleted; they are hidden along
              with it.
            </p>
          </header>

          <div className={styles.field}>
            <label className={styles.checkboxLabel} htmlFor="category-active">
              <input
                id="category-active"
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                disabled={submitting}
              />
              <span>Active (visible to customers)</span>
            </label>
          </div>
        </section>
      )}

      {/* ---------------------------------------------------------------- */}
      {/* Actions                                                           */}
      {/* ---------------------------------------------------------------- */}

      <div className={styles.actions}>
        <div className={styles.actionsPrimary}>
          <button
            type="submit"
            className={styles.submitButton}
            disabled={submitting || (isEdit && !isDirty)}
          >
            {submitting
              ? 'Saving...'
              : isEdit
                ? 'Save changes'
                : 'Create category'}
          </button>

          <Link href="/admin/categories" className={styles.cancelLink}>
            Cancel
          </Link>
        </div>

        {isEdit && category !== null && (
          <div className={styles.actionsDestructive}>
            {!confirmingDelete ? (
              <button
                type="button"
                className={styles.deleteButton}
                onClick={() => setConfirmingDelete(true)}
                disabled={submitting || deleteBlocked}
                title={
                  deleteBlocked
                    ? `This category is referenced by ${serviceCount} service${
                        serviceCount === 1 ? '' : 's'
                      } and cannot be deleted. Deactivate it instead.`
                    : undefined
                }
              >
                Delete category
              </button>
            ) : (
              <div className={styles.deleteConfirm}>
                <span className={styles.deleteConfirmText}>
                  Delete this category permanently? This cannot be undone.
                </span>
                <button
                  type="button"
                  className={styles.deleteConfirmCancel}
                  onClick={() => setConfirmingDelete(false)}
                  disabled={submitting}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className={styles.deleteConfirmConfirm}
                  onClick={() => {
                    void handleDelete();
                  }}
                  disabled={submitting}
                >
                  {submitting ? 'Deleting...' : 'Delete'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </form>
  );
}