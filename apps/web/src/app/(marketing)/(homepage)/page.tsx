/**
 * @businessplus/web — marketing homepage
 *
 * The `/` route inside the `(marketing)/(homepage)` route group.
 * Composes the eight homepage sections top-to-bottom. Route groups
 * in parentheses do not appear in URLs, so the served route remains
 * GET `/` — this file is the sole resolver for the homepage.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHAT CHANGED FROM THE PREVIOUS REVISION
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The file MOVED from `(marketing)/page.tsx` to
 *   `(marketing)/(homepage)/page.tsx` as part of the layout
 *   restructure. Two consequences:
 *
 *     1. RELATIVE IMPORTS GAIN ONE `../`:
 *
 *          BEFORE (from (marketing)/)      AFTER (from (marketing)/(homepage)/)
 *          ../../components/...            ../../../components/...
 *          ../../lib/...                   ../../../lib/...
 *
 *        Three `../` from here reach `src/`. Two only reached `app/`.
 *
 *     2. NO `<main>` OR `<SiteFooter />` RENDERED HERE.
 *
 *        The new `(homepage)/layout.tsx` supplies both — it wraps
 *        this page's output in `<main id="main-content">` and closes
 *        with `<SiteFooter />`. This page therefore returns a
 *        Fragment (`<>...</>`) and composes only content sections.
 *
 *        Previously the OUTER `(marketing)/layout.tsx` supplied
 *        both. It no longer does — `<main>` and the footer migrated
 *        out of the outer layout so each route group could own its
 *        own shell (fixing the "header renders inside <main>"
 *        semantic quirk on inner pages).
 *
 *   Everything else — data fetching, the three-bucket split, the
 *   mapping function, the section composition — is byte-identical.
 *   This was a relocation, not a rewrite.
 *
 * ═════════════════════════════════════════════════════════════════════
 * REAL DATA — NOT MOCKS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The three <ServiceGrid /> sections render live data from the
 *   catalog API via `fetchServicesForCity()` (see `lib/catalog`).
 *   No mock data anywhere in this file.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ONE FETCH, THREE BUCKETS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `GET /catalog/services?city=<slug>` returns every service
 *   available in a city in one response. There is no per-category
 *   variant (handoff §6). So the page fetches ONCE and buckets the
 *   result into the three sections the design calls for:
 *
 *     Section 1  "Most Popular Services"   →  first N across all
 *                                             categories
 *     Section 2  "Cleaning Services"       →  filter by categorySlug
 *                                             === 'cleaning'
 *     Section 3  "Maintenance"             →  filter by categorySlug
 *                                             === 'maintenance'
 *
 *   One HTTP round-trip, three rendered sections. The alternative
 *   (three parallel fetches) would triple the payload over the wire
 *   and give the API zero opportunity to share an index scan.
 *
 *   "Most Popular" without a popularity signal is a pragmatic
 *   approximation: the first N services the API returns, in whatever
 *   order it sorts them. When the API exposes a `popular` flag or a
 *   ranking endpoint, this section switches to it. Documented rather
 *   than hidden — this is not truly popularity-ranked today.
 *
 * ═════════════════════════════════════════════════════════════════════
 * TWO COLUMNS OF THE CARD DON'T MATCH THE REAL DTO
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The design mockup's cards showed an address line and a freshness
 *   line ("Posted about 1 hour ago"). The real `ServiceCardData` DTO
 *   has neither. The closest honest fields are:
 *
 *     address    →  `cityName`      ("Dubai", "Abu Dhabi", …)
 *     postedAgo  →  `${providerCount} providers`
 *
 *   Both are real backend values. They slot into the same two visual
 *   positions on the card without any change to `ServiceGrid.tsx`.
 *   If the design genuinely wants a street address or a timestamp,
 *   the API needs to add those fields to `ServiceCardData` — this
 *   page is the wrong place to invent them.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ERROR POSTURE — LOUD ON FAILURE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `fetchServicesForCity` throws on any non-2xx response (see
 *   `lib/catalog.ts`). This page deliberately does NOT catch. If the
 *   API is unreachable, Next.js's error overlay surfaces the
 *   underlying fetch error — the correct debugging signal while
 *   wiring a page to a live backend.
 *
 *   A follow-up hardening pass will add graceful degradation
 *   (`Promise.allSettled` with empty-array fallbacks so the page
 *   still renders when the catalog API is down). Deliberately
 *   deferred — silent failures during initial wiring hide real bugs.
 */

import type { ServiceCardData } from '@businessplus/shared-types';

