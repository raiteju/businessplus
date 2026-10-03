'use client';

/**
 * @businessplus/web -- BannerForm
 *
 * The Client Component behind both the create banner page
 * (`/admin/banners/new`) and the edit banner page
 * (`/admin/banners/[id]`). One component, two modes, discriminated
 * by the `mode` prop.
 *
 * ---------------------------------------------------------------------
 * THE TWO MODES -- ONE COMPONENT, NOT TWO
 * ---------------------------------------------------------------------
 *
 *   The create and edit flows differ in exactly four ways:
 *
 *     1. The submit action called (`createBanner` vs `updateBanner`).
 *     2. The initial field values (empty vs seeded from `banner`).
 *     3. The presence of the `isActive` kill switch (edit only --
 *        new banners are created active; see `admin-banner.ts` "WHY
 *        CreateBannerInput OMITS isActive").
 *     4. The post-success navigation (`router.push` to the new
 *        detail page vs `router.refresh` to re-render in place).
 *
 *   Every other piece -- the field set, the city picker, the media
 *   picker, the validation rules, the error banner, the pending
 *   state -- is IDENTICAL between the two.
 *
 *   Forking into two files would duplicate ~400 lines for four
 *   small variations. Discriminating on `mode` and branching inside
 *   the shared body is the honest shape.
 *
 *   Same pattern as the moderation review form (which handles both
 *   "review a pending log" and "view an already-reviewed log" with
 *   one component) and the platform-config singleton form.
 *
 * ---------------------------------------------------------------------
 * WHY THE CITY PICKER IS A NATIVE <select>
 * ---------------------------------------------------------------------
 *
 *   The city list is bounded (10 today, ~50 at maturity), grouped
 *   by country, and the selection is single-value. A native
 *   `<select>` with `<optgroup>` renders that shape with zero
 *   JavaScript, keeps full keyboard accessibility for free, and
 *   matches the browser's platform-native dropdown on every OS.
 *
 *   A custom dropdown (portal + positioning + ARIA) would add ~200
 *   lines of code for a control the browser already provides. The
 *   design system's `<Select>` component was considered and
 *   rejected for the same reason -- it wraps `<select>` anyway, and
 *   this form does not need the extra wrapper.
 *
 *   THE GLOBAL OPTION: the first `<option>` in the select is
 *   "Global (any city)", which maps to `cityId: null` on the wire.
 *   A global banner renders in every city that does not have a
 *   city-specific banner for the same slot. See `Banner.model.ts`
 *   "WHY cityId DEFAULTS TO null (GLOBAL)".
 *
 * ---------------------------------------------------------------------
 * WHY THE DATES USE datetime-local
 * ---------------------------------------------------------------------
 *
 *   `datetime-local` is the correct input type for a scheduled
 *   window: it lets the operator pick a date and a time in their
 *   LOCAL timezone, with no timezone UI to explain. The browser
 *   produces a `YYYY-MM-DDTHH:mm` string (no timezone suffix), and
 *   we convert it to a UTC ISO 8601 string before sending to the
 *   API.
 *
 *   THE CONVERSION DIRECTION IS NOT OBVIOUS:
 *
 *     - On INPUT (form -> API): the operator typed a local time.
 *       `new Date(localString)` interprets the string in the
 *       browser's timezone. `.toISOString()` converts to UTC. The
 *       API stores UTC.
 *
 *     - On OUTPUT (API -> form): the banner's `startsAt` is a UTC
 *       ISO string. Formatting it for display requires taking the
 *       UTC instant and rendering it in the browser's LOCAL
 *       timezone -- which is what `formatForDateTimeLocal` below
 *       does.
 *
 *   This is the one place in the form where the browser's timezone
 *   matters. Operators in Dubai scheduling a "morning" campaign see
 *   Dubai time; operators in Toronto see Toronto time. The two
 *   produce the SAME UTC instant, which is what the API stores.
 *
 *   A future slice could add an explicit timezone picker (for a
 *   marketing team spread across timezones scheduling for a market
 *   that is not their own). NOT in this slice -- the common case is
 *   "the operator in the target market schedules their own
 *   campaign", which local-time input handles correctly.
 *
 * ---------------------------------------------------------------------
 * THE MEDIA PICKER IS AN INLINE SUB-COMPONENT
 * ---------------------------------------------------------------------
 *
 *   The image picker (upload + library + preview + remove) mirrors
 *   `SkylinePicker.tsx` almost exactly: single-image, three-phase
 *   upload, lazy library fetch, preview with a remove button.
 *
 *   It is NOT a shared component with SkylinePicker because the
 *   copy differs. SkylinePicker's helper text talks about the
 *   country skyline and the marketing hero band; BannerForm's must
 *   talk about slots and campaign windows. Extracting the shared
 *   behaviour behind a copy-passing interface would produce a
 *   component whose header cannot describe what it renders -- every
 *   paragraph would have to say "the [caller-supplied noun]".
 *
 *   Same discipline as the `MediaThumb` in `ServiceMediaManager`
 *   and the `SkylinePreview` in `SkylinePicker`: similar components,
 *   different copy, do not unify.
 *
 * ---------------------------------------------------------------------
 * WHY EVERY FIELD IS ALWAYS SENT ON SUBMIT
 * ---------------------------------------------------------------------
 *
 *   This form does NOT compute a sparse PATCH from a diff of the
 *   draft vs the seed. It sends the complete field set every time.
 *
 *   Rationale: the three-state contract on `cityId`, `linkUrl`, and
 *   `campaignTag` reserves `undefined` for "leave untouched". A
 *   form that OWNS the current value of every field cannot produce
 *   `undefined` for any of them -- it either has a value or it has
 *   `null` (the clear signal). Sending `null` when the operator
 *   cleared a field is the CORRECT behavior; computing "did they
 *   change this?" client-side would require shadowing the seed
 *   state, which is a bug waiting to happen.
 *
 *   CONSEQUENCE: an edit-mode submit writes the same value back for
 *   every field the operator did not touch. The service's no-op
 *   short-circuit only fires when the ENTIRE `$set` is empty, which
 *   never happens on this form. So every save bumps `updatedAt` --
 *   same as clicking Save on the country form without changing
 *   anything.
 *
 * ---------------------------------------------------------------------
 * CLIENT-SIDE VALIDATION IS A UX GUARD, NOT A SECURITY BOUNDARY
 * ---------------------------------------------------------------------
 *
 *   The submit button is disabled until every required field is
 *   present:
 *
 *     - slot                (always set; the select has no empty option)
 *     - imagePublicId       (from the picker; null until one is set)
 *     - altText             (non-empty after trim)
 *     - startsAt / endsAt   (both present; the API validates the
 *                            semantic `startsAt < endsAt` and returns
 *                            BANNER_INVALID_WINDOW on violation)
 *
 *   These mirror the API's Zod schema but do NOT replace it. The
 *   server is the authoritative gate; a caller that bypasses this
 *   form still gets a 422 on a malformed body.
 *
 *   THE WINDOW ORDER IS NOT VALIDATED CLIENT-SIDE. The API's
 *   combined-effective check (which sees the existing row when only
 *   one side is being changed) is the only correct place to
 *   validate `startsAt < endsAt` -- the form cannot know whether the
 *   operator's intent is valid without knowing the other side's
 *   current value when only one is edited. The server throws
 *   `BANNER_INVALID_WINDOW`, the form shows the error banner, and
 *   the operator fixes it. Duplicating the check here would reject
 *   valid edits (moving only `startsAt` backward within an
 *   already-valid window).
 *
 * ---------------------------------------------------------------------
 * NO DELETE, NO TOGGLE ON THIS FORM
 * ---------------------------------------------------------------------
 *
 *   The `isActive` kill switch IS part of the edit form (as a
 *   checkbox), but there is no dedicated "Deactivate" button. The
 *   operator unchecks the checkbox and saves. Same posture as the
 *   country form's `isActive` toggle.
 *
 *   There is no Delete button. Deletion lives on the DETAIL page
 *   (`/admin/banners/[id]`) behind a confirm step. See the
 *   detail page's "WHY DELETE IS ITS OWN ACTION" for the rationale.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No optimistic update. Success calls `router.push` (create) or
 *     `router.refresh` (edit).
 *   - No cache invalidation. That lives in the Server Action.
 *   - No metadata. That lives on the page.
 *   - No cross-field dependencies beyond the required-fields check.
 */

