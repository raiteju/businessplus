'use client';

/**
 * @businessplus/web - marketing header (2-tier, responsive)
 *
 * The chrome on every non-homepage marketing route (catalog today;
 * faq, blog, cart, service detail later). Mounted from
 * `app/(marketing)/(standard)/layout.tsx`.
 *
 * ---------------------------------------------------------------------
 * ROLE-AWARE PRIMARY NAV
 * ---------------------------------------------------------------------
 *
 *   The left-side nav links are chosen by the visitor's role:
 *
 *     signed out      ->  Categories / FAQ / Blog
 *                         (the marketing surface)
 *
 *     customer        ->  Dashboard / Browse Services / My Jobs /
 *                         Reviews
 *                         (the account-first surface)
 *
 *     provider        ->  Dashboard / Browse Services
 *                         (provider dashboard + catalog; no "My Jobs"
 *                         because providers do not post quote requests)
 *
 *     admin           ->  falls through to customer links until the
 *                         admin console ships in Phase 13c
 *
 *   Rationale: the utility strip should reflect what the visitor
 *   actually does on the site. A signed-out visitor is browsing the
 *   marketplace; a signed-in customer is managing their quote
 *   requests; a signed-in provider landed here by browsing the
 *   public catalog and their work lives at /provider.
 *
 *   "Reviews" is the customer's own review history -- the list of
 *   reviews they have left for providers. It is NOT a provider-facing
 *   nav item; providers reach their received reviews through
 *   /provider/* (once that surface ships).
 *
 *   "Change City" is unchanged across all roles. It is an
 *   environmental selector (which city's catalog renders, which
 *   providers match), not a nav destination -- it applies equally to
 *   signed-out and signed-in visitors. It stays as the first item
 *   in the strip.
 *
 *   ---------------------------------------------------------------------
 *   TWO DESTINATIONS NAMED "CATEGORIES"-ADJACENT -- WHY
 *   ---------------------------------------------------------------------
 *
 *   Before the categories-index slice, the signed-out "Categories"
 *   link pointed at `/catalog` -- the SAME destination as the
 *   "Start Now" CTA and the signed-in "Browse Services" link. Three
 *   different affordances, one destination. That was not a bug, but
 *   it was a lie: a nav item labeled "Categories" promised a
 *   taxonomy index and delivered a service listing.
 *
 *   THIS REVISION SPLITS THE TWO DESTINATIONS:
 *
 *     "Categories"      ->  /categories   (the discovery index --
 *                           a grid of category cards, each linking
 *                           into the filtered catalog)
 *
 *     "Start Now"       ->  /catalog      (the service listing,
 *                           unchanged)
 *
 *     "Browse Services" ->  /catalog      (signed-in customer link,
 *                           unchanged)
 *
 *   The signed-out nav item now matches its label. The primary CTA
 *   and the signed-in nav keep their existing destination, which is
 *   what they were always labeled as.
 *
 * ---------------------------------------------------------------------
 * BELL - SHARED COMPONENT (KNOWN ISSUE A RESOLVED)
 * ---------------------------------------------------------------------
 *
 *   Signed-in visitors (any role) get a bell icon in the utility
 *   strip, right of the primary action and left of the account menu.
 *   The bell renders the unread count as a badge and opens a
 *   dropdown listing the most recent unread notifications.
 *
 *   The bell is rendered by the shared component
 *   `components/shared/NotificationBell.tsx` with
 *   `variant="marketing"`. Before the extraction, the markup,
 *   styles, and action callbacks were duplicated in this file and
 *   in ProviderHeader.tsx. That duplication is closed -- a single
 *   source of truth for the bell behaviour on both surfaces.
 *
 *   What moved OUT of this file:
 *     - `MarketingBellDropdown` component
 *     - `BellIcon` helper
 *     - `handleNotificationClick` (mark read + navigate)
 *     - `handleMarkAllRead`
 *     - Bell wrapper ref + its outside-click branch
 *     - `markNotificationsRead` and `formatDateTime` imports
 *
 *   WHY THE BELL IS HIDDEN FROM SIGNED-OUT VISITORS
 *
 *   The bell consumes server-rendered props (unreadCount,
 *   recentNotifications) that are only fetched when a user is signed
 *   in. Rendering an empty bell for signed-out visitors would be
 *   misleading - it implies an account exists. Instead, the utility
 *   strip shows the Sign In / Register CTAs, and the bell is not
 *   rendered.
 *
 * ---------------------------------------------------------------------
 * BELL VIEW-ALL LINK - CUSTOMER INBOX URL
 * ---------------------------------------------------------------------
 *
 *   The shared bell renders a "View all notifications" footer link
 *   when `viewAllHref` is a non-empty string. This header passes
 *   `/notifications` -- the customer inbox page under the
 *   `(standard)` route group, so it inherits the same marketing
 *   chrome (search, "Start Now", Quote Cart) that surrounds this
 *   header.
 *
 *   The provider header passes a different URL
 *   (`/provider/notifications`). The bell itself is role-agnostic;
 *   the href is supplied by the role-specific header that renders
 *   it. This mirrors the two-role-single-account model -- each role
 *   keeps its own chrome across the whole surface, including the
 *   inbox.
 *
 *   Note: the bell is only rendered when `isSignedIn` is true. A
 *   signed-in provider viewing the catalog sees this marketing bell
 *   (with the `/notifications` href), not the provider bell -- the
 *   chrome follows the route, not the role. Same posture as the
 *   rest of the marketing surface: a provider browsing `/catalog`
 *   sees marketing chrome.
 *
 * ---------------------------------------------------------------------
 * TIMESTAMPS - ABSOLUTE, NOT RELATIVE
 * ---------------------------------------------------------------------
 *
 *   Same as the provider header's bell: "24 Sep 2026 @ 7:11 PM",
 *   never "5m ago". Rationale is in `lib/format.ts`. The format is
 *   rendered inside the shared bell component, so this header no
 *   longer carries the formatter import.
 *
 * ---------------------------------------------------------------------
 * CITY TAGLINE NEXT TO THE WORDMARK
 * ---------------------------------------------------------------------
 *
 *   The desktop wordmark renders the visitor's city in small muted
 *   text to the right of "BusinessPlus". Matches the design mockup.
 *
 * ---------------------------------------------------------------------
 * ROLE-ADAPTIVE PRIMARY ACTION (the right-side CTA)
 * ---------------------------------------------------------------------
 *
 *   The utility strip's right-side primary action is separate from
 *   the nav links. It is also role-aware, computed by
 *   `getPrimaryAction()`:
 *
 *     signed out            ->  (nothing)
 *     signed in, customer   ->  "Quote Cart (N)"  ->  /cart
 *     signed in, provider   ->  "My Leads (0)"    ->  /provider/leads
 *     signed in, admin      ->  (nothing)
 *
 *   The provider branch's lead count is hardcoded 0 -- tracked in
 *   the handoff as Known Issue B.
 *
 * ---------------------------------------------------------------------
 * DRAWER AVATAR - SHARED UserAvatar COMPONENT
 * ---------------------------------------------------------------------
 *
 *   The mobile drawer's user block previously rendered initials
 *   inline via a local `getInitial` helper and a
 *   `styles.drawerUserAvatar` span. As of this revision, it renders
 *   `components/shared/UserAvatar` instead -- the same component
 *   used by ProviderHeader's dropdown trigger and (via UserMenu) the
 *   desktop dropdown.
 *
 *   What changed:
 *     - Real Cloudinary-hosted avatars now render in the drawer.
 *       The previous inline span had no image path at all -- users
 *       with an uploaded avatar or a Google OAuth avatar still saw
 *       a letter, which was the visible symptom of "Cloudinary URL
 *       builder for reads" being missing (handoff Known Issue C).
 *     - Broken-image fallback is now handled by UserAvatar's
 *       `onError` branch, which reverts to initials when the CDN
 *       asset is unreachable. The inline version never needed that
 *       logic because it never rendered an <img>.
 *     - Per-user color: the previous drawer avatar used the
 *       `drawerUserAvatar` CSS background; UserAvatar uses a single
 *       shared fallback color. This is intentional -- one consistent
 *       avatar look across the app beats a color-coded surprise in
 *       one drawer. If a per-user color is wanted later, UserAvatar
 *       gains an optional `fallbackColor` prop and both call sites
 *       pass their own derivation.
 *
 *   `styles.drawerUserAvatar` in `MarketingHeader.module.css` is now
 *   dead CSS. Left in place this revision (one file per turn);
 *   flagged for cleanup in a future pass.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - Does not render SiteFooter or AuthModalProvider - those live
 *     in the outer/standard layouts.
 *   - Does not fetch anything. Props in, JSX out.
 *   - Does not set `role="banner"` - this is a section header within
 *     the standard shell.
 *
 * ---------------------------------------------------------------------
 * SIGN-OUT FROM THE DRAWER
 * ---------------------------------------------------------------------
 *
 *   Close the drawer immediately, await the Server Action, then
 *   `router.refresh()` so every Server Component re-renders in
 *   signed-out state.
 */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { useRouter } from 'next/navigation';
