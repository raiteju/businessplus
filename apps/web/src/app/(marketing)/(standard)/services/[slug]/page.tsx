/**
 * @businessplus/web -- service detail page
 *
 * Renders `/services/[slug]` -- the second stop in the browse -> view ->
 * add-to-quote flow. Every `ServiceCard` on the homepage and on
 * `/catalog` already links here.
 *
 * =====================================================================
 * WHAT THIS PAGE OWNS -- AND WHAT IT DELIBERATELY DOES NOT
 * =====================================================================
 *
 *   Owns:
 *     - Breadcrumb (All services / {Category})
 *     - H1 with the "in {City}" suffix appended at render time
 *     - Hero image -- WIRED to `mediaPublicIds[0]` via
 *       `buildCloudinaryUrl` (see "IMAGE -- HERO IS LIVE" below)
 *     - Description section
 *     - The interactive quote form -- delegated to the
 *       `ServiceQuoteForm` Client Component
 *     - Related services grid (reuses `ServiceCard`)
 *     - Partner CTA banner (reuses `PartnerCTA`)
 *
 *   Does NOT own:
 *     - The 2-tier header and the `<SiteFooter>`. Those come from
 *       `(marketing)/(standard)/layout.tsx`, which is why this file
 *       returns a plain `<div className="container">` and NOT a
 *       `<main>` -- nested landmarks are invalid HTML (SS27 #163) and
 *       the skip-link target must be unique (SS27 #164).
 *     - Form submission state. That lives inside
 *       `ServiceQuoteForm`, which owns `useTransition`, error
 *       display, and success feedback.
 *
 * =====================================================================
 * FORM -- CLIENT COMPONENT BOUNDARY
 * =====================================================================
 *
 *   This page is a Server Component. It renders `<ServiceQuoteForm />`
 *   and passes two serializable props:
 *
 *       serviceId  -- `result.service.id`                 (string)
 *       fields     -- `result.service.formSchema.fields`  (FormField[])
 *
 *   `FormField` is a plain discriminated union of readonly data
 *   objects -- every member is JSON-serializable, so it crosses the
 *   Server -> Client boundary without conversion (SS27 #181). No
 *   functions, no Dates, no class instances.
 *
 *   The form's own copy (label text, placeholder, options) all comes
 *   from `FormField` -- the API is the single source of truth for
 *   what questions the customer answers. This page contributes
 *   nothing to the form except which service is being asked about.
 *
 * =====================================================================
 * DATA -- THREE FETCHES, TWO IN PARALLEL, NO N+1
 * =====================================================================
 *
 *   `fetchServiceBySlug(slug, citySlug)` returns the full
 *   `ServiceWithMeta` (`{ service, category, city }`) in one response.
 *   `fetchServicesForCity(citySlug)` returns every card in the city;
 *   we filter in-memory for same-category siblings, and when there
 *   are none (unseeded category, brand-new service), fall back to
 *   same-city any-category. Cap at `RELATED_LIMIT`.
 *
 *   `fetchHomepageConfigPublic()` feeds the `<PartnerCTA />` at the
 *   bottom of the page. It is city- and service-independent, so it
 *   joins the primary service fetch in a `Promise.all` -- the round's
 *   latency is the slower of the two, not the sum. The `notFound()`
 *   check fires after the promise resolves, meaning the config fetch
 *   runs even on the 404 path; that is deliberate -- 404s are rare,
 *   the config fetch is small and cacheable, and parallelising wins
 *   on the far-more-common success path.
 *
 *   The catalog fetchers are Next-fetch-cached with tag namespaces
 *   (`CATALOG_TAGS.service(slug)`, `CATALOG_TAGS.services(citySlug)`),
 *   so calling them from here -- even after `generateMetadata` has
 *   already called `fetchServiceBySlug` -- costs nothing extra.
 *
 *   A 404 returns `null`. We call `notFound()` and Next renders the
 *   404 route. This is the documented "detail -> null on miss"
 *   contract from `lib/catalog.ts` (its file header, ERROR MODEL).
 *
 * =====================================================================
 * CITY -- URL OVERRIDE, THEN VISITOR DEFAULT
 * =====================================================================
 *
 *   `?city=<slug>` overrides the visitor's resolved city for this
 *   render -- same contract as `/catalog` (`(standard)/catalog/page.tsx`),
 *   which is the "URL-as-state" pattern locked in SS29 #153. The
 *   header (rendered by the layout) still shows the visitor's city;
 *   the page shows the override. Both are correct by their own
 *   source of truth. Deferred mismatch, handoff SS24 #44.
 *
 *   `getResolvedCity()` is `React.cache()`-wrapped (SS27 #165), so the
 *   duplicate call here after the layout already resolved it costs
 *   one header read, not two.
 *
 * =====================================================================
 * IMAGE -- HERO IS LIVE (REVISED FROM THE PREVIOUS REVISION)
 * =====================================================================
 *
 *   The previous revision rendered the hero as a fixed-aspect
 *   placeholder and documented the wire-up as deferred:
 *
 *     "When it lands, the swap is one expression: mediaPublicIds[0]
 *      -> transformed URL -> style={{ backgroundImage: url(...) }}."
 *
 *   That swap has landed. The page now:
 *
 *     1. Reads `result.service.mediaPublicIds[0]` (the card
 *        thumbnail, per the admin slice's convention).
 *     2. Resolves it to a URL via `buildCloudinaryUrl` -- the same
 *        helper the admin service media manager uses.
 *     3. Sets it as an inline `background-image` on the hero div.
 *
 *   WHY `buildCloudinaryUrl` RETURNS `string | undefined`, AND WHY
 *   THE PAGE GUARDS IT:
 *
 *     The helper follows this codebase's lookup-helper convention
 *     (`styles.X`, `Record<Union, ...>`) -- it returns `string |
 *     undefined` under `noUncheckedIndexedAccess`. A malformed or
 *     unregistered publicId yields `undefined`, NOT a throw.
 *
 *     The page narrows that to `string | null` before deciding
 *     whether the hero is loaded. A `null` renders the placeholder
 *     -- same visual state a service with `mediaPublicIds: []` gets.
 *     This means a bad ID degrades to a placeholder instead of a
 *     broken `url(undefined)` CSS value (which browsers silently
 *     ignore, producing an empty hero with no visual signal).
 *
 *   WHY `background-image` AND NOT `<img>`:
 *
 *     The hero is a decorative, aspect-ratio-locked slot with the
 *     H1 and breadcrumb above it. The design treats it as
 *     background scenery, not content -- it carries `aria-hidden="true"`
 *     because the service name is already announced by the H1.
 *     `background-image` + a fixed aspect ratio in `page.module.css`
 *     is the correct tool; an `<img>` would need `object-fit: cover`
 *     and the same aspect-ratio plumbing to achieve the same result.
 *
 *   CACHE INVALIDATION -- THE FIVE-MINUTE WINDOW:
 *
 *     The admin service update action calls
 *     `revalidatePath('/', 'layout')`, which invalidates the RSC
 *     tree but does NOT purge tag-tagged fetch caches. The catalog
 *     fetcher tags this request under
 *     `CATALOG_TAGS.service(slug)` with a 5-minute TTL
 *     (`REVALIDATE.service = 60 * 5`). So an asset attached in the
 *     admin console can take up to five minutes to appear on the
 *     public page -- or may be bypassed with a hard refresh that
 *     clears the fetch cache.
 *
 *     This is a documented trade-off, not a bug: catalog data
 *     changes rarely, and a 5-minute freshness window is the
 *     fetcher's intentional tier. A follow-up will add
 *     `revalidateTag(CATALOG_TAGS.service(slug))` to the admin
 *     service write actions so the public page reflects edits
 *     immediately. Until then: hard-refresh to verify a change.
 *
 * =====================================================================
 * WHY THE PARTNER CTA READS HOMEPAGE CONFIG (PUBLIC VARIANT)
 * =====================================================================
 *
 *   `PartnerCTA` was made config-driven in v36 -- its three strings
 *   (heading, subtitle, ctaLabel) come from the `HomepageConfig`
 *   singleton rather than living as defaults inside the component.
 *   The homepage passed the strings; the three non-homepage
 *   consumers (this page, `/cart`, `/dashboard`) did not, and the
 *   typecheck failed when the props became required.
 *
 *   The fix matches the homepage's own pattern -- one shared source
 *   of truth read at page level and passed down. The alternative --
 *   optional props with component-level defaults -- was rejected: it
 *   reintroduces the exact divergence the v36 slice set out to
 *   eliminate.
 *
 *   THE PUBLIC FETCHER IS REQUIRED HERE. This page renders for
 *   anonymous visitors -- the service detail is a public marketing
 *   surface, reachable from every `ServiceCard` on the homepage and
 *   `/catalog`. The admin fetcher (`fetchHomepageConfig`) hits
 *   `/admin/homepage-config`, which is behind
 *   `authenticate + authorize('admin')`, and would return 401 for
 *   anonymous visitors. This page calls
 *   `fetchHomepageConfigPublic()`, which hits the public
 *   `/homepage-config` endpoint the v37 fix added.
 *
 *   Same pattern as the homepage, `/cart`, and `/dashboard`. See
 *   `lib/homepage-config.ts` "WHY TWO FETCHERS" for the full
 *   reasoning.
 */

