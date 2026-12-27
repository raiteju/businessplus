'use client';

/**
 * @businessplus/web - customer profile editor form
 *
 * Client Component for `/account/profile`. Owns two visual sections:
 *
 *   1. Profile photo   -- avatar + Choose / Change / Remove buttons.
 *                          The picker modal handles selection and
 *                          upload; the avatar saves immediately on
 *                          selection (no Save button).
 *   2. Account details -- display name and email, rendered as
 *                          read-only text.
 *
 * ---------------------------------------------------------------------
 * WHY A CLIENT COMPONENT
 * ---------------------------------------------------------------------
 *
 *   The avatar section owns four pieces of state that cannot live on
 *   a Server Component:
 *
 *     - `avatarUrl`       -- the current avatar public_id / URL
 *     - `isPickerOpen`    -- the `<MediaPicker>` modal is open
 *     - `isSavingAvatar`  -- an avatar write is in flight
 *     - `avatarError`     -- last avatar error, if any
 *
 *   The page above stays a Server Component. Same split as the
 *   provider profile form (`ProviderProfileForm.tsx`).
 *
 * ---------------------------------------------------------------------
 * NAME AND EMAIL ARE READ-ONLY IN THIS SLICE
 * ---------------------------------------------------------------------
 *
 *   Changing a user's display name or email requires an API endpoint
 *   that does not yet exist. This component renders both as plain
 *   text so the customer sees what the platform has on file, without
 *   pretending an edit surface exists. Adding editable name/email is
 *   a separate slice (3-4 new API files: route + schema + service +
 *   repository) and does not belong in an avatar-only change.
 *
 * ---------------------------------------------------------------------
 * WHY THIS LOOKS LIKE A FORM BUT IS NOT ONE
 * ---------------------------------------------------------------------
 *
 *   The provider profile form (`ProviderProfileForm.tsx`) is a real
 *   `<form>` with a Save button because it batches four field edits
 *   behind a single submit.
 *
 *   This component has nothing to submit. The avatar saves on
 *   picker confirm; the identity block is read-only. Wrapping the
 *   content in a `<form>` would create a phantom submit target and
 *   confuse keyboard users hitting Enter in a field that has no
 *   field. No `<form>` element here -- just a `<section>` container.
 *
 * ---------------------------------------------------------------------
 * AVATAR FLOW -- PICKER, THEN PERSIST
 * ---------------------------------------------------------------------
 *
 *   Before this revision, "Upload photo" opened the OS file dialog
 *   directly. The flow was: pick a file -> upload to Cloudinary ->
 *   update avatar. That worked, but it forced a hard constraint:
 *   the customer had to upload a NEW file every time they wanted to
 *   change their avatar, even if they had already uploaded the same
 *   photo for a review or a quotation attachment.
 *
 *   Now "Choose photo" opens `<MediaPicker mode="single">`. The
 *   picker presents the customer's entire media library -- including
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
 *   is registered in the user's library. This component never sees
 *   a `File` object.
 *
 * ---------------------------------------------------------------------
 * WHY THE PICKER IS A SHARED COMPONENT, NOT BUILT INLINE HERE
 * ---------------------------------------------------------------------
 *
 *   The provider profile editor has the same avatar-picking need.
 *   Building the flow twice would produce two implementations that
 *   drift the moment one learns a new trick (e.g. camera capture on
 *   mobile, drag-and-drop upload). One `<MediaPicker>` component
 *   serves both call sites; the differences are prop values, not
 *   code branches.
 *
 * ---------------------------------------------------------------------
 * STATUS MESSAGE -- "SAVING", NOT "UPLOADING"
 * ---------------------------------------------------------------------
 *
 *   The old flow's status line read "Uploading photo..." because
 *   THIS component performed the upload. In the new flow, the picker
 *   performs the upload (and displays its own progress inside the
 *   modal). By the time this component runs, the bytes are already
 *   on Cloudinary -- the only remaining work is a single PATCH to
 *   persist the public_id on the User document.
 *
 *   "Saving photo..." is the accurate label for that phase.
 *
 * ---------------------------------------------------------------------
 * WHY `location` IS NEVER SENT
 * ---------------------------------------------------------------------
 *
 *   N/A -- the customer profile has no location field. Provider-only
 *   concept (base city + service radius).
 */

import {
  useCallback,
  useState,
} from 'react';

import { useRouter } from 'next/navigation';

import type { MediaAsset } from '@businessplus/shared-types';

import { updateAvatar } from '../../lib/actions/auth.action';
import { DisplayNameField } from '../shared/DisplayNameField';
import { MediaPicker } from '../shared/MediaPicker';
import { PhoneField } from '../shared/PhoneField';
import { UserAvatar } from '../shared/UserAvatar';

