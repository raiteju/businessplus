'use client';

/**
 * @businessplus/web - provider profile editor form
 *
 * Client Component that owns the provider's settings editor: profile
 * photo, base city, offered services, service radius, availability
 * status. Loads its initial state from Server Component props; saves
 * by calling the `updateProviderProfile` Server Action with only the
 * fields that changed.
 *
 * ---------------------------------------------------------------------
 * WHY A CLIENT COMPONENT
 * ---------------------------------------------------------------------
 *
 *   The form is highly interactive: changing the base city triggers
 *   a re-fetch of available services; the Save button tracks dirty
 *   state across four fields; Cancel reverts to the last-saved
 *   baseline. All of that requires `useState`. The page that wraps
 *   this stays a Server Component so initial data loads server-side
 *   with no client waterfall.
 *
 * ---------------------------------------------------------------------
 * THE AVATAR IS OUTSIDE THE FORM'S DIRTY-TRACKING SYSTEM
 * ---------------------------------------------------------------------
 *
 *   This is the load-bearing design decision in the file, so it is
 *   stated first.
 *
 *   The form's Save/Cancel workflow applies to the four PROVIDER
 *   PROFILE fields (city, services, radius, status). The avatar is
 *   NOT part of that workflow. Choosing or removing a photo writes
 *   to the server IMMEDIATELY via the `updateAvatar` Server Action --
 *   there is no "pending avatar change" that Save commits or Cancel
 *   reverts.
 *
 *   WHY:
 *
 *     1. `avatarUrl` lives on the `User` document. The four profile
 *        fields live on the `ProviderProfile` document. They are
 *        different collections, different endpoints
 *        (`PATCH /auth/me/avatar` vs `PATCH /provider/profile`), and
 *        different wire contracts (`OwnProfile.avatarUrl` vs
 *        `ProviderProfileView`). Batching them into a single Save
 *        click would mean firing two writes and reconciling partial
 *        failure -- complexity that buys nothing.
 *
 *     2. `savedProfile` is the dirty-comparison baseline, typed as
 *        `ProviderProfileView`. That type does not carry `avatarUrl`.
 *        Folding the avatar into the baseline would require either a
 *        parallel baseline (a second state) or a widened type -- both
 *        worse than the current split.
 *
 *     3. The industry precedent for profile photos is immediate save.
 *        GitHub, Linear, and Google all persist an avatar the moment
 *        the selection completes; the "click Save to commit" pattern
 *        applies to forms with multiple fields, not to a single
 *        asset selection.
 *
 *   The UX consequence: a provider who changes their avatar and then
 *   clicks Cancel reverts the four profile fields but keeps the new
 *   avatar. That is the correct behavior for an immediate-save field.
 *   The avatar section renders its own status ("Saving photo...",
 *   error banner) so the user always sees what happened.
 *
 * ---------------------------------------------------------------------
 * STATE SHAPE
 * ---------------------------------------------------------------------
 *
 *   `savedProfile` is the dirty-comparison baseline for the four
 *   profile fields. It starts as the initial profile from props and
 *   advances to the returned profile after every successful save.
 *   This is deliberately NOT re-synced from props on every render --
 *   see "PROP SYNC" below.
 *
 *   Four profile-edit fields, each with its own `useState`:
 *     - `selectedCityId`      -- the current city ObjectId
 *     - `selectedServiceIds`  -- array of service ObjectIds
 *     - `radiusInput`         -- string; empty means "use city default"
 *     - `status`              -- 'active' | 'paused' (suspended edits as paused)
 *
 *   Avatar state, separate from the profile-edit state:
 *     - `avatarUrl`           -- the current avatar public_id/URL or null
 *     - `isPickerOpen`        -- the `<MediaPicker>` modal is open
 *     - `isSavingAvatar`      -- an avatar write is in flight
 *     - `avatarError`         -- last avatar error, if any
 *
 *   Async flags and message slots:
 *     - `isSaving`            -- the profile Server Action is in flight
 *     - `isLoadingServices`   -- the services re-fetch is in flight
 *     - `error`               -- profile-action failure message
 *     - `success`             -- brief confirmation after a profile save
 *
 * ---------------------------------------------------------------------
 * PROP SYNC -- WHAT HAPPENS AFTER A SAVE
 * ---------------------------------------------------------------------
 *
 *   On success, `router.refresh()` re-renders the Server Component
 *   tree with fresh props. That would normally cause a new
 *   `initialProfile` reference to arrive.
 *
 *   We deliberately do NOT sync form state from that new prop. Reason:
 *   the client already has the authoritative state -- the Server
 *   Action returned the post-save profile, and we stored it in
 *   `savedProfile`. Re-syncing from the prop would (a) overwrite any
 *   edits the user made in the interim, and (b) introduce a
 *   potential infinite loop if the prop reference never stabilizes.
 *
 *   The only consumer of the new props is the Server Component's own
 *   re-render (e.g. the layout above), not this form.
 *
 * ---------------------------------------------------------------------
 * CITY CHANGE -- SERVICES REFETCH
 * ---------------------------------------------------------------------
 *
 *   Changing the base city re-fetches the catalog of services
 *   available in that city via `fetchServicesForCityAction` (a
 *   Server Action wrapping `fetchServicesForCity`). Any selected
 *   service IDs that are not in the new city's catalog are pruned
 *   from `selectedServiceIds`, so the user cannot save an invalid
 *   combination.
 *
 *   A `useRef` tracker guards against re-fetching when the effect
 *   fires after a `router.refresh()` with unchanged city. Without
 *   the guard, every save would show a spurious "Loading services..."
 *   flicker.
 *
 * ---------------------------------------------------------------------
 * DIRTY TRACKING -- `isDirty`
 * ---------------------------------------------------------------------
 *
 *   A `useMemo` recomputes on every render from the four editable
 *   fields and `savedProfile`. Two normalizations matter:
 *
 *     1. Services: compared as SETS, not arrays. Re-ordering the same
 *        set of IDs is not a change.
 *
 *     2. Radius: `''` (empty input) is normalized to `null` so an
 *        untouched empty field matches a saved `null`.
 *
 *   `isDirty` gates the Save and Cancel buttons -- both disabled when
 *   the form is pristine. It does NOT include the avatar; see "THE
 *   AVATAR IS OUTSIDE THE FORM'S DIRTY-TRACKING SYSTEM".
 *
 * ---------------------------------------------------------------------
 * PATCH CONSTRUCTION -- ONLY DIRTY FIELDS ARE SENT
 * ---------------------------------------------------------------------
 *
 *   `buildPatch` compares each editable field against `savedProfile`
 *   and includes only fields whose values differ. The API treats an
 *   absent field as "leave unchanged", so this minimizes the payload
 *   and keeps PATCH semantics honest.
 *
 *   If somehow all four fields compare equal (should be impossible
 *   given `isDirty` gates the button), `buildPatch` returns `{}` and
 *   the API rejects with `PROVIDER_PATCH_EMPTY`. The client should
 *   never reach that path.
 *
 * ---------------------------------------------------------------------
 * AVATAR FLOW -- PICKER, THEN PERSIST
 * ---------------------------------------------------------------------
 *
 *   Before this revision, "Upload photo" opened the OS file dialog
 *   directly. The flow was: pick a file -> upload to Cloudinary ->
 *   update avatar. That worked, but it forced a hard constraint: the
 *   provider had to upload a NEW file every time they wanted to
 *   change their avatar, even if they had already uploaded the same
 *   photo for a quotation attachment or a review.
 *
 *   Now "Choose photo" opens `<MediaPicker mode="single">`. The
 *   picker presents the provider's entire media library -- including
 *   any asset they have ever uploaded anywhere in the app -- plus an
 *   "Upload new" affordance for first-time users. The flow is:
 *
 *     1. Click "Choose photo" -> `<MediaPicker>` opens.
 *     2. Pick an existing asset OR upload a new one.
 *     3. In `single` mode the picker fires `onSelect` immediately on
 *        tile click, then closes. No confirm button.
 *     4. `handlePickerSelect(assets)` runs:
 *          a. `updateAvatar(assets[0].publicId)` from
 *             `lib/actions/auth.action.ts` -- PATCHes
 *             `/auth/me/avatar` with `{ avatarUrl: publicId }`.
 *          b. On success, `setAvatarUrl(result.profile.avatarUrl)`
 *             updates the preview circle.
 *          c. `router.refresh()` re-renders the RSC tree so the
 *             HEADER (a Server Component outside this tree) picks
 *             up the new avatar.
 *
 *   The picker handles its own upload flow internally (it calls
 *   `uploadToCloudinary` + the `recordUpload` Server Action). By the
 *   time `onSelect` fires, the bytes are on Cloudinary AND the asset
 *   is registered in the provider's library. This component never
 *   sees a `File` object.
 *
 *   Why the file never goes through a Server Action: `File` objects
 *   cannot cross the RSC boundary without multipart form-data
 *   plumbing, and even with that plumbing, routing the bytes through
 *   Vercel's function would hit the 4.5 MB body cap and 10 s
 *   execution cap. Uploading directly from the browser to Cloudinary
 *   is the entire point of the signed-upload design -- see the
 *   upload module's `upload.service.ts` header for the full
 *   rationale. The picker implements that pattern; this form does
 *   not need to know the details.
 *
 * ---------------------------------------------------------------------
 * WHY `location` IS NEVER SENT
 * ---------------------------------------------------------------------
 *
 *   When the client changes `cityId` and does not send `location`,
 *   the API derives `location` from the new city's center point.
 *   See `apps/api/src/modules/provider/provider.service.ts`
 *   "CITY CHANGE".
 *
 *   This form does not include an address input today, so it never
 *   sends `location`. A future geocoding slice adds an address field
 *   and supplies the tuple explicitly.
 */

