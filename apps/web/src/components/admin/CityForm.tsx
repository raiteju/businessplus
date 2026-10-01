'use client';

/**
 * @businessplus/web -- CityForm
 *
 * The Client Component behind `/admin/cities/new` (create mode) and
 * `/admin/cities/[id]` (edit mode). Owns the editable fields, their
 * pending state, their validation, and the error banner.
 *
 * ---------------------------------------------------------------------
 * TWO MODES, DISCRIMINATED-UNION PROPS
 * ---------------------------------------------------------------------
 *
 *   The component accepts one of two prop shapes:
 *
 *     { mode: 'create'; countries: readonly AdminCountryView[] }
 *     { mode: 'edit';   city: AdminCityView }
 *
 *   Create needs the ACTIVE-countries list to populate the parent
 *   `<select>`. Edit does not: the parent country is IMMUTABLE and
 *   renders as read-only display sourced from the city's own
 *   denormalized `countryName` / `countryCode` fields -- no second
 *   fetch, no dropdown with a single disabled option.
 *
 *   Same discriminated-union discipline the review-slice forms use.
 *   TypeScript narrows `props` on `props.mode`, so the `<select>`
 *   branch sees `props.countries` and the read-only branch sees
 *   `props.city` -- no `!` assertions, no runtime `mode` checks
 *   scattered through the render.
 *
 * ---------------------------------------------------------------------
 * WHY THE PARENT COUNTRY IS NOT EDITABLE IN EDIT MODE
 * ---------------------------------------------------------------------
 *
 *   `countryId` is IMMUTABLE after creation -- the service rejects
 *   a DIFFERING value with `CITY_COUNTRY_IMMUTABLE`. Re-parenting
 *   a city would orphan every provider profile whose `cityId`
 *   points at it and would silently change every historical price
 *   snapshot that resolved through the old country's currency.
 *
 *   The edit payload therefore OMITS `countryId` entirely. The
 *   service's immutability guard fires only on `input.countryId !==
 *   undefined`, so an update that never sends the field cannot trip
 *   it. This is the correct shape, not a workaround. See
 *   `admin-cities/[id]/page.tsx` "WHY THE PARENT COUNTRY IS NOT A
 *   FORM FIELD".
 *
 * ---------------------------------------------------------------------
 * WHY CENTER IS TWO FIELDS, NOT ONE
 * ---------------------------------------------------------------------
 *
 *   The wire shape of `center` is a `GeoPoint` tuple:
 *   `readonly [number, number]` in `[longitude, latitude]` order.
 *
 *   A single text input ("55.2708, 25.2048") would force the
 *   operator to remember comma-separation, parse failures would be
 *   opaque, and the ordering trap -- [lng, lat], NOT [lat, lng] --
 *   would be invisible in the UI.
 *
 *   Two separate inputs make the fields self-documenting, give each
 *   a dedicated error surface, and let the field hint spell out the
 *   ordering explicitly. The form parses the two strings to numbers
 *   on submit and constructs the tuple.
 *
 *   The tuple order is enforced by the server's Zod schema
 *   (`admin-city.controller.ts` `geoPointSchema`) and by the
 *   model's coordinate-range validator. Client-side validation
 *   below mirrors both -- a UX guard, not a security boundary.
 *
 * ---------------------------------------------------------------------
 * WHY `serviceRadiusKm` IS A TEXT INPUT WITH `inputMode="numeric"`
 * ---------------------------------------------------------------------
 *
 *   `type="number"` renders browser spinner chrome that is
 *   inconsistent across platforms and, more importantly, silently
 *   drops values the browser considers malformed (e.g. "60km")
 *   rather than surfacing them. A text input with `inputMode`
 *   numeric gets the numeric keyboard on mobile without the
 *   spinner inconsistency, and an invalid value produces a visible
 *   error instead of a silent empty field.
 *
 *   Same reasoning for the two coordinate inputs, which use
 *   `inputMode="decimal"` to allow the sign and decimal point.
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
 *     - countryId (create): non-empty selection
 *     - name:          1-120 chars after trim
 *     - slug:          2-80 chars, matches /^[a-z0-9]+(?:-[a-z0-9]+)*$/
 *     - longitude:     finite, in [-180, 180]
 *     - latitude:      finite, in [-90, 90]
 *     - serviceRadiusKm: integer, in [1, 500]
 *     - timezone:      1-64 chars after trim
 *
 *   These MIRROR the API's Zod schemas but do NOT replace them. The
 *   server is the authoritative gate; a caller that bypasses this
 *   form still gets a 422 on a malformed body.
 *
 * ---------------------------------------------------------------------
 * NO DELETE, NO CASCADE
 * ---------------------------------------------------------------------
 *
 *   There is no delete button. The `isActive` toggle (edit mode
 *   only) is the terminal operation. Deactivating hides the city
 *   from the public geo picker without modifying its parent country
 *   or any other city document.
 *
 *   The `isActive` checkbox is NOT rendered in create mode: new
 *   cities are created active (matching the model's default). To
 *   stage a city as hidden, create it, then toggle `isActive` off
 *   on the edit page.
 *
 * ---------------------------------------------------------------------
 * ERROR HANDLING -- ONE BANNER, NO DIALOG
 * ---------------------------------------------------------------------
 *
 *   Every action failure surfaces in a single inline error banner
 *   above the fields. The banner is cleared at the start of every
 *   submit attempt.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No optimistic update. Success calls `router.push()` (create)
 *     or `router.refresh()` (edit).
 *   - No cache invalidation. That lives in the Server Actions
 *     (`admin-cities.action.ts` calls `revalidateTag('geo')` and
 *     `revalidatePath`).
 *   - No metadata. That lives on the page.
 *   - No slug auto-generation from name. Operators choose slugs
 *     deliberately; auto-generating one on every keystroke fights
 *     the operator who is about to change it. If a "Suggest slug"
 *     affordance is ever wanted, it is a button next to the field,
 *     not a silent on-change rewrite.
 */

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import type {
  AdminCityView,
  AdminCountryView,
} from '@businessplus/shared-types';

