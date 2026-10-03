'use client';

/**
 * @businessplus/web -- CountryForm
 *
 * The Client Component behind the country edit page
 * (`/admin/countries/[id]`). Owns the editable fields, their pending
 * state, their validation, and the error banner.
 *
 * ---------------------------------------------------------------------
 * EDIT-ONLY -- CREATE MODE WAS REMOVED
 * ---------------------------------------------------------------------
 *
 *   An earlier version of this component supported two modes:
 *   `'create'` (manual entry) and `'edit'` (modify an existing
 *   country). Create mode was removed when the enable-picker shipped
 *   at `/admin/countries/new` -- turning a country on uses the
 *   canonical ISO reference list, not manual typing.
 *
 *   What changed:
 *
 *     - Props: `{ mode: 'create' } | { mode: 'edit'; country }`
 *       collapsed to `{ country: AdminCountryView }`.
 *
 *     - `handleSubmit` has one path: call `updateCountry(id, input)`
 *       and refresh.
 *
 *     - The submit-button label is unconditionally "Save changes".
 *
 * ---------------------------------------------------------------------
 * WHY `code` AND `currency` ARE BOTH READ-ONLY
 * ---------------------------------------------------------------------
 *
 *   Two fields on this form are immutable because they are DEFINED by
 *   the ISO reference data, not chosen by an operator.
 *
 *   -- CODE (ISO 3166-1 alpha-2) --
 *
 *   The code is the lookup key for `?countryCode=AE` and every
 *   cached or bookmarked reference to this country. The service
 *   accepts a `code` on update only when it equals the current
 *   value; a DIFFERING code produces `COUNTRY_CODE_IMMUTABLE`.
 *
 *   -- CURRENCY (ISO 4217) --
 *
 *   A country's currency is a FACT, not a policy decision. Aland
 *   Islands uses EUR. Japan uses JPY. Nepal uses NPR. There is no
 *   business scenario in which an operator should override that.
 *
 *   Every mature platform treats currency as immutable per country:
 *
 *     - Stripe: fixed per country, not editable in the dashboard
 *     - Shopify Markets: selected from a fixed list per country
 *     - Amazon: currency is determined by the regional site domain
 *     - PayPal: country determines currency at account creation
 *
 *   The reason is not aesthetic. Changing a country's currency
 *   retroactively would break:
 *
 *     - Every existing order, which carries its own currency
 *       snapshot for pricing integrity
 *     - Every quotation, subscription, and credit ledger entry
 *       stamped with the old code
 *     - Every tax report tied to a currency-specific jurisdiction
 *
 *   A currency change is not a form edit. It is a migration -- and
 *   it would require its own feature (audit trail, order re-pricing
 *   strategy, processor-side coordination, tax re-filing). Not a
 *   PATCH from an admin console.
 *
 *   The form renders `currency` as a disabled `<input>`. The value
 *   is displayed but NEVER submitted. The `updateCountry` payload
 *   below omits `currency` entirely -- the API treats it as
 *   "no change attempted", which is the correct semantic.
 *
 *   Why disabled input and not plain text: consistency with the
 *   code field, which uses the same treatment. A disabled input
 *   reads as "this is a field you cannot edit" rather than "this is
 *   a piece of read-only metadata". Both are correct; the former
 *   matches the rest of the admin console's vocabulary.
 *
 * ---------------------------------------------------------------------
 * THE SKYLINE FIELD IS FULLY EDITABLE
 * ---------------------------------------------------------------------
 *
 *   `skylinePublicId` is the ONE field on this form that is
 *   editable AND optional AND nullable. Its presence, absence, and
 *   exact value are all under the operator's control.
 *
 *   State shape on this form: `string | null`. Never `undefined`.
 *   The wire contract (`UpdateCountryInput.skylinePublicId`:
 *   `string | null | undefined`) reserves `undefined` for "leave
 *   untouched", but this form ALWAYS sends the current state --
 *   matching the discipline of `name`, `slug`, and `isActive`,
 *   which are also always sent on submit. A form that always
 *   sends a complete payload is easier to reason about than one
 *   that computes a sparse PATCH from a diff.
 *
 *   CONSEQUENCE: submitting the form without touching the skyline
 *   writes the same value back to the country. The service's
 *   `$set.skylinePublicId = <same>` is a no-op write that bumps
 *   `updatedAt` -- identical to what happens when the operator
 *   clicks Save without editing `name`. Acceptable; the short-
 *   circuit optimization in the service only fires when the ENTIRE
 *   `$set` is empty, which never happens on this form today.
 *
 *   NULL MEANS "NO SKYLINE": clicking the × on the preview calls
 *   `setSkylinePublicId(null)`. On submit, `skylinePublicId: null`
 *   reaches the API, the service writes `null`, and the public
 *   `HeroSkyline` component renders nothing on the hero band.
 *
 *   THREE-STATE DISTINCTION AT THE FORM LEVEL: there is NO
 *   "untouched" state on this form. The operator either has a
 *   skyline (state = string) or does not (state = null). The
 *   `undefined` case exists on the WIRE for direct API consumers
 *   (scripts, integrations) that want to PATCH only one field; a
 *   form that owns the whole record always knows the current
 *   value, so it always sends one.
 *
 * ---------------------------------------------------------------------
 * WHY NO `useTransition`
 * ---------------------------------------------------------------------
 *
 *   Codebase rule: `useState<boolean>` for pending flags, not
 *   `useTransition`. The submit button disables while a request is
 *   in flight; the label swaps to "Saving...".
 *
 * ---------------------------------------------------------------------
 * CLIENT-SIDE VALIDATION IS A UX GUARD, NOT A SECURITY BOUNDARY
 * ---------------------------------------------------------------------
 *
 *   The submit button is disabled until the form is valid:
 *
 *     - name: 1-120 chars after trim
 *     - slug: 2-80 chars, matches /^[a-z0-9]+(?:-[a-z0-9]+)*$/
 *
 *   These MIRROR the API's Zod schemas but do NOT replace them. The
 *   server is the authoritative gate; a caller that bypasses this
 *   form still gets a 422 on a malformed body.
 *
 *   The skyline is NOT validated client-side. The API's Zod schema
 *   enforces the 300-char cap and rejects the empty string; the
 *   picker never produces either (uploads get a Cloudinary-generated
 *   public ID; picking from the library copies an existing valid
 *   one; removing sets `null`). Duplicating the check here would be
 *   rule drift for zero gain.
 *
 * ---------------------------------------------------------------------
 * NO DELETE, NO CASCADE
 * ---------------------------------------------------------------------
 *
 *   There is no delete button. The `isActive` toggle is the terminal
 *   operation (deactivating hides the country and its cities from
 *   public surfaces without touching a City document).
 *
 * ---------------------------------------------------------------------
 * ERROR HANDLING -- ONE BANNER, NO DIALOG
 * ---------------------------------------------------------------------
 *
 *   Every action failure surfaces in a single inline error banner
 *   above the fields. The banner is cleared at the start of every
 *   submit attempt.
 *
 *   The skyline picker has its OWN internal error state (upload
 *   failures, library fetch failures), rendered INSIDE the picker
 *   component. Those are local to the picker's sub-flow and do not
 *   propagate to this form's banner -- an upload that failed is not
 *   a form-level problem, and clearing it when the operator retries
 *   the upload is the picker's job.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No optimistic update. Success calls `router.refresh()`.
 *   - No cache invalidation. That lives in the Server Action
 *     (`admin-countries.action.ts` calls `revalidateTag('geo')`).
 *   - No metadata. That lives on the page.
 *   - No Cloudinary calls. The skyline picker owns the upload
 *     flow; this form only holds the resulting public ID string.
 */

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import type { AdminCountryView } from '@businessplus/shared-types';

