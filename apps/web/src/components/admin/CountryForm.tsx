'use client';

/**
 * @businessplus/web -- CountryForm
 *
 * The Client Component behind the country edit page
 * (`/admin/countries/[id]`). Owns every editable field, its pending
 * state, its validation, and its error banner.
 *
 * ---------------------------------------------------------------------
 * EDIT-ONLY -- CREATE MODE WAS REMOVED
 * ---------------------------------------------------------------------
 *
 *   An earlier version of this component supported two modes:
 *   `'create'` (manual entry -- the operator typed a country's name,
 *   code, currency, and slug from memory) and `'edit'` (modify an
 *   existing country).
 *
 *   Create mode was removed when the enable-picker shipped at
 *   `/admin/countries/new`. That page is the correct surface for
 *   turning a country on -- it uses the canonical ISO reference
 *   list and an `enableCountry` Server Action that handles both
 *   "not yet in DB" and "in DB inactive" cases transparently. Manual
 *   country entry is no longer a valid operation.
 *
 *   What changed:
 *
 *     - Props: `{ mode: 'create' } | { mode: 'edit'; country }`
 *       collapsed to `{ country: AdminCountryView }`. The
 *       discriminated union was the right shape when two modes
 *       existed; with one mode, the union was dead weight.
 *
 *     - The `handleSubmit` branch on `props.mode` is gone. There is
 *       one path: call `updateCountry(id, input)` and refresh.
 *
 *     - The submit-button label is unconditionally "Save changes"
 *       (or "Saving..." while pending). The ternary that produced
 *       "Create country" / "Creating..." for the other mode is gone.
 *
 *     - The "Code cannot be changed after creation" hint on the code
 *       field is now always shown (it was previously gated on edit
 *       mode). Because the only mode is edit, the field is
 *       unconditionally disabled and the hint is unconditional.
 *
 *   The `AdminCountryView` type still carries `id`, so navigation
 *   after save (`router.refresh()`) needs nothing from the create
 *   path.
 *
 * ---------------------------------------------------------------------
 * WHY `code` IS READ-ONLY
 * ---------------------------------------------------------------------
 *
 *   The service accepts a `code` on update ONLY when it equals the
 *   current value (a no-op rename-to-self); a DIFFERING code
 *   produces `COUNTRY_CODE_IMMUTABLE` with a 400. The reason: the
 *   code is the lookup key for `?countryCode=AE` and every cached or
 *   bookmarked reference to this country.
 *
 *   The form renders `code` as a disabled `<input>`. The value is
 *   still submitted (matching the current value is a legal no-op
 *   that skips the service's immutability check), so the wire body
 *   always carries a full field set.
 *
 *   A helper line under the field explains why it cannot be changed:
 *   "Code cannot be changed after creation."
 *
 * ---------------------------------------------------------------------
 * WHY NO `useTransition`
 * ---------------------------------------------------------------------
 *
 *   Codebase rule: `useState<boolean>` for pending flags, not
 *   `useTransition`. Same pattern as `UserActionsPanel`,
 *   `ProviderActionsPanel`, and `PageForm`. The submit button
 *   disables while a request is in flight; the label swaps to
 *   "Saving...".
 *
 * ---------------------------------------------------------------------
 * CLIENT-SIDE VALIDATION IS A UX GUARD, NOT A SECURITY BOUNDARY
 * ---------------------------------------------------------------------
 *
 *   The submit button is disabled until the form is valid:
 *
 *     - name: 1-120 chars after trim
 *     - slug: 2-80 chars, matches /^[a-z0-9]+(?:-[a-z0-9]+)*$/
 *     - currency: one of AED / USD / NPR
 *     - code: matches /^[A-Z]{2}$/ (always true -- the field is
 *       disabled and seeded from the current country)
 *
 *   These MIRROR the API's Zod schemas but do NOT replace them. The
 *   server is the authoritative gate; a caller that bypasses this
 *   form still gets a 422 on a malformed body. The client check is
 *   a courtesy that spares the round-trip.
 *
 * ---------------------------------------------------------------------
 * NO DELETE, NO CASCADE
 * ---------------------------------------------------------------------
 *
 *   There is no delete button. The `isActive` toggle is the terminal
 *   operation (deactivating hides the country and its cities from
 *   public surfaces without touching a City document). See the
 *   shared-types file header `admin-country.ts` "NO DELETE ENDPOINT"
 *   and "COUNTRY vs CITY -- SOFT CASCADE ON isActive".
 *
 * ---------------------------------------------------------------------
 * ERROR HANDLING -- ONE BANNER, NO DIALOG
 * ---------------------------------------------------------------------
 *
 *   Every action failure surfaces in a single inline error banner
 *   above the fields. The banner is cleared at the start of every
 *   submit attempt. All error codes render verbatim:
 *
 *     COUNTRY_CODE_CONFLICT     -- pick a different slug
 *     COUNTRY_SLUG_CONFLICT     -- pick a different slug
 *     COUNTRY_CODE_IMMUTABLE    -- defensive; cannot happen in the UI
 *     COUNTRY_NOT_FOUND         -- the target row was deleted mid-edit
 *     VALIDATION_ERROR          -- a field failed a server-side check
 *
 *   Branching on any of them for a different UI treatment would be
 *   over-engineering. The messages are already specific.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No optimistic update. Success calls `router.refresh()` and lets
 *     the parent Server Component re-read the truth.
 *
 *   - No cache invalidation. That lives in the Server Action
 *     (`admin-countries.action.ts` already calls
 *     `revalidateTag('geo', 'default')` on every success).
 *
 *   - No metadata. That lives on the page.
 */

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import type {
  AdminCountryView,
  CurrencyCode,
} from '@businessplus/shared-types';

