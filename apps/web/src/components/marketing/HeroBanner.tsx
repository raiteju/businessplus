/**
 * @businessplus/web — homepage hero banner
 *
 * Server Component. Renders five stacked visual sections on the
 * shared blue gradient. Delegates the two interactive pieces — nav
 * row and popular-searches strip — to Client Components.
 *
 * ═════════════════════════════════════════════════════════════════════
 * THREE READS — CITY, USER, CART COUNT
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `getCurrentUser()` reads the session cookies via `next/headers`
 *   and calls `GET /auth/me`. Returns `OwnProfile` or `null`.
 *
 *   `getResolvedCity()` reads the `x-resolved-city-*` request headers
 *   set by `proxy.ts`.
 *
 *   `getCartItemCount()` reads the authenticated cart via `GET /cart`.
 *   Role-gated: only `role === 'customer'` pays the fetch cost.
 *
 *   Phase 1 (parallel):    city + user
 *   Phase 2 (conditional): cart count — depends on `user.role`.
 *
 *   All reads run HERE because this is a Server Component and
 *   `HeroNav` is a Client Component.
 *
 * ═════════════════════════════════════════════════════════════════════
 * CART COUNT — DELEGATED TO `lib/cart.ts`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The `GET /cart` response shape from the API is nested one level
 *   deeper than the shared-types `Cart` contract. `lib/cart.ts`
 *   unwraps it defensively. This file has no knowledge of that
 *   wrapper — it just consumes the primitive.
 */

import { getCurrentUser } from '../../lib/auth';
import { getCartItemCount } from '../../lib/cart';
import { getResolvedCity } from '../../lib/city';

import { HeroNav } from './HeroNav';
import { PopularSearches } from './PopularSearches';

import styles from './HeroBanner.module.css';

// ─────────────────────────────────────────────────────────────────────────────
// Public component
// ─────────────────────────────────────────────────────────────────────────────

export async function HeroBanner() {
  // Phase 1 — independent Server-side reads, run in parallel.
  const [city, user] = await Promise.all([
    getResolvedCity(),
    getCurrentUser(),
  ]);

  // Phase 2 — conditional read, gated on role. Providers and admins
  // never own a customer cart; asking the API on their behalf would
  // be a wasted round trip that always returns null (or 401).
  const cartCount =
    user?.role === 'customer' ? await getCartItemCount() : 0;

  return (
    <section className={styles.root}>
      <SkylineSVG className={styles.skyline} />

      <div className={styles.content}>
        {/* ── Section 1: nav row (Client Component) ── */}
        <div className="container">
          <HeroNav
            cityName={city.name}
            currentUser={user}
            cartCount={cartCount}
          />
        </div>

        {/* ── Section 2: headline ── */}
        <div className={`container ${styles.headlineWrap}`}>
          <h1 className={styles.headline}>
            Get genuine quotations directly from verified service providers
          </h1>
        </div>

        {/* ── Section 3: search cluster ── */}
        <div className={`container ${styles.searchWrap}`}>
          <form
            className={styles.searchCluster}
            role="search"
            aria-label="Find a service"
            action="/catalog"
            method="get"
          >
            <label className={styles.searchSegment}>
              <span className="visually-hidden">Search services</span>
              <SearchIcon className={styles.searchIcon} />
              <input
                type="search"
                name="q"
                placeholder="What are you looking for?"
                className={styles.searchInput}
                autoComplete="off"
              />
            </label>

            <span className={styles.searchDivider} aria-hidden="true" />

            <label className={styles.locationSegment}>
              <span className="visually-hidden">Location</span>
              <LocationIcon className={styles.locationIcon} />
              <input
                type="text"
                name="city"
                defaultValue={city.name}
                className={styles.locationInput}
                autoComplete="off"
              />
            </label>

            <button type="submit" className={styles.searchSubmit}>
              Start Now
            </button>
          </form>
        </div>

        {/* ── Section 4: popular searches (Client Component) ── */}
        <PopularSearches />
      </div>

      {/* ── Section 5: signup band ── */}
      <SignupBand />
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Sub-section: signup band
// ─────────────────────────────────────────────────────────────────────────────

function SignupBand() {
  return (
    <div className={styles.signupBand}>
      <div className={`container ${styles.signupInner}`}>
        <p className={styles.signupText}>
          Create an account to enjoy more exclusive features
        </p>
        <a href="/register" className={styles.signupCta}>
          Sign up Now
        </a>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Decorative: skyline silhouette
// ─────────────────────────────────────────────────────────────────────────────

function SkylineSVG({ className }: { readonly className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 1440 200"
      preserveAspectRatio="xMidYMax slice"
      fill="currentColor"
      aria-hidden="true"
    >
      <path
        d={
          'M0,200 L0,140 L40,140 L40,120 L60,120 L60,140 L90,140 L90,100 ' +
          'L110,100 L110,140 L140,140 L140,90 L160,90 L160,60 L180,60 ' +
          'L180,90 L200,90 L200,130 L230,130 L230,110 L250,110 L250,130 ' +
          'L290,130 L290,80 L310,80 L310,130 L340,130 L340,100 L370,100 ' +
          'L370,70 L390,70 L390,100 L420,100 L420,140 L450,140 L450,120 ' +
          'L480,120 L480,80 L500,80 L500,50 L520,50 L520,80 L540,80 ' +
          'L540,120 L570,120 L570,100 L600,100 L600,130 L630,130 L630,110 ' +
          'L660,110 L660,80 L680,80 L680,110 L710,110 L710,140 L740,140 ' +
          'L740,120 L770,120 L770,90 L790,90 L790,60 L810,60 L810,90 ' +
          'L830,90 L830,120 L860,120 L860,100 L890,100 L890,140 L920,140 ' +
          'L920,120 L950,120 L950,90 L980,90 L980,120 L1010,120 L1010,140 ' +
          'L1040,140 L1040,110 L1070,110 L1070,80 L1090,80 L1090,110 ' +
          'L1120,110 L1120,140 L1150,140 L1150,120 L1180,120 L1180,90 ' +
          'L1210,90 L1210,120 L1240,120 L1240,140 L1280,140 L1280,110 ' +
          'L1310,110 L1310,80 L1330,80 L1330,110 L1360,110 L1360,140 ' +
          'L1390,140 L1390,120 L1420,120 L1420,140 L1440,140 L1440,200 Z'
        }
      />
    </svg>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Inline icons (Lucide paths, MIT)
// ─────────────────────────────────────────────────────────────────────────────

interface IconProps {
  readonly className?: string;
}

function SearchIcon({ className }: IconProps) {
  return (
    <svg
      className={className}
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );
}

function LocationIcon({ className }: IconProps) {
  return (
    <svg
      className={className}
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
      <circle cx="12" cy="10" r="3" />
    </svg>
  );
}