import styles from './CustomerProfileForm.module.css';

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

interface CustomerProfileFormProps {
  /**
   * The customer's display name: the initials / alt source for the
   * avatar preview and the starting value of `<DisplayNameField>`.
   * After a rename, `router.refresh()` re-renders the page with the
   * new value from the layout's `getCurrentUser()`.
   */
  readonly userName: string;

  /**
   * The customer's email. Rendered as read-only text. Not editable
   * in this slice -- see the file header.
   */
  readonly userEmail: string;

  /** The customer's phone (international format), or null. Optional. */
  readonly userPhone: string | null;

  /** ISO code of the selected city's country -- the phone's default dial code. */
  readonly countryCode: string;

  /**
   * The customer's current avatar -- a Cloudinary public_id, an
   * absolute URL (Google OAuth `picture` claim), or `null`. Passed
   * through `UserAvatar`, which normalizes both string shapes at
   * render time.
   */
  readonly initialAvatarUrl: string | null;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function CustomerProfileForm({
  userName,
  userEmail,
  userPhone,
  countryCode,
  initialAvatarUrl,
}: CustomerProfileFormProps) {
  const router = useRouter();

  // -- Avatar state --
  const [avatarUrl, setAvatarUrl] = useState<string | null>(
    initialAvatarUrl,
  );
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [isSavingAvatar, setIsSavingAvatar] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);

  // -- Handlers --------------------------------------------------------

  const openPicker = useCallback((): void => {
    if (isSavingAvatar) {
      return;
    }
    setAvatarError(null);
    setIsPickerOpen(true);
  }, [isSavingAvatar]);

  /**
   * Fires when the picker confirms a selection.
   *
   * In `single` mode the picker calls this immediately on tile click
   * and closes itself -- there is no separate confirm step. The
   * function is async because it awaits `updateAvatar`; the picker
   * does not await it (its `onSelect` type is `void`), so the modal
   * close and the avatar save proceed in parallel. The `isSavingAvatar`
   * flag keeps the button state honest while the PATCH is in flight.
   */
  const handlePickerSelect = useCallback(
    async (assets: readonly MediaAsset[]): Promise<void> => {
      const asset = assets[0];
      if (asset === undefined) {
        // Picker contract guarantees a non-empty array in single
        // mode, but the guard costs nothing and prevents a runtime
        // crash if the contract ever changes.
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
    },
    [router],
  );

  const handleRemoveAvatar = useCallback(async (): Promise<void> => {
    if (isSavingAvatar) {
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
  }, [isSavingAvatar, router]);

  // -- Render ----------------------------------------------------------

  return (
    <>
      {/* -- Profile photo -- */}
      <section
        className={styles.section}
        aria-labelledby="profile-photo-heading"
      >
        <h2 id="profile-photo-heading" className={styles.sectionTitle}>
          Profile photo
        </h2>
        <p className={styles.help}>
          This appears next to your name in the header and on the
          reviews you write. Changes save immediately.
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
              disabled={isSavingAvatar}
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
                disabled={isSavingAvatar}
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

      {/* -- Display name -- */}
      <section
        className={styles.section}
        aria-labelledby="profile-name-heading"
      >
        <h2 id="profile-name-heading" className={styles.sectionTitle}>
          Display name
        </h2>
        <p className={styles.help}>
          Shown in the header and on the reviews you write.
        </p>
        <DisplayNameField initialName={userName} />
      </section>

      {/* -- Phone number (optional) -- */}
      <section
        className={styles.section}
        aria-labelledby="profile-phone-heading"
      >
        <h2 id="profile-phone-heading" className={styles.sectionTitle}>
          Phone number
        </h2>
        <p className={styles.help}>
          Optional. Shared, with your email, only with providers on a paid
          plan who receive your request. Include the country code.
        </p>
        <PhoneField initialPhone={userPhone} countryCode={countryCode} />
      </section>

      {/* -- Account details (email is read-only) -- */}
      <section
        className={styles.section}
        aria-labelledby="profile-details-heading"
      >
        <h2 id="profile-details-heading" className={styles.sectionTitle}>
          Account details
        </h2>
        <p className={styles.help}>
          Your sign-in email. Contact support to change it.
        </p>
        <dl className={styles.readonlyList}>
          <div className={styles.readonlyRow}>
            <dt className={styles.readonlyLabel}>Email</dt>
            <dd className={styles.readonlyValue}>{userEmail}</dd>
          </div>
        </dl>
      </section>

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
    </>
  );
}