import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { useRouter } from 'next/navigation';

import type {
  City,
  MediaAsset,
  ProviderProfileView,
  ProviderStatus,
  ServiceCardData,
  UpdateProviderProfileInput,
} from '@businessplus/shared-types';

import { fetchServicesForCityAction } from '../../lib/actions/catalog.action';
import { updateAvatar } from '../../lib/actions/auth.action';
import { updateProviderProfile } from '../../lib/actions/provider.action';
import type { CityGroup } from '../../lib/geo';
import { DisplayNameField } from '../shared/DisplayNameField';
import { MediaPicker } from '../shared/MediaPicker';
import { PhoneField } from '../shared/PhoneField';
import { UserAvatar } from '../shared/UserAvatar';

import styles from './ProviderProfileForm.module.css';

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

/**
 * The two statuses a provider is allowed to self-assign. `suspended`
 * is admin-only and is not selectable -- see `UpdateProviderProfileInput`
 * in shared-types.
 */
type EditableStatus = Extract<ProviderStatus, 'active' | 'paused'>;

interface ProviderProfileFormProps {
  /**
   * The signed-in user's display name. Used ONLY as the alt / initials
   * source for the avatar preview in the form's profile-photo section.
   * Not stored anywhere by this form -- it comes from the layout's
   * `getCurrentUser()` and never changes here.
   */
  readonly userName: string;

