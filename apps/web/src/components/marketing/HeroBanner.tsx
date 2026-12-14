/**
 * @businessplus/web — homepage hero banner
 *
 * Server Component. Renders five stacked visual sections on the
 * shared blue gradient. Delegates the two interactive pieces — nav
 * row and popular-searches strip — to Client Components.
 *
 * ═════════════════════════════════════════════════════════════════════
 * FOUR READS — CITY, USER, COUNTRIES, CART COUNT
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `getCurrentUser()` reads the session cookies via `next/headers`
 *   and calls `GET /auth/me`. Returns `OwnProfile` or `null`.
 *
 *   `getResolvedCity()` reads the `x-resolved-city-*` request headers
 *   set by `proxy.ts`.
 *
 *   `fetchCountries()` reads the geo country list — used for the
 *   skyline resolution (below). Cached for an hour under the `'geo'`
 *   tag.
 *
 *   `getCartItemCount()` reads the authenticated cart via `GET /cart`.
 *   Role-gated: only `role === 'customer'` pays the fetch cost.
 *
 *   Phase 1 (parallel):    city + user + countries
 *   Phase 2 (conditional): cart count — depends on `user.role`.
 *
 * ═════════════════════════════════════════════════════════════════════
 * CONFIG-DRIVEN STRINGS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Five strings come from the `HomepageConfig` singleton (fetched by
 *   the parent page and passed as props):
 *
 *     heroHeadlineTemplate     — the <h1>, template-substituted
 *     heroSearchPlaceholder    — the search input's placeholder
 *     heroCtaLabel             — the search form's submit button
 *     signupBandText           — the signup band's left-hand line
 *     signupBandCtaLabel       — the signup band's button label
 *
 *   The component reads them as individual string props rather than a
 *   sliced config object — the same discipline the parent page uses
 *   for the other sections.
 *
 * ═════════════════════════════════════════════════════════════════════
 * THE {city} PLACEHOLDER — SUBSTITUTION RULE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `heroHeadlineTemplate` may contain the literal token `{city}`.
 *   This component substitutes it at render time. The rules:
 *
 *     1. Replace every `{city}` with the visitor's resolved city
 *        name (e.g. "Dubai", "New York") when the city is a
 *        SUPPORTED launch market.
 *
 *     2. Replace every `{city}` with the EMPTY STRING when the city
 *        is unsupported — the visitor is in Saskatoon, the platform
 *        does not serve Saskatoon, and the headline should not make
 *        a false local claim.
 *
 *     3. After substitution, collapse runs of whitespace to single
 *        spaces and trim leading/trailing whitespace. Consequence:
 *        "…providers in {city}" with an unsupported city becomes
 *        "…providers in" (trailing space removed) rather than
 *        "…providers in " with a stray space.
 *
 *     4. If the template contains no `{city}` token, the string
 *        renders verbatim — no substitution, no whitespace
 *        normalization.
 *
 *   See `packages/shared-types/src/homepage-config.ts`
 *   "THE {city} PLACEHOLDER" for the operator-facing contract.
 *
 * ═════════════════════════════════════════════════════════════════════
 * SKYLINE — COUNTRY-SCOPED, WITH A HARDCODED FALLBACK
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The hero band carries a decorative skyline silhouette at its
 *   bottom edge. Two possible sources:
 *
 *     1. COUNTRY-SPECIFIC. Each country can carry a `skylinePublicId`
 *        (a Cloudinary public ID for a country-branded silhouette).
 *        When the visitor's resolved city maps to a country that has
 *        one, that asset renders.
 *
 *     2. HARDCODED FALLBACK. When the visitor's city is unsupported,
 *        when no country match is found, or when the resolved country
 *        has no skyline art yet, the ORIGINAL inline `SkylineSVG`
 *        renders.
 *
 * ═════════════════════════════════════════════════════════════════════
 * CART COUNT — DELEGATED TO `lib/cart.ts`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The `GET /cart` response shape from the API is nested one level
 *   deeper than the shared-types `Cart` contract. `lib/cart.ts`
 *   unwraps it defensively.
 */

import { getCurrentUser } from '../../lib/auth';
import { getCartItemCount } from '../../lib/cart';
import { fetchCategories } from '../../lib/catalog';
import { getResolvedCity } from '../../lib/city';
import { findCityBySlug } from '../../lib/cities';
import { fetchCountries } from '../../lib/geo';

import { HeroNav } from './HeroNav';
import type { CategoryLink } from './CategoriesMenu';
import { HeroSkyline } from './HeroSkyline';
import { PopularSearches } from './PopularSearches';

import styles from './HeroBanner.module.css';

// ─────────────────────────────────────────────────────────────────────────────
// Placeholder substitution
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Substitute the `{city}` placeholder in a homepage-config template.
 *
 * `cityName` is the visitor's resolved city name when the resolved
 * market is a SUPPORTED launch market, or `null` when it is not. The
 * `null` case collapses the token to an empty string — the headline
 * should not make a false local claim for a visitor in a market the
 * platform does not serve.
 *
 * After substitution the string is whitespace-normalized: runs of
 * whitespace collapse to single spaces, and leading/trailing
 * whitespace is trimmed. That cleanup is what turns
 * `"…providers in "` (from an unsupported-city substitution) into
 * `"…providers in"` — no stray trailing space.
 *
 * If the template contains no `{city}` token, it is returned
 * verbatim. The whitespace normalization is skipped in that case:
 * the operator typed a string with no placeholder, so their
 * spacing is preserved exactly.
 *
 * Pure function. Extracted so a future test can exercise the four
 * cases (supported / unsupported / no-token / multiple tokens)
 * without booting the whole hero band.
 */
