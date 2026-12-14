'use client';

/**
 * CityPickerModal -- "Choose your city".
 *
 * Standard marketplace pattern (approved design, Dec 2026):
 *
 *   - DESKTOP: a small popover anchored under the trigger ("Change City"),
 *     not a full-screen modal. No scroll lock; click outside or Esc closes.
 *   - MOBILE (< 768px) or no anchor (opened from the drawer): a bottom
 *     sheet with a backdrop.
 *
 * Content:
 *   1. Search box -- matches every city and country we serve.
 *   2. "Detect my city" -- forgets the saved choice so the proxy picks
 *      the city from the visitor's IP again (`detectCity` action).
 *   3. Only the cities of the CURRENT country (the saved city's country).
 *   4. "Change country" -> a short country list -> that country's cities.
 *
 * The component keeps its old name and `open` / `onOpenChange` props so
 * existing call sites keep working; `anchor` is new and optional.
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';

import { detectCity, setCity } from '../../lib/actions/city.action';
import { LAUNCH_CITIES, type LaunchCity } from '../../lib/cities';

import styles from './CityPickerModal.module.css';

export interface CityPickerModalProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The element that opened the picker. Desktop popover anchors under it. */
  readonly anchor?: HTMLElement | null;
  /**
   * Slug of the city the page is showing (resolved on the server). The
   * `bp_city` cookie is not always readable from JavaScript, so this is
   * the source of truth; the cookie is only a fallback.
   */
  readonly currentCitySlug?: string | null;
}

type View = 'cities' | 'countries';

interface PopoverPosition {
  readonly top: number;
  readonly left: number;
}

const POPOVER_WIDTH = 380;
const MOBILE_BREAKPOINT = 768;

/** Next.js redirect()/notFound() throw a sentinel that must be rethrown. */
function isRedirectError(err: unknown): boolean {
  if (err === null || typeof err !== 'object') {
    return false;
  }
  const digest = (err as { digest?: unknown }).digest;
  if (typeof digest !== 'string') {
    return false;
  }
  return digest.startsWith('NEXT_REDIRECT') || digest.startsWith('NEXT_NOT_FOUND');
}

/** "AE" -> "United Arab Emirates" (falls back to the code). */
function countryName(code: string): string {
  try {
    const names = new Intl.DisplayNames(['en'], { type: 'region' });
    return names.of(code) ?? code;
  } catch {
    return code;
  }
}

function readCityCookie(): string | null {
  const match = document.cookie.match(/(?:^|;\s*)bp_city=([^;]+)/);
  return match?.[1] !== undefined ? decodeURIComponent(match[1]) : null;
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim();
}

interface SearchHit {
  readonly city: LaunchCity;
  readonly countryLabel: string;
  /** [start, end) of the matched run in the city name, or null. */
  readonly highlight: readonly [number, number] | null;
}

