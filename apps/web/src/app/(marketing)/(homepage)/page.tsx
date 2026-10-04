/**
 * @businessplus/web — marketing homepage
 *
 * The `/` route inside the `(marketing)/(homepage)` route group.
 * Composes the homepage sections top-to-bottom. Route groups in
 * parentheses do not appear in URLs, so the served route remains
 * GET `/` — this file is the sole resolver for the homepage.
 *
 * ═════════════════════════════════════════════════════════════════════
 * THE HOMEPAGE IS NOW CONFIG-DRIVEN
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Every text string that used to be hardcoded in a marketing
 *   component now comes from the `HomepageConfig` singleton, read
 *   once here and passed down to the four sections that render it:
 *
 *     - HeroBanner        (hero headline / search / CTA / signup band)
 *     - HowItWorks        (heading / subtitle / steps / illustration)
 *     - GetStarted        (heading / subtitle / two cards)
 *     - PartnerCTA        (heading / subtitle / CTA label)
 *
 *   An admin who edits any of those strings in
 *   `/admin/homepage-config` sees the change on the next homepage
 *   load — no deploy.
 *
 *   SECTION ORDER AND PRESENCE STAY IN CODE. The config carries
 *   CONTENT only. Adding, removing, or reordering a section is a code
 *   change. That boundary is the whole design of the slice — see
 *   `packages/shared-types/src/homepage-config.ts`
 *   "WHY NOT A PAGE-BUILDER" for the reasoning.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY THIS PAGE CALLS `fetchHomepageConfigPublic` (NOT THE ADMIN ONE)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The v36 slice shipped with a single fetcher — `fetchHomepageConfig`
 *   — pointing at `GET /admin/homepage-config`. That endpoint is
 *   behind `authenticate + authorize('admin')` at the router level,
 *   so the page rendered a 401 for every anonymous visitor and a 403
 *   for every signed-in customer. The bug shipped silently because
 *   verification was done from a signed-in admin tab.
 *
 *   The fix was a PUBLIC read endpoint at `GET /homepage-config`
 *   (same service, unauthenticated exposure) plus a second fetcher —
 *   `fetchHomepageConfigPublic` — which this page now calls.
 *
 *   FOUR PUBLIC CONSUMERS USE THE PUBLIC FETCHER:
 *     /, /cart, /dashboard, /services/[slug].
 *   ONE ADMIN CONSUMER USES THE ADMIN FETCHER:
 *     /admin/homepage-config (the editor form).
 *
 *   See `lib/homepage-config.ts` "WHY TWO FETCHERS" for the full
 *   reasoning and the split convention (mirrors the Content CMS's
 *   `/pages` vs. `/admin/pages` split).
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHAT CHANGED FROM THE PREVIOUS REVISION
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The file moved from `(marketing)/page.tsx` to
 *   `(marketing)/(homepage)/page.tsx` in an earlier layout
 *   restructure. Relative imports gained one `../` — three reach
 *   `src/` from this depth, two only reached `app/`.
 *
 *   The PREVIOUS revision swapped the config fetcher from the admin
 *   variant to the public variant. THIS revision wires the blog
 *   section: the `<BlogsRow />` no longer renders hardcoded mock
 *   posts — it now receives the three most-recent published posts
 *   from `fetchPublishedBlogs({ pageSize: 3 })`. The blogs fetch
 *   joins the existing round-1 `Promise.all` (see "FETCH SHAPE"),
 *   so the critical path is unchanged.
 *
 *   With this revision, `REAL DATA — NOT MOCKS` (below) is finally,
 *   actually, end-to-end true: the last placeholder on the homepage
 *   is gone.
 *
 * ═════════════════════════════════════════════════════════════════════
 * FETCH SHAPE — CITY + CONFIG + BLOGS PARALLEL, THEN SERVICES
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Round 1 (parallel, no city dependency):
 *     - `getResolvedCity()` reads request headers (cheap, no network).
 *     - `fetchHomepageConfigPublic()` hits the API, city-independent.
 *     - `fetchPublishedBlogs({ pageSize: 3 })` hits the API,
 *       city-independent — the Blog contract has no `cityId`; posts
 *       are global.
 *
 *   Round 2 (depends on city):
 *     - `fetchServicesForCity(city.slug)` needs the resolved slug.
 *
 *   The critical path is:
 *
 *     max(getResolvedCity, fetchHomepageConfigPublic, fetchPublishedBlogs)
 *       + fetchServicesForCity
 *
 *   which the code achieves by running the three city-independent
 *   reads in parallel via `Promise.all`, then awaiting the services
 *   fetch. The alternative — awaiting the city first, then running
 *   the other three in parallel — would take `getResolvedCity +
 *   max(the other three)`, one extra hop on the critical path in
 *   essentially every case.
 *
 * ═════════════════════════════════════════════════════════════════════
 * REAL DATA — NOT MOCKS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The three `<ServiceGrid />` sections render live data from the
 *   catalog API via `fetchServicesForCity()`. The interleaved
 *   `<HomeRowBanner />` reads live data via `fetchBannerForSlot()`.
 *   Every marketing string reads live data via
 *   `fetchHomepageConfigPublic()`. The blog strip reads live data
 *   via `fetchPublishedBlogs()`. No mock data anywhere in this file
 *   — or, as of this revision, anywhere in the rendered output.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ONE FETCH, THREE BUCKETS (PLUS THE BANNER + CONFIG + BLOGS FETCHES)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `GET /catalog/services?city=<slug>` returns every service
 *   available in a city in one response. There is no per-category
 *   variant. So the page fetches ONCE and buckets the result into
 *   the three sections the design calls for:
 *
 *     Section 1  "Most Popular Services"   →  first N across all
 *     Section 2  "Cleaning Services"       →  filter by categorySlug
 *     Section 3  "Maintenance"             →  filter by categorySlug
 *
 *   Three additional fetches run alongside: `fetchBannerForSlot()`
 *   (inside `<HomeRowBanner />`), `fetchHomepageConfigPublic()`
 *   (round 1), and `fetchPublishedBlogs()` (round 1). Each has its
 *   own caching tag, its own TTL, and (once the admin write actions
 *   land) its own invalidation trigger.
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
 *   Both are real backend values. If the design genuinely wants a
 *   street address or a timestamp, the API needs to add those fields
 *   to `ServiceCardData` — this page is the wrong place to invent
 *   them.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ERROR POSTURE — LOUD ON FAILURE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `fetchServicesForCity`, `fetchBannerForSlot`,
 *   `fetchHomepageConfigPublic`, and `fetchPublishedBlogs` all throw
 *   on any non-2xx response. This page deliberately does NOT catch.
 *   If the API is unreachable or the homepage-config singleton is
 *   missing, Next.js's error overlay surfaces the underlying error —
 *   the correct debugging signal.
 *
 *   NO HARDCODED FALLBACKS FOR CONFIG. A missing singleton throws
 *   `HOMEPAGE_CONFIG_NOT_FOUND` (500) and the page error boundary
 *   renders the message ("Run the homepage-config seed…"). Silently
 *   falling back to hardcoded strings would defeat the slice's
 *   guarantee that the config IS the source of truth — a stale
 *   hardcoded default would mask a missing seed forever.
 *
 *   AN EMPTY BLOG LIST IS NOT AN ERROR. `fetchPublishedBlogs` returns
 *   `{ blogs: [], total: 0, ... }` when no posts are published — the
 *   normal state on a fresh install. `<BlogsRow>` renders `null` for
 *   an empty array (see its file header "EMPTY STATE"), so the
 *   section hides itself cleanly until the first post is published.
 *
 *   A follow-up hardening pass will wrap the fetches in
 *   `Promise.allSettled` with empty-array fallbacks so the page
 *   still renders when the catalog API is down. Deliberately
 *   deferred — silent failures during initial wiring hide real bugs.
 */