function substituteCityPlaceholder(
  template: string,
  cityName: string | null,
): string {
  // Shape 4: no placeholder. Return verbatim.
  if (!template.includes('{city}')) {
    return template;
  }

  // Shapes 1–3: substitute every occurrence, then normalize.
  // The regex uses the global flag so a template that somehow
  // contains the token twice replaces both; `{}` are escaped
  // because `{` is a regex quantifier opener.
  const substituted = template.replace(/\{city\}/g, cityName ?? '');

  // Collapse whitespace runs and trim. See rule 3 in the file
  // header.
  return substituted.replace(/\s+/g, ' ').trim();
}

// ─────────────────────────────────────────────────────────────────────────────
// Props
// ─────────────────────────────────────────────────────────────────────────────

export interface HeroBannerProps {
  /**
   * The hero `<h1>` template. May contain the `{city}` placeholder.
   * See "THE {city} PLACEHOLDER" in the file header for the
   * substitution rules this component applies.
   */
  readonly heroHeadlineTemplate: string;

  /** Placeholder shown inside the search input. */
  readonly heroSearchPlaceholder: string;

  /** Label on the search form's submit button. */
  readonly heroCtaLabel: string;

  /** The signup band's left-hand line. */
  readonly signupBandText: string;

  /** Label on the signup band's CTA button. */
  readonly signupBandCtaLabel: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Public component
// ─────────────────────────────────────────────────────────────────────────────

export async function HeroBanner({
  heroHeadlineTemplate,
  heroSearchPlaceholder,
  heroCtaLabel,
  signupBandText,
  signupBandCtaLabel,
}: HeroBannerProps) {
  // Phase 1 — independent Server-side reads, run in parallel.
  const [city, user, countries, categories] = await Promise.all([
    getResolvedCity(),
    getCurrentUser(),
    fetchCountries(),
    // Header "Categories" dropdown. A failed read only costs the
    // dropdown (the item falls back to a plain link), never the page.
    fetchCategories()
      .then((list): readonly CategoryLink[] =>
        list.map((c) => ({ name: c.name, slug: c.slug })),
      )
      .catch((): readonly CategoryLink[] => []),
  ]);

  // Phase 2 — conditional read, gated on role.
  const cartCount =
    user?.role === 'customer' ? await getCartItemCount() : 0;

  // ── Skyline resolution ──
  //
  // Two-step lookup, both in-memory. All four miss cases collapse to
  // the same fallback.
  const launchCity = city.supported ? findCityBySlug(city.slug) : null;

  const country =
    launchCity !== null
      ? countries.find((c) => c.code === launchCity.countryCode) ?? null
      : null;

  const skylinePublicId = country?.skylinePublicId ?? null;

  // ── Headline substitution ──
  //
  // The city NAME is passed only when the resolved city is a
  // supported launch market. An unsupported market (Saskatoon, etc.)
  // passes `null`, which collapses the placeholder to empty. See
  // "THE {city} PLACEHOLDER" in the file header.
  const headline = substituteCityPlaceholder(
    heroHeadlineTemplate,
    city.supported ? city.name : null,
  );

  return (
    <section className={styles.root}>
      {/*
       * Skyline layer. Two sources, one slot:
       *   - country-specific  -> <HeroSkyline>
       *   - everything else   -> <SkylineSVG> (hardcoded fallback)
       */}
      {skylinePublicId !== null ? (
        <HeroSkyline skylinePublicId={skylinePublicId} />
      ) : (
        <SkylineSVG className={styles.skyline} />
      )}

      <div className={styles.content}>
        {/* ── Section 1: nav row (Client Component) ── */}
        <div className="container">
          <HeroNav
            cityName={city.name}
            citySlug={city.slug}
            currentUser={user}
            cartCount={cartCount}
            categories={categories}
          />
        </div>

        {/* ── Section 2: headline (config-driven) ── */}
        <div className={`container ${styles.headlineWrap}`}>
          <h1 className={styles.headline}>{headline}</h1>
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
                placeholder={heroSearchPlaceholder}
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
              {heroCtaLabel}
            </button>
          </form>
        </div>

        {/* ── Section 4: popular searches (Client Component) ── */}
        <PopularSearches />
      </div>

      {/* ── Section 5: signup band (config-driven) ── */}
      <SignupBand
        text={signupBandText}
        ctaLabel={signupBandCtaLabel}
      />
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Sub-section: signup band
// ─────────────────────────────────────────────────────────────────────────────

interface SignupBandProps {
  readonly text: string;
  readonly ctaLabel: string;
}

function SignupBand({ text, ctaLabel }: SignupBandProps) {
  return (
    <div className={styles.signupBand}>
      <div className={`container ${styles.signupInner}`}>
        <p className={styles.signupText}>{text}</p>
        {/*
         * CTA DESTINATION IS HARDCODED. `/register` is a routing
         * decision, not a marketing decision — see the
         * `homepage-config.ts` header "WHAT IS EDITABLE AND WHAT IS
         * NOT". The operator edits the LABEL; engineers edit the
         * DESTINATION.
         */}
        <a href="/register" className={styles.signupCta}>
          {ctaLabel}
        </a>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Decorative: skyline silhouette (hardcoded fallback)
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