  /**
   * The provider's current avatar -- a Cloudinary public_id, an
   * absolute URL (Google OAuth `picture` claim), or `null`. Passed
   * through `UserAvatar`, which normalizes both string shapes at
   * render time.
   *
   * Distinct from `initialProfile` because `avatarUrl` lives on the
   * `User` document, not on `ProviderProfile` -- see "THE AVATAR IS
   * OUTSIDE THE FORM'S DIRTY-TRACKING SYSTEM" in the file header.
   */
  readonly initialAvatarUrl: string | null;

  /** The provider's phone (international format), or null. Saves on its own. */
  readonly userPhone: string | null;

  /** ISO code of the selected city's country -- the phone's default dial code. */
  readonly countryCode: string;

  readonly initialProfile: ProviderProfileView;
  readonly cityGroups: readonly CityGroup[];
  readonly initialServices: readonly ServiceCardData[];
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function ProviderProfileForm({
  userName,
  initialAvatarUrl,
  userPhone,
  countryCode,
  initialProfile,
  cityGroups,
  initialServices,
}: ProviderProfileFormProps) {
  const router = useRouter();

  // Baseline for dirty comparison. Starts as the initial profile,
  // advances to the post-save profile on success. See "PROP SYNC".
  const [savedProfile, setSavedProfile] =
    useState<ProviderProfileView>(initialProfile);

  // Editable profile state.
  const [selectedCityId, setSelectedCityId] = useState<string>(
    initialProfile.cityId,
  );
  const [selectedServiceIds, setSelectedServiceIds] = useState<
    readonly string[]
  >(initialProfile.services);
  const [radiusInput, setRadiusInput] = useState<string>(
    initialProfile.serviceRadiusKm === null
      ? ''
      : String(initialProfile.serviceRadiusKm),
  );
  const [status, setStatus] = useState<EditableStatus>(
    normalizeEditableStatus(initialProfile.status),
  );

  // Avatar state -- separate from the profile-edit state. See "THE
  // AVATAR IS OUTSIDE THE FORM'S DIRTY-TRACKING SYSTEM".
  const [avatarUrl, setAvatarUrl] = useState<string | null>(
    initialAvatarUrl,
  );
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [isSavingAvatar, setIsSavingAvatar] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);