import { updateCountry } from '../../lib/actions/admin-countries.action';

import { SkylinePicker } from './SkylinePicker';

import styles from './CountryForm.module.css';

import type { FormEvent } from 'react';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

interface CountryFormProps {
  /**
   * The country being edited. Comes from the parent Server Component
   * (which fetched it via `fetchAdminCountryById`); re-supplied on
   * every re-render, including the one triggered by
   * `router.refresh()` after a successful save.
   */
  readonly country: AdminCountryView;
}

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Regex mirrors -- MUST stay in sync with the controller's Zod
 * schemas (`admin-country.controller.ts`) and the model's field
 * validators (`Country.model.ts`).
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
  //    change to the country forces a remount with fresh seeds. --
  //
  //    NOTE: no `currency` state. The currency is display-only and
  //    never written; keeping it out of the form state is the
  //    cleanest way to guarantee it never reaches the payload.
  const [name, setName] = useState<string>(country.name);
  const [slug, setSlug] = useState<string>(country.slug);
  const [isActive, setIsActive] = useState<boolean>(country.isActive);

  // -- Skyline state. `string | null`, seeded from the country's
  //    current value. See the file header "THE SKYLINE FIELD IS
  //    FULLY EDITABLE" for why this is never `undefined` at the
  //    form level. --
  const [skylinePublicId, setSkylinePublicId] = useState<string | null>(
    country.skylinePublicId,
  );

  // -- Pending + error state --
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // ---------------------------------------------------------------------------
  // Handlers
  // ---------------------------------------------------------------------------

  /**
   * Submit the update.
   *
   * `code` is included in the body with its current value. The
   * service treats that as a no-op rename-to-self and skips the
   * immutability check. Omitting it would also work (the service
   * treats `undefined` code as "no change attempted"), but including
   * it keeps the wire body a complete field set for debugging.
   *
   * `currency` is DELIBERATELY OMITTED. The service's
   * `updateCountry` treats `undefined` as "no change attempted" and
   * leaves the stored value untouched. See "WHY `code` AND `currency`
   * ARE BOTH READ-ONLY" in the file header.
   *
   * `skylinePublicId` is ALWAYS sent -- `string` when the operator
   * has a skyline, `null` when they explicitly cleared it, and the
   * current value when they did not touch the picker. See "THE
   * SKYLINE FIELD IS FULLY EDITABLE" in the file header for why the
   * form never uses the `undefined` "leave untouched" branch.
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
      slug: slug.trim().toLowerCase(),
      skylinePublicId,
      isActive,
      // currency intentionally omitted -- read-only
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

  // The skyline is intentionally NOT a validation input -- see
  // "CLIENT-SIDE VALIDATION IS A UX GUARD" in the file header. A
  // country with or without a skyline is equally valid.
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

      {/* -- Currency (read-only) -- */}
      <div className={styles.fieldGroup}>
        <label
          htmlFor="country-currency"
          className={styles.fieldLabel}
        >
          Default currency
        </label>
        <input
          id="country-currency"
          type="text"
          value={country.currency}
          className={`${styles.input} ${styles.inputMono}`}
          disabled
          autoComplete="off"
          aria-describedby="country-currency-hint"
        />
        <p id="country-currency-hint" className={styles.fieldHint}>
          Set by the ISO reference for this country and cannot be
          changed. Applies to every city in this country.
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

      {/* -- Skyline -- */}
      <div className={styles.fieldGroup}>
        <span className={styles.fieldLabel}>Skyline</span>
        <SkylinePicker
          skylinePublicId={skylinePublicId}
          onChange={setSkylinePublicId}
          disabled={isSubmitting}
        />
      </div>

      {/* -- isActive toggle -- */}
      <div className={styles.fieldGroup}>
        <label
          className={styles.checkboxLabel}
          htmlFor="country-active"
        >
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