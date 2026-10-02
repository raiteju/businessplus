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
 *   `<select>` AND to feed the catalog search. Edit does not: the
 *   parent country is IMMUTABLE and renders as read-only display
 *   sourced from the city's own denormalized `countryName` /
 *   `countryCode` fields.
 *
 * ---------------------------------------------------------------------
 * WHY THE CATALOG SEARCH LIVES INSIDE THE FORM (NOT THE PAGE)
 * ---------------------------------------------------------------------
 *
 *   `CityCatalogSearch` is a child of THIS component. The search is
 *   an INPUT METHOD for the form's fields -- the operator picks a
 *   catalog entry, and the form fields populate. Co-locating the
 *   search with the field state means `onSelect` calls the existing
 *   `setName`, `setSlug`, `setLng`, `setLat`, and `setTimezone`
 *   setters DIRECTLY.
 *
 * ---------------------------------------------------------------------
 * WHY THE CATALOG SEARCH IS CREATE-MODE ONLY
 * ---------------------------------------------------------------------
 *
 *   In EDIT mode, the parent country is IMMUTABLE. Offering a
 *   "search a different country's catalog" affordance would be a
 *   lie: the picked entry could not be applied.
 *
 * ---------------------------------------------------------------------
 * SLUG DISAMBIGUATION FROM admin1Code
 * ---------------------------------------------------------------------
 *
 *   GeoNames ships multiple cities named "Springfield" in the US --
 *   one per state, plus a few more. Slug uniqueness is per-country,
 *   so picking two of them into the same country (US) would produce
 *   a `springfield` collision on the second create.
 *
 *   The fix is FORM-side, at the point where the operator picks a
 *   catalog entry: append the entry's `admin1Code` to the generated
 *   slug when it is alphabetic.
 *
 *     Springfield, IL (admin1Code: 'IL')  ->  springfield-il
 *     Springfield, MO (admin1Code: 'MO')  ->  springfield-mo
 *     Munich, BY (admin1Code: '02')       ->  munich      (numeric skipped)
 *     Kathmandu (admin1Code: '3')         ->  kathmandu   (numeric skipped)
 *
 *   WHY NUMERIC CODES ARE SKIPPED:
 *
 *     GeoNames uses numeric admin1 codes internally for many
 *     non-English-speaking countries (Germany's codes are '01'
 *     through '16', Nepal's are '1' through '5'). Appending those
 *     produces `munich-02`, which disambiguates nothing a user
 *     recognizes and reads worse than `munich`. The heuristic
 *     therefore appends only when `admin1Code` is purely alphabetic
 *     -- which covers US states, Canadian provinces, and the
 *     handful of other countries that use alphabetic region codes.
 *
 *   WHY THIS IS A FORM-LEVEL FIX, NOT A SERVICE-LEVEL FIX:
 *
 *     A service-level auto-suffix -- "on slug collision, silently
 *     write `springfield-2`" -- was considered and rejected. It is
 *     bad UX: the operator types one slug and the server writes a
 *     different one. The uniqueness constraint should reject the
 *     collision; the disambiguation belongs at the point where the
 *     operator is choosing, not after they have submitted.
 *
 *     The service still enforces uniqueness (see
 *     `admin-city.service.ts`), and its conflict message is
 *     actionable. But the common case -- "I picked Springfield
 *     twice" -- is now prevented UP FRONT by this form.
 *
 *   WHY THE RESULT IS STILL OVERRIDABLE:
 *
 *     The generated slug lands in the form's `slug` state and is
 *     fully editable. The operator can accept `springfield-il`, or
 *     change it to `springfield-illinois` or `springfield-central`
 *     or anything else matching the slug rule.
 *
 * ---------------------------------------------------------------------
 * WHY THE VALIDATION ERRORS ARE VISIBLE
 * ---------------------------------------------------------------------
 *
 *   An operator who pastes DMS coordinates from a map tool sees a
 *   per-field error under the coordinate inputs, not just a greyed-
 *   out "Create city" button. Three parts:
 *
 *     1. PER-FIELD BLURRED TRACKING -- errors appear only after a
 *        field has been blurred AND is invalid, so a pristine form
 *        does not show red.
 *     2. INLINE ERROR MESSAGES -- each invalid field gets a
 *        specific message, not a generic "invalid input".
 *     3. FORM SUMMARY -- a single line above the action buttons.
 *
 * ---------------------------------------------------------------------
 * WHY `serviceRadiusKm` IS A TEXT INPUT WITH `inputMode="numeric"`
 * ---------------------------------------------------------------------
 *
 *   `type="number"` renders inconsistent spinner chrome and silently
 *   drops browser-malformed values. A text input with `inputMode`
 *   numeric gets the numeric keyboard on mobile without those
 *   drawbacks.
 *
 * ---------------------------------------------------------------------
 * WHY NO `useTransition`
 * ---------------------------------------------------------------------
 *
 *   Codebase rule: `useState<boolean>` for pending flags, not
 *   `useTransition`.
 *
 * ---------------------------------------------------------------------
 * CLIENT-SIDE VALIDATION IS A UX GUARD, NOT A SECURITY BOUNDARY
 * ---------------------------------------------------------------------
 *
 *   The thresholds mirror the API's Zod schemas but do not replace
 *   them. The server is the authoritative gate.
 *
 * ---------------------------------------------------------------------
 * NO DELETE, NO CASCADE
 * ---------------------------------------------------------------------
 *
 *   There is no delete button. The `isActive` toggle (edit mode
 *   only) is the terminal operation.
 *
 * ---------------------------------------------------------------------
 * WHY STATE IS SEEDED FROM PROPS VIA useState, NOT useEffect
 * ---------------------------------------------------------------------
 *
 *   The parent page's `key={city.id:city.updatedAt}` forces a
 *   remount when server state changes, re-running every initializer
 *   with fresh data. A `useEffect` re-sync would fight React's
 *   reconciliation and produce render-then-update flashes.
 */

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import type {
  AdminCityView,
  AdminCountryView,
  CityCatalogEntry,
} from '@businessplus/shared-types';

import { createCity, updateCity } from '../../lib/actions/admin-cities.action';

import { CityCatalogSearch } from './CityCatalogSearch';

import styles from './CityForm.module.css';

import type { FormEvent } from 'react';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

interface CityFormCreateProps {
  readonly mode: 'create';
  readonly countries: readonly AdminCountryView[];
}

interface CityFormEditProps {
  readonly mode: 'edit';
  readonly city: AdminCityView;
}

type CityFormProps = CityFormCreateProps | CityFormEditProps;

// -----------------------------------------------------------------------------
// Constants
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
// Blurred-field tracking shape
// -----------------------------------------------------------------------------

interface BlurredState {
  name: boolean;
  slug: boolean;
  lng: boolean;
  lat: boolean;
  serviceRadiusKm: boolean;
  timezone: boolean;
}

const INITIAL_BLURRED: BlurredState = {
  name: false,
  slug: false,
  lng: false,
  lat: false,
  serviceRadiusKm: false,
  timezone: false,
};

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function CityForm(props: CityFormProps) {
  const router = useRouter();

  // -- Field state --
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

  // -- Blurred-field tracking --
  const [blurred, setBlurred] = useState<BlurredState>(INITIAL_BLURRED);

  function markBlurred(field: keyof BlurredState): void {
    setBlurred((prev) =>
      prev[field] ? prev : { ...prev, [field]: true },
    );
  }

  // ---------------------------------------------------------------------------
  // Derived -- country context for the catalog search
  // ---------------------------------------------------------------------------

  const selectedCountryCode: string =
    props.mode === 'create'
      ? (props.countries.find((c) => c.id === countryId)?.code ?? '')
      : '';

  // ---------------------------------------------------------------------------
  // Derived -- validation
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

  const anyBlurred =
    blurred.name ||
    blurred.slug ||
    blurred.lng ||
    blurred.lat ||
    blurred.serviceRadiusKm ||
    blurred.timezone;

  const showFormSummary = !isFormValid && anyBlurred && !isSubmitting;

  // ---------------------------------------------------------------------------
  // Handlers
  // ---------------------------------------------------------------------------

  /**
   * Prefill the form from a catalog entry the operator picked.
   *
   * The slug is generated by `slugifyForCity`, which appends the
   * entry's alphabetic `admin1Code` when one is present -- see
   * "SLUG DISAMBIGUATION FROM admin1Code" in the file header.
   *
   * Fields DELIBERATELY NOT filled:
   *   serviceRadiusKm -- the operator chooses it.
   *   isActive        -- create default (true) is correct.
   *   countryId       -- already selected.
   */
  function handleCatalogSelect(entry: CityCatalogEntry): void {
    setName(entry.name);
    setSlug(slugifyForCity(entry.name, entry.admin1Code));
    setLng(String(entry.center[0]));
    setLat(String(entry.center[1]));
    setTimezone(entry.timezone ?? '');
  }

  async function handleSubmit(
    e: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    e.preventDefault();
    if (isSubmitting || !isFormValid) {
      return;
    }

    setError(null);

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

    router.refresh();
  }

  // ---------------------------------------------------------------------------
  // Derived -- submit label + title
  // ---------------------------------------------------------------------------

  const submitLabel = isSubmitting
    ? 'Saving...'
    : props.mode === 'create'
      ? 'Create city'
      : 'Save changes';

  const submitTitle = isFormValid
    ? undefined
    : 'Fix the highlighted fields above to enable this button.';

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

      {/* -- Parent country -- */}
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

      {/* -- Catalog search -- create mode only -- */}
      {props.mode === 'create' ? (
        <CityCatalogSearch
          countryCode={selectedCountryCode}
          onSelect={handleCatalogSelect}
          disabled={isSubmitting}
        />
      ) : null}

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
          onBlur={() => markBlurred('name')}
          maxLength={NAME_MAX}
          placeholder="Dubai"
          className={styles.input}
          disabled={isSubmitting}
          autoComplete="off"
        />
        {blurred.name && !isNameValid ? (
          <p className={styles.fieldError}>
            Name is required and must be {NAME_MAX} characters or
            fewer.
          </p>
        ) : null}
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
          onBlur={() => markBlurred('slug')}
          maxLength={SLUG_MAX}
          placeholder="dubai"
          className={`${styles.input} ${styles.inputMono}`}
          disabled={isSubmitting}
          autoComplete="off"
          spellCheck={false}
        />
        {blurred.slug && !isSlugValid ? (
          <p className={styles.fieldError}>
            Slug must be {SLUG_MIN}-{SLUG_MAX} characters: lowercase
            letters, numbers, and single hyphens.
          </p>
        ) : (
          <p className={styles.fieldHint}>
            URL-safe identifier. Unique within the parent country.
            Lowercase letters, numbers, and single hyphens.
          </p>
        )}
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
              onBlur={() => markBlurred('lng')}
              placeholder="55.2708"
              className={`${styles.input} ${styles.inputMono}`}
              disabled={isSubmitting}
              autoComplete="off"
              spellCheck={false}
            />
            {blurred.lng && !isLngValid ? (
              <p className={styles.fieldError}>
                Decimal degrees between {LNG_MIN} and {LNG_MAX}.
              </p>
            ) : null}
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
              onBlur={() => markBlurred('lat')}
              placeholder="25.2048"
              className={`${styles.input} ${styles.inputMono}`}
              disabled={isSubmitting}
              autoComplete="off"
              spellCheck={false}
            />
            {blurred.lat && !isLatValid ? (
              <p className={styles.fieldError}>
                Decimal degrees between {LAT_MIN} and {LAT_MAX}.
              </p>
            ) : null}
          </div>
        </div>
        <p className={styles.fieldHint}>
          Decimal degrees in GeoJSON order: [longitude, latitude].
          Dubai is 55.2708, 25.2048 -- not the reverse. Do not use
          DMS format (55 deg 16 min).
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
          onBlur={() => markBlurred('serviceRadiusKm')}
          placeholder="60"
          className={`${styles.input} ${styles.inputMono}`}
          disabled={isSubmitting}
          autoComplete="off"
          spellCheck={false}
        />
        {blurred.serviceRadiusKm && !isRadiusValid ? (
          <p className={styles.fieldError}>
            Whole number between {RADIUS_MIN} and {RADIUS_MAX}.
          </p>
        ) : (
          <p className={styles.fieldHint}>
            Radius within which providers are considered local to
            this city. Whole number from {RADIUS_MIN} to {RADIUS_MAX}.
          </p>
        )}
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
          onBlur={() => markBlurred('timezone')}
          maxLength={TIMEZONE_MAX}
          placeholder="Asia/Dubai"
          className={`${styles.input} ${styles.inputMono}`}
          disabled={isSubmitting}
          autoComplete="off"
          spellCheck={false}
        />
        {blurred.timezone && !isTimezoneValid ? (
          <p className={styles.fieldError}>
            Timezone is required.
          </p>
        ) : (
          <p className={styles.fieldHint}>
            IANA timezone identifier, e.g. Asia/Dubai or
            America/New_York.
          </p>
        )}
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

      {/* -- Form summary -- */}
      {showFormSummary ? (
        <div className={styles.formSummary} role="status">
          Fix the highlighted fields above to enable{' '}
          {props.mode === 'create' ? 'Create city' : 'Save changes'}.
        </div>
      ) : null}

      {/* -- Actions -- */}
      <div className={styles.actions}>
        <button
          type="submit"
          className={`${styles.button} ${styles.buttonPrimary}`}
          disabled={isSubmitting || !isFormValid}
          title={submitTitle}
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

// -----------------------------------------------------------------------------
// Local helpers
// -----------------------------------------------------------------------------

/**
 * Turn a display name into a URL-safe slug matching the codebase's
 * slug rule: `/^[a-z0-9]+(?:-[a-z0-9]+)*$/`.
 *
 * Steps:
 *   1. Unicode NFD decomposition + strip combining marks.
 *   2. Lowercase.
 *   3. Replace every run of non-alphanumeric characters with a
 *      single hyphen.
 *   4. Strip leading/trailing hyphens.
 */
function slugify(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Derive a slug from a city name plus an optional region
 * disambiguator. Appends the alphabetic `admin1Code` when present;
 * skips numeric codes.
 *
 * See "SLUG DISAMBIGUATION FROM admin1Code" in the file header for
 * the full heuristic and the reasoning behind the alphabetic-only
 * rule.
 *
 * The result is validated against SLUG_REGEX; if the suffix would
 * somehow produce an invalid slug (defensive -- should not happen
 * with well-formed admin1Codes), the base slug is returned instead.
 */
function slugifyForCity(
  name: string,
  admin1Code: string | null,
): string {
  const base = slugify(name);

  if (admin1Code === null || admin1Code.length === 0) {
    return base;
  }

  // Only append alphabetic codes. Numeric codes (Germany '01'-'16',
  // Nepal '1'-'5') are GeoNames-internal and disambiguate nothing a
  // user recognizes.
  if (!/^[A-Za-z]+$/.test(admin1Code)) {
    return base;
  }

  const candidate = `${base}-${admin1Code.toLowerCase()}`;

  // Defensive: if the result somehow fails the slug rule, fall back
  // to the base. In practice every alphabetic admin1Code produces a
  // valid hyphen-suffixed slug.
  return SLUG_REGEX.test(candidate) ? candidate : base;
}