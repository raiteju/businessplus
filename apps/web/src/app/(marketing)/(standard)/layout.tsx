/**
 * @businessplus/web — standard inner-page layout
 *
 * The nested route-group layout for every marketing page that is NOT
 * the homepage. `(standard)` is a route group, so its name does not
 * appear in URLs — `/catalog` continues to resolve to the page
 * inside it.
 *
 * ═════════════════════════════════════════════════════════════════════
 * FORCE-DYNAMIC — WHY THIS LAYOUT CANNOT BE CACHED
 * ═════════════════════════════════════════════════════════════════════
 *
 *   This layout reads per-request state on every render:
 *     - `getResolvedCity()` — reads `x-resolved-city-*` headers.
 *     - `getCurrentUser()`   — reads the auth cookie, calls `/auth/me`.
 *     - `getCartItemCount()` — calls `/cart` for signed-in customers.
 *
 *   Those reads make the layout dynamic in Next.js terms, but
 *   empirically in Next.js 16 the RSC render cache for a layout
 *   survived `router.refresh()` — the header showed a stale
 *   `cartCount` even after the mutation. `force-dynamic` explicitly
 *   opts out of every cache layer. Cost: the layout re-renders on
 *   every request. That is exactly what a layout reading per-user
 *   state needs to do.
 *
 * ═════════════════════════════════════════════════════════════════════
 * STRUCTURE — HEADER OUTSIDE <main>
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Composed DOM order on an inner page:
 *
 *     <div class="shell">
 *       <a href="#main-content">      ← skip link (from outer layout)
 *       <MarketingHeader />            ← chrome (this file)
 *       <main id="main-content">       ← page landmark (this file)
 *         {page content}
 *       </main>
 *       <SiteFooter />                 ← footer (this file)
 *     </div>
 *
 *   <header> is a sibling of <main>, not a descendant. Correct
 *   semantics for the skip link.
 *
 * ═════════════════════════════════════════════════════════════════════
 * CART COUNT — ROLE-GATED, TWO-PHASE READ
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Phase 1 (parallel):   city + user
 *   Phase 2 (conditional): cart count, only for signed-in customers
 *
 *   Providers and admins never own a customer cart — asking the API
 *   on their behalf is a wasted round trip. Only `role === 'customer'`
 *   pays the fetch cost.
 */

import type { ReactNode } from 'react';

import { MarketingHeader } from '../../../components/MarketingHeader';
import { SiteFooter } from '../../../components/marketing/SiteFooter';
import { getCurrentUser } from '../../../lib/auth';
import { getCartItemCount } from '../../../lib/cart';
import { getResolvedCity } from '../../../lib/city';

import styles from './layout.module.css';

// ─────────────────────────────────────────────────────────────────────────────
// Rendering mode
// ─────────────────────────────────────────────────────────────────────────────

export const dynamic = 'force-dynamic';

// ─────────────────────────────────────────────────────────────────────────────
// Layout
// ─────────────────────────────────────────────────────────────────────────────

interface StandardLayoutProps {
  readonly children: ReactNode;
}

export default async function StandardLayout({
  children,
}: StandardLayoutProps) {
  // Phase 1 — independent reads, run concurrently.
  const [city, user] = await Promise.all([
    getResolvedCity(),
    getCurrentUser(),
  ]);

  // Phase 2 — conditional read, gated on role.
  const cartCount =
    user?.role === 'customer' ? await getCartItemCount() : 0;

  return (
    <div className={styles.shell}>
      <MarketingHeader
        cityName={city.name}
        currentUser={user}
        cartCount={cartCount}
      />

      <main id="main-content" className={styles.main}>
        {children}
      </main>

      <SiteFooter />
    </div>
  );
}