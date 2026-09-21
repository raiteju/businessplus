'use client';

/**
 * @businessplus/web — marketing header (2-tier, responsive)
 *
 * The chrome on every non-homepage marketing route (catalog today;
 * faq, blog, cart, service detail later). Mounted from
 * `app/(marketing)/(standard)/layout.tsx`.
 *
 * ═════════════════════════════════════════════════════════════════════
 * CITY TAGLINE NEXT TO THE WORDMARK (this revision)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The desktop wordmark now renders the visitor's city in small
 *   muted text directly below "BusinessPlus". This matches the
 *   design mockup, which shows the city name acting as a subtle
 *   location context beneath the brand mark.
 *
 *   The city value comes from the `cityName` prop, which the parent
 *   Server Component layout resolves via `getResolvedCity()` (see
 *   `(standard)/layout.tsx`). It reflects the middleware-resolved
 *   visitor city, not the page-level `?city=` override — the header
 *   intentionally says "where the visitor is", the page says "what
 *   they're browsing". Reconciling the two is a separate, deferred
 *   design decision.
 *
 *   On mobile (< 768px) the desktop wordmark is hidden entirely
 *   (`.wordmark { display: none }` in the mobile media query), and
 *   the mobile-only `.mobileWordmark` in the utility strip takes
 *   over — no city tagline there, matching the design.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ROLE-ADAPTIVE PRIMARY ACTION (handoff §24 #27)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The utility strip's right-side primary action is role-aware,
 *   computed by `getPrimaryAction()`:
 *
 *     signed out            →  (nothing)
 *     signed in, customer   →  "Quote Cart (N)"  →  /cart
 *     signed in, provider   →  "My Leads (0)"    →  /provider/leads
 *     signed in, admin      →  (nothing)
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHAT THIS FILE DOES NOT DO
 * ═════════════════════════════════════════════════════════════════════
 *
 *   - Does not render SiteFooter or AuthModalProvider — those live
 *     in the outer/standard layouts.
 *   - Does not fetch anything. Props in, JSX out. See §27 lesson #140.
 *   - Does not set `role="banner"` — this is a section header within
 *     the standard shell (see (standard)/layout.tsx for the DOM
 *     ordering that makes it a sibling of <main>).
 *
 * ═════════════════════════════════════════════════════════════════════
 * SIGN-OUT FROM THE DRAWER
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Same contract as HeroNav: close the drawer immediately, await the
 *   Server Action, then router.refresh() so every Server Component
 *   re-renders in signed-out state.
 */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { useRouter } from 'next/navigation';
import { createPortal } from 'react-dom';

import type { OwnProfile } from '@businessplus/shared-types';

import { signOut } from '../lib/actions/auth.action';

import { Logo } from './brand/Logo';
import { useAuthModal } from './marketing/AuthModalProvider';
import { CityPickerModal } from './marketing/CityPickerModal';
import { UserMenu } from './marketing/UserMenu';

import styles from './MarketingHeader.module.css';

// ─────────────────────────────────────────────────────────────────────────────
// Public props
// ─────────────────────────────────────────────────────────────────────────────

export interface MarketingHeaderProps {
  /**
   * Display name of the visitor's resolved city. Rendered as the
   * small tagline under the wordmark, and as the default value of
   * the location input in the search bar.
   */
  readonly cityName: string;

  /**
   * The signed-in user's profile, or `null` when signed out. Drives
   * the signed-in/signed-out swap AND the role-adaptive primary
   * action.
   */
  readonly currentUser: OwnProfile | null;

