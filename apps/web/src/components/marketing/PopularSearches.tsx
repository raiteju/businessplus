'use client';

/**
 * @businessplus/web — PopularSearches
 *
 * The pills row on the homepage hero. Client Component because it
 * owns two pieces of state: the scrollable viewport's offset (drives
 * the arrow disabled states) and the local list of visible pills
 * (drives the X-to-remove interaction).
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY A CLIENT COMPONENT (THE SERVER/CLIENT SPLIT)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The hero banner stays a Server Component. This file is the one
 *   interactive island inside it — same pattern as
 *   `ServiceGrid.tsx` (Server) ↔ `ServiceCarousel.tsx` (Client).
 *
 *   The split matters because promoting the whole hero to 'use client'
 *   would ship the skyline SVG, headline, search form, and signup band
 *   to the browser as hydratable markup for zero benefit. Only the
 *   pills row needs state.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY THE ARROWS WERE NO-OPS IN THE PREVIOUS VERSION
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The old inline `PopularSearches` rendered the arrows as plain
 *   `<button>` elements with no `onClick` — decorative placeholders
 *   that the file header explicitly documented as "coming later."
 *
 *   The user-visible symptom: on a wide desktop viewport, all seven
 *   pills fit inside the container, so there is nothing to scroll.
 *   The arrows look identical to the enabled state, so users try
 *   them, nothing happens, and they conclude the carousel is broken.
 *
 *   The fix has two parts:
 *
 *     1. Wire the arrows to `scrollBy()` on the pills container.
 *     2. Track the container's scroll offset and DISABLE the arrows
 *        at the extremes. A disabled arrow with reduced opacity
 *        communicates "nothing to scroll" — an enabled-looking arrow
 *        that silently no-ops does not.
 *
 * ═════════════════════════════════════════════════════════════════════
 * SCROLL-BY-80%, NOT SCROLL-BY-PAGE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Each arrow click advances the container by 80% of its visible
 *   width. Full-width paging (100%) is disorienting — the user loses
 *   the visual anchor of the previously-leftmost pill. A partial
 *   advance keeps a slice of context on screen and reads as "scroll
 *   a bit" rather than "jump a page."
 *
 *   Same value used by every horizontal carousel that isn't trying
 *   to be a slideshow (Netflix, Spotify, Pinterest).
 *
 * ═════════════════════════════════════════════════════════════════════
 * EDGE DETECTION — WHY A THRESHOLD, NOT A STRICT EQUALITY
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The naive check for "fully scrolled right" is:
 *
 *       scrollLeft + clientWidth === scrollWidth
 *
 *   That comparison is unreliable in practice. Fractional pixel
 *   positions, zoom levels, and browser-specific sub-pixel rounding
 *   all produce off-by-a-fraction results — the arrow stays enabled
 *   on the last pill, the user clicks it, and nothing happens because
 *   the container is already at max.
 *
 *   A small threshold (4px) treats "within 4px of the edge" as at
 *   the edge. That matches the user's perception — a sub-pixel gap
 *   is not scrollable in any meaningful sense.
 *
 * ═════════════════════════════════════════════════════════════════════
 * THE X BUTTON — LOCAL REMOVE, NOT PERSISTED
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Clicking the X removes the pill from the visible list. That
 *   removal lives in `useState` — it does NOT persist across page
 *   loads or sync to any backend.
 *
 *   Rationale: the design mockup doesn't specify whether the X is
 *   "dismiss this suggestion for me" or "remove this suggestion for
 *   everyone." Those are very different features. Without that spec,
 *   the honest implementation is the one the user's click implies:
 *   the pill goes away, right now, for this session.
 *
 *   When the persistence story is defined, the callback becomes a
 *   fetch to a `POST /users/me/dismissed-searches` endpoint or a
 *   Server Action. The component's public surface (props) does not
 *   change — it stays a stateless-view + callback boundary.
 *
 * ═════════════════════════════════════════════════════════════════════
 * HTML VALIDITY — WHY NO NESTED <button>
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The previous markup wrapped the entire pill in a `<button>` and
 *   put the CloseIcon inside it. That's an interactive element
 *   nested inside an interactive element — invalid HTML, and it
 *   breaks keyboard tab order (the outer button "swallows" the
 *   inner one's focus).
 *
 *   The correct shape is two siblings:
 *
 *     <div class="pill">
 *       <a class="pillLabel" href="/catalog?q=...">Label</a>
 *       <button class="pillClose" aria-label="Remove Label">×</button>
 *     </div>
 *
 *   The label is a link to the search results — clicking the pill
 *   text triggers a search. The X is a button that removes the pill
 *   from the list. Both are focusable, in the right order, and
 *   semantically correct.
 *
 * ═════════════════════════════════════════════════════════════════════
 * PREFERS-REDUCED-MOTION
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `el.scrollBy({ behavior: 'smooth' })` honors the user's OS
 *   motion preference — browsers disable smooth scrolling for
 *   `prefers-reduced-motion: reduce`. No JS branch needed here; the
 *   platform handles it. The CSS module does the same for hover
 *   transitions.
 */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type UIEvent,
} from 'react';