import { useRouter } from 'next/navigation';
import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';

import type {
  AdminBannerView,
  BannerSlot,
  CreateBannerInput,
  UpdateBannerInput,
} from '@businessplus/shared-types';

import {
  createBanner,
  updateBanner,
} from '../../lib/actions/admin-banners.action';
import {
  listAdminMedia as listAdminMediaAction,
  recordUpload as recordUploadAction,
} from '../../lib/actions/media.action';
import { uploadToCloudinary } from '../../lib/cloudinary';
import { buildCloudinaryUrl } from '../../lib/cloudinary-url';

import type { CityGroup } from '../../lib/geo';
import type {
  AdminMediaAssetSummary,
  Paginated,
  RecordUploadBody,
} from '@businessplus/shared-types';

import styles from './BannerForm.module.css';

// -----------------------------------------------------------------------------
// Display definitions
// -----------------------------------------------------------------------------

/**
 * The seven `BannerSlot` members in editorial reading order --
 * matches the list page's `SLOT_VALUES` array. Declared locally for
 * the same reason: the wire contract carries the TYPE only; labels
 * and order are presentation.
 */
const SLOT_VALUES: readonly BannerSlot[] = [
  'home_hero',
  'home_row_cta',
  'service_detail_top',
  'service_detail_side',
  'cart_top',
  'cart_bottom',
  'dashboard_banner',
];

