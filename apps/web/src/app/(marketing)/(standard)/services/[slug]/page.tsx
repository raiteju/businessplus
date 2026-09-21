/**
 * @businessplus/web — service detail page
 *
 * Renders `/services/[slug]` — the second stop in the browse → view →
 * add-to-quote flow. Every `ServiceCard` on the homepage and on
 * `/catalog` already links here; before this file that link 404'd.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHAT THIS PAGE OWNS — AND WHAT IT DELIBERATELY DOES NOT
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Owns:
 *     - Breadcrumb (All services / {Category})
 *     - H1 with the "in {City}" suffix appended at render time
 *     - Hero image slot (placeholder until Cloudinary loader lands)
 *     - Description section
 *     - The interactive quote form — delegated to the
 *       `ServiceQuoteForm` Client Component (see "FORM — CLIENT
 *       COMPONENT BOUNDARY" below)
 *     - Related services grid (reuses `ServiceCard`)
 *     - Partner CTA banner (reuses `PartnerCTA` from components/marketing/)
 *
 *   Does NOT own:
 *     - The 2-tier header and the `<SiteFooter>`. Those come from
 *       `(marketing)/(standard)/layout.tsx`, which is why this file
 *       returns a plain `<div className="container">` and NOT a
 *       `<main>` — nested landmarks are invalid HTML (§27 #163) and
 *       the skip-link target must be unique (§27 #164).
 *     - Form submission state. That lives entirely inside
 *       `ServiceQuoteForm`, which owns `useTransition`, error
 *       display, and success feedback.
 *
 * ═════════════════════════════════════════════════════════════════════
 * FORM — CLIENT COMPONENT BOUNDARY
 * ═════════════════════════════════════════════════════════════════════
 *
 *   This page is a Server Component. It renders `<ServiceQuoteForm />`
 *   and passes two serializable props:
 *
 *       serviceId  — `result.service.id`              (string)
 *       fields     — `result.service.formSchema.fields` (FormField[])
 *
 *   `FormField` is a plain discriminated union of readonly data
 *   objects — every member is JSON-serializable, so it crosses the
 *   Server → Client boundary without conversion (§27 #181). No
 *   functions, no Dates, no class instances.
 *
 *   The form's own copy (label text, placeholder, options) all comes
 *   from `FormField` — the API is the single source of truth for
 *   what questions the customer answers. This page contributes
 *   nothing to the form except which service is being asked about.
 *
 * ═════════════════════════════════════════════════════════════════════
 * DATA — TWO FETCHES, BOTH CACHED, NO N+1
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `fetchServiceBySlug(slug, citySlug)` returns the full
 *   `ServiceWithMeta` (`{ service, category, city }`) in one response.
 *   `fetchServicesForCity(citySlug)` returns every card in the city;
 *   we filter in-memory for same-category siblings, and when there
 *   are none (unseeded category, brand-new service), fall back to
 *   same-city any-category. Cap at `RELATED_LIMIT`.
 *
 *   Both fetchers are Next-fetch-cached with tag namespaces
 *   (`CATALOG_TAGS.service(slug)`, `CATALOG_TAGS.services(citySlug)`),
 *   so calling them from here — even after `generateMetadata` has
 *   already called `fetchServiceBySlug` — costs nothing extra.
 *
 *   A 404 returns `null`. We call `notFound()` and Next renders the
 *   404 route. This is the documented "detail → null on miss"
 *   contract from `lib/catalog.ts` (its file header, ERROR MODEL).
 *
 * ═════════════════════════════════════════════════════════════════════
 * CITY — URL OVERRIDE, THEN VISITOR DEFAULT
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `?city=<slug>` overrides the visitor's resolved city for this
 *   render — same contract as `/catalog` (`(standard)/catalog/page.tsx`),
 *   which is the "URL-as-state" pattern locked in §29 #153. The
 *   header (rendered by the layout) still shows the visitor's city;
 *   the page shows the override. Both are correct by their own
 *   source of truth. Deferred mismatch, handoff §24 #44.
 *
 *   `getResolvedCity()` is `React.cache()`-wrapped (§27 #165), so the
 *   duplicate call here after the layout already resolved it costs
 *   one header read, not two.
 *
 * ═════════════════════════════════════════════════════════════════════
 * IMAGE — HERO IS A PLACEHOLDER THIS SLICE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `Service.mediaPublicIds` holds Cloudinary public IDs, not URLs.
 *   The URL builder is deferred (§24 #11) — the same deferral
 *   `ServiceCard.tsx` documents for its thumbnail. Until the builder
 *   lands, the hero renders a fixed-aspect placeholder div. When it
 *   lands, the swap is one expression: `mediaPublicIds[0]` →
 *   transformed URL → `style={{ backgroundImage: url(...) }}`.
 *
 * ═════════════════════════════════════════════════════════════════════
 * HISTORY — WHAT CHANGED THIS REVISION
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The previous revision of this file rendered the form inline as a
 *   disabled preview — every control was `disabled` and the submit
 *   button carried `disabled` as a permanent attribute, because the
 *   Server Action that would accept the submission did not yet exist.
 *
 *   This revision:
 *     1. Deletes the inline disabled-form markup.
 *     2. Deletes the two module-private helpers (`renderFieldControl`,
 *        `fieldSpansFullRow`) that rendered the preview — both moved
 *        into `ServiceQuoteForm.tsx` and were extended there for the
 *        enabled state.
 *     3. Deletes the now-unused imports (`FormField`, `ReactNode`).
 *     4. Renders `<ServiceQuoteForm />` with the two serializable
 *        props described above.
 *
 *   The `page.module.css` classes that used to style the inline form
 *   (`.formCard`, `.formGrid`, `.field`, `.fieldLabel`, `.control`,
 *   `.optionGroup`, `.option`, `.submitBtn`) are now orphaned in the
 *   stylesheet. They will be pruned in a follow-up turn — the current
 *   file no longer references any of them.
 */