  /**
   * Number of items in the visitor's quote cart. Used ONLY when the
   * signed-in user is a customer. Defaults to 0.
   */
  readonly cartCount?: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Primary action — role-adaptive
// ─────────────────────────────────────────────────────────────────────────────

type PrimaryActionKind = 'cart' | 'leads';

interface PrimaryAction {
  readonly kind: PrimaryActionKind;
  readonly href: string;
  readonly label: string;
  readonly count: number;
}

/**
 * Decide what right-side action (if any) the current user should see.
 * Duplicated in `HeroNav.tsx`; extraction is correct when a THIRD
 * consumer appears (§26).
 */
function getPrimaryAction(
  currentUser: OwnProfile | null,
  cartCount: number,
): PrimaryAction | null {
  if (currentUser === null) {
    return null;
  }
  if (currentUser.role === 'customer') {
    return {
      kind: 'cart',
      href: '/cart',
      label: 'Quote Cart',
      count: cartCount,
    };
  }
  if (currentUser.role === 'provider') {
    return {
      kind: 'leads',
      href: '/provider/leads',
      label: 'My Leads',
      count: 0,
    };
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Nav link data
// ─────────────────────────────────────────────────────────────────────────────

interface NavLink {
  readonly href: string;
  readonly label: string;
}

/**
 * Links rendered in the desktop utility strip AND the mobile drawer.
 */
const PRIMARY_LINKS: readonly NavLink[] = [
  { href: '/catalog', label: 'Categories' },
  { href: '/faq', label: 'FAQ' },
  { href: '/blog', label: 'Blog' },
];

// ─────────────────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────────────────

export function MarketingHeader({
  cityName,
  currentUser,
  cartCount = 0,
}: MarketingHeaderProps) {
  const router = useRouter();

  const { openSignIn, openRegister } = useAuthModal();

  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [isCityPickerOpen, setIsCityPickerOpen] = useState(false);
  const [mounted, setMounted] = useState(false);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);

  const isSignedIn = currentUser !== null;

  const primaryAction = getPrimaryAction(currentUser, cartCount);

  useEffect(() => {
    setMounted(true);
  }, []);

  // ── Drawer: open / close ──

  const closeDrawer = useCallback(() => {
    setIsDrawerOpen(false);
    triggerRef.current?.focus();
  }, []);

  const toggleDrawer = useCallback(() => {
    setIsDrawerOpen((prev) => !prev);
  }, []);

  // ── City picker: open / close ──

  const openCityPicker = useCallback(() => {
    setIsDrawerOpen(false);
    setIsCityPickerOpen(true);
  }, []);

  const setCityPickerOpen = useCallback((open: boolean) => {
    setIsCityPickerOpen(open);
  }, []);

  // ── Auth: open from within the drawer ──

  const openSignInFromDrawer = useCallback(() => {
    setIsDrawerOpen(false);
    openSignIn();
  }, [openSignIn]);

  const openRegisterFromDrawer = useCallback(() => {
    setIsDrawerOpen(false);
    openRegister();
  }, [openRegister]);

  // ── Sign out from the drawer ──

  const handleSignOutFromDrawer = useCallback(() => {
    setIsDrawerOpen(false);
    void (async () => {
      await signOut();
      router.refresh();
    })();
  }, [router]);

  // ── Escape closes the drawer ──

  useEffect(() => {
    if (!isDrawerOpen) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeDrawer();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isDrawerOpen, closeDrawer]);

  // ── Body scroll lock while the drawer is open ──

  useEffect(() => {
    if (!isDrawerOpen) {
      return;
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [isDrawerOpen]);

  // ── Focus the drawer on open ──

  useEffect(() => {
    if (!isDrawerOpen) {
      return;
    }
    const firstFocusable = drawerRef.current?.querySelector<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    );
    firstFocusable?.focus();
  }, [isDrawerOpen]);

  // ── Drawer focus trap ──

  const handleDrawerKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.key !== 'Tab') {
        return;
      }
      const focusable = drawerRef.current?.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      );
      if (!focusable || focusable.length === 0) {
        return;
      }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const active = document.activeElement;

      if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    },
    [],
  );

  return (
    <>
      <header className={styles.root}>
        {/* ═══════════════════════════════════════════════════════════
            ROW 1 — utility strip
           ═══════════════════════════════════════════════════════════ */}
        <div className={styles.utilityStrip}>
          <div className={`container ${styles.utilityInner}`}>
            {/* Mobile-only wordmark (desktop wordmark lives in Row 2). */}
            <a
              href="/"
              className={styles.mobileWordmark}
              aria-label="BusinessPlus home"
            >
              <Logo height={32} />
            </a>

            {/* Desktop left nav. */}
            <nav aria-label="Utility" className={styles.utilityLeft}>
              <button
                type="button"
                className={styles.utilityLink}
                onClick={openCityPicker}
              >
                Change City
                <ChevronDownIcon className={styles.chevron} />
              </button>
              {PRIMARY_LINKS.map((link) => (
                <a key={link.href} href={link.href} className={styles.utilityLink}>
                  {link.label}
                </a>
              ))}
            </nav>

            {/* Right actions + mobile cart/hamburger. */}
            <div className={styles.utilityRight}>
              {primaryAction !== null && (
                <a href={primaryAction.href} className={styles.utilityLink}>
                  {primaryAction.label} ({primaryAction.count})
                </a>
              )}

              {isSignedIn ? (
                <div className={styles.desktopAccount}>
                  <UserMenu currentUser={currentUser} />
                </div>
              ) : (
                <div className={styles.desktopAccount}>
                  <button
                    type="button"
                    className={styles.utilityLink}
                    onClick={openSignIn}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    className={`${styles.utilityLink} ${styles.utilityLinkEmphasis}`}
                    onClick={openRegister}
                  >
                    Register
                  </button>
                </div>
              )}

              {primaryAction?.kind === 'cart' && (
                <a
                  href={primaryAction.href}
                  className={styles.mobileCartIcon}
                  aria-label={`${primaryAction.label}, ${primaryAction.count} items`}
                >
                  <CartIcon />
                  {primaryAction.count > 0 && (
                    <span
                      className={styles.mobileCartBadge}
                      aria-hidden="true"
                    >
                      {primaryAction.count}
                    </span>
                  )}
                </a>
              )}

              {/* Mobile hamburger. */}
              <button
                ref={triggerRef}
                type="button"
                className={styles.mobileBurger}
                aria-label={isDrawerOpen ? 'Close menu' : 'Open menu'}
                aria-expanded={isDrawerOpen}
                aria-controls="marketing-mobile-drawer"
                onClick={toggleDrawer}
              >
                <BurgerIcon open={isDrawerOpen} />
              </button>
            </div>
          </div>
        </div>

        {/* ═══════════════════════════════════════════════════════════
            ROW 2 — main row (wordmark + search + CTA)
           ═══════════════════════════════════════════════════════════ */}
        <div className={styles.mainRow}>
          <div className={`container ${styles.mainInner}`}>
            {/*
              Desktop wordmark — Logo + city tagline stacked
              vertically inside one link. See "CITY TAGLINE NEXT TO
              THE WORDMARK" in the file header.
            */}
            <a
              href="/"
              className={styles.wordmark}
              aria-label="BusinessPlus home"
            >
              <Logo height={40} />
              <span className={styles.tagline}>{cityName}</span>
            </a>

            <form
              className={styles.searchCluster}
              role="search"
              aria-label="Service search"
              action="/catalog"
              method="get"
            >
              <label className={styles.searchSegment}>
                <span className="visually-hidden">Search services</span>
                <SearchIcon className={styles.searchIcon} />
                <input
                  type="search"
                  name="q"
                  placeholder="What are you looking for?"
                  className={styles.searchInput}
                  autoComplete="off"
                />
              </label>

              <span className={styles.searchDivider} aria-hidden="true" />

              <label className={styles.locationSegment}>
                <span className="visually-hidden">Location</span>
                <LocationIcon className={styles.locationIcon} />
                <input
                  type="text"
                  name="city"
                  defaultValue={cityName}
                  className={styles.locationInput}
                  autoComplete="off"
                />
              </label>
            </form>

            <a href="/catalog" className={styles.startNow}>
              Start Now
            </a>
          </div>
        </div>
      </header>

      {/* ═══════════════════════════════════════════════════════════════
          Mobile drawer (portalled to document.body)
         ═══════════════════════════════════════════════════════════════ */}
      {mounted &&
        createPortal(
          <div
            className={`${styles.drawerLayer} ${
              isDrawerOpen ? styles.drawerLayerOpen : ''
            }`}
            aria-hidden={!isDrawerOpen}
          >
            <div
              className={styles.backdrop}
              onClick={closeDrawer}
              aria-hidden="true"
            />

            <div
              id="marketing-mobile-drawer"
              ref={drawerRef}
              className={styles.drawer}
              role="dialog"
              aria-modal="true"
              aria-label="Main menu"
              onKeyDown={handleDrawerKeyDown}
            >
              <div className={styles.drawerHeader}>
                <a
                  href="/"
                  className={styles.drawerWordmark}
                  onClick={closeDrawer}
                  aria-label="BusinessPlus home"
                >
                  <Logo height={32} />
                </a>
                <button
                  type="button"
                  className={styles.drawerClose}
                  onClick={closeDrawer}
                  aria-label="Close menu"
                >
                  <CloseIcon />
                </button>
              </div>

              {isSignedIn && (
                <div className={styles.drawerUser}>
                  <span
                    className={styles.drawerUserAvatar}
                    aria-hidden="true"
                  >
                    {getInitial(currentUser.name)}
                  </span>
                  <span className={styles.drawerUserText}>
                    <span className={styles.drawerUserName}>
                      {currentUser.name}
                    </span>
                    <span className={styles.drawerUserEmail}>
                      {currentUser.email}
                    </span>
                  </span>
                </div>
              )}

              <nav className={styles.drawerNav} aria-label="Mobile">
                <button
                  type="button"
                  className={styles.drawerLink}
                  onClick={openCityPicker}
                >
                  Change City
                  <ChevronDownIcon className={styles.drawerChevron} />
                </button>

                {PRIMARY_LINKS.map((link) => (
                  <a
                    key={link.href}
                    href={link.href}
                    className={styles.drawerLink}
                    onClick={closeDrawer}
                  >
                    {link.label}
                  </a>
                ))}

                {primaryAction !== null && (
                  <a
                    href={primaryAction.href}
                    className={styles.drawerLink}
                    onClick={closeDrawer}
                  >
                    {primaryAction.label} ({primaryAction.count})
                  </a>
                )}

                {!isSignedIn && (
                  <button
                    type="button"
                    className={styles.drawerLink}
                    onClick={openSignInFromDrawer}
                  >
                    Sign In
                  </button>
                )}

                {isSignedIn && (
                  <button
                    type="button"
                    className={styles.drawerLink}
                    onClick={handleSignOutFromDrawer}
                  >
                    Sign Out
                  </button>
                )}
              </nav>

              {!isSignedIn && (
                <button
                  type="button"
                  className={styles.drawerCta}
                  onClick={openRegisterFromDrawer}
                >
                  Register
                </button>
              )}
            </div>
          </div>,
          document.body,
        )}

      <CityPickerModal
        open={isCityPickerOpen}
        onOpenChange={setCityPickerOpen}
      />
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function getInitial(name: string): string {
  const first = name.trim().charAt(0);
  return first.length > 0 ? first.toUpperCase() : '?';
}

// ─────────────────────────────────────────────────────────────────────────────
// Icons
// ─────────────────────────────────────────────────────────────────────────────

interface IconProps {
  readonly className?: string;
}

function ChevronDownIcon({ className }: IconProps) {
  return (
    <svg
      className={className}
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
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function SearchIcon({ className }: IconProps) {
  return (
    <svg
      className={className}
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );
}

function LocationIcon({ className }: IconProps) {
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
      <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
      <circle cx="12" cy="10" r="3" />
    </svg>
  );
}

function CartIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="8" cy="21" r="1" />
      <circle cx="19" cy="21" r="1" />
      <path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

function BurgerIcon({ open }: { readonly open: boolean }) {
  return (
    <span
      className={`${styles.burger} ${open ? styles.burgerOpen : ''}`}
      aria-hidden="true"
    >
      <span className={styles.burgerLine} />
      <span className={styles.burgerLine} />
      <span className={styles.burgerLine} />
    </span>
  );
}