/**
 * @businessplus/web — HomeRowBanner
 *
 * A full-width advertising banner rendered BETWEEN two horizontal
 * service rows on the marketing homepage. Reads the currently-winning
 * banner for a given slot (default: `home_row_cta`) from the public
 * catalog API and renders it as a clickable band.
 *
 * ---------------------------------------------------------------------
 * WHY A DEDICATED COMPONENT (NOT INLINE ON THE PAGE)
 * ---------------------------------------------------------------------
 *
 *   The banner slot needs four things every time it renders:
 *
 *     1. A server-side fetch scoped to the resolved city.
 *     2. Handling the "no banner for this slot" case (the common
 *        case during launch, when most slots are empty).
 *     3. Null-rendering when the slot has no matching banner.
 *     4. Conditional link-wrapping based on the banner's `linkUrl`
 *        and `openInNewTab` fields.
 *
 *   Inlining that into `page.tsx` would work today and become a
 *   copy-paste problem the moment a second slot is wired (the
 *   `cart_top` slot on the cart page, `dashboard_banner` on the
 *   provider dashboard, etc.). The component is the honest boundary:
 *   one place to change the resolution logic for every consumer.
 *
 * ---------------------------------------------------------------------
 * WINNER RESOLUTION HAPPENS SERVER-SIDE
 * ---------------------------------------------------------------------
 *
 *   An earlier revision of this component (and of its fetcher)
 *   assumed the API returned a LIST of candidate banners sorted by
 *   priority, and picked `banners[0]` client-side. That was wrong:
 *
 *     - The endpoint `GET /catalog/banners/:slot` resolves the
 *       winner SERVER-SIDE — applying the priority sort, the window
 *       check, and the city-vs-global fallback — and returns
 *       `{ banner: Banner | null }`.
 *
 *     - The previous fetcher passed that response through
 *       `extractItems()`, which looked for a `banners` (plural)
 *       array, found none, and returned `[]`. This component then
 *       rendered `null` even when a banner existed, and logged
 *       `[catalog] Unexpected list payload shape for 'banners'` on
 *       every homepage render.
 *
 *   The fix is in the fetcher (`lib/catalog.ts`
 *   `fetchBannerForSlot`, renamed from `fetchBannersForSlot`). This
 *   component now consumes the singular return directly.
 *
 *   WHY THE RESOLUTION BELONGS SERVER-SIDE: the winner is a single
 *   deterministic answer — running the same priority sort on the
 *   client would duplicate the server's logic in a second codebase
 *   and let the two diverge. The API is authoritative; the client
 *   renders what it says.
 *
 * ---------------------------------------------------------------------
 * WHY THE FETCH IS INSIDE THE COMPONENT
 * ---------------------------------------------------------------------
 *
 *   The alternative — fetch in `page.tsx`, pass the winning banner as
 *   a prop — would couple the page to the fetcher's return shape and
 *   force every page that renders a slot to repeat the four steps
 *   above. The component's contract is narrower and safer:
 *
 *     <HomeRowBanner slot="home_row_cta" citySlug={city.slug} />
 *
 *   The page does not know or care whether a banner exists. The
 *   component reads the same fetch cache the page's `fetchServicesForCity`
 *   call uses (see `lib/catalog.ts` "CACHING"), so the added cost is
 *   one tag-scoped fetch, not a new network hop per slot.
 *
 *   COST OF THIS SHAPE: the homepage now has TWO catalog fetches
 *   instead of one (`fetchServicesForCity` + `fetchBannerForSlot`).
 *   Both run under `force-dynamic` (the homepage layout opts out of
 *   every Next.js cache layer), so both hit the API per request. The
 *   banner fetch is bounded — one row per slot, at most — and the
 *   server's response for an empty slot is a `{ banner: null }` that
 *   this component renders as nothing.
 *
 * ---------------------------------------------------------------------
 * WHY THE COMPONENT DOES NOT CATCH FETCH FAILURES
 * ---------------------------------------------------------------------
 *
 *   `fetchBannerForSlot` throws on any non-2xx response — same
 *   posture as `fetchServicesForCity`. This component deliberately
 *   does NOT catch. If the catalog API is unreachable, Next.js's
 *   error overlay surfaces the underlying fetch error. Silent
 *   failures during initial wiring hide real bugs.
 *
 *   Note that the fetcher DOES translate a 404 to `null` — an
 *   unknown slot identifier is a "no banner" signal, not an error.
 *   That translation lives in the fetcher; this component sees only
 *   `Banner | null`.
 *
 *   A follow-up hardening pass (tracked as debt in `page.tsx`'s own
 *   header) will wrap both fetches in `Promise.allSettled` so the
 *   homepage degrades gracefully when the API is down. The banners
 *   component inherits that improvement automatically when the
 *   page-level hardening ships — no change to this file.
 *
 * ---------------------------------------------------------------------
 * WHY THE SECTION HAS NO ARIA-LABEL AND NO `<aside>`
 * ---------------------------------------------------------------------
 *
 *   The banner is tangential content (an ad), but the accessibility
 *   contract for ads on a public marketing page is simpler than it
 *   first appears:
 *
 *     - The image's `alt` text is REQUIRED (enforced by the model).
 *       That is the ad's primary accessible content.
 *
 *     - If the banner links somewhere, the `<a>` element provides a
 *       named link — screen reader users hear the destination.
 *
 *   Adding `<section aria-label="Sponsored content">` would promote
 *   the wrapper to a `region` landmark, which screen reader users
 *   would hear as a landmark they can jump to. That is too prominent
 *   for an ad. `<aside>` has the same problem.
 *
 *   A plain `<section>` without `aria-label` is not a landmark — it
 *   is just a container. Its children (image alt, link) are announced
 *   inline with the rest of the page content. That is the correct
 *   weight for a promotional band between two content sections.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No client state. Pure Server Component; no scroll tracking, no
 *     rotation, no dismissal.
 *
 *   - No responsive transform of the image. The `HeroSkyline`
 *     component (a sibling in this directory) makes the same choice
 *     for the same reason — SVG sources behave inconsistently under
 *     Cloudinary transforms, and CSS sizing handles every viewport
 *     correctly without one.
 *
 *   - No click tracking. The `campaignTag` is emitted on the banner
 *     as a `data-campaign` attribute so a future analytics layer can
 *     hook it without touching this file. Nothing reads it today.
 *
 *   - No multi-slot rendering. The component renders ONE banner for
 *     ONE slot. If a design ever calls for two banners side by side
 *     in the same slot, that is a new component.
 */