const SLOT_LABELS: Record<BannerSlot, string> = {
  home_hero: 'Home Hero',
  home_row_cta: 'Home Row CTA',
  service_detail_top: 'Service Detail Top',
  service_detail_side: 'Service Detail Side',
  cart_top: 'Cart Top',
  cart_bottom: 'Cart Bottom',
  dashboard_banner: 'Dashboard',
};

// -----------------------------------------------------------------------------
// Date helpers
// -----------------------------------------------------------------------------

/**
 * Format a UTC ISO 8601 string into the `YYYY-MM-DDTHH:mm` form that
 * `<input type="datetime-local">` expects.
 *
 * The conversion goes UTC -> local timezone using the Date object's
 * local-time getters (`getFullYear`, `getMonth`, `getDate`,
 * `getHours`, `getMinutes`). This means an operator in Dubai sees
 * `2026-01-01T09:00` for a UTC instant that is
 * `2026-01-01T05:00:00.000Z`; an operator in New York sees
 * `2026-01-01T00:00` for the same instant.
 *
 * Manual formatting rather than `toLocaleString` because the input
 * type requires the exact `YYYY-MM-DDTHH:mm` format, not the
 * locale-specific formatting `toLocaleString` produces.
 */
function formatForDateTimeLocal(isoString: string): string {
  const d = new Date(isoString);
  const pad = (n: number): string => String(n).padStart(2, '0');
  const year = d.getFullYear();
  const month = pad(d.getMonth() + 1);
  const day = pad(d.getDate());
  const hours = pad(d.getHours());
  const minutes = pad(d.getMinutes());
  return `${year}-${month}-${day}T${hours}:${minutes}`;
}

