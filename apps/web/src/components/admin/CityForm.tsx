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
 *   `countryCode` fields -- no second fetch, no dropdown with a
 *   single disabled option.
 *
 *   Same discriminated-union discipline the review-slice forms use.
 *   TypeScript narrows `props` on `props.mode`, so the `<select>`
 *   branch sees `props.countries` and the read-only branch sees
 *   `props.city` -- no `!` assertions, no runtime `mode` checks
 *   scattered through the render.
 *
 * ---------------------------------------------------------------------
 * WHY THE CATALOG SEARCH LIVES INSIDE THE FORM (NOT THE PAGE)
 * ---------------------------------------------------------------------
 *
 *   `CityCatalogSearch` (the debounced typeahead that searches the
 *   GeoNames reference catalog) is a child of THIS component, not
 *   of the page. Reason: the search is fundamentally an INPUT
 *   METHOD for the form's fields -- the operator picks a catalog
 *   entry, and the form fields populate.
 *
 *   Co-locating the search with the field state means `onSelect`
 *   can call the existing `setName`, `setSlug`, `setLng`, `setLat`,
 *   and `setTimezone` setters DIRECTLY. The alternative -- a
 *   `prefill?: CityCatalogEntry` prop on the form, driven from the
 *   page -- would require either a `key` remount (destroying and
 *   recreating the form on every pick) or a `useEffect`-based
 *   re-sync that fights React's "state initializers run once"
 *   semantics.
 *
 * ---------------------------------------------------------------------
 * WHY THE CATALOG SEARCH IS CREATE-MODE ONLY
 * ---------------------------------------------------------------------
 *
 *   In EDIT mode, the parent country is IMMUTABLE -- the service
 *   rejects a differing `countryId` with `CITY_COUNTRY_IMMUTABLE`.
 *   Offering a "search a different country's catalog" affordance
 *   would be a lie: the picked entry could not be applied, because
 *   the entry belongs to a different country's candidate list.
 *
 *   So the search mounts ONLY when `props.mode === 'create'`. See
 *   the mount site for the gate.
 *
 * ---------------------------------------------------------------------
 * WHY countryId IS NOT EDITABLE IN EDIT MODE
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
 *   it. This is the correct shape, not a workaround.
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
 *   DECIMAL DEGREES ONLY. The inputs accept `87.34` and `26.98`
 *   -- not DMS ("87 deg 20 min 0 sec"), not "87,34", not "87d20m".
 *   A pasted DMS string from a mapping tool will render as `NaN`
 *   when parsed and fail validation with a visible error. See
 *   "WHY THE VALIDATION ERRORS ARE VISIBLE" below.
 *
 * ---------------------------------------------------------------------
 * WHY THE VALIDATION ERRORS ARE VISIBLE (added this revision)
 * ---------------------------------------------------------------------
 *
 *   Earlier revisions of this form disabled the submit button when
 *   any field was invalid, but gave NO indication of WHICH field
 *   was wrong or WHY. An operator who pasted DMS coordinates from a
 *   map tool would see a permanently-greyed-out "Create city"
 *   button with no clue what to fix -- the single worst UX failure
 *   mode a disabled-button pattern can produce.
 *
 *   The fix has three parts:
 *
 *     1. PER-FIELD BLURRED TRACKING. A `blurred` state object
 *        records whether the operator has left each field yet. An
 *        error message appears under a field ONLY after it has been
 *        blurred AND is invalid. This prevents the form from
 *        showing red on a pristine create page where the operator
 *        has not typed anything.
 *
 *     2. INLINE ERROR MESSAGES. Each invalid field renders a
 *        `<p className={styles.fieldError}>` below it with a
 *        specific message ("Longitude must be a decimal number
 *        between -180 and 180.") -- not a generic "invalid input".
 *
 *     3. FORM SUMMARY. A single line above the action buttons tells
 *        the operator the form is not yet submittable and points to
 *        the fields above. The submit button also carries a `title`
 *        attribute, so hovering explains why it is disabled.
 *
 *   The summary line only appears when at least one field has been
 *   blurred -- a pristine form does not nag.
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
 *   Server-side failures (a slug conflict, a re-parent attempt, a
 *   network error) surface in a single inline error banner above
 *   the fields. The banner is cleared at the start of every submit
 *   attempt.
 *
 *   The banner is DISTINCT from the per-field validation errors:
 *
 *     - The banner is a SERVER response ("the API rejected this").
 *     - The per-field errors are CLIENT-side checks ("this field
 *       cannot possibly be submitted").
 *
 *   Both can appear together -- they describe different layers of
 *   the same form.
 *
 * ---------------------------------------------------------------------
 * WHY STATE IS SEEDED FROM PROPS VIA useState, NOT useEffect
 * ---------------------------------------------------------------------
 *
 *   The initial field values come from `props.city` in edit mode
 *   (or empty in create mode), seeded via `useState` initializers.
 *   React runs those ONCE on first mount -- not on prop changes.
 *
 *   After a successful edit, `router.refresh()` re-renders the
 *   parent Server Component with a NEW `city` prop. The parent
 *   page's `key={city.id:city.updatedAt}` forces a REMOUNT of this
 *   component, which re-runs every initializer with the fresh data.
 *
 *   Same pattern as `CountryForm`.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No optimistic update. Success calls `router.push()` (create)
 *     or `router.refresh()` (edit).
 *   - No cache invalidation. That lives in the Server Actions.
 *   - No metadata. That lives on the page.
 *   - No slug auto-generation ON EVERY KEYSTROKE. The slugify
 *     helper runs ONCE when a catalog entry is picked -- not as the
 *     operator types. Auto-rewriting a slug mid-edit would fight an
 *     operator who is trying to customize it.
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
  /**
   * The active countries that can be a parent. Fetched by the
   * parent Server Component (`cities/new/page.tsx`) with
   * `isActive: true`. Only active countries appear in the
   * `<select>` AND in the catalog search's scope.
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

  // -- Field state -------------------------------------------------------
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

  // -- Blurred-field tracking (see "WHY THE VALIDATION ERRORS ARE
  //    VISIBLE" in the file header) --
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
  //
  // Computed BEFORE handlers so the handlers can reference them.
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

  // Whether to show the "form is not yet submittable" summary line.
  // Only when at least one field has been blurred, so a pristine
  // form does not nag.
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

  function handleCatalogSelect(entry: CityCatalogEntry): void {
    setName(entry.name);
    setSlug(slugify(entry.name));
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

  const submitTitle =
    isFormValid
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
 * Local to this file. The codebase rule is "extract when a second
 * consumer appears" -- the slugify operation has exactly one
 * consumer today (the catalog-select handler).
 */
function slugify(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}