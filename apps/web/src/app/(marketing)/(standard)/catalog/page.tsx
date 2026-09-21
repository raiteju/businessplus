/**
 * @businessplus/web — catalog listing page
 *
 * The `/catalog` route inside the `(marketing)` route group, nested
 * under the `(standard)` group that supplies the two-tier
 * MarketingHeader. Search results page for service cards, filtered by
 * city, category, and a free-text query.
 *
 * ═════════════════════════════════════════════════════════════════════
 * EXTRACTION COMPLETE (this revision)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The local `CatalogCard` function that previously lived at the
 *   bottom of this file has been extracted to
 *   `components/ServiceCard.tsx`, and the page-level inline styles
 *   have moved to `./page.module.css`.
 *
 *   The visible output is byte-identical — this was a pure refactor.
 *   Reasons for the extraction:
 *
 *     1. The card component is now importable by any listing surface
 *        (search results, category pages, "similar services" blocks)
 *        without copy-pasting the markup.
 *
 *     2. The catalog page reads as logic + composition rather than
 *        logic + 80 lines of inline-style markup.
 *
 *     3. When Cloudinary's image loader lands (§24 #11), the swap to
 *        `<Image fill />` happens in ONE file
 *        (`ServiceCard.tsx`) — not in every page that renders cards.
 *
 * ═════════════════════════════════════════════════════════════════════
 * SERVICE CARD LOCATION — WHY THE IMPORT HAS NO `marketing/` SEGMENT
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `ServiceCard.tsx` and its sibling `ServiceCard.module.css` live
 *   at `src/components/ServiceCard.*` — a direct child of
 *   `components/`, NOT inside a `marketing/` subfolder.
 *
 *   Many marketing components (HeroBanner, HeroNav, UserMenu, etc.)
 *   DO live under `components/marketing/`, but two others —
 *   `MarketingHeader.*` and `ServiceCard.*` — sit at the root of
 *   `components/`. This is a pre-existing convention split in the
 *   repo, not something introduced by the extraction. The extraction
 *   honoured the convention rather than fight it.
 *
 *   When the marketing folder is reorganized to bring every
 *   marketing-only component under `marketing/`, this import updates
 *   in one line (add `/marketing` before the component name). Until
 *   then, the path stays as-is.
 *
 * ═════════════════════════════════════════════════════════════════════
 * IMPORT DEPTH — WHY FOUR `../`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   This file lives at:
 *
 *     src/app/(marketing)/(standard)/catalog/page.tsx
 *
 *   To reach `src/`:
 *
 *     ..          → (standard)/catalog → (standard)/
 *     ../..       → (standard)/        → (marketing)/
 *     ../../..    → (marketing)/       → app/
 *     ../../../.. → app/               → src/
 *
 *   Four `../` reach `src/`. From there, `lib/catalog` resolves to
 *   `src/lib/catalog.ts`, and `components/ServiceCard` resolves to
 *   `src/components/ServiceCard.tsx`.
 *
 *   (The `(standard)/layout.tsx` sibling uses THREE `../` because it
 *   sits one directory level shallower. That is correct, not a
 *   mismatch.)
 *
 * ═════════════════════════════════════════════════════════════════════
 * OUTER ELEMENT IS <div>, NOT <main>
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `app/(marketing)/layout.tsx` already renders the page shell:
 *   skip link, `<main id="main-content">`, `<SiteFooter />`. This
 *   page therefore returns a plain `<div>` as its root — nesting a
 *   second `<main>` would produce invalid HTML and break the
 *   skip-link target.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ENTRY POINTS — WHERE USERS COME FROM
 * ═════════════════════════════════════════════════════════════════════
 *
 *   1. Hero search form on the homepage — GET → /catalog?q=<term>.
 *   2. "Browse all Services in <city>" links on the homepage's three
 *      service sections — GET → /catalog (or ?category=<slug>).
 *   3. The MarketingHeader's search bar on every inner page.
 *   4. Direct URL / bookmark — the URL is the source of truth.
 *
 * ═════════════════════════════════════════════════════════════════════
 * STATELESS FILTERS — GET FORM, NOT CLIENT STATE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The filter controls are a plain `<form method="GET"
 *   action="/catalog">`. Submitting navigates to a new URL with new
 *   query params. Zero client-side state, zero JS for the filter
 *   flow, and the URL is shareable / back-button correct.
 *
 * ═════════════════════════════════════════════════════════════════════
 * CITY RESOLUTION — PARAM OVERRIDES VISITOR CITY
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `?city=<slug>` (explicit) wins when present AND resolves to a
 *   launch city. Otherwise the visitor's middleware-resolved city is
 *   used. An invalid slug is silently ignored — a "self-healing"
 *   redirect would break the browser's back button.
 *
 * ═════════════════════════════════════════════════════════════════════
 * FILTERING — IN-MEMORY, SINGLE FETCH
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The catalog endpoint returns every service in a city in one
 *   response. Filtering happens on the server, in memory, on data
 *   already in hand. Text search matches on service name OR category
 *   name, case-insensitive substring. Deliberately naive — real
 *   relevance ranking belongs in a backend search index.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ERROR POSTURE — LOUD, SAME AS HOMEPAGE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Both fetchers throw on any non-2xx response. This page does NOT
 *   catch — if the API is unreachable, Next.js's error overlay
 *   surfaces the underlying fetch error.
 */