import { createPortal } from 'react-dom';

import type {
  Notification,
  OwnProfile,
} from '@businessplus/shared-types';

import { signOut } from '../lib/actions/auth.action';

import { Logo } from './brand/Logo';
import { useAuthModal } from './marketing/AuthModalProvider';
import { CategoriesMenu, type CategoryLink } from './marketing/CategoriesMenu';
import { CityPickerModal } from './marketing/CityPickerModal';
import { UserMenu } from './marketing/UserMenu';
import { NotificationBell } from './shared/NotificationBell';
import { UserAvatar } from './shared/UserAvatar';

import styles from './MarketingHeader.module.css';

// -----------------------------------------------------------------------------
// Public props
// -----------------------------------------------------------------------------

export interface MarketingHeaderProps {
  /**
   * Display name of the visitor's resolved city. Rendered as the
   * small tagline next to the wordmark, and as the default value of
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

  /**
   * Unread notification count for the bell badge. The layout passes
   * 0 when signed out -- the bell is not rendered in that case
   * anyway. Defaults to 0.
   */
  readonly unreadCount?: number;

  /**
   * Most recent unread notifications for the bell dropdown. The
   * layout passes an empty array when signed out. Defaults to an
   * empty array.
   */
  readonly recentNotifications?: readonly Notification[];