/**
 * Convert a `<input type="datetime-local">` value
 * (`YYYY-MM-DDTHH:mm`, no timezone) into a UTC ISO 8601 string for
 * the API.
 *
 * `new Date(localString)` interprets the input in the browser's
 * timezone; `.toISOString()` then converts to UTC. See the file
 * header "WHY THE DATES USE datetime-local" for the full direction
 * explanation.
 */
function fromDateTimeLocal(localString: string): string {
  return new Date(localString).toISOString();
}

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

/**
 * Create mode: no banner to seed from. The form starts empty except
 * for `startsAt` (today) and `endsAt` (30 days from today), which
 * give the operator a sane default window.
 */
export interface BannerFormCreateProps {
  readonly mode: 'create';
  readonly cityGroups: readonly CityGroup[];
}

/**
 * Edit mode: the banner seeds every field. The parent page keys this
 * component on `${banner.id}:${banner.updatedAt}` so a server-side
 * change to the banner forces a remount with fresh seeds.
 */
export interface BannerFormEditProps {
  readonly mode: 'edit';
  readonly cityGroups: readonly CityGroup[];
  readonly banner: AdminBannerView;
}

export type BannerFormProps =
  | BannerFormCreateProps
  | BannerFormEditProps;

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function BannerForm(props: BannerFormProps) {
  const router = useRouter();

  // -- Discriminated mode narrowing --
  const isEdit = props.mode === 'edit';
  const seed = isEdit ? props.banner : null;

  // -- Field state. Seeded from the banner in edit mode, or from
  //    defaults in create mode. --
  const [slot, setSlot] = useState<BannerSlot>(seed?.slot ?? 'home_hero');
  const [cityId, setCityId] = useState<string | null>(seed?.cityId ?? null);
  const [imagePublicId, setImagePublicId] = useState<string | null>(
    seed?.imagePublicId ?? null,
  );
  const [linkUrl, setLinkUrl] = useState<string>(seed?.linkUrl ?? '');
  const [openInNewTab, setOpenInNewTab] = useState<boolean>(
    seed?.openInNewTab ?? false,
  );
  const [altText, setAltText] = useState<string>(seed?.altText ?? '');
  const [campaignTag, setCampaignTag] = useState<string>(
    seed?.campaignTag ?? '',
  );
  const [startsAt, setStartsAt] = useState<string>(() => {
    if (seed !== null) {
      return formatForDateTimeLocal(seed.startsAt);
    }
    // Create defaults: today and 30 days from today. Formatted for
    // `datetime-local` -- uses the browser's local timezone.
    const today = new Date();
    return formatForDateTimeLocal(today.toISOString());
  });
  const [endsAt, setEndsAt] = useState<string>(() => {
    if (seed !== null) {
      return formatForDateTimeLocal(seed.endsAt);
    }
    const in30Days = new Date();
    in30Days.setDate(in30Days.getDate() + 30);
    return formatForDateTimeLocal(in30Days.toISOString());
  });
  const [priority, setPriority] = useState<number>(seed?.priority ?? 0);
  // isActive is edit-only on the wire, but we track it in state
  // unconditionally so the component does not need conditional hooks.
  // Create mode always submits isActive: undefined (via the create
  // branch of handleSubmit, which never sends it).
  const [isActive, setIsActive] = useState<boolean>(seed?.isActive ?? true);

  // -- Pending + error state --
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // ---------------------------------------------------------------------------
  // Handlers
  // ---------------------------------------------------------------------------

  /**
   * Submit the form. Branches on `mode` for the action call and the
   * post-success navigation -- every other line is shared.
   *
   * The blank-to-null coercion on `linkUrl` and `campaignTag` is
   * important: the wire contract's three-state semantics distinguish
   * between "empty string" (a legal string value that the model
   * would reject on the length check) and "null" (the clear signal).
   * An operator who cleared the field expects it to be cleared, not
   * to see a 422 for "linkUrl cannot be empty when present".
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

    // -- Shared payload (create + edit) --
    const sharedPayload = {
      slot,
      cityId,
      imagePublicId: imagePublicId as string,
      linkUrl: linkUrl.trim().length > 0 ? linkUrl.trim() : null,
      openInNewTab,
      altText: altText.trim(),
      campaignTag:
        campaignTag.trim().length > 0 ? campaignTag.trim() : null,
      startsAt: fromDateTimeLocal(startsAt),
      endsAt: fromDateTimeLocal(endsAt),
      priority,
    };

    if (props.mode === 'create') {
      // Create branch: `isActive` is deliberately NOT included --
      // the shared-types CreateBannerInput omits it (new banners are
      // created active). See the file header.
      const input: CreateBannerInput = sharedPayload;
      const result = await createBanner(input);

      setIsSubmitting(false);

      if (!result.success) {
        setError(result.error);
        return;
      }

      // Navigate to the detail page. The Server Action has already
      // revalidated the paths, so the destination renders with fresh
      // data. `router.push` is the correct verb here -- the operator
      // is DONE with this form and wants to see the result.
      router.push(`/admin/banners/${result.banner.id}`);
      return;
    }

    // Edit branch. `isActive` is included -- it IS settable on
    // update.
    const input: UpdateBannerInput = {
      ...sharedPayload,
      isActive,
    };
    const result = await updateBanner(props.banner.id, input);

    setIsSubmitting(false);

    if (!result.success) {
      setError(result.error);
      return;
    }

    // Stay on the edit page. `router.refresh` re-renders the parent
    // Server Component, which re-seeds this form via the `key` on
    // the parent's JSX. The operator can keep editing.
    router.refresh();
  }

  // ---------------------------------------------------------------------------
  // Derived -- validation state
  // ---------------------------------------------------------------------------

  const trimmedAltText = altText.trim();
  const isAltTextValid = trimmedAltText.length > 0;

  const isFormValid =
    imagePublicId !== null &&
    isAltTextValid &&
    startsAt.length > 0 &&
    endsAt.length > 0;

  const submitLabel = isSubmitting
    ? 'Saving...'
    : isEdit
      ? 'Save changes'
      : 'Create banner';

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

      {/* -- Slot -- */}
      <div className={styles.fieldGroup}>
        <label htmlFor="banner-slot" className={styles.fieldLabel}>
          Slot
        </label>
        <select
          id="banner-slot"
          value={slot}
          onChange={(e) => setSlot(e.target.value as BannerSlot)}
          className={styles.select}
          disabled={isSubmitting}
        >
          {SLOT_VALUES.map((value) => (
            <option key={value} value={value}>
              {SLOT_LABELS[value]}
            </option>
          ))}
        </select>
        <p className={styles.fieldHint}>
          Where on the platform this banner renders. A slot may hold
          multiple banners; the highest-priority active one wins.
        </p>
      </div>

      {/* -- City -- */}
      <div className={styles.fieldGroup}>
        <label htmlFor="banner-city" className={styles.fieldLabel}>
          City
        </label>
        <select
          id="banner-city"
          value={cityId ?? ''}
          onChange={(e) =>
            setCityId(e.target.value.length > 0 ? e.target.value : null)
          }
          className={styles.select}
          disabled={isSubmitting}
        >
          <option value="">Global (any city)</option>
          {props.cityGroups.map((group) => (
            <optgroup
              key={group.country.id}
              label={`${group.country.name} (${group.country.code})`}
            >
              {group.cities.map((city) => (
                <option key={city.id} value={city.id}>
                  {city.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <p className={styles.fieldHint}>
          A global banner renders in any city that has no city-specific
          banner for this slot.
        </p>
      </div>

      {/* -- Image -- */}
      <div className={styles.fieldGroup}>
        <span className={styles.fieldLabel}>Image</span>
        <BannerImagePicker
          imagePublicId={imagePublicId}
          onChange={setImagePublicId}
          disabled={isSubmitting}
        />
      </div>

      {/* -- Alt text -- */}
      <div className={styles.fieldGroup}>
        <label htmlFor="banner-alt-text" className={styles.fieldLabel}>
          Alt text
        </label>
        <input
          id="banner-alt-text"
          type="text"
          value={altText}
          onChange={(e) => setAltText(e.target.value)}
          maxLength={300}
          placeholder="Describe the image for screen readers and SEO"
          className={styles.input}
          disabled={isSubmitting}
          autoComplete="off"
          required
        />
        <p className={styles.fieldHint}>
          Required — used by screen readers and search engines.
        </p>
      </div>

      {/* -- Link URL -- */}
      <div className={styles.fieldGroup}>
        <label htmlFor="banner-link-url" className={styles.fieldLabel}>
          Link URL
        </label>
        <input
          id="banner-link-url"
          type="text"
          value={linkUrl}
          onChange={(e) => setLinkUrl(e.target.value)}
          maxLength={2000}
          placeholder="/services/cleaning  —  or  —  https://example.com"
          className={`${styles.input} ${styles.inputMono}`}
          disabled={isSubmitting}
          autoComplete="off"
          spellCheck={false}
        />
        <p className={styles.fieldHint}>
          Leave blank for a non-clickable banner. Accepts internal
          paths and absolute URLs.
        </p>
      </div>

      {/* -- Open in new tab -- */}
      {linkUrl.trim().length > 0 ? (
        <div className={styles.fieldGroup}>
          <label
            className={styles.checkboxLabel}
            htmlFor="banner-open-new-tab"
          >
            <input
              id="banner-open-new-tab"
              type="checkbox"
              checked={openInNewTab}
              onChange={(e) => setOpenInNewTab(e.target.checked)}
              disabled={isSubmitting}
              className={styles.checkbox}
            />
            <span className={styles.checkboxText}>Open link in new tab</span>
          </label>
          <p className={styles.fieldHint}>
            Only applies when a link URL is set. Disabled and cleared
            on save otherwise.
          </p>
        </div>
      ) : null}

      {/* -- Campaign tag -- */}
      <div className={styles.fieldGroup}>
        <label
          htmlFor="banner-campaign-tag"
          className={styles.fieldLabel}
        >
          Campaign tag
        </label>
        <input
          id="banner-campaign-tag"
          type="text"
          value={campaignTag}
          onChange={(e) => setCampaignTag(e.target.value)}
          maxLength={80}
          placeholder="q1-2026-launch  (optional)"
          className={`${styles.input} ${styles.inputMono}`}
          disabled={isSubmitting}
          autoComplete="off"
          spellCheck={false}
        />
        <p className={styles.fieldHint}>
          Internal analytics identifier. Never rendered publicly.
        </p>
      </div>

      {/* -- Window -- */}
      <div className={styles.windowRow}>
        <div className={styles.fieldGroup}>
          <label htmlFor="banner-starts" className={styles.fieldLabel}>
            Starts at
          </label>
          <input
            id="banner-starts"
            type="datetime-local"
            value={startsAt}
            onChange={(e) => setStartsAt(e.target.value)}
            className={`${styles.input} ${styles.inputMono}`}
            disabled={isSubmitting}
            required
          />
        </div>

        <div className={styles.fieldGroup}>
          <label htmlFor="banner-ends" className={styles.fieldLabel}>
            Ends at
          </label>
          <input
            id="banner-ends"
            type="datetime-local"
            value={endsAt}
            onChange={(e) => setEndsAt(e.target.value)}
            className={`${styles.input} ${styles.inputMono}`}
            disabled={isSubmitting}
            required
          />
        </div>
      </div>
      <p className={styles.fieldHint}>
        Times are in your browser&rsquo;s timezone. Ends at must be
        strictly after starts at.
      </p>

      {/* -- Priority -- */}
      <div className={styles.fieldGroup}>
        <label htmlFor="banner-priority" className={styles.fieldLabel}>
          Priority
        </label>
        <input
          id="banner-priority"
          type="number"
          value={priority}
          onChange={(e) => setPriority(Number(e.target.value) || 0)}
          step={1}
          className={`${styles.input} ${styles.inputMono}`}
          disabled={isSubmitting}
        />
        <p className={styles.fieldHint}>
          Higher priority wins when multiple banners match the same
          slot and city. Ties are broken by the older banner.
        </p>
      </div>

      {/* -- isActive (edit only) -- */}
      {isEdit ? (
        <div className={styles.fieldGroup}>
          <label
            className={styles.checkboxLabel}
            htmlFor="banner-active"
          >
            <input
              id="banner-active"
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              disabled={isSubmitting}
              className={styles.checkbox}
            />
            <span className={styles.checkboxText}>Active</span>
          </label>
          <p className={styles.fieldHint}>
            Uncheck to take this banner offline immediately, without
            changing its time window.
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
          onClick={() => router.push('/admin/banners')}
          disabled={isSubmitting}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

// -----------------------------------------------------------------------------
// Image picker -- upload + library, inline
// -----------------------------------------------------------------------------

interface BannerImagePickerProps {
  readonly imagePublicId: string | null;
  readonly onChange: (next: string | null) => void;
  readonly disabled?: boolean;
}

/**
 * Single-image picker for a banner's `imagePublicId`. Same three-
 * phase upload flow as `SkylinePicker` (sign, direct-to-Cloudinary,
 * record), same lazy library fetch, same preview-with-remove. See
 * the file header "THE MEDIA PICKER IS AN INLINE SUB-COMPONENT" for
 * why this is not a shared component with `SkylinePicker`.
 */
function BannerImagePicker({
  imagePublicId,
  onChange,
  disabled = false,
}: BannerImagePickerProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [libraryOpen, setLibraryOpen] = useState(false);
  const [library, setLibrary] = useState<
    Paginated<AdminMediaAssetSummary> | null
  >(null);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryError, setLibraryError] = useState<string | null>(null);

  const blocked = disabled || uploading;

  function handleAddClick(): void {
    if (blocked) {
      return;
    }
    fileInputRef.current?.click();
  }

  async function handleFilePicked(
    e: ChangeEvent<HTMLInputElement>,
  ): Promise<void> {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) {
      return;
    }

    setError(null);
    setUploading(true);

    try {
      const upload = await uploadToCloudinary(file);
      if (!upload.success) {
        setError(upload.message);
        return;
      }

      const recordBody: RecordUploadBody = {
        publicId: upload.publicId,
        secureUrl: upload.secureUrl,
        resourceType: upload.resourceType,
        bytes: upload.bytes,
        format: upload.format,
        originalName: upload.originalName,
      };

      const record = await recordUploadAction(recordBody);

      if (!record.success) {
        setError(
          `Upload registered on Cloudinary but could not be saved: ` +
            `${record.error}. The orphan asset can be cleaned up from ` +
            `/admin/media.`,
        );
        return;
      }

      onChange(record.asset.publicId);
    } catch (err) {
      setError(
        err instanceof Error
          ? `Upload failed: ${err.message}`
          : 'Upload failed.',
      );
    } finally {
      setUploading(false);
    }
  }

  async function handleToggleLibrary(): Promise<void> {
    if (blocked) {
      return;
    }
    if (libraryOpen) {
      setLibraryOpen(false);
      return;
    }

    setLibraryError(null);
    setLibraryOpen(true);

    if (library !== null) {
      return;
    }

    setLibraryLoading(true);
    try {
      const result = await listAdminMediaAction({
        pageSize: 48,
        resourceTypes: ['image'],
      });

      if (!result.success) {
        setLibraryError(result.error);
        return;
      }

      setLibrary(result.page);
    } catch (err) {
      setLibraryError(
        err instanceof Error
          ? `Could not load library: ${err.message}`
          : 'Could not load library.',
      );
    } finally {
      setLibraryLoading(false);
    }
  }

  function handleRemove(): void {
    if (blocked) {
      return;
    }
    setError(null);
    onChange(null);
  }

  const url = imagePublicId !== null ? buildCloudinaryUrl(imagePublicId) : null;

  return (
    <div className={styles.pickerRoot}>
      {error !== null ? (
        <div className={styles.pickerError} role="alert">
          {error}
        </div>
      ) : null}

      {imagePublicId === null || url === null ? (
        <button
          type="button"
          className={styles.pickerEmpty}
          onClick={handleAddClick}
          disabled={blocked}
        >
          <span className={styles.pickerEmptyPlus} aria-hidden="true">
            +
          </span>
          <span className={styles.pickerEmptyLabel}>
            {uploading ? 'Uploading...' : 'Add image'}
          </span>
        </button>
      ) : (
        <div className={styles.pickerPreview}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={url}
            alt=""
            className={styles.pickerPreviewImage}
            loading="lazy"
          />
          <button
            type="button"
            className={styles.pickerPreviewRemove}
            onClick={handleRemove}
            disabled={blocked}
            aria-label="Remove image"
            title="Clear the image for this banner"
          >
            ×
          </button>
        </div>
      )}

      <div className={styles.pickerActions}>
        <button
          type="button"
          className={styles.pickerActionButton}
          onClick={handleAddClick}
          disabled={blocked}
        >
          {uploading ? 'Uploading...' : 'Upload image'}
        </button>
        <button
          type="button"
          className={
            libraryOpen
              ? `${styles.pickerActionButton} ${styles.pickerActionButtonActive}`
              : styles.pickerActionButton
          }
          onClick={() => {
            void handleToggleLibrary();
          }}
          disabled={blocked}
          aria-expanded={libraryOpen}
        >
          {libraryOpen ? 'Close library' : 'From library'}
        </button>
      </div>

      {libraryOpen ? (
        <div className={styles.pickerLibraryPanel}>
          {libraryLoading ? (
            <p className={styles.pickerLibraryStatus}>
              Loading assets...
            </p>
          ) : null}
          {libraryError !== null && !libraryLoading ? (
            <p className={styles.pickerLibraryStatusError} role="alert">
              {libraryError}
            </p>
          ) : null}
          {library !== null &&
          !libraryLoading &&
          library.items.length === 0 ? (
            <p className={styles.pickerLibraryStatus}>
              No image assets in the library yet.
            </p>
          ) : null}
          {library !== null &&
          !libraryLoading &&
          library.items.length > 0 ? (
            <div className={styles.pickerLibraryGrid}>
              {library.items.map((asset) => {
                const selected = asset.publicId === imagePublicId;
                return (
                  <button
                    key={asset.id}
                    type="button"
                    className={
                      selected
                        ? `${styles.pickerLibraryTile} ${styles.pickerLibraryTileSelected}`
                        : styles.pickerLibraryTile
                    }
                    onClick={disabled ? undefined : () => onChange(asset.publicId)}
                    disabled={disabled}
                    title={asset.originalName}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={asset.secureUrl}
                      alt=""
                      className={styles.pickerLibraryTileImage}
                      loading="lazy"
                    />
                    {selected ? (
                      <span
                        className={styles.pickerLibraryTileCheck}
                        aria-hidden="true"
                      >
                        ✓
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className={styles.pickerHiddenInput}
        onChange={(e) => {
          void handleFilePicked(e);
        }}
        disabled={blocked}
      />

      <p className={styles.fieldHint}>
        Wide landscape images read best. Removing an image detaches it
        from this banner but does not delete the underlying asset.
      </p>
    </div>
  );
}