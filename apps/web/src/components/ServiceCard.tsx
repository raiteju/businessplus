/**
 * @businessplus/web — service listing card
 *
 * A single card in a service listing grid. Extracted from the local
 * `CatalogCard` function that previously lived inside
 * `app/(marketing)/(standard)/catalog/page.tsx` — the inline-styled
 * markup was 80 lines and duplicated the extraction note in that
 * page's own file header.
 *
 * ═════════════════════════════════════════════════════════════════════
 * NOT THE HOMEPAGE CARD
 * ═════════════════════════════════════════════════════════════════════
 *
 *   This is NOT the same card the homepage renders. The homepage's
 *   `ServiceCarousel` uses a different visual:
 *
 *     Homepage card        →  badge overlaid on the image,
 *                             address + posted-time footer,
 *                             horizontal scroll snap
 *
 *     This card (catalog)  →  badge in the content area,
 *                             city · provider count footer,
 *                             grid layout
 *
 *   They are two distinct designs. Unifying them is a future
 *   decision — it needs a design call on which pattern wins, not a
 *   code merge. Until then, they live as separate components.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY IT TAKES `ServiceCardData`, NOT `ServiceGridItem`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The listing page (`/catalog`) works with the raw API DTO — it
 *   fetches `ServiceCardData[]` from `fetchServicesForCity()` and
 *   passes each element straight through. There is no reason to
 *   introduce an intermediate `ServiceGridItem` shape for that path;
 *   the mapping is a one-line conversion that adds no value.
 *
 *   The homepage's `ServiceGridItem` exists because `ServiceCarousel`
 *   needs to normalize a *presentation-ready* shape (pre-formatted
 *   "posted X ago" strings, pre-resolved image URLs, an `href` baked
 *   in) before crossing the Server → Client boundary. That concern
 *   does not exist for a Server-rendered grid — the catalog page
 *   renders this card directly on the server, so the raw DTO is the
 *   correct input.
 *
 * ═════════════════════════════════════════════════════════════════════
 * IMAGE — CSS BACKGROUND, NOT `next/image`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The thumbnail renders as a CSS `background-image` on a div, not
 *   via `next/image`, for the same reason it did before extraction:
 *
 *     1. `next/image` requires a configured loader for remote URLs.
 *        Cloudinary's loader is deferred (handoff §24 #11), so
 *        remote-URL optimization is not wired yet.
 *
 *     2. A decorative card image does not need srcset negotiation on
 *        the first pass.
 *
 *   When the Cloudinary loader lands, this swaps to `<Image fill />`
 *   with a `sizes` hint. Flagged in the file so the swap is a lookup,
 *   not archaeology.
 *
 * ═════════════════════════════════════════════════════════════════════
 * SERVER / CLIENT BOUNDARY
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Server Component. No `'use client'`, no hooks, no browser APIs.
 *   The parent catalog page renders this on the server and ships only
 *   HTML — zero JS for the card itself. When the card gains
 *   interactivity (a "save to cart" button, hover analytics), it
 *   becomes a Client Component, and that boundary moves with the
 *   feature, not with this composition site.
 *
 * ═════════════════════════════════════════════════════════════════════
 * CSS — TOKEN USAGE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `ServiceCard.module.css` uses design tokens (`var(--bp-*)`) for
 *   the values that are clearly tokenized elsewhere in the codebase
 *   (colors, radii, fonts, weights). It keeps literal hex values for
 *   two shades that are not yet in the token set:
 *
 *     #f3f4f6  — thumbnail placeholder + badge background
 *     #374151  — badge text
 *
 *   Those two literals are preserved verbatim from the pre-extraction
 *   inline styles so the visual output is byte-identical. When those
 *   shades enter the token system, they migrate in one pass — the
 *   same cleanup applies to the homepage carousel.
 */

import type { ServiceCardData } from '@businessplus/shared-types';

import styles from './ServiceCard.module.css';

// ─────────────────────────────────────────────────────────────────────────────
// Props
// ─────────────────────────────────────────────────────────────────────────────

export interface ServiceCardProps {
  /**
   * The service DTO. Every field consumed is read directly from the
   * API response — no derived values, no pre-formatting done by the
   * caller. Field-by-field use is documented in the component body.
   */
  readonly service: ServiceCardData;
}

// ─────────────────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────────────────

export function ServiceCard({ service }: ServiceCardProps) {
  /*
    Two-line footer copy: "Dubai · 3 providers".
    Singular/plural on the count — "1 provider" reads correctly, and
    the runtime cost is one ternary.
  */
  const providerLabel =
    service.providerCount === 1
      ? '1 provider'
      : `${service.providerCount} providers`;

  const hasThumbnail =
    typeof service.thumbnailUrl === 'string' && service.thumbnailUrl.length > 0;

  return (
    <a href={`/services/${service.slug}`} className={styles.root}>
      {/*
        Thumbnail. Rendered as a background-image div rather than an
        <img> because next/image's remote loader is not yet wired (see
        the file header "IMAGE"). The aspect-ratio is a CSS rule on
        .thumbnail so every card reserves the same vertical space
        regardless of whether the image loads.
      */}
      <div
        aria-hidden="true"
        className={styles.thumbnail}
        style={
          hasThumbnail
            ? { backgroundImage: `url(${service.thumbnailUrl})` }
            : undefined
        }
      />

      <div className={styles.body}>
        {/* Category badge — upper case, uppercase, monospace-adjacent. */}
        <span className={styles.badge}>{service.categoryName}</span>

        {/* Service name — the card's primary heading. Uses <h3> for
            the document outline; the listing page groups cards inside
            <ul><li>, and <h3> sits cleanly under the page's <h1>. */}
        <h3 className={styles.title}>{service.name}</h3>

        {/* Meta line — city and provider count, both real backend
            values. No invented data. */}
        <p className={styles.meta}>
          {service.cityName} · {providerLabel}
        </p>
      </div>
    </a>
  );
}