import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PartnerCTA } from '../../../../../components/marketing/PartnerCTA';
import { ServiceCard } from '../../../../../components/ServiceCard';
import { ServiceQuoteForm } from '../../../../../components/ServiceQuoteForm';
import { fetchServiceBySlug, fetchServicesForCity } from '../../../../../lib/catalog';
import { getResolvedCity } from '../../../../../lib/city';

import styles from './page.module.css';

// ─────────────────────────────────────────────────────────────────────────────
// Route prop types
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Next.js 15+ gives `params` and `searchParams` as Promises. Both must
 * be awaited. Declaring them `Promise<...>` here is what makes the
 * `await Promise.all([...])` pattern below type-check.
 *
 * `readonly` on every field, per the TypeScript rules (§26).
 */
interface ServiceDetailPageProps {
  readonly params: Promise<{ readonly slug: string }>;
  readonly searchParams: Promise<{ readonly city?: string }>;
}

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Maximum number of related-service cards rendered. Five fits the
 * grid in one row at the widest breakpoint and matches the design
 * reference.
 */
const RELATED_LIMIT = 5;

// ─────────────────────────────────────────────────────────────────────────────
// Metadata
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Per-service metadata. Mirrors the fetch the page body performs —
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

// ─────────────────────────────────────────────────────────────────────────────
// Page
// ─────────────────────────────────────────────────────────────────────────────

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

  // Primary fetch. Null → 404. Anything else throws and hits the
  // route's error boundary.
  const result = await fetchServiceBySlug(slug, citySlug);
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

  // Hero: `mediaPublicIds` holds Cloudinary IDs, not URLs. Builder is
  // deferred (§24 #11). `hasHero` gates the placeholder styling.
  const hasHero = result.service.mediaPublicIds.length > 0;

  return (
    <div className="container">
      <div className={styles.layout}>
        {/* ─────────────── Main column ─────────────── */}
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
            Hero. Decorative — aria-hidden, background-image only.
            Fixed aspect-ratio lives in page.module.css. `data-has-image`
            is the CSS hook for placeholder vs. loaded styling; it will
            flip to `true` once the Cloudinary URL builder is wired.
          */}
          <div
            aria-hidden="true"
            className={styles.hero}
            data-has-image={hasHero ? 'true' : 'false'}
          />

          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>Description</h2>
            {/*
              `description` is markdown in the contract. Rendering as
              plain text for this slice; the markdown renderer (with
              sanitization) lands with the content polish pass. The
              wrapper class is what will carry rendered-Markdown
              typography once that's in.
            */}
            <div className={styles.description}>{result.service.description}</div>
          </section>

          {/*
            The interactive quote form. See "FORM — CLIENT COMPONENT
            BOUNDARY" in the file header for why this is delegated to
            a Client Component.

            The two props passed here are the entire contract between
            this Server Component and the form:
              - `serviceId` identifies which cart item is being added.
              - `fields` is the ordered schema the form renders.
            Everything else — labels, options, validation, submission
            — lives inside `ServiceQuoteForm`.
          */}
          <ServiceQuoteForm
            serviceId={result.service.id}
            fields={result.service.formSchema.fields}
          />
        </div>

        {/* ─────────────── Sidebar ─────────────── */}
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

      {/* ─────────────── Related services ─────────────── */}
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

      {/* ─────────────── Partner CTA ─────────────── */}
      <PartnerCTA />
    </div>
  );
}