import { HeroBanner } from '../../../components/marketing/HeroBanner';
import {
  ServiceGrid,
  type ServiceGridItem,
} from '../../../components/marketing/ServiceGrid';
import { HowItWorks } from '../../../components/marketing/HowItWorks';
import { GetStarted } from '../../../components/marketing/GetStarted';
import { BlogsRow } from '../../../components/marketing/BlogsRow';
import { PartnerCTA } from '../../../components/marketing/PartnerCTA';
import { fetchServicesForCity } from '../../../lib/catalog';
import { getResolvedCity } from '../../../lib/city';

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Cards per section. Matches the design's horizontal-strip length.
 * Higher would flood the strip; lower would leave the row visually
 * sparse on wide desktop viewports.
 */
const CARDS_PER_SECTION = 15;

/**
 * Category slug filter for section 2. Matches the seeded
 * `Category.slug` for the cleaning category (handoff §9: `cleaning`,
 * `plumbing`, `maintenance`).
 */
const CLEANING_CATEGORY_SLUG = 'cleaning';

/**
 * Category slug filter for section 3.
 */
const MAINTENANCE_CATEGORY_SLUG = 'maintenance';

// ─────────────────────────────────────────────────────────────────────────────
// Mapping — API DTO → presentation item
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Translate the wire DTO into the shape `ServiceGridItem` renders.
 *
 * See "TWO COLUMNS OF THE CARD DON'T MATCH THE REAL DTO" in the file
 * header for the two substitutions this mapping performs:
 *
 *   - `address`   ←  `cityName`
 *   - `postedAgo` ←  `${providerCount} providers`
 *
 * Both substitutions are best-effort honesty, not final design. If
 * either visual column should carry different information, the fix
 * lands either in this function (a mapping change) or in the DTO
 * itself (a backend change) — never by inventing data.
 *
 * Pure function, no I/O — trivially unit-testable when we add a test
 * layer. `satisfies` at the return site checks the shape at compile
 * time against the interface without widening the type.
 */
function toGridItem(service: ServiceCardData): ServiceGridItem {
  const providerLabel =
    service.providerCount === 1
      ? '1 provider'
      : `${service.providerCount} providers`;

  return {
    id: service.id,
    imageUrl: service.thumbnailUrl ?? '',
    badgeLabel: service.categoryName,
    address: service.cityName,
    postedAgo: providerLabel,
    href: `/services/${service.slug}`,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Page
// ─────────────────────────────────────────────────────────────────────────────

export default async function MarketingHomePage() {
  // Resolved visitor city — read from request headers set by
  // `proxy.ts`. Same call `HeroBanner` makes internally; each Server
  // Component reads its own headers (no shared context to avoid —
  // `headers()` is a cheap object read, not a network hop).
  const city = await getResolvedCity();

  // Single fetch — see "ONE FETCH, THREE BUCKETS" in the file header.
  // The city slug may be empty for unsupported markets; the API's
  // six-step fallback chain (handoff §1) treats an empty `?city=` as
  // a no-op and serves the platform's default city.
  const services = await fetchServicesForCity(city.slug);

  // Bucket into the three sections the design calls for.
  const popular = services.slice(0, CARDS_PER_SECTION).map(toGridItem);

  const cleaning = services
    .filter((s) => s.categorySlug === CLEANING_CATEGORY_SLUG)
    .slice(0, CARDS_PER_SECTION)
    .map(toGridItem);

  const maintenance = services
    .filter((s) => s.categorySlug === MAINTENANCE_CATEGORY_SLUG)
    .slice(0, CARDS_PER_SECTION)
    .map(toGridItem);

  // Returns a Fragment, NOT a <main>. The `(homepage)/layout.tsx`
  // wraps this output in `<main id="main-content">` and closes with
  // `<SiteFooter />`. See "WHAT CHANGED FROM THE PREVIOUS REVISION"
  // in the file header.
  return (
    <>
      <HeroBanner />

      <ServiceGrid
        title={`Most Popular Services in ${city.name}`}
        browseAllHref="/catalog"
        browseAllLabel={`Browse all Services in ${city.name}`}
        items={popular}
      />

      <ServiceGrid
        title={`Cleaning Services in ${city.name}`}
        browseAllHref="/catalog?category=cleaning"
        browseAllLabel={`Browse all Services in ${city.name}`}
        items={cleaning}
      />

      <ServiceGrid
        title={`Maintenance in ${city.name}`}
        browseAllHref="/catalog?category=maintenance"
        browseAllLabel={`Browse all Services in ${city.name}`}
        items={maintenance}
      />

      <HowItWorks />

      <GetStarted />

      <BlogsRow />

      <PartnerCTA />
    </>
  );
}