  /** Categories for the "Categories" dropdown. Empty = plain link. */
  readonly categories?: readonly CategoryLink[];

  /** Slug of the city the page shows -- tells the picker which to tick. */
  readonly citySlug?: string;
}

// -----------------------------------------------------------------------------
// Module-scope constants
// -----------------------------------------------------------------------------

/**
 * Destination for the bell dropdown's "View all notifications"
 * footer link on the marketing surface. The customer inbox page
 * lives under `(marketing)/(standard)`, so it inherits the marketing
 * chrome. The provider header passes a different URL
 * (`/provider/notifications`).
 */
const MARKETING_NOTIFICATIONS_HREF = '/notifications';

// -----------------------------------------------------------------------------
// Primary action - role-adaptive (the RIGHT-side CTA)
// -----------------------------------------------------------------------------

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
 * consumer appears.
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

// -----------------------------------------------------------------------------
// Nav links - role-adaptive
// -----------------------------------------------------------------------------

interface NavLink {
  readonly href: string;
  readonly label: string;
}

/**
 * Signed-out visitors browse the marketing surface.
 *
 * "Categories" points at `/categories` -- the discovery index that
 * renders a grid of category cards. Before the categories-index
 * slice, this entry pointed at `/catalog` (the service listing),
 * making the label a lie. See "TWO DESTINATIONS NAMED
 * CATEGORIES-ADJACENT" in the file header for the full reasoning.
 */
const PUBLIC_LINKS: readonly NavLink[] = [
  { href: '/categories', label: 'Categories' },
  { href: '/faq', label: 'FAQ' },
  { href: '/blog', label: 'Blog' },
];

/**
 * Signed-in customers see their account-first surface. Ordering is
 * deliberate: Dashboard first (the account home), then Browse
 * Services (the marketplace), then My Jobs (the active work),
 * then Reviews (past completed work).
 *
 * "Browse Services" continues to point at `/catalog` -- that IS the
 * service listing, and the label is honest. The signed-out
 * "Categories" entry points at the discovery index instead.
 */
const CUSTOMER_LINKS: readonly NavLink[] = [
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/catalog', label: 'Browse Services' },
  { href: '/dashboard/jobs', label: 'My Jobs' },
  { href: '/dashboard/reviews', label: 'Reviews' },
];

/**
 * Signed-in providers keep a path back to their work surface and a
 * path to browse the public catalog. No "My Jobs" / "Reviews" --
 * providers do not post quote requests and their received reviews
 * will live under `/provider/*` when that surface ships.
 */
const PROVIDER_LINKS: readonly NavLink[] = [
  { href: '/provider', label: 'Dashboard' },
  { href: '/catalog', label: 'Browse Services' },
];

/**
 * Pick the nav link set for the current visitor.
 *
 * Admin falls through to CUSTOMER_LINKS for now -- there is no
 * admin surface yet (Phase 13c). Consistent with every other role
 * gate in the codebase.
 */