export function CityPickerModal({
  open,
  onOpenChange,
  anchor = null,
  currentCitySlug = null,
}: CityPickerModalProps) {
  const [mounted, setMounted] = useState(false);
  const [currentSlug, setCurrentSlug] = useState<string | null>(null);
  const [browseCountry, setBrowseCountry] = useState<string | null>(null);
  const [view, setView] = useState<View>('cities');
  const [query, setQuery] = useState('');
  // -1 = no keyboard highlight until the user presses an arrow key.
  const [activeIndex, setActiveIndex] = useState(-1);
  const [pendingSlug, setPendingSlug] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isMobile, setIsMobile] = useState(false);
  const [position, setPosition] = useState<PopoverPosition | null>(null);
  const [isPending, startTransition] = useTransition();

  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // ── Static lookups ──
  const countries = useMemo(() => {
    const counts = new Map<string, number>();
    for (const city of LAUNCH_CITIES) {
      counts.set(city.countryCode, (counts.get(city.countryCode) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([code, count]) => ({ code, count, name: countryName(code) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, []);

  const currentCity = useMemo(
    () => LAUNCH_CITIES.find((c) => c.slug === currentSlug) ?? null,
    [currentSlug],
  );

  // The country whose cities are listed: the one the user browsed to,
  // else the saved city's, else the first launch city's.
  const activeCountry =
    browseCountry ?? currentCity?.countryCode ?? LAUNCH_CITIES[0]?.countryCode ?? null;

  const countryCities = useMemo(
    () => LAUNCH_CITIES.filter((c) => c.countryCode === activeCountry),
    [activeCountry],
  );

  const hits = useMemo<readonly SearchHit[]>(() => {
    const q = normalize(query);
    if (q.length === 0) {
      return [];
    }
    const out: SearchHit[] = [];
    for (const city of LAUNCH_CITIES) {
      const label = countryName(city.countryCode);
      const name = normalize(city.name);
      const at = name.indexOf(q);
      const aliasMatch = city.aliases.some((a) => normalize(a).includes(q));
      const countryMatch =
        normalize(label).includes(q) || normalize(city.countryCode) === q;
      if (at >= 0 || aliasMatch || countryMatch) {
        out.push({
          city,
          countryLabel: label,
          highlight: at >= 0 ? [at, at + q.length] : null,
        });
      }
    }
    // Name-prefix matches first, then the rest alphabetically.
    return out.sort((a, b) => {
      const ap = a.highlight?.[0] === 0 ? 0 : 1;
      const bp = b.highlight?.[0] === 0 ? 0 : 1;
      return ap - bp || a.city.name.localeCompare(b.city.name);
    });
  }, [query]);

  // ── Lifecycle ──
  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) {
      return;
    }
    setCurrentSlug(currentCitySlug ?? readCityCookie());
    setBrowseCountry(null);
    setView('cities');
    setQuery('');
    setActiveIndex(-1);
    setError(null);
    setPendingSlug(null);
  }, [open, currentCitySlug]);

  // The page re-rendered for a new city (setCity finished): close the
  // picker and drop the "Switching..." state.
  const lastCitySlug = useRef(currentCitySlug);
  useEffect(() => {
    if (lastCitySlug.current === currentCitySlug) {
      return;
    }
    lastCitySlug.current = currentCitySlug;
    setPendingSlug(null);
    onOpenChange(false);
  }, [currentCitySlug, onOpenChange]);

  const close = useCallback(() => {
    if (isPending) {
      return;
    }
    onOpenChange(false);
  }, [isPending, onOpenChange]);

  // Desktop vs mobile, and the popover's position under the anchor.
  useLayoutEffect(() => {
    if (!open) {
      return;
    }
    const place = () => {
      const mobile = window.innerWidth < MOBILE_BREAKPOINT || anchor === null;
      setIsMobile(mobile);
      if (mobile || anchor === null) {
        setPosition(null);
        return;
      }
      const rect = anchor.getBoundingClientRect();
      const maxLeft = window.innerWidth - POPOVER_WIDTH - 16;
      setPosition({
        top: rect.bottom + 10,
        left: Math.max(16, Math.min(rect.left, maxLeft)),
      });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, anchor]);

  // Esc closes; outside click closes (desktop popover).
  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        close();
        anchor?.focus();
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target === null) {
        return;
      }
      if (panelRef.current?.contains(target) || anchor?.contains(target)) {
        return;
      }
      close();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open, close, anchor]);

  // Bottom sheet locks page scroll; the popover does not.
  useEffect(() => {
    if (!open || !isMobile) {
      return;
    }
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open, isMobile]);

  // Focus the search box when opened (desktop); on phones, the sheet
  // itself, so the keyboard does not jump up immediately.
  useEffect(() => {
    if (!open) {
      return;
    }
    const id = window.setTimeout(() => {
      if (isMobile) {
        panelRef.current?.focus();
      } else {
        searchRef.current?.focus();
      }
    }, 0);
    return () => window.clearTimeout(id);
  }, [open, isMobile]);

  // ── Actions ──
  const handleSelect = useCallback(
    (slug: string) => {
      if (isPending) {
        return;
      }
      if (slug === currentSlug) {
        onOpenChange(false);
        return;
      }
      // Optimistic: tick the picked city at once and show "Switching...",
      // while the server saves it and re-renders the page (that part takes
      // a moment, longer in dev mode).
      const previousSlug = currentSlug;
      setCurrentSlug(slug);
      setPendingSlug(slug);
      setError(null);
      startTransition(async () => {
        // No `finally`: setCity redirects, and the new page is still
        // rendering when the action returns -- keep "Switching..." up
        // until the page replaces this one. Clear it only on failure.
        try {
          await setCity(slug);
          onOpenChange(false);
        } catch (err) {
          if (isRedirectError(err)) {
            throw err;
          }
          setPendingSlug(null);
          setCurrentSlug(previousSlug);
          setError(
            err instanceof Error ? err.message : 'Could not change city. Please try again.',
          );
        }
      });
    },
    [isPending, currentSlug, onOpenChange],
  );

  const handleDetect = useCallback(() => {
    if (isPending) {
      return;
    }
    setPendingSlug('__detect__');
    setError(null);
    startTransition(async () => {
      try {
        await detectCity();
        onOpenChange(false);
      } catch (err) {
        if (isRedirectError(err)) {
          throw err;
        }
        setError('Could not detect your city. Please pick one from the list.');
      } finally {
        setPendingSlug(null);
      }
    });
  }, [isPending, onOpenChange]);

  const handleSearchKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLInputElement>) => {
      const list = query.trim().length > 0 ? hits.map((h) => h.city) : countryCities;
      if (list.length === 0) {
        return;
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setActiveIndex((i) => (i + 1) % list.length);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        setActiveIndex((i) => (i - 1 + list.length) % list.length);
      } else if (event.key === 'Enter') {
        event.preventDefault();
        const picked = list[Math.min(Math.max(activeIndex, 0), list.length - 1)];
        if (picked !== undefined) {
          handleSelect(picked.slug);
        }
      }
    },
    [query, hits, countryCities, activeIndex, handleSelect],
  );

  // Keep Tab inside the bottom sheet (it is modal); the popover is not.
  const handlePanelKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (!isMobile || event.key !== 'Tab') {
        return;
      }
      const focusable = panelRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input, [tabindex]:not([tabindex="-1"])',
      );
      if (!focusable || focusable.length === 0) {
        return;
      }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    },
    [isMobile],
  );

  if (!mounted || !open) {
    return null;
  }

  const searching = query.trim().length > 0;
  const activeCountryName = activeCountry !== null ? countryName(activeCountry) : '';

  const renderCityButton = (city: LaunchCity, index: number, sub?: string, highlight?: readonly [number, number] | null) => {
    const isCurrent = city.slug === currentSlug;
    const isActive = index === activeIndex;
    const name =
      highlight !== undefined && highlight !== null ? (
        <>
          {city.name.slice(0, highlight[0])}
          <strong className={styles.match}>{city.name.slice(highlight[0], highlight[1])}</strong>
          {city.name.slice(highlight[1])}
        </>
      ) : (
        city.name
      );
    return (
      <li key={city.slug}>
        <button
          type="button"
          className={[
            styles.option,
            isCurrent ? styles.optionCurrent : '',
            isActive ? styles.optionActive : '',
          ].join(' ')}
          onClick={() => handleSelect(city.slug)}
          onMouseEnter={() => setActiveIndex(index)}
          disabled={isPending}
          aria-current={isCurrent ? 'true' : undefined}
        >
          <span className={styles.optionText}>
            <span className={styles.optionName}>{name}</span>
            {sub !== undefined && <span className={styles.optionSub}>{sub}</span>}
          </span>
          <span className={styles.optionIndicator} aria-hidden="true">
            {pendingSlug === city.slug ? (
              <>
                <span className={styles.switching}>Switching…</span>
                <SpinnerIcon />
              </>
            ) : isCurrent ? (
              <CheckIcon />
            ) : null}
          </span>
        </button>
      </li>
    );
  };

  const panelStyle =
    !isMobile && position !== null
      ? { top: `${position.top}px`, left: `${position.left}px`, width: `${POPOVER_WIDTH}px` }
      : undefined;

  return createPortal(
    <div className={isMobile ? styles.sheetLayer : styles.popoverLayer} role="presentation">
      {isMobile && <div className={styles.backdrop} onClick={close} aria-hidden="true" />}

      <div
        ref={panelRef}
        className={isMobile ? styles.sheet : styles.popover}
        style={panelStyle}
        role="dialog"
        aria-modal={isMobile ? 'true' : undefined}
        aria-labelledby="city-picker-title"
        tabIndex={-1}
        onKeyDown={handlePanelKeyDown}
      >
        {isMobile && <div className={styles.handle} aria-hidden="true" />}

        {view === 'countries' ? (
          <>
            <div className={styles.viewHeader}>
              <button
                type="button"
                className={styles.iconButton}
                onClick={() => setView('cities')}
                aria-label="Back to cities"
              >
                <BackIcon />
              </button>
              <h2 id="city-picker-title" className={styles.viewTitle}>
                Choose country
              </h2>
            </div>
            <ul className={styles.list}>
              {countries.map((country) => {
                const isActiveCountry = country.code === activeCountry;
                return (
                  <li key={country.code}>
                    <button
                      type="button"
                      className={`${styles.option} ${isActiveCountry ? styles.optionCurrent : ''}`}
                      onClick={() => {
                        setBrowseCountry(country.code);
                        setActiveIndex(-1);
                        setView('cities');
                      }}
                      aria-current={isActiveCountry ? 'true' : undefined}
                    >
                      <span className={styles.optionName}>{country.name}</span>
                      <span className={styles.countryMeta}>
                        {country.count} {country.count === 1 ? 'city' : 'cities'}
                        {isActiveCountry ? <CheckIcon /> : <ChevronRightIcon />}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <>
            <div className={styles.viewHeader}>
              <h2 id="city-picker-title" className={styles.viewTitle}>
                Choose your city
              </h2>
              {isMobile && (
                <button type="button" className={styles.iconButton} onClick={close} aria-label="Close">
                  <CloseIcon />
                </button>
              )}
            </div>

            <label className={styles.searchWrap}>
              <span className={styles.srOnly}>Search city or country</span>
              <SearchIcon />
              <input
                ref={searchRef}
                type="search"
                className={styles.search}
                placeholder="Search city or country"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  // While searching, the top result is the Enter target.
                  setActiveIndex(e.target.value.trim().length > 0 ? 0 : -1);
                }}
                onKeyDown={handleSearchKeyDown}
                autoComplete="off"
              />
            </label>

            {searching ? (
              <>
                <p className={styles.sectionLabel} aria-live="polite">
                  {hits.length === 0
                    ? 'No matching city'
                    : `${hits.length} ${hits.length === 1 ? 'result' : 'results'}`}
                </p>
                {hits.length > 0 ? (
                  <ul className={styles.list}>
                    {hits.map((hit, i) => renderCityButton(hit.city, i, hit.countryLabel, hit.highlight))}
                  </ul>
                ) : (
                  <p className={styles.empty}>
                    We are not in that city yet. Try another city, or pick a country below.
                  </p>
                )}
              </>
            ) : (
              <>
                <button
                  type="button"
                  className={styles.detect}
                  onClick={handleDetect}
                  disabled={isPending}
                >
                  {pendingSlug === '__detect__' ? <SpinnerIcon /> : <LocateIcon />}
                  Detect my city
                </button>

                <p className={styles.sectionLabel}>Cities in {activeCountryName}</p>
                <ul className={styles.list}>
                  {countryCities.map((city, i) => renderCityButton(city, i))}
                </ul>
              </>
            )}

            <div className={styles.divider} />

            <button type="button" className={styles.changeCountry} onClick={() => setView('countries')}>
              <span className={styles.optionText}>
                <span>Change country</span>
                <span className={styles.optionSub}>
                  {countries.length} {countries.length === 1 ? 'country' : 'countries'} available
                </span>
              </span>
              <ChevronRightIcon />
            </button>
          </>
        )}

        {pendingSlug !== null && pendingSlug !== '__detect__' && (
          <p className={styles.srOnly} role="status">
            Switching city…
          </p>
        )}

        {error !== null && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
      </div>
    </div>,
    document.body,
  );
}

// ── Icons (inline stroke SVG, decorative) ──

function svgProps(size: number) {
  return {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
}

function CloseIcon() {
  return (
    <svg {...svgProps(20)}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg {...svgProps(18)} strokeWidth={2.5}>
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

function ChevronRightIcon() {
  return (
    <svg {...svgProps(16)}>
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}

function BackIcon() {
  return (
    <svg {...svgProps(20)}>
      <path d="M15 6l-6 6 6 6" />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg {...svgProps(18)} className={styles.searchIcon}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
}

function LocateIcon() {
  return (
    <svg {...svgProps(18)}>
      <circle cx="12" cy="12" r="7" />
      <circle cx="12" cy="12" r="2.5" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
    </svg>
  );
}

function SpinnerIcon() {
  return (
    <svg {...svgProps(18)} strokeWidth={2.5} className={styles.spinner}>
      <circle cx="12" cy="12" r="9" opacity="0.25" />
      <path d="M21 12a9 9 0 0 0-9-9" />
    </svg>
  );
}