import type { ServiceCardData } from '@businessplus/shared-types';

import { ServiceCard } from '../../../../components/ServiceCard';
import { fetchCategories, fetchServicesForCity } from '../../../../lib/catalog';
import { getResolvedCity } from '../../../../lib/city';
import { findCityBySlug, LAUNCH_CITIES } from '../../../../lib/cities';

import styles from './page.module.css';

// ─────────────────────────────────────────────────────────────────────────────
// Search-param shape
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Next.js's shape for `searchParams` — a record whose keys may be
 * missing, and whose values are either a single string or an array
 * (a repeated query param, e.g. `?category=a&category=b`).
 */
type SearchParamsRecord = Record<
  string,
  string | readonly string[] | undefined
>;

interface CatalogPageProps {
  readonly searchParams: Promise<SearchParamsRecord>;
}

// ─────────────────────────────────────────────────────────────────────────────
// Param normalisation
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Reduce a `searchParams` value to a single trimmed string.
 *
 *   undefined         → ''
 *   'clean'           → 'clean'
 *   '  clean  '       → 'clean'
 *   ['clean', 'plumb']→ 'clean'   (first wins)
 *   []                → ''
 */
function readParam(value: string | readonly string[] | undefined): string {
  if (value === undefined) {
    return '';
  }
  if (typeof value === 'string') {
    return value.trim();
  }
  const first = value[0];
  return first !== undefined ? first.trim() : '';
}

// ─────────────────────────────────────────────────────────────────────────────
// Page
// ─────────────────────────────────────────────────────────────────────────────

export default async function CatalogPage({
  searchParams,
}: CatalogPageProps) {
  const params = await searchParams;

  const q = readParam(params.q);
  const cityParam = readParam(params.city);
  const categoryParam = readParam(params.category);

  // ── City resolution ───────────────────────────────────────────────────
  const paramCity = cityParam.length > 0 ? findCityBySlug(cityParam) : null;
  const visitorCity = await getResolvedCity();

  const activeCitySlug = paramCity !== null ? paramCity.slug : visitorCity.slug;
  const activeCityName = paramCity !== null ? paramCity.name : visitorCity.name;

  // ── Data fetch (parallel) ─────────────────────────────────────────────
  const [allServices, categories] = await Promise.all([
    fetchServicesForCity(activeCitySlug),
    fetchCategories(),
  ]);

  // ── In-memory filtering ───────────────────────────────────────────────
  const lowerQ = q.toLowerCase();

  const filtered = allServices.filter((service) => {
    if (categoryParam.length > 0 && service.categorySlug !== categoryParam) {
      return false;
    }
    if (lowerQ.length > 0) {
      const matchName = service.name.toLowerCase().includes(lowerQ);
      const matchCategory = service.categoryName.toLowerCase().includes(lowerQ);
      if (!matchName && !matchCategory) {
        return false;
      }
    }
    return true;
  });

  const activeCategory =
    categoryParam.length > 0
      ? categories.find((c) => c.slug === categoryParam) ?? null
      : null;

  // ── Header copy ───────────────────────────────────────────────────────
  const heading =
    activeCategory !== null
      ? `${activeCategory.name} in ${activeCityName}`
      : `All Services in ${activeCityName}`;

  const subheading =
    q.length > 0
      ? `${filtered.length} result${filtered.length === 1 ? '' : 's'} for "${q}"`
      : `${filtered.length} service${filtered.length === 1 ? '' : 's'} available`;

  // ── Render ────────────────────────────────────────────────────────────
  return (
    <div className={`container ${styles.root}`}>
      <header className={styles.header}>
        <h1 className={styles.heading}>{heading}</h1>
        <p className={styles.subheading}>{subheading}</p>
      </header>

      {/*
        Filter form — GET to the same route. Every field becomes a URL
        query param, so filtering is navigation, not mutation.

        The `city` field is submitted on every request so changing the
        query or category does not silently reset the user's city
        override back to the middleware-resolved default.
      */}
      <form
        method="GET"
        action="/catalog"
        role="search"
        aria-label="Filter services"
        className={styles.filterForm}
      >
        <input
          type="search"
          name="q"
          defaultValue={q}
          placeholder="Search services…"
          aria-label="Search services"
          className={styles.filterSearch}
        />

        <select
          name="category"
          defaultValue={categoryParam}
          aria-label="Filter by category"
          className={styles.filterSelect}
        >
          <option value="">All categories</option>
          {categories.map((category) => (
            <option key={category.slug} value={category.slug}>
              {category.name}
            </option>
          ))}
        </select>

        <select
          name="city"
          defaultValue={activeCitySlug}
          aria-label="Filter by city"
          className={styles.filterSelect}
        >
          {LAUNCH_CITIES.map((city) => (
            <option key={city.slug} value={city.slug}>
              {city.name}
            </option>
          ))}
        </select>

        <button type="submit" className={styles.filterSubmit}>
          Search
        </button>
      </form>

      {filtered.length === 0 ? (
        <div className={styles.empty}>
          <p className={styles.emptyTitle}>No services match your search.</p>
          <p className={styles.emptyHint}>
            Try a different query or browse all categories.
          </p>
        </div>
      ) : (
        <ul className={styles.grid}>
          {filtered.map((service: ServiceCardData) => (
            <li key={service.id} className={styles.gridItem}>
              <ServiceCard service={service} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}