  // Available services for the currently-selected city.
  const [availableServices, setAvailableServices] = useState<
    readonly ServiceCardData[]
  >(initialServices);
  const [isLoadingServices, setIsLoadingServices] = useState(false);

  // Ref tracking the last city we fetched services for. Guards
  // against re-fetching on `router.refresh()`. See "CITY CHANGE".
  const lastFetchedCityIdRef = useRef<string>(initialProfile.cityId);

  // Pending + message state for the profile-fields Save action.
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // -- City change -> services refetch --------------------------------
  useEffect(() => {
    if (selectedCityId === lastFetchedCityIdRef.current) {
      return;
    }
    lastFetchedCityIdRef.current = selectedCityId;

    const newCity = findCityById(cityGroups, selectedCityId);
    if (newCity === null) {
      // City not present in the grouped list -- a data-integrity
      // issue. Show an empty list; the user can still pick a valid
      // city.
      setAvailableServices([]);
      setSelectedServiceIds([]);
      return;
    }

    let cancelled = false;
    setIsLoadingServices(true);
    setError(null);
    setSuccess(null);

    void fetchServicesForCityAction(newCity.slug)
      .then((services) => {
        if (cancelled) {
          return;
        }
        setAvailableServices(services);
        const availableIds = new Set(services.map((s) => s.id));
        setSelectedServiceIds((prev) =>
          prev.filter((id) => availableIds.has(id)),
        );
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingServices(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [selectedCityId, cityGroups]);

  // -- Dirty check ----------------------------------------------------
  const isDirty = useMemo(
    () =>
      computeIsDirty({
        saved: savedProfile,
        selectedCityId,
        selectedServiceIds,
        radiusInput,
        status,
      }),
    [savedProfile, selectedCityId, selectedServiceIds, radiusInput, status],
  );

  // -- Profile-field handlers -----------------------------------------

  function handleServiceToggle(serviceId: string): void {
    setSelectedServiceIds((prev) =>
      prev.includes(serviceId)
        ? prev.filter((id) => id !== serviceId)
        : [...prev, serviceId],
    );
  }

  function handleCancel(): void {
    setSelectedCityId(savedProfile.cityId);
    setSelectedServiceIds(savedProfile.services);
    setRadiusInput(
      savedProfile.serviceRadiusKm === null
        ? ''
        : String(savedProfile.serviceRadiusKm),
    );
    setStatus(normalizeEditableStatus(savedProfile.status));
    setError(null);
    setSuccess(null);
    // Does NOT reset `avatarUrl`. The avatar is saved immediately on
    // picker confirm, not batched into Save/Cancel. See the file
    // header.
    // Do not reset `availableServices` -- if the user's cancel
    // returns them to the saved city, the effect ref-guard prevents
    // a re-fetch and the grid stays as-is. If they cancel from a
    // different city, the grid reflects the currently-displayed city
    // which is correct for viewing.
  }

  async function handleSave(): Promise<void> {
    if (!isDirty || isSaving) {
      return;
    }
    setError(null);
    setSuccess(null);
    setIsSaving(true);

    try {
      const patch = buildPatch({
        saved: savedProfile,
        selectedCityId,
        selectedServiceIds,
        radiusInput,
        status,
      });

      const result = await updateProviderProfile(patch);

      if (result.success) {
        setSavedProfile(result.profile);
        setSuccess('Profile updated');
        router.refresh();
      } else {
        setError(result.message);
      }
    } finally {
      setIsSaving(false);
    }
  }

  // -- Avatar handlers ------------------------------------------------

  function openPicker(): void {
    if (isSavingAvatar || isSaving) {
      return;
    }
    setAvatarError(null);
    setIsPickerOpen(true);
  }

  /**
   * Fires when the picker confirms a selection.
   *
   * In `single` mode the picker calls this immediately on tile click
   * and closes itself -- there is no separate confirm step. The
   * function is async because it awaits `updateAvatar`; the picker
   * does not await it (its `onSelect` type is `void`), so the modal
   * close and the avatar save proceed in parallel. The
   * `isSavingAvatar` flag keeps the button state honest while the
   * PATCH is in flight.
   */
  async function handlePickerSelect(
    assets: readonly MediaAsset[],
  ): Promise<void> {
    const asset = assets[0];
    if (asset === undefined) {
      // Picker contract guarantees a non-empty array in single mode,
      // but the guard costs nothing and prevents a runtime crash if
      // the contract ever changes.
      return;
    }

    setAvatarError(null);
    setIsSavingAvatar(true);

    try {
      const result = await updateAvatar(asset.publicId);
      if (!result.success) {
        setAvatarError(result.error);
        return;
      }
      setAvatarUrl(result.profile.avatarUrl);
      router.refresh();
    } finally {
      setIsSavingAvatar(false);
    }
  }

  async function handleRemoveAvatar(): Promise<void> {
    if (isSavingAvatar || isSaving) {
      return;
    }
    setAvatarError(null);
    setIsSavingAvatar(true);

    try {
      const result = await updateAvatar(null);
      if (!result.success) {
        setAvatarError(result.error);
        return;
      }
      setAvatarUrl(result.profile.avatarUrl);
      router.refresh();
    } finally {
      setIsSavingAvatar(false);
    }
  }

  // -- Render ---------------------------------------------------------

  return (
    <form
      className={styles.form}
      onSubmit={(event) => {
        event.preventDefault();
        void handleSave();
      }}
    >
      {/* -- Profile photo -- */}
      <section className={styles.section}>
        <span className={styles.label}>Profile photo</span>
        <p className={styles.help}>
          This appears next to your name in the header and on your
          public profile. Changes save immediately.
        </p>
        <div className={styles.avatarRow}>
          <UserAvatar
            name={userName}
            avatarUrl={avatarUrl}
            size="lg"
          />
          <div className={styles.avatarActions}>
            <button
              type="button"
              onClick={openPicker}
              disabled={isSavingAvatar || isSaving}
              className={styles.btnAvatarUpload}
            >
              {avatarUrl !== null ? 'Change photo' : 'Choose photo'}
            </button>
            {avatarUrl !== null && (
              <button
                type="button"
                onClick={() => {
                  void handleRemoveAvatar();
                }}
                disabled={isSavingAvatar || isSaving}
                className={styles.btnAvatarRemove}
              >
                Remove
              </button>
            )}
          </div>
        </div>
        {isSavingAvatar && (
          <p className={styles.avatarStatus} aria-live="polite">
            Saving photo...
          </p>
        )}
        {avatarError !== null && (
          <p className={styles.avatarErrorMsg} role="alert">
            {avatarError}
          </p>
        )}
      </section>

      {/* -- Display name (saves on its own, like the photo) -- */}
      <section className={styles.section}>
        <span className={styles.label}>Your name</span>
        <p className={styles.help}>
          Shown to customers on your quotations and public profile.
        </p>
        <DisplayNameField initialName={userName} />
      </section>

      {/* -- Phone number (optional, saves on its own) -- */}
      <section className={styles.section}>
        <span className={styles.label}>Phone number</span>
        <p className={styles.help}>
          Optional. While you are on a paid plan, customers see it (with your
          email) on your quotations. Include the country code.
        </p>
        <PhoneField initialPhone={userPhone} countryCode={countryCode} />
      </section>

      {/* -- City picker -- */}
      <section className={styles.section}>
        <label className={styles.label} htmlFor="provider-city">
          Base city
        </label>
        <p className={styles.help}>
          Your base city determines which customer requests you are
          matched with.
        </p>
        <select
          id="provider-city"
          className={styles.select}
          value={selectedCityId}
          onChange={(event) => setSelectedCityId(event.target.value)}
          disabled={isSaving}
        >
          {cityGroups.map((group) => (
            <optgroup
              key={group.country.id}
              label={`${group.country.name} · ${group.country.currency}`}
            >
              {group.cities.map((city) => (
                <option key={city.id} value={city.id}>
                  {city.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </section>

      {/* -- Services -- */}
      <section className={styles.section}>
        <span className={styles.label}>Services offered</span>
        <p className={styles.help}>
          Only services available in your base city are listed. Select
          all that apply. Leaving the list empty pauses matching.
        </p>
        {isLoadingServices ? (
          <div className={styles.loadingBox}>Loading services...</div>
        ) : availableServices.length === 0 ? (
          <div className={styles.emptyBox}>
            No services are available in this city yet.
          </div>
        ) : (
          <div className={styles.serviceGrid}>
            {availableServices.map((service) => {
              const checked = selectedServiceIds.includes(service.id);
              return (
                <label
                  key={service.id}
                  className={
                    checked
                      ? `${styles.serviceItem} ${styles.serviceItemChecked}`
                      : styles.serviceItem
                  }
                >
                  <input
                    type="checkbox"
                    className={styles.serviceCheckbox}
                    checked={checked}
                    onChange={() => handleServiceToggle(service.id)}
                    disabled={isSaving}
                  />
                  <span className={styles.serviceText}>
                    <span className={styles.serviceName}>
                      {service.name}
                    </span>
                    <span className={styles.serviceCategory}>
                      {service.categoryName}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        )}
      </section>

      {/* -- Service radius -- */}
      <section className={styles.section}>
        <label className={styles.label} htmlFor="provider-radius">
          Service radius (km)
        </label>
        <p className={styles.help}>
          How far from your base you are willing to travel. Leave
          blank to use the city default.
        </p>
        <input
          id="provider-radius"
          type="number"
          className={styles.input}
          value={radiusInput}
          onChange={(event) => setRadiusInput(event.target.value)}
          min={0}
          max={500}
          step={1}
          placeholder="Use city default"
          disabled={isSaving}
        />
      </section>

      {/* -- Availability -- */}
      <section className={styles.section}>
        <span className={styles.label}>Availability</span>
        <p className={styles.help}>
          Pause to stop receiving new leads. You can resume any time.
        </p>
        <div className={styles.radioRow}>
          <label className={styles.radioItem}>
            <input
              type="radio"
              name="provider-status"
              value="active"
              checked={status === 'active'}
              onChange={() => setStatus('active')}
              disabled={isSaving}
            />
            <span>Active</span>
          </label>
          <label className={styles.radioItem}>
            <input
              type="radio"
              name="provider-status"
              value="paused"
              checked={status === 'paused'}
              onChange={() => setStatus('paused')}
              disabled={isSaving}
            />
            <span>Paused</span>
          </label>
        </div>
      </section>

      {/* -- Messages -- */}
      {error !== null && (
        <div role="alert" className={styles.errorBanner}>
          {error}
        </div>
      )}
      {success !== null && (
        <div role="status" className={styles.successBanner}>
          {success}
        </div>
      )}

      {/* -- Actions -- */}
      <div className={styles.actions}>
        <button
          type="button"
          onClick={handleCancel}
          disabled={!isDirty || isSaving}
          className={styles.btnCancel}
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={!isDirty || isSaving}
          className={styles.btnSave}
        >
          {isSaving ? 'Saving...' : 'Save changes'}
        </button>
      </div>

      {/* -- Media picker modal (single-select, image-only) -- */}
      <MediaPicker
        open={isPickerOpen}
        onOpenChange={setIsPickerOpen}
        onSelect={(assets) => {
          void handlePickerSelect(assets);
        }}
        mode="single"
        resourceTypes={['image']}
        title="Choose your profile photo"
      />
    </form>
  );
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

interface ComputeIsDirtyArgs {
  readonly saved: ProviderProfileView;
  readonly selectedCityId: string;
  readonly selectedServiceIds: readonly string[];
  readonly radiusInput: string;
  readonly status: EditableStatus;
}

/**
 * True when any editable profile field differs from the saved
 * baseline. See "DIRTY TRACKING" in the file header. The avatar is
 * deliberately excluded -- it saves immediately on picker confirm.
 */
function computeIsDirty(args: ComputeIsDirtyArgs): boolean {
  if (args.selectedCityId !== args.saved.cityId) {
    return true;
  }
  if (args.status !== normalizeEditableStatus(args.saved.status)) {
    return true;
  }
  if (!serviceSetsEqual(args.selectedServiceIds, args.saved.services)) {
    return true;
  }
  if (parseRadiusInput(args.radiusInput) !== args.saved.serviceRadiusKm) {
    return true;
  }
  return false;
}

interface BuildPatchArgs {
  readonly saved: ProviderProfileView;
  readonly selectedCityId: string;
  readonly selectedServiceIds: readonly string[];
  readonly radiusInput: string;
  readonly status: EditableStatus;
}

/**
 * Construct the PATCH body from the current form state, including
 * only fields that differ from the saved baseline. See "PATCH
 * CONSTRUCTION" in the file header.
 */
function buildPatch(args: BuildPatchArgs): UpdateProviderProfileInput {
  const patch: {
    cityId?: string;
    services?: readonly string[];
    serviceRadiusKm?: number | null;
    status?: EditableStatus;
  } = {};

  if (args.selectedCityId !== args.saved.cityId) {
    patch.cityId = args.selectedCityId;
  }
  if (!serviceSetsEqual(args.selectedServiceIds, args.saved.services)) {
    patch.services = args.selectedServiceIds;
  }
  const parsedRadius = parseRadiusInput(args.radiusInput);
  if (parsedRadius !== args.saved.serviceRadiusKm) {
    patch.serviceRadiusKm = parsedRadius;
  }
  if (args.status !== normalizeEditableStatus(args.saved.status)) {
    patch.status = args.status;
  }

  return patch;
}

/**
 * Order-independent comparison of two service-ID lists.
 */
function serviceSetsEqual(
  a: readonly string[],
  b: readonly string[],
): boolean {
  if (a.length !== b.length) {
    return false;
  }
  const setB = new Set(b);
  for (const id of a) {
    if (!setB.has(id)) {
      return false;
    }
  }
  return true;
}

/**
 * `suspended` is admin-only and not editable by the provider. When
 * a suspended provider views the form, the radio shows `paused` --
 * the closest editable state. Saving while suspended does not
 * un-suspend; the API's `status: 'paused'` is a distinct value.
 *
 * (`status` in the patch is optional; if the provider does not touch
 * the radio, no status field is sent. If they toggle to active/paused
 * and save, the API receives that explicit status. Only an admin
 * can revert a suspension.)
 */
function normalizeEditableStatus(status: ProviderStatus): EditableStatus {
  return status === 'suspended' ? 'paused' : status;
}

/**
 * Parse the radius input. Empty string -> `null` (use city default).
 * Non-numeric or out-of-range input -> `null` -- HTML5 validation
 * on the `<input type="number">` blocks submission before this is
 * ever reached with a bad value.
 */
function parseRadiusInput(input: string): number | null {
  const trimmed = input.trim();
  if (trimmed === '') {
    return null;
  }
  const parsed = Number(trimmed);
  if (
    !Number.isFinite(parsed) ||
    !Number.isInteger(parsed) ||
    parsed < 0 ||
    parsed > 500
  ) {
    return null;
  }
  return parsed;
}

/**
 * Find a city by its ObjectId inside the grouped city list.
 * Duplicated from the page (Server Component) because the two
 * functions cannot share a module across the RSC boundary without
 * a `'use client'` re-export ceremony that would outweigh the
 * duplication. Two occurrences, two copies.
 */
function findCityById(
  groups: readonly CityGroup[],
  cityId: string,
): City | null {
  for (const group of groups) {
    for (const city of group.cities) {
      if (city.id === cityId) {
        return city;
      }
    }
  }
  return null;
}