/**
 * @businessplus/web -- HeroSkyline
 *
 * The decorative country skyline silhouette that renders as the base
 * layer of the marketing hero band. A single Server Component with no
 * interactivity, no client state, and one prop.
 *
 * The hero band on every public page composes three layers, bottom
 * to top:
 *
 *   1. Solid blue background (CSS on the hero container)
 *   2. Country skyline silhouette  <-- THIS COMPONENT
 *   3. Hero content: heading, search bar, popular searches
 *
 * The skyline is a country-scoped asset -- `geo.country.skylinePublicId`
 * on `GeoContext`, which the geo middleware attaches to every public
 * request. The hero reads it directly; there is no fetch, no cache
 * to invalidate, no second lookup.
 *
 * ---------------------------------------------------------------------
 * WHY A SERVER COMPONENT
 * ---------------------------------------------------------------------
 *
 *   There is no interactivity here: no click handlers, no state, no
 *   effects. It renders an `<img>` (or nothing) and stops. A Client
 *   Component would add a hydration boundary for zero behavior, and
 *   would push the `buildCloudinaryUrl` call (which reads
 *   `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME` at module load) into the
 *   client bundle unnecessarily.
 *
 *   Server Component default. No `'use client'` directive.
 *
 * ---------------------------------------------------------------------
 * WHY THE COMPONENT TAKES A PUBLIC ID, NOT A COUNTRY OBJECT
 * ---------------------------------------------------------------------
 *
 *   The prop is `skylinePublicId: string | null` -- the exact field
 *   the hero needs, nothing more. Two reasons:
 *
 *     1. NARROW CONTRACT. A caller that only has the public ID (a
 *        future feature preview, a component test, an admin
 *        preview pane) can render this component without
 *        fabricating a `Country`. The component does not need to
 *        know what a Country is.
 *
 *     2. NO DRIFT RISK. If `Country` ever gains a second skyline-
 *        adjacent field (a color, a variant, a mobile-specific
 *        asset), a Country-shaped prop would invite the component
 *        to start reading it. A string prop keeps the component
 *        scoped to what it renders today; widening the prop is a
 *        deliberate change made when there is a real second field.
 *
 *   The caller does the field selection:
 *
 *       <HeroSkyline skylinePublicId={geo.country.skylinePublicId} />
 *
 *   which is trivial and self-documenting.
 *
 * ---------------------------------------------------------------------
 * NO CLOUDINARY TRANSFORMS -- SAME DECISION AS THE PICKER
 * ---------------------------------------------------------------------
 *
 *   `buildCloudinaryUrl(skylinePublicId)` is called with NO options,
 *   producing a bare delivery URL like:
 *
 *       https://res.cloudinary.com/<cloud>/image/upload/<publicId>
 *
 *   The picker's preview (`SkylinePicker.tsx`) makes the same
 *   decision for the same reasons:
 *
 *     1. SVG SOURCES. Skylines are typically SVG silhouettes.
 *        Cloudinary's resize transforms behave inconsistently on
 *        `image/svg+xml` sources -- some are silently dropped,
 *        others produce a 400. A transform-free URL works for every
 *        format uniformly.
 *
 *     2. SIZING IS CSS. The skyline stretches full-width within its
 *        container via `object-fit: cover` and `object-position:
 *        bottom center`. The container's width (the viewport) plus
 *        its fixed aspect ratio already determines the rendered
 *        size; a `w_1920` transform would just be a second,
 *        redundant sizing mechanism that disagrees with the CSS.
 *
 *     3. CACHE UNIFORMITY. All renderers (picker preview, public
 *        hero) request the same URL for the same public ID. The
 *        CDN sees one cache key per asset, not one per caller's
 *        transform options.
 *
 *   If a future slice needs a genuinely different size (a mobile-
 *   specific asset), the right shape is a separate public ID, not a
 *   transform on this one -- because SVG compatibility is the
 *   dominant constraint and it does not go away.
 *
 * ---------------------------------------------------------------------
 * NULL MEANS "RENDER NOTHING"
 * ---------------------------------------------------------------------
 *
 *   When `skylinePublicId` is `null`, or when `buildCloudinaryUrl`
 *   returns `null` (missing env var, malformed public ID), the
 *   component returns `null` from its body -- it renders NOTHING.
 *
 *   No empty `<div>`, no placeholder, no fallback image. The hero
 *   band renders as if it never had a skyline layer: solid blue
 *   background, content on top, done.
 *
 *   WHY NO CROSS-COUNTRY FALLBACK: showing the Dubai skyline to a
 *   Canadian visitor would be worse than showing no skyline at all.
 *   A wrong-country skyline is a visual lie; no skyline is an
 *   honest blank state. The operator's action item (upload a
 *   skyline for this country) is louder when the absence is
 *   visible than when it is masked by a wrong-country placeholder.
 *
 * ---------------------------------------------------------------------
 * ACCESSIBILITY -- DECORATIVE, NOT INFORMATIVE
 * ---------------------------------------------------------------------
 *
 *   `alt=""` and `aria-hidden="true"`. The skyline is ornamental;
 *   it carries no information a screen reader user would miss. The
 *   hero's actual content (heading, search bar, popular searches)
 *   is what conveys the page's purpose.
 *
 *   A screen reader user does not hear "Country skyline" announced
 *   in the middle of the hero, because the image is invisible to
 *   the accessibility tree. Same treatment as any decorative
 *   background.
 *
 * ---------------------------------------------------------------------
 * LOADING STRATEGY -- EAGER, NOT LAZY
 * ---------------------------------------------------------------------
 *
 *   The skyline sits above the fold on desktop (bottom of the hero
 *   band, which is the top of the page). It is very likely the
 *   LCP (Largest Contentful Paint) candidate: a full-width image
 *   on the first viewport.
 *
 *   `loading="lazy"` on an above-the-fold image is a well-known
 *   anti-pattern: it delays the LCP paint behind scroll-driven
 *   heuristics, making Core Web Vitals worse, not better.
 *
 *   So the image loads eagerly. No `fetchPriority="high"` hint --
 *   the browser's default eager loading already fires this at a
 *   high priority when it is the LCP element, and a hard-coded
 *   hint on a decorative asset would fight the heuristics on pages
 *   where the heading IS the LCP element. Trust the browser.
 *
 * ---------------------------------------------------------------------
 * CLS -- NO LAYOUT SHIFT
 * ---------------------------------------------------------------------
 *
 *   The image's dimensions are not known from the public ID. To
 *   avoid Cumulative Layout Shift when the image finishes loading,
 *   the container reserves its space in CSS:
 *
 *     - The skyline wrapper has a fixed `aspect-ratio` and
 *       `position: absolute; inset: 0` (or equivalent).
 *     - The `<img>` fills that box with `object-fit: cover`.
 *
 *   The space is reserved before the image decodes; the image
 *   paints into pre-allocated space; nothing below it moves.
 *
 *   This is a CSS responsibility, documented in
 *   `HeroSkyline.module.css`. The component does not need `width`
 *   / `height` attributes because the CSS has already solved the
 *   layout problem.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No interactivity. No click handlers, no links, no state.
 *   - No Cloudinary upload. The picker owns uploads; this
 *     component only reads.
 *   - No positioning of the hero band itself. The hero owns its
 *     own layout; this component renders a layer inside whatever
 *     container the hero provides.
 *   - No responsive logic. The CSS module decides when (if ever)
 *     the skyline should be hidden on narrow viewports. The
 *     component renders unconditionally when a public ID exists.
 */

import { buildCloudinaryUrl } from '../../lib/cloudinary-url';

import styles from './HeroSkyline.module.css';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

export interface HeroSkylineProps {
  /**
   * The Cloudinary public ID of the country skyline to render, or
   * `null` when the country has no skyline set.
   *
   * Callers pass `geo.country.skylinePublicId` directly. See the
   * file header "WHY THE COMPONENT TAKES A PUBLIC ID" for why the
   * component does not accept a `Country` object.
   */
  readonly skylinePublicId: string | null;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function HeroSkyline({ skylinePublicId }: HeroSkylineProps) {
  // No transforms -- see "NO CLOUDINARY TRANSFORMS" in the file
  // header. `buildCloudinaryUrl` returns `null` for a missing env
  // var, a null/empty public ID, or an unparseable value.
  const url = buildCloudinaryUrl(skylinePublicId);

  if (url === null) {
    // Decorative layer absent. The hero renders without it -- see
    // "NULL MEANS RENDER NOTHING" in the file header.
    return null;
  }

  return (
    <div className={styles.wrapper} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt=""
        className={styles.image}
        loading="eager"
        decoding="async"
        draggable={false}
      />
    </div>
  );
}