function getNavLinks(currentUser: OwnProfile | null): readonly NavLink[] {
  if (currentUser === null) {
    return PUBLIC_LINKS;
  }
  if (currentUser.role === 'provider') {
    return PROVIDER_LINKS;
  }
  return CUSTOMER_LINKS;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function MarketingHeader({
  cityName,
  currentUser,
  cartCount = 0,
  unreadCount = 0,
  recentNotifications = [],
  categories = [],
  citySlug,
}: MarketingHeaderProps) {
  const router = useRouter();

  const { openSignIn, openRegister } = useAuthModal();

  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [isCityPickerOpen, setIsCityPickerOpen] = useState(false);
  const [cityAnchor, setCityAnchor] = useState<HTMLElement | null>(null);
  const [isBellOpen, setIsBellOpen] = useState(false);
  const [mounted, setMounted] = useState(false);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);

  const isSignedIn = currentUser !== null;

  const primaryAction = getPrimaryAction(currentUser, cartCount);
  const navLinks = getNavLinks(currentUser);

  useEffect(() => {
    setMounted(true);
  }, []);

  // -- Drawer: open / close --

  const closeDrawer = useCallback(() => {
    setIsDrawerOpen(false);
    triggerRef.current?.focus();
  }, []);

  const toggleDrawer = useCallback(() => {
    setIsDrawerOpen((prev) => !prev);
  }, []);

  // -- City picker: open / close --

  // Desktop: the clicked button anchors the popover. From the mobile
  // drawer there is no anchor, so the picker opens as a bottom sheet.
  const openCityPicker = useCallback(
    (event?: ReactMouseEvent<HTMLElement>) => {
      setIsDrawerOpen(false);
      setCityAnchor(event?.currentTarget ?? null);
      setIsCityPickerOpen(true);
    },
    [],
  );

  const setCityPickerOpen = useCallback((open: boolean) => {
    setIsCityPickerOpen(open);
  }, []);

  // -- Auth: open from within the drawer --

  const openSignInFromDrawer = useCallback(() => {
    setIsDrawerOpen(false);
    openSignIn();
  }, [openSignIn]);

  const openRegisterFromDrawer = useCallback(() => {
    setIsDrawerOpen(false);
    openRegister();
  }, [openRegister]);

  // -- Sign out from the drawer --

  const handleSignOutFromDrawer = useCallback(() => {
    setIsDrawerOpen(false);
    void (async () => {
      await signOut();
      router.refresh();
    })();
  }, [router]);

  // -- Bell dropdown: open / close --
  //
  // The shared NotificationBell component owns its own outside-click,
  // Escape, notification-click, and mark-all-read flows. This header
  // only owns the open/closed state, which it passes down as props.

  const closeBell = useCallback(() => {
    setIsBellOpen(false);
  }, []);

  const toggleBell = useCallback(() => {
    setIsBellOpen((prev) => !prev);
  }, []);

  // -- Escape closes the drawer --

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

  // -- Body scroll lock while the drawer is open --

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

  // -- Focus the drawer on open --

  useEffect(() => {
    if (!isDrawerOpen) {
      return;
    }
    const firstFocusable = drawerRef.current?.querySelector<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    );
    firstFocusable?.focus();
  }, [isDrawerOpen]);

  // -- Drawer focus trap --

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
        {/* ============================================================
            ROW 1 - utility strip
           ============================================================ */}
        <div className={styles.utilityStrip}>
          <div className={`container ${styles.utilityInner}`}>
            <a
              href="/"
              className={styles.mobileWordmark}
              aria-label="BusinessPlus home"
            >
              <Logo height={32} />
            </a>

            <nav aria-label="Utility" className={styles.utilityLeft}>
              <button
                type="button"
                className={styles.utilityLink}
                onClick={openCityPicker}
              >
                Change City
                <ChevronDownIcon className={styles.chevron} />
              </button>
              {navLinks.map((link) =>
                link.label === 'Categories' && categories.length > 0 ? (
                  <CategoriesMenu
                    key={link.href}
                    categories={categories}
                    triggerClassName={styles.utilityLink}
                    chevronClassName={styles.chevron}
                  />
                ) : (
                  <a
                    key={link.href}
                    href={link.href}
                    className={styles.utilityLink}
                  >
                    {link.label}
                  </a>
                ),
              )}
            </nav>

            <div className={styles.utilityRight}>
              {primaryAction !== null && (
                <a href={primaryAction.href} className={styles.utilityLink}>
                  {primaryAction.label} ({primaryAction.count})
                </a>
              )}

              {isSignedIn && (
                <NotificationBell
                  variant="marketing"
                  isOpen={isBellOpen}
                  onToggle={toggleBell}
                  onClose={closeBell}
                  unreadCount={unreadCount}
                  notifications={recentNotifications}
                  viewAllHref={MARKETING_NOTIFICATIONS_HREF}
                />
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

        {/* ============================================================
            ROW 2 - main row (wordmark + search + CTA)
           ============================================================ */}
        <div className={styles.mainRow}>
          <div className={`container ${styles.mainInner}`}>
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

      {/* ============================================================
          Mobile drawer (portalled to document.body)
         ============================================================ */}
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
                  <UserAvatar
                    name={currentUser.name}
                    avatarUrl={currentUser.avatarUrl}
                    size="md"
                  />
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
                  onClick={() => openCityPicker()}
                >
                  Change City
                  <ChevronDownIcon className={styles.drawerChevron} />
                </button>

                {navLinks.map((link) => (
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
        anchor={cityAnchor}
        currentCitySlug={citySlug ?? null}
      />
    </>
  );
}

// -----------------------------------------------------------------------------
// Icons
// -----------------------------------------------------------------------------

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