import styles from './PopularSearches.module.css';

// ─────────────────────────────────────────────────────────────────────────────
// Data — static demo list, kept local to this file
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Initial pill labels. Order is meaningful — it's the visual order
 * on first render. The X removes from this list at runtime; the
 * original constant is never mutated.
 *
 * This is a demo list. When the API exposes a "popular searches"
 * or "your recent searches" endpoint, the parent Server Component
 * fetches it and passes `initialPills` as a prop. See the props
 * interface below for the seam.
 */
const DEFAULT_PILLS: readonly string[] = [
  'Electrical',
  'Cleaning',
  'Gardening',
  'Plumbing',
  'AC Works',
  'Renovation',
  'Moving',
];

// ─────────────────────────────────────────────────────────────────────────────
// Public props
// ─────────────────────────────────────────────────────────────────────────────

export interface PopularSearchesProps {
  /**
   * Initial pill labels. Defaults to `DEFAULT_PILLS`. When the parent
   * Server Component later fetches a personalised or curated list, it
   * passes it here — the component's behavior is identical.
   */
  readonly initialPills?: readonly string[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────────────────

export function PopularSearches({
  initialPills = DEFAULT_PILLS,
}: PopularSearchesProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [pills, setPills] = useState<readonly string[]>(initialPills);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  // ── Scroll offset tracking ──

  const updateScrollState = useCallback(() => {
    const el = scrollRef.current;
    if (el === null) {
      return;
    }
    // Threshold rationale — see "EDGE DETECTION" in the file header.
    const threshold = 4;
    const { scrollLeft, scrollWidth, clientWidth } = el;
    setCanScrollLeft(scrollLeft > threshold);
    setCanScrollRight(scrollLeft + clientWidth < scrollWidth - threshold);
  }, []);

  // Recompute on mount, on resize, and whenever the pill list changes
  // (removing a pill can flip the right arrow from enabled to disabled
  // by making the row fit).
  useEffect(() => {
    updateScrollState();
  }, [updateScrollState, pills]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el === null) {
      return;
    }
    // ResizeObserver is more reliable than the window resize event —
    // it fires on container-size changes (fonts loading, sidebar
    // toggling) that a window listener would miss.
    const observer = new ResizeObserver(() => {
      updateScrollState();
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [updateScrollState]);

  const handleScroll = useCallback(
    (_event: UIEvent<HTMLDivElement>) => {
      updateScrollState();
    },
    [updateScrollState],
  );

  // ── Arrow handlers ──

  const scrollBy = useCallback((direction: 'left' | 'right') => {
    const el = scrollRef.current;
    if (el === null) {
      return;
    }
    // 80% of viewport width — see "SCROLL-BY-80%" in the file header.
    const amount = el.clientWidth * 0.8;
    el.scrollBy({
      left: direction === 'left' ? -amount : amount,
      behavior: 'smooth',
    });
  }, []);

  // ── X handler ──

  const removePill = useCallback((label: string) => {
    setPills((prev) => prev.filter((pill) => pill !== label));
  }, []);

  return (
    <div className={`container ${styles.root}`}>
      <span className={styles.label}>Popular Searches</span>

      <button
        type="button"
        className={styles.arrow}
        aria-label="Scroll popular searches left"
        onClick={() => scrollBy('left')}
        disabled={!canScrollLeft}
      >
        <ChevronLeftIcon />
      </button>

      <div
        ref={scrollRef}
        className={styles.pills}
        onScroll={handleScroll}
      >
        {pills.map((label) => {
          const searchHref = `/catalog?q=${encodeURIComponent(label)}`;
          return (
            <div key={label} className={styles.pill}>
              <a href={searchHref} className={styles.pillLabel}>
                {label}
              </a>
              <button
                type="button"
                className={styles.pillClose}
                aria-label={`Remove ${label}`}
                onClick={() => removePill(label)}
              >
                <CloseIcon />
              </button>
            </div>
          );
        })}
      </div>

      <button
        type="button"
        className={styles.arrow}
        aria-label="Scroll popular searches right"
        onClick={() => scrollBy('right')}
        disabled={!canScrollRight}
      >
        <ChevronRightIcon />
      </button>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Inline icons (Lucide paths, MIT)
// ─────────────────────────────────────────────────────────────────────────────

interface IconProps {
  readonly className?: string;
}

function ChevronLeftIcon({ className }: IconProps) {
  return (
    <svg
      className={className}
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m15 18-6-6 6-6" />
    </svg>
  );
}

function ChevronRightIcon({ className }: IconProps) {
  return (
    <svg
      className={className}
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m9 18 6-6-6-6" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}