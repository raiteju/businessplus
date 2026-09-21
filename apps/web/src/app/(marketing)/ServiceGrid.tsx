/**
 * @businessplus/web — ServiceGrid (marketing section)
 *
 * One horizontally-scrolling (or 5-column on desktop) grid of service
 * cards. Used three times on the homepage: "Most Popular Services",
 * "Cleaning Services", "Maintenance".
 *
 * Takes all data as props. The page decides what to render — mock
 * data today, an API call tomorrow, with zero changes to this file.
 *
 * No interactivity. Server Component. The horizontal-scroll behavior
 * on narrow viewports is CSS-only (`overflow-x: auto` + scroll snap);
 * the scroll affordances (arrows) are placeholders that would become
 * a Client Component only if we want programmatic scroll buttons.
 */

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

      <div className={`container ${styles.gridWrap}`}>
        <ul className={styles.grid}>
          {items.map((item) => (
            <li key={item.id} className={styles.item}>
              <a href={item.href} className={styles.card}>
                <div className={styles.imageWrap}>
                  {item.imageUrl.length > 0 ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={item.imageUrl}
                      alt=""
                      className={styles.image}
                    />
                  ) : (
                    <div className={styles.imagePlaceholder} aria-hidden="true" />
                  )}
                  <span className={styles.badge}>
                    <span className={styles.badgeDot} aria-hidden="true" />
                    {item.badgeLabel}
                  </span>
                </div>
                <div className={styles.cardBody}>
                  <p className={styles.address}>{item.address}</p>
                  <p className={styles.postedAgo}>{item.postedAgo}</p>
                </div>
              </a>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}