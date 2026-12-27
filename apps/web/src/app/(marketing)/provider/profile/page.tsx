/**
 * @businessplus/web - provider profile editor page
 *
 * Renders `/provider/profile` -- the provider's own settings page.
 * Loads the profile, the full grouped city list, and the current
 * city's service catalog; hands all four inputs to the Client
 * Component form (`ProviderProfileForm`) which owns the interactive
 * state.
 *
 * ---------------------------------------------------------------------
 * SCOPE
 * ---------------------------------------------------------------------
 *
 *   In:
 *     - Auth gate (role checked by the provider layout; re-narrowed
 *       here for TypeScript's benefit)
 *     - Page header with the provider's name + tier badge
 *     - A single Client Component form with:
 *         - Profile photo (avatar upload -- writes immediately)
 *         - Base city (grouped picker: countries as optgroups)
 *         - Services offered (checkbox grid, filtered by city)
 *         - Service radius (number input, optional)
 *         - Status (Active / Paused radio)
 *     - Save + Cancel actions wired through the Server Action
 *
 *   Out (deferred):
 *     - Precise address / geocoding. The API derives `location` from
 *       the selected city's center when the client omits it. A future
 *       slice adds an address input + server-side geocode.
 *     - Portfolio uploads (multiple work photos). The single avatar
 *       photo is now live; a portfolio grid is a separate feature.
 *     - Business name / bio editing. Not yet on the write contract.
 *     - Password change / account settings. Those live with the auth
 *       module, not the provider domain.
 *
 * ---------------------------------------------------------------------
 * DATA LOADING -- THREE PARALLEL READS, ONE DEPENDENT READ
 * ---------------------------------------------------------------------
 *
 *   Phase 1 (parallel):
 *     - `getCurrentUser()`              -- React.cache hit from layout
 *     - `fetchProviderProfile()`        -- the provider's own profile
 *     - `fetchAllCitiesGrouped()`       -- countries + cities grouped
 *
 *   Phase 2 (dependent on the profile):
 *     - `fetchServicesForCityAction(currentCitySlug)`  -- the service
 *       list for the provider's CURRENT city. The API's catalog
 *       endpoint filters by slug, not id, so we resolve the slug
 *       from the grouped city list.
 *
 *   Every failure degrades gracefully:
 *     - No profile      -> `redirect('/')`. The layout already
 *                          gated role; a missing profile here means
 *                          a data-integrity issue.
 *     - No cities       -> empty picker; the form shows a warning.
 *     - No services     -> empty services grid; the form renders the
 *                          "no services available in this city"
 *                          message.
 *
 * ---------------------------------------------------------------------
 * WHY A SEPARATE CLIENT COMPONENT
 * ---------------------------------------------------------------------
 *
 *   The editor is highly interactive: the services grid re-fetches
 *   when the city changes; the save button tracks dirty state;
 *   cancel reverts to the last-saved profile; the avatar upload
 *   commits immediately. All of that requires client state
 *   (`useState`), which means the form must be a Client Component.
 *
 *   The page stays a Server Component so the initial data loads on
 *   the server (no waterfall, no loading spinner on first paint)
 *   and the entire form's initial state ships as serialized props.
 *
 *   The split also keeps the RSC boundary narrow: only the form's
 *   bundle goes to the client, not the layout or the page chrome.
 *
 * ---------------------------------------------------------------------
 * AVATAR -- WHERE `initialAvatarUrl` COMES FROM
 * ---------------------------------------------------------------------
 *
 *   `avatarUrl` lives on the `User` document, not on
 *   `ProviderProfile`. That is why the form receives TWO identity
 *   props that look related but come from different sources:
 *
 *     - `userName`       -- from `getCurrentUser().name` (the User)
 *     - `initialAvatarUrl` -- from `getCurrentUser().avatarUrl`
 *                             (the User)
 *
 *   Both are already in scope -- `getCurrentUser()` runs at the top
 *   of this page and is React.cache-wrapped, so the layout and this
 *   page pay the API cost at most once per request. No additional
 *   fetch is needed.
 *
 *   The avatar can be:
 *     - `null`                      -- no avatar set, render initials
 *     - a Cloudinary public_id      -- uploaded through this page
 *     - an absolute URL             -- a Google OAuth `picture` claim
 *
 *   The `UserAvatar` component inside the form handles all three.
 *
 * ---------------------------------------------------------------------
 * THE CURRENT CITY'S SLUG -- RESOLVED SERVER-SIDE
 * ---------------------------------------------------------------------
 *
 *   The profile stores `cityId` (ObjectId). The catalog endpoint
 *   filters by `city.slug` (string). This page resolves the slug by
 *   finding the profile's city inside the grouped list. If the id
 *   is not found in the grouped list (city was deactivated between
 *   profile fetch and cities fetch, or the profile was manually
 *   corrupted), we fall back to an empty service list rather than
 *   crashing. The form's warning covers the UX.
 */