import { createCity, updateCity } from '../../lib/actions/admin-cities.action';

import styles from './CityForm.module.css';

import type { FormEvent } from 'react';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

interface CityFormCreateProps {
  readonly mode: 'create';
  /**
   * The active countries that can be a parent. Fetched by the
   * parent Server Component (`cities/new/page.tsx`) with
   * `isActive: true`. Only active countries appear in the
   * `<select>`.
   */
  readonly countries: readonly AdminCountryView[];
}

interface CityFormEditProps {
  readonly mode: 'edit';
  /**
   * The city being edited. Comes from the parent Server Component
   * (which fetched it via `fetchAdminCityById`); re-supplied on
   * every re-render, including the one triggered by
   * `router.refresh()` after a successful save.
   */
  readonly city: AdminCityView;
}

type CityFormProps = CityFormCreateProps | CityFormEditProps;

// -----------------------------------------------------------------------------
// Constants -- mirrored from the controller's Zod schemas and the
// model's field validators. MUST stay in sync with both.
// -----------------------------------------------------------------------------

const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const NAME_MIN = 1;
const NAME_MAX = 120;
const SLUG_MIN = 2;
const SLUG_MAX = 80;
const TIMEZONE_MIN = 1;
const TIMEZONE_MAX = 64;
const RADIUS_MIN = 1;
const RADIUS_MAX = 500;
const LNG_MIN = -180;
const LNG_MAX = 180;
const LAT_MIN = -90;
const LAT_MAX = 90;

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function CityForm(props: CityFormProps) {
  const router = useRouter();

  // -- Field state. Seeded from the props. The parent page keys this
  //    component on `${id}:${updatedAt}` in edit mode, so a
  //    server-side change forces a remount with fresh seeds. --
  //
  //    NOTE: no `countryId` state in edit mode -- the field is
  //    display-only and never written. Keeping it out of the form
  //    state is the cleanest way to guarantee it never reaches the
  //    payload. Same reasoning as `currency` on CountryForm.
  //
  //    Numeric fields are held as STRINGS (not numbers) so the
  //    operator can type partial values ("-", "25.", "") without
  //    React coercing them to NaN mid-keystroke. Parsing happens at
  //    submit time and again for validation.
  const [countryId, setCountryId] = useState<string>(
    props.mode === 'create' ? '' : props.city.countryId,
  );
  const [name, setName] = useState<string>(
    props.mode === 'create' ? '' : props.city.name,
  );
  const [slug, setSlug] = useState<string>(
    props.mode === 'create' ? '' : props.city.slug,
  );
  const [lng, setLng] = useState<string>(
    props.mode === 'create' ? '' : String(props.city.center[0]),
  );
  const [lat, setLat] = useState<string>(
    props.mode === 'create' ? '' : String(props.city.center[1]),
  );
  const [serviceRadiusKm, setServiceRadiusKm] = useState<string>(
    props.mode === 'create' ? '' : String(props.city.serviceRadiusKm),
  );
  const [timezone, setTimezone] = useState<string>(
    props.mode === 'create' ? '' : props.city.timezone,
  );
  const [isActive, setIsActive] = useState<boolean>(
    props.mode === 'create' ? true : props.city.isActive,
  );

  // -- Pending + error state --
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // ---------------------------------------------------------------------------
  // Handlers
  // ---------------------------------------------------------------------------

  /**
   * Submit the create or update.
   *
   * `countryId` is DELIBERATELY OMITTED from the edit payload. The
   * service's `updateCity` treats `undefined` as "no change
   * attempted" and skips the immutability check. See "WHY THE
   * PARENT COUNTRY IS NOT EDITABLE IN EDIT MODE" in the file
   * header.
   *
   * `isActive` is DELIBERATELY OMITTED from the create payload.
   * New cities are created active (matching the model's default).
   */
  async function handleSubmit(
    e: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    e.preventDefault();
    if (isSubmitting) {
      return;
    }

    setError(null);

    // Parse the numeric fields up front so both branches use the
    // same values. Validation has already disabled the submit
    // button on an invalid form, but re-parsing here keeps the
    // payload construction self-contained -- if the validation
    // thresholds ever drift, this is the one place that would
    // disagree with them.
    const parsedLng = Number(lng);
    const parsedLat = Number(lat);
    const parsedRadius = Number(serviceRadiusKm);

    setIsSubmitting(true);

    if (props.mode === 'create') {
      const result = await createCity({
        countryId,
        name: name.trim(),
        slug: slug.trim().toLowerCase(),
        center: [parsedLng, parsedLat],
        serviceRadiusKm: parsedRadius,
        timezone: timezone.trim(),
      });

      setIsSubmitting(false);

      if (!result.success) {
        setError(result.error);
        return;
      }

      // Navigate to the newly-created resource. The action already
      // revalidated the geo cache and the root layout, so the
      // detail page's fetch sees fresh data on first paint.
      router.push(`/admin/cities/${result.city.id}`);
      return;
    }

    const result = await updateCity(props.city.id, {
      name: name.trim(),
      slug: slug.trim().toLowerCase(),
      center: [parsedLng, parsedLat],
      serviceRadiusKm: parsedRadius,
      timezone: timezone.trim(),
      isActive,
      // countryId intentionally omitted -- immutable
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
  const trimmedTimezone = timezone.trim();

  const isNameValid =
    trimmedName.length >= NAME_MIN && trimmedName.length <= NAME_MAX;

  const isSlugValid =
    trimmedSlug.length >= SLUG_MIN &&
    trimmedSlug.length <= SLUG_MAX &&
    SLUG_REGEX.test(trimmedSlug);

  const isTimezoneValid =
    trimmedTimezone.length >= TIMEZONE_MIN &&
    trimmedTimezone.length <= TIMEZONE_MAX;

  const parsedLngNum = Number(lng);
  const parsedLatNum = Number(lat);
  const parsedRadiusNum = Number(serviceRadiusKm);

  const isLngValid =
    lng.trim().length > 0 &&
    Number.isFinite(parsedLngNum) &&
    parsedLngNum >= LNG_MIN &&
    parsedLngNum <= LNG_MAX;

  const isLatValid =
    lat.trim().length > 0 &&
    Number.isFinite(parsedLatNum) &&
    parsedLatNum >= LAT_MIN &&
    parsedLatNum <= LAT_MAX;

  const isRadiusValid =
    serviceRadiusKm.trim().length > 0 &&
    Number.isFinite(parsedRadiusNum) &&
    Number.isInteger(parsedRadiusNum) &&
    parsedRadiusNum >= RADIUS_MIN &&
    parsedRadiusNum <= RADIUS_MAX;

  // In edit mode the country is immutable and not a form input --
  // it is always "valid". In create mode a selection is required.
  const isCountryValid =
    props.mode === 'edit' || countryId.length > 0;

  const isFormValid =
    isCountryValid &&
    isNameValid &&
    isSlugValid &&
    isLngValid &&
    isLatValid &&
    isRadiusValid &&
    isTimezoneValid;

  const submitLabel = isSubmitting
    ? 'Saving...'
    : props.mode === 'create'
      ? 'Create city'
      : 'Save changes';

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

      {/* -- Parent country -- create: <select>; edit: read-only -- */}
      {props.mode === 'create' ? (
        <div className={styles.fieldGroup}>
          <label htmlFor="city-country" className={styles.fieldLabel}>
            Country
          </label>
          <select
            id="city-country"
            value={countryId}
            onChange={(e) => setCountryId(e.target.value)}
            className={styles.input}
            disabled={isSubmitting}
          >
            <option value="">Select a country...</option>
            {props.countries.map((country) => (
              <option key={country.id} value={country.id}>
                {country.name} ({country.code})
              </option>
            ))}
          </select>
          <p className={styles.fieldHint}>
            Only active countries appear here. Activate a country
            before creating cities under it.
          </p>
        </div>
      ) : (
        <div className={styles.fieldGroup}>
          <label htmlFor="city-country" className={styles.fieldLabel}>
            Country
          </label>
          <input
            id="city-country"
            type="text"
            value={`${props.city.countryName} (${props.city.countryCode})`}
            className={styles.input}
            disabled
            autoComplete="off"
            aria-describedby="city-country-hint"
          />
          <p id="city-country-hint" className={styles.fieldHint}>
            A city&apos;s parent country cannot be changed after
            creation.
          </p>
        </div>
      )}

      {/* -- Name -- */}
      <div className={styles.fieldGroup}>
        <label htmlFor="city-name" className={styles.fieldLabel}>
          Name
        </label>
        <input
          id="city-name"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={NAME_MAX}
          placeholder="Dubai"
          className={styles.input}
          disabled={isSubmitting}
          autoComplete="off"
        />
      </div>

      {/* -- Slug -- */}
      <div className={styles.fieldGroup}>
        <label htmlFor="city-slug" className={styles.fieldLabel}>
          Slug
        </label>
        <input
          id="city-slug"
          type="text"
          value={slug}
          onChange={(e) => setSlug(e.target.value.toLowerCase())}
          maxLength={SLUG_MAX}
          placeholder="dubai"
          className={`${styles.input} ${styles.inputMono}`}
          disabled={isSubmitting}
          autoComplete="off"
          spellCheck={false}
        />
        <p className={styles.fieldHint}>
          URL-safe identifier. Unique within the parent country.
          Lowercase letters, numbers, and single hyphens.
        </p>
      </div>

      {/* -- Center -- two inputs, side by side -- */}
      <div className={styles.fieldGroup}>
        <span className={styles.fieldLabel}>Center coordinates</span>
        <div className={styles.fieldRow}>
          <div className={styles.fieldSubgroup}>
            <label
              htmlFor="city-lng"
              className={styles.fieldSubLabel}
            >
              Longitude
            </label>
            <input
              id="city-lng"
              type="text"
              inputMode="decimal"
              value={lng}
              onChange={(e) => setLng(e.target.value)}
              placeholder="55.2708"
              className={`${styles.input} ${styles.inputMono}`}
              disabled={isSubmitting}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          <div className={styles.fieldSubgroup}>
            <label
              htmlFor="city-lat"
              className={styles.fieldSubLabel}
            >
              Latitude
            </label>
            <input
              id="city-lat"
              type="text"
              inputMode="decimal"
              value={lat}
              onChange={(e) => setLat(e.target.value)}
              placeholder="25.2048"
              className={`${styles.input} ${styles.inputMono}`}
              disabled={isSubmitting}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
        </div>
        <p className={styles.fieldHint}>
          GeoJSON Point order: [longitude, latitude]. Dubai is
          55.2708, 25.2048 -- not the reverse.
        </p>
      </div>

      {/* -- Service radius -- */}
      <div className={styles.fieldGroup}>
        <label htmlFor="city-radius" className={styles.fieldLabel}>
          Service radius (km)
        </label>
        <input
          id="city-radius"
          type="text"
          inputMode="numeric"
          value={serviceRadiusKm}
          onChange={(e) => setServiceRadiusKm(e.target.value)}
          placeholder="60"
          className={`${styles.input} ${styles.inputMono}`}
          disabled={isSubmitting}
          autoComplete="off"
          spellCheck={false}
        />
        <p className={styles.fieldHint}>
          Radius within which providers are considered local to this
          city. Whole number from 1 to 500.
        </p>
      </div>

      {/* -- Timezone -- */}
      <div className={styles.fieldGroup}>
        <label htmlFor="city-timezone" className={styles.fieldLabel}>
          Timezone
        </label>
        <input
          id="city-timezone"
          type="text"
          value={timezone}
          onChange={(e) => setTimezone(e.target.value)}
          maxLength={TIMEZONE_MAX}
          placeholder="Asia/Dubai"
          className={`${styles.input} ${styles.inputMono}`}
          disabled={isSubmitting}
          autoComplete="off"
          spellCheck={false}
        />
        <p className={styles.fieldHint}>
          IANA timezone identifier, e.g. Asia/Dubai or
          America/New_York.
        </p>
      </div>

      {/* -- isActive toggle -- edit mode only -- */}
      {props.mode === 'edit' ? (
        <div className={styles.fieldGroup}>
          <label
            className={styles.checkboxLabel}
            htmlFor="city-active"
          >
            <input
              id="city-active"
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              disabled={isSubmitting}
              className={styles.checkbox}
            />
            <span className={styles.checkboxText}>Active</span>
          </label>
          <p className={styles.fieldHint}>
            Inactive cities are hidden from the public geo selector.
            The parent country is not affected.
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
          onClick={() => router.push('/admin/cities')}
          disabled={isSubmitting}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}