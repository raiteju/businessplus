/**
 * @businessplus/web — ServiceGrid (marketing section)
 *
 * One horizontally-scrolling grid of service cards. Used three times
 * on the homepage: "Most Popular Services", "Cleaning Services",
 * "Maintenance".
 *
 * ═════════════════════════════════════════════════════════════════════
 * SERVER / CLIENT SPLIT
 * ═════════════════════════════════════════════════════════════════════
 *
 *   This file is a Server Component. It owns only the SECTION HEADER
 *   (title + browse-all link) — pure markup, zero JS.
 *
 *   The card strip is delegated to `./ServiceCarousel`, a Client
 *   Component that tracks scroll position and renders dots. That split
 *   keeps the client bundle to the minimum: only the strip, not the
 *   whole section.
 *
 *   `items` crosses the Server → Client boundary as plain data.
 *   `ServiceGridItem` is only strings — fully serializable. No render
 *   function is passed.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY THE TYPE LIVES HERE, NOT IN THE CAROUSEL
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `ServiceGrid` is the public entry point — pages import from this
 *   file. `ServiceCarousel` is an implementation detail. Putting the
 *   `ServiceGridItem` interface on the public side means future
 *   consumers (catalog page, admin preview) have one natural import.
 *
 *   `ServiceCarousel` reads the type with `import type` — erased at
 *   compile time, no runtime coupling between the files.
 */

import { ServiceCarousel } from './ServiceCarousel';

import styles from './ServiceGrid.module.css';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single card in the grid. Every field is a value the page has
 * already resolved — this component does no data work.
 */
export interface ServiceGridItem {
  readonly id: string;
  /** Image URL, or empty string to render the placeholder tile. */
  readonly imageUrl: string;
  /** Short label rendered as a badge on the image. */
  readonly badgeLabel: string;
  /** Full address line under the card. */
  readonly address: string;
  /** Pre-formatted "posted X ago" string. */
  readonly postedAgo: string;
  /** Where clicking the card navigates. */
  readonly href: string;
}

export interface ServiceGridProps {
  /** Section title, e.g. "Most Popular Services in Saskatoon". */
  readonly title: string;
  /** "Browse all Services in Saskatoon" link target. */
  readonly browseAllHref: string;
  /** "Browse all Services in Saskatoon" link text. */
  readonly browseAllLabel: string;
  readonly items: readonly ServiceGridItem[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────────────────

export function ServiceGrid({
  title,
  browseAllHref,
  browseAllLabel,
  items,
}: ServiceGridProps) {
  return (
    <section className={styles.root}>
      <div className={`container ${styles.header}`}>
        <h2 className={styles.title}>{title}</h2>
        <a href={browseAllHref} className={styles.browseAll}>
          {browseAllLabel}
        </a>
      </div>

      <div className="container">
        <ServiceCarousel items={items} />
      </div>
    </section>
  );
}