import type { Metadata } from 'next';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import type { City, ServiceCardData } from '@businessplus/shared-types';

import { ProviderProfileForm } from '../../../../components/provider/ProviderProfileForm';
import { fetchServicesForCityAction } from '../../../../lib/actions/catalog.action';
import { getCurrentUser } from '../../../../lib/auth';
import { findCityBySlug, getDefaultCity } from '../../../../lib/cities';
import { fetchAllCitiesGrouped } from '../../../../lib/geo';
import { fetchProviderProfile } from '../../../../lib/provider';

import styles from './page.module.css';

/**
 * ISO country of the visitor's selected city (the `bp_city` cookie),
 * falling back to the default city. Used as the phone field's default
 * dial code (Dubai -> AE -> +971).
 */
async function selectedCountryCode(): Promise<string> {
  const slug = (await cookies()).get('bp_city')?.value;
  const city = slug !== undefined ? findCityBySlug(slug) : null;
  return (city ?? getDefaultCity()).countryCode;
}

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Provider Profile',
  description:
    'Manage your profile photo, base city, offered services, service ' +
    'radius, and availability status.',
};

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function ProviderProfilePage() {
  // Re-narrow the user for TypeScript. The provider layout already
  // gated role; this branch is unreachable in practice.
  const user = await getCurrentUser();
  if (user === null || user.role !== 'provider') {
    redirect('/');
  }

  const countryCode = await selectedCountryCode();

  // Phase 1 -- three parallel reads.
  const [profile, cityGroups] = await Promise.all([
    fetchProviderProfile(),
    fetchAllCitiesGrouped(),
  ]);

  if (profile === null) {
    // The layout gate passed but the profile fetch returned null --
    // session dropped mid-render, or the profile was deleted by
    // an admin. Send the visitor home rather than render a broken
    // shell.
    redirect('/');
  }

  // Resolve the current city from the grouped list so we can fetch
  // its services. See "THE CURRENT CITY'S SLUG" in the file header.
  const currentCity: City | null = findCityById(cityGroups, profile.cityId);

  // Phase 2 -- dependent read. Fetches the service catalog for the
  // provider's current city. Runs as a Server Action (imported into
  // the Server Component as a plain async function). Returns `[]` on
  // any failure -- see the action's header.
  const currentServices: readonly ServiceCardData[] =
    currentCity === null
      ? []
      : await fetchServicesForCityAction(currentCity.slug);

  return (
    <div className="container">
      <header className={styles.header}>
        <h1 className={styles.title}>Profile settings</h1>
        <p className={styles.subtitle}>
          Update your profile photo, base city, services, and
          availability. Changes take effect immediately and affect
          which leads you receive.
        </p>
      </header>

      <ProviderProfileForm
        userName={user.name}
        initialAvatarUrl={user.avatarUrl}
        userPhone={user.phone}
        countryCode={countryCode}
        initialProfile={profile}
        cityGroups={cityGroups}
        initialServices={currentServices}
      />
    </div>
  );
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Find a city by its ObjectId inside the grouped city list. Returns
 * `null` when the id is not present in any group -- see "THE CURRENT
 * CITY'S SLUG" in the file header.
 */
function findCityById(
  cityGroups: readonly { readonly cities: readonly City[] }[],
  cityId: string,
): City | null {
  for (const group of cityGroups) {
    for (const city of group.cities) {
      if (city.id === cityId) {
        return city;
      }
    }
  }
  return null;
}