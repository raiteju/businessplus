'use client';

/**
 * @businessplus/web -- CountryForm
 *
 * The Client Component behind both the create and edit country
 * pages. One component, two modes, one shared form body. Owns
 * every mutable field, its pending state, its validation, and its
 * error banner.
 *
 * ---------------------------------------------------------------------
 * ONE COMPONENT, TWO MODES (discriminated union props)
 * ---------------------------------------------------------------------
 *
 *   The create and edit pages render the SAME six fields with the
 *   SAME validation and the SAME submit button. The only real
 *   differences are:
 *
 *     - Edit mode has an initial country to seed from.
 *     - Edit mode has the `isActive` toggle (create always writes
 *       active -- the schema default -- and deactivating is a
 *       separate PATCH by design).
 *     - Edit mode makes `code` read-only (the service rejects a
 *       changed code with `COUNTRY_CODE_IMMUTABLE`; the UI should
 *       not let the operator attempt what the API will refuse).
 *     - Success redirects differ: create goes to the new detail
 *       page; edit calls `router.refresh()`.
 *
 *   Two components would duplicate ~200 lines of form structure
 *   for four behavioral differences. One component with a
 *   discriminated union props type is the correct shape:
 *
 *     type CountryFormProps =
 *       | { readonly mode: 'create' }
 *       | { readonly mode: 'edit'; readonly country: AdminCountryView };
 *
 *   TypeScript then forces every caller that passes
 *   `mode: 'edit'` to also pass a `country`. The create page
 *   cannot accidentally forget it; the edit page cannot
 *   accidentally omit it.
 *
 * ---------------------------------------------------------------------
 * WHY `code` IS READ-ONLY IN EDIT MODE
 * ---------------------------------------------------------------------
 *
 *   The service accepts a `code` on update ONLY when it equals the
 *   current value (a no-op rename-to-self); a DIFFERING code
 *   produces `COUNTRY_CODE_IMMUTABLE` with a 400. The reason: the
 *   code is the lookup key for `?countryCode=AE` and every cached
 *   or bookmarked reference to this country.
 *
 *   The form renders `code` as a disabled `<input>` in edit mode.
 *   The value is still submitted (matching the current value is a
 *   legal no-op that skips the service's immutability check), so
 *   the wire body always carries a full field set regardless of
 *   mode -- ONE shape for both POST and PATCH, no conditional
 *   field-stripping.
 *
 *   A helper line under the field explains why it cannot be
 *   changed: "Code cannot be changed after creation." An operator
 *   who expects to edit it reads the explanation before trying.
 *
 * ---------------------------------------------------------------------
 * WHY NO `useTransition`
 * ---------------------------------------------------------------------
 *
 *   Codebase rule: `useState<boolean>` for pending flags, not
 *   `useTransition`. Same pattern as `UserActionsPanel`,
 *   `ProviderActionsPanel`, and `PageForm`. The submit button
 *   disables while a request is in flight; the label swaps to
 *   "Creating..." / "Saving...".
 *
 * ---------------------------------------------------------------------
 * CLIENT-SIDE VALIDATION IS A UX GUARD, NOT A SECURITY BOUNDARY
 * ---------------------------------------------------------------------
 *
 *   The submit button is disabled until the form is valid:
 *
 *     - code: matches /^[A-Z]{2}$/ (2 uppercase letters)
 *     - name: 1-120 chars after trim
 *     - currency: one of AED / USD / NPR
 *     - slug: 2-80 chars, matches /^[a-z0-9]+(?:-[a-z0-9]+)*$/
 *
 *   These MIRROR the API's Zod schemas (`admin-country.controller.ts`)
 *   but do NOT replace them. The server is the authoritative gate;
 *   a caller that bypasses this form (curl, a future CLI) still gets
 *   a 422 on a malformed body. The client check is a courtesy that
 *   spares the round-trip.
 *
 *   Deriving validity from the current field values rather than
 *   tracking a `touched` flag means the empty form starts in a
 *   "cannot submit" state -- correct, because every field is
 *   required at create time. In edit mode the form starts valid
 *   (all fields are seeded from the existing country), so the
 *   submit button is enabled immediately. That asymmetry is
 *   intentional: a fresh form has nothing to save; a loaded form
 *   reflects a state that already exists and can be re-saved.
 *
 * ---------------------------------------------------------------------
 * NO DELETE, NO CASCADE
 * ---------------------------------------------------------------------
 *
 *   There is no delete button. The `isActive` toggle is the
 *   terminal operation (deactivating hides the country and its
 *   cities from public surfaces without touching a City document).
 *   See the shared-types file header `admin-country.ts` "NO DELETE
 *   ENDPOINT" and "COUNTRY vs CITY -- SOFT CASCADE ON isActive"
 *   for the reasoning.
 *
 *   The form does NOT attempt to explain the cascade in the UI
 *   copy -- that would bloat a short helper line into a paragraph.
 *   The shared-types header is the documentation; the console's
 *   isActive helper text is a one-liner.
 *
 * ---------------------------------------------------------------------
 * ERROR HANDLING -- ONE BANNER, NO DIALOG
 * ---------------------------------------------------------------------
 *
 *   Same posture as the sibling forms. Every action failure
 *   surfaces in a single inline error banner above the fields. No
 *   modal, no toast -- the operator is looking at the same form
 *   they submitted.
 *
 *   The banner is cleared at the start of every submit attempt. A
 *   stale error from a previous attempt must not linger next to a
 *   new submission.
 *
 *   Unlike `UserActionsPanel`, this form does NOT special-case any
 *   error code. Every country-slice code corresponds to a real
 *   state the operator needs to read:
 *
 *     COUNTRY_CODE_CONFLICT     -- pick a different code
 *     COUNTRY_SLUG_CONFLICT     -- pick a different slug
 *     COUNTRY_CODE_IMMUTABLE    -- defensive; cannot happen in the UI
 *     COUNTRY_NOT_FOUND         -- the target row was deleted mid-edit
 *     VALIDATION_ERROR          -- a field failed a server-side check
 *
 *   All render verbatim from `result.error`. Branching on any of
 *   them for a different UI treatment would be over-engineering.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No optimistic update. Success calls `router.push` (create) or
 *     `router.refresh()` (edit) and lets the parent Server
 *     Component re-read the truth.
 *
 *   - No cache invalidation. That lives in the Server Actions
 *     (`admin-countries.action.ts` already calls
 *     `revalidateTag('geo', 'default')` on every success). The
 *     form does not know or care about cache tags.
 *
 *   - No metadata. That lives on the pages.
 */

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import type {
  AdminCountryView,
  CurrencyCode,
} from '@businessplus/shared-types';