import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

import { PartnerCTA } from '../../../../../components/marketing/PartnerCTA';
import { ServiceCard } from '../../../../../components/ServiceCard';
import { ServiceQuoteForm } from '../../../../../components/ServiceQuoteForm';
import { fetchServiceBySlug, fetchServicesForCity } from '../../../../../lib/catalog';
import { getResolvedCity } from '../../../../../lib/city';
import { buildCloudinaryUrl } from '../../../../../lib/cloudinary-url';
import { fetchHomepageConfigPublic } from '../../../../../lib/homepage-config';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Route prop types
// -----------------------------------------------------------------------------

/**
 * Next.js 15+ gives `params` and `searchParams` as Promises. Both must
 * be awaited. Declaring them `Promise<...>` here is what makes the
 * `await Promise.all([...])` pattern below type-check.
 *
 * `readonly` on every field, per the TypeScript rules (SS26).
 */
interface ServiceDetailPageProps {
  readonly params: Promise<{ readonly slug: string }>;
  readonly searchParams: Promise<{ readonly city?: string }>;
}

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Maximum number of related-service cards rendered. Five fits the
 * grid in one row at the widest breakpoint and matches the design
 * reference.
 */
const RELATED_LIMIT = 5;

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

/**
 * Per-service metadata. Mirrors the fetch the page body performs --
 * `fetchServiceBySlug` is Next-fetch-cached by tag, so the second
 * call is a cache hit, not a network round-trip.
 *
 * `metaTitle` / `metaDescription` are admin overrides that may be
 * null; when null, we fall back to the service's own name and short
 * description, both of which are required on `Service`.
 */