import type { ServiceCardData } from '@businessplus/shared-types';

import { HeroBanner } from '../../../components/marketing/HeroBanner';
import { HomeRowBanner } from '../../../components/marketing/HomeRowBanner';
import {
  ServiceGrid,
  type ServiceGridItem,
} from '../../../components/marketing/ServiceGrid';
import { HowItWorks } from '../../../components/marketing/HowItWorks';
import { GetStarted } from '../../../components/marketing/GetStarted';
import { BlogsRow } from '../../../components/marketing/BlogsRow';
import { PartnerCTA } from '../../../components/marketing/PartnerCTA';
import { fetchPublishedBlogs } from '../../../lib/blogs';
import { fetchServicesForCity } from '../../../lib/catalog';
import { getResolvedCity } from '../../../lib/city';
import { fetchHomepageConfigPublic } from '../../../lib/homepage-config';

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Cards per service section. Matches the design's horizontal-strip
 * length.
 */
const CARDS_PER_SECTION = 15;

/**
 * Posts in the homepage blog strip. Matches the mock's three-card
 * layout — one row at every breakpoint.
 */
const BLOG_POSTS_PER_ROW = 3;

/**
 * Category slug filter for section 2.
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
 * header for the two substitutions this mapping performs.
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
  // ── Round 1: city + config + blogs in parallel ──
  //
  // All three are city-independent:
  //   - `getResolvedCity()` reads request headers (no network).
  //   - `fetchHomepageConfigPublic()` hits the API but is not
  //     scoped by city.
  //   - `fetchPublishedBlogs()` hits the API but is not scoped by
  //     city — the Blog contract has no `cityId`.
  //
  // Running them together means the round's latency is the slower
  // of the three, not the sum.
  //
  // The PUBLIC config variant is required here — the admin fetcher
  // would return 401 for anonymous visitors. See "WHY THIS PAGE
  // CALLS `fetchHomepageConfigPublic`" in the file header.
  const [city, config, blogPosts] = await Promise.all([
    getResolvedCity(),
    fetchHomepageConfigPublic(),
    fetchPublishedBlogs({ pageSize: BLOG_POSTS_PER_ROW }),
  ]);

  // ── Round 2: services ──
  //
  // Depends on `city.slug`. Runs alone in its own round because the
  // city is not known until round 1 completes. See "FETCH SHAPE" in
  // the file header for the critical-path reasoning.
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
  // `<SiteFooter />`.
  return (
    <>
      {/*
       * Hero band — five config strings plus the skyline resolution
       * the component owns internally. See `HeroBanner.tsx` for the
       * `{city}` substitution rule that consumes
       * `heroHeadlineTemplate`.
       */}
      <HeroBanner
        heroHeadlineTemplate={config.heroHeadlineTemplate}
        heroSearchPlaceholder={config.heroSearchPlaceholder}
        heroCtaLabel={config.heroCtaLabel}
        signupBandText={config.signupBandText}
        signupBandCtaLabel={config.signupBandCtaLabel}
      />

      <ServiceGrid
        title={`Most Popular Services in ${city.name}`}
        browseAllHref="/catalog"
        browseAllLabel={`Browse all Services in ${city.name}`}
        items={popular}
      />

      {/*
       * Interstitial ad slot between the first and second service
       * rows. Renders `null` when the admin has not created a banner
       * for this slot — the common case today.
       */}
      <HomeRowBanner slot="home_row_cta" citySlug={city.slug} />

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

      {/*
       * Config-driven sections. Each accepts individual string props
       * (not a config sub-object) — same discipline as the hero band
       * above. `howItWorksImagePublicId` is nullable; the component
       * falls back to the bundled illustration when it is `null`.
       */}
      <HowItWorks
        heading={config.howItWorksHeading}
        subtitle={config.howItWorksSubtitle}
        steps={config.howItWorksSteps}
        imagePublicId={config.howItWorksImagePublicId}
      />

      <GetStarted
        heading={config.getStartedHeading}
        subtitle={config.getStartedSubtitle}
        customerTitle={config.getStartedCustomerTitle}
        customerBody={config.getStartedCustomerBody}
        customerCtaLabel={config.getStartedCustomerCtaLabel}
        providerTitle={config.getStartedProviderTitle}
        providerBody={config.getStartedProviderBody}
        providerCtaLabel={config.getStartedProviderCtaLabel}
      />

      {/*
       * Blog strip. Reads the three most-recent published posts from
       * `fetchPublishedBlogs` (round 1, above) and passes them as
       * `posts`. `<BlogsRow>` renders `null` when the array is empty
       * — see its file header "EMPTY STATE". Once the admin console
       * at `/admin/blogs` ships and posts are published, this strip
       * lights up automatically.
       */}
      <BlogsRow posts={blogPosts.blogs} />

      <PartnerCTA
        heading={config.partnerCtaHeading}
        subtitle={config.partnerCtaSubtitle}
        ctaLabel={config.partnerCtaCtaLabel}
      />
    </>
  );
}