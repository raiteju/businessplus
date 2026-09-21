/**
 * @businessplus/web — homepage layout
 *
 * The shell for the homepage route (`/`). Renders the `<main>` page
 * landmark and the shared `<SiteFooter />` around the homepage's own
 * content.
 *
 * ═════════════════════════════════════════════════════════════════════
 * FORCE-DYNAMIC — WHY THIS LAYOUT CANNOT BE CACHED
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The homepage renders `<HeroBanner />`, which reads per-request
 *   state on every render:
 *
 *     - `getResolvedCity()`  — reads `x-resolved-city-*` headers.
 *     - `getCurrentUser()`    — reads the auth cookie, calls
 *                               `/auth/me`.
 *     - `getCartItemCount()` — calls `/cart` for signed-in
 *                               customers.
 *
 *   Those reads make the tree dynamic in Next.js terms, but the same
 *   Next.js 16 cache behavior that affected `(standard)/layout.tsx`
 *   applies here: the RSC render cache survives navigation. The
 *   header on the homepage showed "Quote Cart (0)" while the
 *   service-detail page (a `(standard)` route) correctly showed
 *   "Quote Cart (12)".
 *
 *   `force-dynamic` opts the entire `(homepage)` route group out of
 *   every cache layer. It complements the same directive already
 *   present on `(standard)/layout.tsx` — both groups read per-user
 *   state and both need to re-render per request.
 *
 *   The cost is that the layout re-renders on every request. That is
 *   exactly what a layout hosting a `HeroBanner` with an auth-aware
 *   cart badge needs to do.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY THIS FILE EXISTS AT ALL
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The outer `(marketing)/layout.tsx` used to wrap every marketing
 *   page in a single `<main>` and render `<SiteFooter />` once at the
 *   bottom. That arrangement forced `<MarketingHeader />` (rendered
 *   by `(standard)/layout.tsx`) to appear INSIDE `<main>` — a
 *   semantic problem, and a real one for the skip link.
 *
 *   The fix removed `<main>` and `<SiteFooter />` from the outer
 *   layout and pushed them into each group layout. This file supplies
 *   them for the homepage.
 *
 *   Why a route group `(homepage)` rather than a `page.tsx` that
 *   renders its own `<main>`: pages should render CONTENT, layouts
 *   should render CHROME. One layout, one shell.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ROUTE RESOLUTION
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Route groups in parentheses do not appear in URLs. So:
 *
 *     app/(marketing)/(homepage)/page.tsx  →  GET /  ✓
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY NO HEADER HERE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The homepage's header is embedded in the hero banner — see
 *   `HeroBanner.tsx`, which renders `<HeroNav />` as part of the blue
 *   gradient composition. That is why this layout has no
 *   `<MarketingHeader />` mounted above the content, unlike the
 *   standard group's layout.
 *
 *   If the design later asks for a persistent 2-tier header above
 *   the homepage hero as well, adding it here is a two-line change
 *   plus a `Promise.all` fetch — same shape as the standard layout.
 */

import type { ReactNode } from 'react';

import { SiteFooter } from '../../../components/marketing/SiteFooter';

import styles from './layout.module.css';

// ─────────────────────────────────────────────────────────────────────────────
// Rendering mode
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Force per-request rendering. See "FORCE-DYNAMIC — WHY THIS LAYOUT
 * CANNOT BE CACHED" in the file header.
 */
export const dynamic = 'force-dynamic';

// ─────────────────────────────────────────────────────────────────────────────
// Layout
// ─────────────────────────────────────────────────────────────────────────────

interface HomepageLayoutProps {
  readonly children: ReactNode;
}

export default function HomepageLayout({
  children,
}: HomepageLayoutProps) {
  return (
    <div className={styles.shell}>
      <main id="main-content" className={styles.main}>
        {children}
      </main>
      <SiteFooter />
    </div>
  );
}