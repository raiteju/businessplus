'use client';

/**
 * @businessplus/web — ServiceCarousel
 *
 * The card strip inside a <ServiceGrid />. Client Component: it tracks
 * scroll position and renders dots that scroll back to a specific card.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY THE SPLIT (ServiceGrid = Server, Carousel = Client)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The section header ("Most Popular Services in Dubai" + "Browse all"
 *   link) is pure markup. Only the card strip needs client state. Split
 *   them so the header stays a Server Component with zero JS, and only
 *   the strip ships client bundle.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY NO `renderItem` PROP
 * ═════════════════════════════════════════════════════════════════════
 *
 *   React Server Components do not serialize FUNCTIONS across the
 *   Server → Client boundary. A `renderItem={(item) => ...}` prop from
 *   the parent would throw at render time. The data is passed instead
 *   and the card markup lives here.
 *
 *   `ServiceGridItem` is only strings — fully serializable. The type
 *   is imported from `./ServiceGrid` (type-only import, erased at
 *   compile time, no runtime coupling).
 *
 * ═════════════════════════════════════════════════════════════════════
 * ACTIVE CARD DETECTION — WHY `offsetLeft`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The naive approach — `Math.round(scrollLeft / (cardWidth + gap))` —
 *   hardcodes the gap size in JS and breaks the moment the CSS gap
 *   changes. `offsetLeft` avoids the math entirely: each card's
 *   position within the scroll content is a browser-computed value
 *   that already includes every gap and margin.
 *
 *   `handleScroll` walks every card and picks the one whose `offsetLeft`
 *   is closest to the current `scrollLeft`. O(n) on a small n, runs at
 *   scroll-event rate. No hardcoded numbers.
 *
 * ═════════════════════════════════════════════════════════════════════
 * DOTS — WHY ONE PER CARD, NOT ONE PER "PAGE"
 * ═════════════════════════════════════════════════════════════════════
 *
 *   "Cards per page" varies by viewport (5 on wide desktop, 2 on
 *   mobile). One dot per PAGE would mean:
 *
 *     - Recompute dot count on every resize.
 *     - Sub-pixel offset math to detect the current page.
 *     - Odd UX on desktop where 5 cards are visible and only 3 pages
 *       exist.
 *
 *   One dot per CARD is viewport-independent. 15 cards → 15 dots.
 *   Clicking dot N scrolls to card N. Active dot = nearest card to
 *   current scroll position. Same behavior on every screen size.
 *
 *   This is what Instagram / Twitter / Medium use for long strips and
 *   it is what fits the mockup's scale (10–20 cards per section).
 *
 * ═════════════════════════════════════════════════════════════════════
 * REDUCED MOTION
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `scroll-behavior: smooth` is set on the track in CSS and overridden
 *   to `auto` under `prefers-reduced-motion: reduce`. No JS branch —
 *   the OS preference drives it directly.
 */

import {
  useCallback,
  useRef,
  useState,
  type UIEvent,
} from 'react';

import type { ServiceGridItem } from './ServiceGrid';

import styles from './ServiceCarousel.module.css';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface ServiceCarouselProps {
  readonly items: readonly ServiceGridItem[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────────────────

export function ServiceCarousel({ items }: ServiceCarouselProps) {
  const trackRef = useRef<HTMLUListElement>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  /**
   * Walk every child and pick the one whose `offsetLeft` is closest
   * to the current `scrollLeft`. See file header "ACTIVE CARD
   * DETECTION".
   */
  const handleScroll = useCallback(
    (event: UIEvent<HTMLUListElement>) => {
      const el = event.currentTarget;
      const children = el.children;
      const scrollLeft = el.scrollLeft;

      let bestIndex = 0;
      let bestDistance = Number.POSITIVE_INFINITY;

      for (let i = 0; i < children.length; i++) {
        const child = children[i] as HTMLElement | undefined;
        if (!child) {
          continue;
        }
        const distance = Math.abs(child.offsetLeft - scrollLeft);
        if (distance < bestDistance) {
          bestDistance = distance;
          bestIndex = i;
        }
      }

      if (bestIndex !== activeIndex) {
        setActiveIndex(bestIndex);
      }
    },
    [activeIndex],
  );

  /**
   * Scroll the strip so that card N is aligned with the strip's left
   * edge. `offsetLeft` already accounts for every gap — no math. The
   * `behavior: 'smooth'` is inherited from CSS (`scroll-behavior:
   * smooth`), including the reduced-motion override.
   */
  const scrollToIndex = useCallback((index: number) => {
    const el = trackRef.current;
    if (!el) {
      return;
    }
    const target = el.children[index] as HTMLElement | undefined;
    if (!target) {
      return;
    }
    el.scrollTo({ left: target.offsetLeft });
  }, []);

  return (
    <div className={styles.root}>
      <ul
        ref={trackRef}
        className={styles.track}
        onScroll={handleScroll}
      >
        {items.map((item) => (
          <li key={item.id} className={styles.item}>
            <a href={item.href} className={styles.card}>
              <div className={styles.imageWrap}>
                {item.imageUrl.length > 0 ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={item.imageUrl} alt="" className={styles.image} />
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

      {items.length > 1 && (
        <div
          className={styles.dots}
          role="tablist"
          aria-label="Service cards"
        >
          {items.map((item, index) => {
            const isActive = index === activeIndex;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-label={`Go to card ${index + 1} of ${items.length}`}
                className={`${styles.dot} ${isActive ? styles.dotActive : ''}`}
                onClick={() => scrollToIndex(index)}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}