import { updateCountry } from '../../lib/actions/admin-countries.action';

import styles from './CountryForm.module.css';

import type { FormEvent } from 'react';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

interface CountryFormProps {
  /**
   * The country being edited. Comes from the parent Server Component
   * (which fetched it via `fetchAdminCountryById`); re-supplied on
   * every re-render, including the one triggered by `router.refresh()`
   * after a successful save.
   */
  readonly country: AdminCountryView;
}

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Canonical currency values, mirroring the wire union. Same
 * `satisfies` guard the controller uses.
 */
const CURRENCY_OPTIONS = [
  'AED',
  'USD',
  'NPR',
] as const satisfies readonly CurrencyCode[];

/**
 * Regex mirrors -- MUST stay in sync with the controller's Zod
 * schemas (`admin-country.controller.ts`) and the model's field
 * validators (`Country.model.ts`). These are the client-side mirrors
 * of the server's authoritative checks.
 */
const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const NAME_MIN = 1;
const NAME_MAX = 120;
const SLUG_MIN = 2;
const SLUG_MAX = 80;

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function CountryForm({ country }: CountryFormProps) {
  const router = useRouter();

  // -- Field state. Seeded from the country prop. The parent page
  //    keys this component on `${id}:${updatedAt}`, so a server-side
  //    change to the country forces a remount with fresh seeds --
  //    see `admin/countries/[id]/page.tsx` "WHY <CountryForm> IS
  //    KEYED". --
  const [name, setName] = useState<string>(country.name);
  const [currency, setCurrency] = useState<CurrencyCode>(
    country.currency,
  );
  const [slug, setSlug] = useState<string>(country.slug);
  const [isActive, setIsActive] = useState<boolean>(country.isActive);

  // -- Pending + error state --
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // ---------------------------------------------------------------------------
  // Handlers
  // ---------------------------------------------------------------------------

  /**
   * Submit the update.
   *
   * The `code` field is always included in the body with its current
   * value. The service treats that as a no-op rename-to-self and
   * skips the immutability check. Omitting it would also work
   * (the service treats `undefined` code as "no change attempted"),
   * but including it keeps the wire body a complete field set --
   * which makes the network tab easier to read during debugging
   * and matches the shape `CountryForm` sent in edit mode before
   * the union collapse.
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

    const result = await updateCountry(country.id, {
      code: country.code,
      name: name.trim(),
      currency,
      slug: slug.trim().toLowerCase(),
      isActive,
    });

    setIsSubmitting(false);

    if (!result.success) {
      setError(result.error);
      return;
    }

    // The action revalidated; the refresh re-reads the row and
    // re-renders the parent Server Component with fresh props. The
    // parent's `key` on this component forces a remount, re-seeding
    // every field from the new server state.
    router.refresh();
  }

  // ---------------------------------------------------------------------------
  // Derived -- validation state
  // ---------------------------------------------------------------------------

  const trimmedName = name.trim();
  const trimmedSlug = slug.trim();

  const isNameValid =
    trimmedName.length >= NAME_MIN && trimmedName.length <= NAME_MAX;
  const isSlugValid =
    trimmedSlug.length >= SLUG_MIN &&
    trimmedSlug.length <= SLUG_MAX &&
    SLUG_REGEX.test(trimmedSlug);

  const isFormValid = isNameValid && isSlugValid;

  const submitLabel = isSubmitting ? 'Saving...' : 'Save changes';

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

      {/* -- Code (read-only) -- */}
      <div className={styles.fieldGroup}>
        <label htmlFor="country-code" className={styles.fieldLabel}>
          ISO code
        </label>
        <input
          id="country-code"
          type="text"
          value={country.code}
          className={`${styles.input} ${styles.inputMono}`}
          disabled
          autoComplete="off"
          aria-describedby="country-code-hint"
        />
        <p id="country-code-hint" className={styles.fieldHint}>
          Code cannot be changed after creation.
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

      {/* -- isActive toggle -- */}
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