import {
  createCountry,
  updateCountry,
} from '../../lib/actions/admin-countries.action';

import styles from './CountryForm.module.css';

import type { FormEvent } from 'react';

// -----------------------------------------------------------------------------
// Props (discriminated union -- see file header)
// -----------------------------------------------------------------------------

type CountryFormProps =
  | { readonly mode: 'create' }
  | { readonly mode: 'edit'; readonly country: AdminCountryView };

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Canonical currency values, mirroring the wire union. Same
 * `satisfies` guard the controller uses. If the shared union grows,
 * this list fails to compile before the form can ship a wrong
 * dropdown.
 */
const CURRENCY_OPTIONS = [
  'AED',
  'USD',
  'NPR',
] as const satisfies readonly CurrencyCode[];

/**
 * Regex mirrors -- MUST stay in sync with the controller's Zod
 * schemas (`admin-country.controller.ts`) and the model's field
 * validators (`Country.model.ts`). These are the client-side
 * mirrors of the server's authoritative checks.
 */
const CODE_REGEX = /^[A-Z]{2}$/;
const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const NAME_MIN = 1;
const NAME_MAX = 120;
const SLUG_MIN = 2;
const SLUG_MAX = 80;

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function CountryForm(props: CountryFormProps) {
  const router = useRouter();

  // Narrow once. `initialCountry` is null in create mode; a
  // populated AdminCountryView in edit mode. Every downstream
  // useState seeds from this.
  const initialCountry = props.mode === 'edit' ? props.country : null;

  // -- Field state. Seeded from the initial country in edit mode,
  //    from sensible defaults in create mode. --
  const [code, setCode] = useState<string>(initialCountry?.code ?? '');
  const [name, setName] = useState<string>(initialCountry?.name ?? '');
  const [currency, setCurrency] = useState<CurrencyCode>(
    initialCountry?.currency ?? 'AED',
  );
  const [slug, setSlug] = useState<string>(initialCountry?.slug ?? '');
  const [isActive, setIsActive] = useState<boolean>(
    initialCountry?.isActive ?? true,
  );

  // -- Pending + error state --
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // ---------------------------------------------------------------------------
  // Handlers
  // ---------------------------------------------------------------------------

  /**
   * Handle both modes. The ternary at the top resolves the correct
   * Server Action call; the second ternary chooses the post-success
   * navigation. TypeScript narrows `props` in each branch of the
   * first ternary, so `props.country` is guaranteed non-null in the
   * update branch without a runtime check.
   */
  async function handleSubmit(
    e: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    e.preventDefault();
    if (isSubmitting) {
      return;
    }

    setError(null);
    setIsSubmitting(true);

    if (props.mode === 'create') {
      const result = await createCountry({
        code: code.toUpperCase(),
        name: name.trim(),
        currency,
        slug: slug.toLowerCase(),
      });
      setIsSubmitting(false);

      if (!result.success) {
        setError(result.error);
        return;
      }

      // Land on the newly-created country's detail page. The
      // Server Action already revalidated the tag and the layout,
      // so the detail page's fetch will see the new row.
      router.push(`/admin/countries/${result.country.id}`);
      return;
    }

    // Edit mode. `props.country` is narrowed to a non-null value
    // by the preceding if -- no runtime guard needed.
    const result = await updateCountry(props.country.id, {
      code: code.toUpperCase(),
      name: name.trim(),
      currency,
      slug: slug.toLowerCase(),
      isActive,
    });
    setIsSubmitting(false);

    if (!result.success) {
      setError(result.error);
      return;
    }

    // The action revalidated; the refresh re-reads the row and
    // re-renders the parent Server Component with fresh props.
    router.refresh();
  }

  // ---------------------------------------------------------------------------
  // Derived -- validation state
  // ---------------------------------------------------------------------------

  const trimmedName = name.trim();
  const trimmedSlug = slug.trim();

  const isCodeValid = CODE_REGEX.test(code);
  const isNameValid =
    trimmedName.length >= NAME_MIN && trimmedName.length <= NAME_MAX;
  const isSlugValid =
    trimmedSlug.length >= SLUG_MIN &&
    trimmedSlug.length <= SLUG_MAX &&
    SLUG_REGEX.test(trimmedSlug);

  const isFormValid = isCodeValid && isNameValid && isSlugValid;

  const submitLabel = (() => {
    if (isSubmitting) {
      return props.mode === 'create' ? 'Creating...' : 'Saving...';
    }
    return props.mode === 'create' ? 'Create country' : 'Save changes';
  })();

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  return (
    <form className={styles.form} onSubmit={handleSubmit} noValidate>
      {error !== null ? (
        <div className={styles.banner} role="alert">
          {error}
        </div>
      ) : null}

      {/* -- Code -- */}
      <div className={styles.fieldGroup}>
        <label htmlFor="country-code" className={styles.fieldLabel}>
          ISO code
        </label>
        <input
          id="country-code"
          type="text"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          maxLength={2}
          placeholder="AE"
          className={`${styles.input} ${styles.inputMono}`}
          disabled={props.mode === 'edit' || isSubmitting}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          aria-describedby="country-code-hint"
        />
        <p id="country-code-hint" className={styles.fieldHint}>
          {props.mode === 'edit'
            ? 'Code cannot be changed after creation.'
            : 'Two-letter ISO 3166-1 alpha-2 code, uppercase (e.g. AE, US, NP).'}
        </p>
      </div>

      {/* -- Name -- */}
      <div className={styles.fieldGroup}>
        <label htmlFor="country-name" className={styles.fieldLabel}>
          Name
        </label>
        <input
          id="country-name"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={NAME_MAX}
          placeholder="United Arab Emirates"
          className={styles.input}
          disabled={isSubmitting}
          autoComplete="off"
        />
      </div>

      {/* -- Currency -- */}
      <div className={styles.fieldGroup}>
        <label htmlFor="country-currency" className={styles.fieldLabel}>
          Default currency
        </label>
        <select
          id="country-currency"
          value={currency}
          onChange={(e) =>
            setCurrency(e.target.value as CurrencyCode)
          }
          className={styles.select}
          disabled={isSubmitting}
        >
          {CURRENCY_OPTIONS.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <p className={styles.fieldHint}>
          Applies to every city in this country.
        </p>
      </div>

      {/* -- Slug -- */}
      <div className={styles.fieldGroup}>
        <label htmlFor="country-slug" className={styles.fieldLabel}>
          Slug
        </label>
        <input
          id="country-slug"
          type="text"
          value={slug}
          onChange={(e) => setSlug(e.target.value.toLowerCase())}
          maxLength={SLUG_MAX}
          placeholder="united-arab-emirates"
          className={`${styles.input} ${styles.inputMono}`}
          disabled={isSubmitting}
          autoComplete="off"
          spellCheck={false}
        />
        <p className={styles.fieldHint}>
          URL-safe identifier. Lowercase letters, numbers, and single
          hyphens.
        </p>
      </div>

      {/* -- isActive (edit-only) -- */}
      {props.mode === 'edit' ? (
        <div className={styles.fieldGroup}>
          <label className={styles.checkboxLabel} htmlFor="country-active">
            <input
              id="country-active"
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              disabled={isSubmitting}
              className={styles.checkbox}
            />
            <span className={styles.checkboxText}>Active</span>
          </label>
          <p className={styles.fieldHint}>
            Inactive countries are hidden from the public geo selector,
            along with their cities. City records are not modified.
          </p>
        </div>
      ) : null}

      {/* -- Actions -- */}
      <div className={styles.actions}>
        <button
          type="submit"
          className={`${styles.button} ${styles.buttonPrimary}`}
          disabled={isSubmitting || !isFormValid}
        >
          {submitLabel}
        </button>
        <button
          type="button"
          className={styles.button}
          onClick={() => router.push('/admin/countries')}
          disabled={isSubmitting}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}