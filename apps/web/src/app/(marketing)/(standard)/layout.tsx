/**
 * @businessplus/web - standard inner-page layout
 *
 * The nested route-group layout for every marketing page that is NOT
 * the homepage. `(standard)` is a route group, so its name does not
 * appear in URLs - `/catalog` continues to resolve to the page
 * inside it.
 *
 * ---------------------------------------------------------------------
 * FORCE-DYNAMIC - WHY THIS LAYOUT CANNOT BE CACHED
 * ---------------------------------------------------------------------
 *
 *   This layout reads per-request state on every render:
 *     - `getResolvedCity()` - reads `x-resolved-city-*` headers.
 *     - `getCurrentUser()`   - reads the auth cookie, calls `/auth/me`.
 *     - `getCartItemCount()` - calls `/cart` for signed-in customers.
 *     - notification fetchers - calls `/notifications/*` for every
 *       signed-in visitor (see below).
 *
 *   `force-dynamic` explicitly opts out of every cache layer. Cost:
 *   the layout re-renders on every request. That is exactly what a
 *   layout reading per-user state needs to do.
 *
 * ---------------------------------------------------------------------
 * STRUCTURE - HEADER OUTSIDE <main>
 * ---------------------------------------------------------------------
 *
 *   Composed DOM order on an inner page:
 *
 *     <div class="shell">
 *       <a href="#main-content">      <- skip link (from outer layout)
 *       <MarketingHeader />            <- chrome (this file)
 *       <main id="main-content">       <- page landmark (this file)
 *         {page content}
 *       </main>
 *       <SiteFooter />                 <- footer (this file)
 *     </div>
 *
 *   <header> is a sibling of <main>, not a descendant. Correct
 *   semantics for the skip link.
 *
 * ---------------------------------------------------------------------
 * CART COUNT - ROLE-GATED, TWO-PHASE READ
 * ---------------------------------------------------------------------
 *
 *   Phase 1 (parallel):   city + user
 *   Phase 2 (conditional): cart count + notifications, only for the
 *                          roles that need them.
 *
 *   Providers and admins never own a customer cart - asking the API
 *   on their behalf is a wasted round trip. Only `role === 'customer'`
 *   pays the cart fetch cost.
 *
 *   NOTIFICATIONS - CONDITIONAL ON SIGN-IN, NOT ON ROLE
 *
 *   Every signed-in role (customer, provider, admin) has an inbox.
 *   Unlike the cart, notifications are fetched for any signed-in
 *   user, not just customers. A signed-out visitor pays ZERO extra
 *   round-trips - the fetchers are only invoked when `user !== null`.
 *
 *   This is important: the marketing header renders on every public
 *   page (homepage, catalog, service detail, cart, faq). Firing two
 *   notification fetches on every anonymous page load would double
 *   the API surface for no benefit - anonymous visitors have no
 *   notifications to show.
 */

import type { ReactNode } from 'react';

import type { Notification } from '@businessplus/shared-types';

import { MarketingHeader } from '../../../components/MarketingHeader';
import { ProviderHeader } from '../../../components/provider/ProviderHeader';
import type { CategoryLink } from '../../../components/marketing/CategoriesMenu';
import { fetchCategories } from '../../../lib/catalog';
import { SiteFooter } from '../../../components/marketing/SiteFooter';
import { getCurrentUser } from '../../../lib/auth';
import { getCartItemCount } from '../../../lib/cart';
import { getResolvedCity } from '../../../lib/city';
import {
  fetchNotifications,
  fetchUnreadCount,
} from '../../../lib/notifications';

import styles from './layout.module.css';

// -----------------------------------------------------------------------------
// Rendering mode
// -----------------------------------------------------------------------------

export const dynamic = 'force-dynamic';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * How many recent unread notifications the bell dropdown receives.
 * Matches the provider header's `RECENT_NOTIFICATIONS_LIMIT` - the
 * two bells should feel identical.
 */
const RECENT_NOTIFICATIONS_LIMIT = 5;

// -----------------------------------------------------------------------------
// Layout
// -----------------------------------------------------------------------------

interface StandardLayoutProps {
  readonly children: ReactNode;
}

export default async function StandardLayout({
  children,
}: StandardLayoutProps) {
  // Phase 1 - independent reads, run concurrently.
  const [city, user] = await Promise.all([
    getResolvedCity(),
    getCurrentUser(),
  ]);

  // Phase 2 - conditional reads, gated on signed-in state.
  //
  // Cart: only customers own a cart.
  // Notifications: any signed-in role.
  //
  // Both are resolved in parallel when possible. `getCartItemCount`
  // and the notification fetchers are independent; running them
  // concurrently halves the wall-clock cost of a signed-in page load.
  const cartCountPromise: Promise<number> =
    user?.role === 'customer' ? getCartItemCount() : Promise.resolve(0);

  const unreadCountPromise: Promise<number | null> =
    user !== null ? fetchUnreadCount() : Promise.resolve(null);

  const recentNotificationsPromise: Promise<readonly Notification[]> =
    user !== null
      ? fetchNotifications({
          pageSize: RECENT_NOTIFICATIONS_LIMIT,
          unreadOnly: true,
        }).then((result) => result?.items ?? [])
      : Promise.resolve([]);

  // "Categories" dropdown -- only the signed-out header shows that item.
  // A failed read falls back to the plain link, never breaks the page.
  const categoriesPromise: Promise<readonly CategoryLink[]> =
    user === null
      ? fetchCategories()
          .then((list) => list.map((c) => ({ name: c.name, slug: c.slug })))
          .catch(() => [])
      : Promise.resolve([]);

  const [cartCount, unreadCountResult, recentNotifications, categories] =
    await Promise.all([
      cartCountPromise,
      unreadCountPromise,
      recentNotificationsPromise,
      categoriesPromise,
    ]);

  // Tolerate null from the count fetch - a signed-out mid-request
  // state or an API hiccup yields a bell with zero count rather than
  // a crashed page.
  const unreadCount = unreadCountResult ?? 0;

  return (
    <div className={styles.shell}>
      {/* Providers keep their own chrome (Dashboard / Leads / Quotations
          / Reviews / Profile) on shared pages such as /account/orders,
          /account/profile and /notifications, instead of the customer
          header with its cart. */}
      {user?.role === 'provider' ? (
        <ProviderHeader
          userName={user.name}
          userAvatarUrl={user.avatarUrl}
          unreadCount={unreadCount}
          recentNotifications={recentNotifications}
        />
      ) : (
        <MarketingHeader
          cityName={city.name}
          citySlug={city.slug}
          currentUser={user}
          cartCount={cartCount}
          unreadCount={unreadCount}
          recentNotifications={recentNotifications}
          categories={categories}
        />
      )}

      <main id="main-content" className={styles.main}>
        {children}
      </main>

      <SiteFooter />
    </div>
  );
}