import { fetchBannerForSlot } from '../../lib/catalog';
import { buildCloudinaryUrl } from '../../lib/cloudinary-url';

import styles from './HomeRowBanner.module.css';

import type { BannerSlot } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

export interface HomeRowBannerProps {
  /**
   * Which ad slot to render. The homepage uses `'home_row_cta'`
   * today; the same component will serve `'cart_top'` on the cart
   * page, `'dashboard_banner'` on the provider dashboard, and any
   * other slot that wants a full-width band.
   *
   * Typed as the `BannerSlot` union from shared-types so a typo like
   * `'home_hero_cta'` is a compile error, not a runtime miss.
   */
  readonly slot: BannerSlot;

  /**
   * The visitor's resolved city slug (from `getResolvedCity()` on the
   * parent page). Passed to the API so the server can pick the
   * city-specific banner when one exists, falling back to a global
   * banner if not.
   *
   * An empty string is a legal value — it means "the visitor's city
   * is known but not a launch market". The fetcher treats an empty
   * string as omitted and lets the API's own geo middleware resolve
   * the fallback. Same convention as `fetchServicesForCity`.
   */
  readonly citySlug: string;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export async function HomeRowBanner({
  slot,
  citySlug,
}: HomeRowBannerProps) {
  // The fetcher is cached under `CATALOG_TAGS.banners(slot)` — an
  // admin write to any banner for this slot purges every city's
  // version of it at once. See `admin-banners.action.ts`
  // "REVALIDATION -- TWO LAYERS, NOT ONE".
  //
  // Returns `Banner | null`. The API resolves the winner server-side
  // (priority sort, window check, city-vs-global fallback). See
  // "WINNER RESOLUTION HAPPENS SERVER-SIDE" in the file header.
  const banner = await fetchBannerForSlot(slot, citySlug);

  // The common case during launch: no active banner for this slot.
  // Rendering `null` here is the contract that lets the homepage
  // stack cleanly whether the slot is filled or empty — no
  // reserved-but-empty band, no placeholder. The two neighboring
  // ServiceGrid sections butt together exactly as if this component
  // were not in the tree.
  if (banner === null) {
    return null;
  }

  // No transforms — same reasoning as HeroSkyline. An SVG banner
  // would suffer from inconsistent Cloudinary transform behavior;
  // CSS sizing handles every viewport without one.
  const imageUrl = buildCloudinaryUrl(banner.imagePublicId);
  if (imageUrl === null) {
    // Defensive: `buildCloudinaryUrl` returns null when the
    // Cloudinary env var is missing or the public ID is malformed.
    // Both are silent failures in dev; returning null here collapses
    // to "render nothing", which is the same behavior as an empty
    // slot — a state the surrounding homepage already handles.
    return null;
  }

  const picture = (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={imageUrl}
      alt={banner.altText}
      className={styles.image}
      loading="lazy"
      decoding="async"
      draggable={false}
    />
  );

  return (
    <section
      className={styles.root}
      // Emitted for a future analytics layer. Nothing reads it today.
      // `undefined` (not `''`) when the banner is untagged so the
      // attribute is omitted entirely rather than rendered empty.
      data-campaign={banner.campaignTag ?? undefined}
    >
      <div className="container">
        {banner.linkUrl !== null ? (
          <a
            href={banner.linkUrl}
            className={styles.link}
            {...(banner.openInNewTab
              ? { target: '_blank', rel: 'noopener noreferrer' }
              : {})}
          >
            {picture}
          </a>
        ) : (
          picture
        )}
      </div>
    </section>
  );
}