export async function generateMetadata({
  params,
  searchParams,
}: ServiceDetailPageProps): Promise<Metadata> {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);

  const visitorCity = await getResolvedCity();
  const citySlug =
    typeof sp.city === 'string' && sp.city.length > 0 ? sp.city : visitorCity.slug;

  const result = await fetchServiceBySlug(slug, citySlug);
  if (result === null) {
    return { title: 'Service not found' };
  }

  return {
    title: result.service.metaTitle ?? `${result.service.name} in ${result.city.name}`,
    description:
      result.service.metaDescription ?? result.service.shortDescription,
  };
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function ServiceDetailPage({
  params,
  searchParams,
}: ServiceDetailPageProps) {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);

  // City resolution: URL param wins, visitor default falls through.
  // The layout has already resolved the visitor's city; this call
  // is a `React.cache()` hit, not a second header read.
  const visitorCity = await getResolvedCity();
  const citySlug =
    typeof sp.city === 'string' && sp.city.length > 0 ? sp.city : visitorCity.slug;

  // Primary fetch + homepage config in parallel. The config feeds the
  // PartnerCTA at the bottom of the page. `notFound()` fires after
  // the promise resolves -- the config fetch runs on the 404 path
  // too, which is deliberate. See "DATA -- THREE FETCHES" in the
  // file header for the trade-off reasoning.
  //
  // The PUBLIC variant is required here -- this page is a public
  // marketing surface reachable by anonymous visitors. See "WHY THE
  // PARTNER CTA READS HOMEPAGE CONFIG (PUBLIC VARIANT)" in the file
  // header.
  const [result, homepageConfig] = await Promise.all([
    fetchServiceBySlug(slug, citySlug),
    fetchHomepageConfigPublic(),
  ]);
  if (result === null) {
    notFound();
  }

  // Related services: same city, prefer same category, exclude self.
  // Falls back to same-city any-category when the category has no
  // siblings in this market yet (fresh seed, single-service category).
  const siblings = await fetchServicesForCity(citySlug);
  const sameCategory = siblings.filter(
    (s) => s.slug !== result.service.slug && s.categorySlug === result.category.slug,
  );
  const fallback = siblings.filter((s) => s.slug !== result.service.slug);
  const related = (sameCategory.length > 0 ? sameCategory : fallback).slice(
    0,
    RELATED_LIMIT,
  );

  // Hero resolution. See "IMAGE -- HERO IS LIVE" in the file header
  // for the guard rationale and the cache-invalidation caveat.
  //
  // The guard narrows `string | undefined` (the helper's return type)
  // to `string | null` (the local contract). A null renders the
  // placeholder -- same visual state a service with no media gets,
  // and importantly NOT a broken `url(undefined)` CSS value.
  const heroPublicId = result.service.mediaPublicIds[0];
  const resolvedHeroUrl =
    heroPublicId !== undefined ? buildCloudinaryUrl(heroPublicId) : undefined;
  const heroUrl: string | null =
    resolvedHeroUrl !== undefined && resolvedHeroUrl !== ''
      ? resolvedHeroUrl
      : null;
  const hasHero = heroUrl !== null;

  return (
    <div className="container">
      <div className={styles.layout}>
        {/* ------ Main column ------ */}
        <div className={styles.main}>
          <nav aria-label="Breadcrumb" className={styles.breadcrumb}>
            <a href="/catalog" className={styles.breadcrumbLink}>
              All services
            </a>
            <span className={styles.breadcrumbSeparator} aria-hidden="true">
              /
            </span>
            <a
              href={`/catalog?category=${encodeURIComponent(result.category.slug)}`}
              className={styles.breadcrumbLink}
            >
              {result.category.name}
            </a>
          </nav>

          <h1 className={styles.title}>
            {result.service.name} in {result.city.name}
          </h1>

          {/*
            Hero. Decorative -- aria-hidden, background-image only.
            Fixed aspect-ratio lives in page.module.css.
            `data-has-image` is the CSS hook for placeholder vs.
            loaded styling: 'true' when a URL resolved, 'false'
            when it did not (no media, or an unresolvable ID).

            The inline `style` is conditionally applied: a null URL
            leaves the div with only the placeholder styling from
            the module. This keeps the placeholder path entirely in
            CSS -- a decision point that the CSS file can style
            without knowing about the JSX's conditional.
          */}
          <div
            aria-hidden="true"
            className={styles.hero}
            data-has-image={hasHero ? 'true' : 'false'}
            style={
              hasHero
                ? { backgroundImage: `url(${heroUrl})` }
                : undefined
            }
          />

          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>Description</h2>
            {/*
              `description` is markdown in the contract. Rendered the same
              way as the CMS pages (see `[...slug]/page.tsx`): react-markdown
              builds React elements, never an HTML string, so raw HTML in
              the text is shown as text and nothing is executed. The
              `.description` class styles the generated tags.
            */}
            <div className={styles.description}>
              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                {result.service.description}
              </ReactMarkdown>
            </div>
          </section>

          {/*
            The interactive quote form. See "FORM -- CLIENT COMPONENT
            BOUNDARY" in the file header for why this is delegated to
            a Client Component.

            The two props passed here are the entire contract between
            this Server Component and the form:
              - `serviceId` identifies which cart item is being added.
              - `fields` is the ordered schema the form renders.
            Everything else -- labels, options, validation, submission
            -- lives inside `ServiceQuoteForm`.
          */}
          <ServiceQuoteForm
            serviceId={result.service.id}
            fields={result.service.formSchema.fields}
          />
        </div>

        {/* ------ Sidebar ------ */}
        {/*
          Three stacked ad placeholders, matching the design reference.
          These become `<AdSlot slot="service_detail_side" ... />` once
          the banner pipeline is wired through this page (the catalog
          fetcher for it already exists: `fetchBannersForSlot`).
        */}
        <aside aria-label="Advertisements" className={styles.sidebar}>
          <div className={styles.adSlot}>Advertisement</div>
          <div className={styles.adSlot}>Advertisement</div>
          <div className={styles.adSlot}>Advertisement</div>
        </aside>
      </div>

      {/* ------ Related services ------ */}
      {related.length > 0 && (
        <section className={styles.relatedSection}>
          <header className={styles.relatedHeader}>
            <h2 className={styles.sectionTitle}>Related Services</h2>
            <a
              href={`/catalog?city=${encodeURIComponent(citySlug)}`}
              className={styles.relatedBrowseLink}
            >
              Browse all Services in {result.city.name}
            </a>
          </header>
          <ul className={styles.relatedGrid}>
            {related.map((service) => (
              <li key={service.id} className={styles.relatedItem}>
                <ServiceCard service={service} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* ------ Partner CTA -- config-driven strings from the singleton ------ */}
      <PartnerCTA
        heading={homepageConfig.partnerCtaHeading}
        subtitle={homepageConfig.partnerCtaSubtitle}
        ctaLabel={homepageConfig.partnerCtaCtaLabel}
      />
    </div>
  );
}