/**
 * @businessplus/web - account profile page
 *
 * Renders `/account/profile` -- the signed-in user's account settings.
 * Today the page surfaces the profile photo (upload + remove) and
 * shows the account's display name and email as read-only text.
 *
 * ---------------------------------------------------------------------
 * ROUTE PLACEMENT -- (standard), NOT (auth)
 * ---------------------------------------------------------------------
 *
 *   `/account/profile` is a signed-in page, not an auth-page. It
 *   belongs in `(standard)` so it inherits the marketing chrome
 *   (header with search, city picker, bell, avatar menu; footer)
 *   that every other signed-in surface carries.
 *
 *   `(auth)` is reserved for chrome-less pages that mount
 *   `AuthModal` -- `/login`, `/register`, `/signup`. A signed-in
 *   settings page has nothing to do with that group.
 *
 * ---------------------------------------------------------------------
 * ROLE -- ANY SIGNED-IN USER
 * ---------------------------------------------------------------------
 *
 *   The avatar, display name, and email are all User-level fields --
 *   not role-specific. Both customers and providers can change their
 *   avatar here. Providers who want their provider-specific settings
 *   (base city, services, radius, availability) visit
 *   `/provider/profile` instead; the two pages are complementary,
 *   not competing.
 *
 *   No role gate beyond "signed in". A provider who types this URL
 *   sees a working page rather than a redirect to nowhere.
 *
 * ---------------------------------------------------------------------
 * WHY getCurrentUser CAN BE CALLED AGAIN HERE
 * ---------------------------------------------------------------------
 *
 *   `getCurrentUser()` is wrapped in `React.cache()` (see
 *   `lib/auth.ts`). The `(standard)` layout already calls it; this
 *   page's call is a cache hit within the same request -- zero
 *   additional HTTP requests. The only cost is the function-call
 *   overhead, which is negligible.
 *
 *   When the page renders, it receives the same `OwnProfile` object
 *   the layout saw. That means the `initialAvatarUrl` prop passed
 *   into the form is always in sync with what the header is showing.
 *
 * ---------------------------------------------------------------------
 * WHY A NULL USER REDIRECTS TO `/` AND NOT TO `/login`
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as the provider layout: auth is modal-only on
 *   this app. There is no `/login` page to send a signed-out
 *   visitor to (the hybrid-auth work added one, but it exists as a
 *   direct-URL surface, not as the canonical signed-out destination).
 *   The homepage has the "Sign In" button that opens the modal.
 *
 *   A user who bookmarks `/account/profile` and visits it while
 *   signed out lands on the homepage. They click "Sign In", complete
 *   the modal, and navigate back manually. Same posture as
 *   `/provider/*`.
 *
 * ---------------------------------------------------------------------
 * IMPORT DEPTH -- FIVE LEVELS UP
 * ---------------------------------------------------------------------
 *
 *   This file lives at:
 *     apps/web/src/app/(marketing)/(standard)/account/profile/page.tsx
 *
 *   To reach src/lib/* (or src/components/*), the relative path climbs:
 *     profile -> account -> (standard) -> (marketing) -> app -> src
 *   That is five `../`. A sixth level lands at `apps/web/`, which has
 *   no `lib/` or `components/` directory and produces module-not-found
 *   errors.
 *
 * ---------------------------------------------------------------------
 * SERVER COMPONENT
 * ---------------------------------------------------------------------
 *
 *   No `'use client'`. The interactive sub-tree (avatar picker) is
 *   isolated to `<CustomerProfileForm>`. The page itself is a pure
 *   server-rendered wrapper.
 */

import type { Metadata } from 'next';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { CustomerProfileForm } from '../../../../../components/marketing/CustomerProfileForm';
import { getCurrentUser } from '../../../../../lib/auth';
import { findCityBySlug, getDefaultCity } from '../../../../../lib/cities';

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
  title: 'Account profile',
  description:
    'Manage your profile photo and view your account details.',
};

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function AccountProfilePage() {
  const user = await getCurrentUser();
  if (user === null) {
    redirect('/');
  }

  const countryCode = await selectedCountryCode();

  return (
    <div className="container">
      <header className={styles.header}>
        <h1 className={styles.title}>Account profile</h1>
        <p className={styles.subtitle}>
          Update your profile photo and review the details on file for
          your account.
        </p>
      </header>

      <div className={styles.card}>
        <CustomerProfileForm
          userName={user.name}
          userEmail={user.email}
          userPhone={user.phone}
          countryCode={countryCode}
          initialAvatarUrl={user.avatarUrl}
        />
      </div>
    </div>
  );
}