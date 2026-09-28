'use client';

/**
 * @businessplus/web -- provider header
 *
 * Client Component that renders the top chrome for the provider
 * surface (`/provider/*`). Distinct from `MarketingHeader` in both
 * content and intent:
 *
 *   - No "Categories", "FAQ", "Start Now" links -- those belong to
 *     the customer browse flow.
 *   - Nav is a work queue: Dashboard / Leads / Quotations / Reviews /
 *     Profile.
 *   - Signed-in identity is always visible -- bell icon + avatar
 *     dropdown replace the inline name + Sign out button.
 *
 * ---------------------------------------------------------------------
 * WHY A SEPARATE COMPONENT (NOT A PROP ON MarketingHeader)
 * ---------------------------------------------------------------------
 *
 *   The customer chrome is customer-first: search, city picker,
 *   "Start Now". The provider chrome is work-first: leads, quotes,
 *   reviews, profile. Sharing would mean conditionally rendering
 *   every link, every CTA, every piece of copy -- a menu of
 *   `user.role === ...` branches that no one wants to maintain. One
 *   extra component is cheaper than twenty conditionals.
 *
 * ---------------------------------------------------------------------
 * NAV ORDER -- DASHBOARD / LEADS / QUOTATIONS / REVIEWS / PROFILE
 * ---------------------------------------------------------------------
 *
 *   The order mirrors the provider's workflow, not the alphabet:
 *
 *     Dashboard   -- overview: KPIs + recent activity
 *     Leads       -- incoming work (I respond to these)
 *     Quotations  -- outgoing work (what I have sent)
 *     Reviews     -- incoming feedback (what I have received)
 *     Profile     -- settings
 *
 *   Leads and Quotations pair as a two-sided inbox; Reviews follows
 *   as the third inbox (customer feedback), then Profile closes the
 *   list. Placing Reviews after Profile would bury it; placing it
 *   before Quotations would break the "respond / sent" pairing.
 *
 * ---------------------------------------------------------------------
 * MONETIZATION LINKS LIVE IN THE ACCOUNT MENU, NOT THE MAIN NAV
 * ---------------------------------------------------------------------
 *
 *   Payment Capture UI slice added two provider-facing pages:
 *
 *     /provider/credits       -- buy a credit pack
 *     /provider/subscription  -- start a provider subscription
 *
 *   Both were deliberately NOT added to the desktop nav or the mobile
 *   drawer. Reasoning:
 *
 *     - Purchases are an occasional task, not part of the daily
 *       workflow. The main nav's five items (Dashboard / Leads /
 *       Quotations / Reviews / Profile) are the day-to-day loop a
 *       provider runs through. Adding "Buy Credits" next to "Leads"
 *       would nag the provider on every page they visit.
 *
 *     - The purchase surfaces are naturally discoverable at the
 *       moment they matter. A provider with zero credits sees a
 *       depleted-credits state on the leads page (future slice) and
 *       an out-of-credits banner on their dashboard. Those surfaces
 *       link directly to `/provider/credits` with an intent-revealing
 *       CTA ("Top up credits"). The account menu is the fallback
 *       path, not the primary one.
 *
 *     - The account menu already carries "account-level" actions
 *       (Edit Profile, Sign out). "Buy Credits" and "Subscription"
 *       are account-level in the same sense -- settings and money,
 *       not work. Placing them next to Edit Profile keeps the two
 *       categories (work vs. account) cleanly separated between the
 *       main nav and the dropdown.
 *
 *   If usage data later shows providers are missing these pages, the
 *   promotion path is a single `NAV_ITEMS` addition -- no structural
 *   change required. Do NOT pre-promote on speculation.
 *
 * ---------------------------------------------------------------------
 * BELL + AVATAR -- TWO-DROPDOWN HEADER
 * ---------------------------------------------------------------------
 *
 *   Two independent dropdowns, each toggled by its own trigger:
 *
 *     Bell   -- rendered by the shared `NotificationBell` component
 *               (components/shared/NotificationBell.tsx). Handles
 *               its own outside-click, Escape, notification-click
 *               and mark-all-read flows, and renders a "View all
 *               notifications" footer link pointing at the provider
 *               inbox URL.
 *     Avatar -- user avatar (via shared `UserAvatar`) + "Edit
 *               Profile", "Buy Credits", "Subscription", and
 *               "Sign out".
 *
 *   Only ONE dropdown can be open at a time. Opening one closes the
 *   other -- two overlapping dropdowns would fight for the same
 *   screen space and confuse focus management. The parent owns this
 *   invariant via the `openDropdown` state union; the shared bell
 *   is a CONTROLLED component (isOpen + onToggle + onClose).
 *
 *   CLOSE TRIGGERS (avatar):
 *     - Click outside the avatar wrapper.
 *     - Escape key.
 *     - Navigating via any link inside the dropdown.
 *     - Successful sign-out.
 *
 *   The bell component owns its own outside-click and Escape
 *   listeners; this file's listener only handles the avatar.
 *
 * ---------------------------------------------------------------------
 * BELL VIEW-ALL LINK -- PROVIDER INBOX URL
 * ---------------------------------------------------------------------
 *
 *   The shared bell renders a "View all notifications" footer link
 *   when `viewAllHref` is a non-empty string. The provider side
 *   passes `/provider/notifications` -- the provider inbox page.
 *   The marketing header passes a different URL (`/notifications`)
 *   for the customer inbox.
 *
 *   The bell itself is role-agnostic; the href is supplied by the
 *   role-specific header that renders it.
 *
 * ---------------------------------------------------------------------
 * SHARED BELL COMPONENT -- KNOWN ISSUE A RESOLVED
 * ---------------------------------------------------------------------
 *
 *   Before the extraction, the bell markup, styles, and action
 *   callbacks existed here AND in MarketingHeader.tsx as inlined
 *   copies (~90 lines TSX + ~120 lines CSS per side). The
 *   extraction to `components/shared/NotificationBell.tsx` collapsed
 *   both copies into one. The `variant` prop ('provider' |
 *   'marketing') switches the palette; everything else is identical.
 *
 *   What moved OUT of this file:
 *     - `BellDropdown` component
 *     - `BellIcon` helper
 *     - `handleNotificationClick` (mark read + navigate)
 *     - `handleMarkAllRead`
 *     - Bell wrapper ref + its outside-click branch
 *     - `markNotificationsRead` and `formatDateTime` imports
 *
 * ---------------------------------------------------------------------
 * TIMESTAMPS -- ABSOLUTE, NOT RELATIVE
 * ---------------------------------------------------------------------
 *
 *   The bell dropdown renders each notification's `createdAt` as an
 *   absolute timestamp ("24 Sep 2026 @ 7:11 PM"), not relative
 *   ("5m ago"). Rationale is in `lib/format.ts` "ABSOLUTE DATE+TIME,
 *   NOT RELATIVE" -- for a services marketplace, users make
 *   time-sensitive decisions against these values.
 *
 * ---------------------------------------------------------------------
 * PROPS FROM THE SERVER LAYOUT
 * ---------------------------------------------------------------------
 *
 *   `unreadCount` and `recentNotifications` are props, not fetched
 *   here. The provider layout (`provider/layout.tsx`) fetches both
 *   in parallel with the user, and the layout is `force-dynamic` --
 *   every navigation that re-executes the layout ships fresh values.
 *
 * ---------------------------------------------------------------------
 * AVATAR -- SHARED UserAvatar COMPONENT
 * ---------------------------------------------------------------------
 *
 *   The dropdown trigger renders `components/shared/UserAvatar` --
 *   the same component used by MarketingHeader's mobile drawer and
 *   by UserMenu (the desktop dropdown on the marketing surface).
 *
 *   The trigger renders real Cloudinary-hosted avatars. When no
 *   avatar exists, or the CDN asset 404s, UserAvatar falls back to
 *   initials automatically.
 *
 *   The prop `userAvatarUrl` is REQUIRED (not optional). The
 *   server layout always has `user.avatarUrl` in scope -- the
 *   own-profile DTO carries it -- so there is no case where the
 *   value is unknown. Making it required forces the layout to
 *   pass it and prevents a future contributor from silently
 *   regressing to initials-only by forgetting the prop.
 *
 *   `size="sm"` (32px) rather than `size="md"` (40px): the
 *   `.avatarButton` trigger is 40x40 with a 1px transparent
 *   border, so the content box is 38x38. A 40px avatar would
 *   overflow and get clipped by the button's `overflow: hidden`;
 *   32px sits cleanly inside with a thin ring of button background
 *   around it -- the same visual rhythm the old inline initials
 *   circle had.
 *
 *   `styles.avatarInitials` in `ProviderHeader.module.css` remains
 *   dead CSS. It is out of scope for this revise (one file per
 *   turn); flagged for the next CSS-cleanup pass alongside the
 *   same-named class in MarketingHeader.module.css.
 *
 * ---------------------------------------------------------------------
 * SIGN OUT -- FULL PAGE NAVIGATION, NOT CLIENT ROUTER
 * ---------------------------------------------------------------------
 *
 *   `signOut()` Server Action, then `window.location.href = '/'` on
 *   success. The Router Cache may hold a prefetched RSC payload for
 *   `/` rendered while the user was signed in; a full page load
 *   bypasses that cache.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { usePathname } from 'next/navigation';

import type { Notification } from '@businessplus/shared-types';

import { signOut } from '../../lib/actions/auth.action';
import { Logo } from '../brand/Logo';
import { NotificationBell } from '../shared/NotificationBell';
import { UserAvatar } from '../shared/UserAvatar';

import styles from './ProviderHeader.module.css';

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

interface ProviderHeaderProps {
  /** The signed-in provider's display name. Passed from the layout. */
  readonly userName: string;

  /**
   * The signed-in provider's avatar URL or Cloudinary public_id.
   * `null` when the provider has never uploaded one. Rendered by the
   * shared `UserAvatar` component, which handles both the image
   * branch and the initials fallback.
   *
   * Required (not optional) -- see "AVATAR -- SHARED UserAvatar
   * COMPONENT" in the file header for why the layout always
   * supplies this.
   */
  readonly userAvatarUrl: string | null;

  /** Unread notification count. 0 renders no badge. */
  readonly unreadCount: number;

  /**
   * The most recent unread notifications, already limited server-side.
   * The dropdown renders these in order -- no client-side slicing.
   */
  readonly recentNotifications: readonly Notification[];
}

interface NavItem {
  readonly label: string;
  readonly href: string;
  /**
   * Require exact pathname equality? Only Dashboard uses this --
   * `/provider` would otherwise match `/provider/leads` too.
   */
  readonly exact?: boolean;
}

/**
 * Single state union. Only one dropdown can be open at a time;
 * opening one closes the other. Two separate booleans would allow
 * both open simultaneously, which breaks focus management.
 */
type OpenDropdown = 'bell' | 'avatar' | null;

const NAV_ITEMS: readonly NavItem[] = [
  { label: 'Dashboard', href: '/provider', exact: true },
  { label: 'Leads', href: '/provider/leads' },
  { label: 'Quotations', href: '/provider/quotations' },
  { label: 'Reviews', href: '/provider/reviews' },
  { label: 'Profile', href: '/provider/profile' },
];

/**
 * Destination for the bell dropdown's "View all notifications"
 * footer link. The provider inbox page lives under the provider
 * route group so it inherits the provider chrome.
 */
const PROVIDER_NOTIFICATIONS_HREF = '/provider/notifications';

/**
 * Destinations for the monetization actions in the account menu.
 * Declared as constants so the same value is not re-typed in the
 * JSX. See "MONETIZATION LINKS LIVE IN THE ACCOUNT MENU" in the
 * file header for why they are not in `NAV_ITEMS`.
 */
const PROVIDER_CREDITS_HREF = '/provider/credits';
const PROVIDER_SUBSCRIPTION_HREF = '/provider/subscription';

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function ProviderHeader({
  userName,
  userAvatarUrl,
  unreadCount,
  recentNotifications,
}: ProviderHeaderProps) {
  const pathname = usePathname() ?? '';

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [openDropdown, setOpenDropdown] = useState<OpenDropdown>(null);

  const avatarWrapperRef = useRef<HTMLDivElement>(null);

  const closeDropdown = useCallback(() => setOpenDropdown(null), []);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);

  // -- Outside-click + Escape for the avatar dropdown. --
  //
  // The bell component owns its own outside-click listener. This
  // listener only manages the avatar: when the avatar is open and a
  // click lands outside the avatar wrapper, close it. A click that
  // lands ON the bell trigger is outside the avatar wrapper too, so
  // this fires and closes the avatar -- the bell's own toggle then
  // takes over in the same event cycle.

  useEffect(() => {
    if (openDropdown !== 'avatar') {
      return;
    }

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node;
      const insideAvatar =
        avatarWrapperRef.current?.contains(target) === true;
      if (!insideAvatar) {
        closeDropdown();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeDropdown();
      }
    };

    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openDropdown, closeDropdown]);

  // -- Close dropdowns on route change --

  useEffect(() => {
    setOpenDropdown(null);
  }, [pathname]);

  // -- Sign out --

  const handleSignOut = useCallback(async (): Promise<void> => {
    if (isSigningOut) {
      return;
    }
    setIsSigningOut(true);
    try {
      await signOut();
      window.location.href = '/';
    } catch {
      setIsSigningOut(false);
    }
  }, [isSigningOut]);

  // -- Active nav helper --

  function isActive(item: NavItem): boolean {
    if (item.exact === true) {
      return pathname === item.href;
    }
    return pathname === item.href || pathname.startsWith(`${item.href}/`);
  }

  const toggleBell = useCallback(() => {
    setOpenDropdown((current) => (current === 'bell' ? null : 'bell'));
  }, []);

  const toggleAvatar = useCallback(() => {
    setOpenDropdown((current) =>
      current === 'avatar' ? null : 'avatar',
    );
  }, []);

  return (
    <header className={styles.header}>
      <div className="container">
        <div className={styles.inner}>
          {/* -- Brand -- */}
          <a
            href="/provider"
            className={styles.brand}
            aria-label="BusinessPlus provider home"
          >
            <Logo />
            <span className={styles.brandTag}>Provider</span>
          </a>

          {/* -- Desktop nav -- */}
          <nav className={styles.nav} aria-label="Provider navigation">
            <ul className={styles.navList}>
              {NAV_ITEMS.map((item) => (
                <li key={item.href}>
                  <a
                    href={item.href}
                    className={
                      isActive(item)
                        ? `${styles.navLink} ${styles.navLinkActive}`
                        : styles.navLink
                    }
                  >
                    {item.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          {/* -- Right cluster: bell + avatar + hamburger -- */}
          <div className={styles.actions}>
            <NotificationBell
              variant="provider"
              isOpen={openDropdown === 'bell'}
              onToggle={toggleBell}
              onClose={closeDropdown}
              unreadCount={unreadCount}
              notifications={recentNotifications}
              viewAllHref={PROVIDER_NOTIFICATIONS_HREF}
            />

            <div ref={avatarWrapperRef} className={styles.dropdownWrap}>
              <button
                type="button"
                onClick={toggleAvatar}
                className={styles.avatarButton}
                aria-label={`Account menu for ${userName}`}
                aria-haspopup="menu"
                aria-expanded={openDropdown === 'avatar'}
              >
                <UserAvatar
                  name={userName}
                  avatarUrl={userAvatarUrl}
                  size="sm"
                  alt=""
                />
              </button>

              {openDropdown === 'avatar' && (
                <AvatarDropdown
                  userName={userName}
                  isSigningOut={isSigningOut}
                  onEditProfile={closeDropdown}
                  onSignOut={handleSignOut}
                />
              )}
            </div>

            <button
              type="button"
              onClick={() => setDrawerOpen((v) => !v)}
              className={styles.hamburger}
              aria-label={
                drawerOpen ? 'Close navigation menu' : 'Open navigation menu'
              }
              aria-expanded={drawerOpen}
              aria-controls="provider-mobile-drawer"
            >
              {drawerOpen ? <CloseIcon /> : <MenuIcon />}
            </button>
          </div>
        </div>
      </div>

      {drawerOpen && (
        <>
          <div
            className={styles.backdrop}
            onClick={closeDrawer}
            aria-hidden="true"
          />
          <nav
            id="provider-mobile-drawer"
            className={styles.drawer}
            aria-label="Provider navigation"
          >
            <ul className={styles.drawerList}>
              {NAV_ITEMS.map((item) => (
                <li key={item.href}>
                  <a
                    href={item.href}
                    onClick={closeDrawer}
                    className={
                      isActive(item)
                        ? `${styles.drawerLink} ${styles.drawerLinkActive}`
                        : styles.drawerLink
                    }
                  >
                    {item.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </>
      )}
    </header>
  );
}

// -----------------------------------------------------------------------------
// Avatar dropdown
// -----------------------------------------------------------------------------

interface AvatarDropdownProps {
  readonly userName: string;
  readonly isSigningOut: boolean;
  readonly onEditProfile: () => void;
  readonly onSignOut: () => void;
}

function AvatarDropdown({
  userName,
  isSigningOut,
  onEditProfile,
  onSignOut,
}: AvatarDropdownProps) {
  return (
    <div className={styles.dropdown} role="menu" aria-label="Account menu">
      <div className={styles.dropdownHeader}>
        <span className={styles.dropdownTitle} title={userName}>
          {userName}
        </span>
        <span className={styles.dropdownSubtitle}>Provider account</span>
      </div>

      <ul className={styles.menuList}>
        <li>
          <a
            href="/provider/profile"
            className={styles.menuItem}
            role="menuitem"
            onClick={onEditProfile}
          >
            <UserIcon />
            <span>Edit Profile</span>
          </a>
        </li>
        <li>
          <a
            href={PROVIDER_CREDITS_HREF}
            className={styles.menuItem}
            role="menuitem"
            onClick={onEditProfile}
          >
            <CreditIcon />
            <span>Buy Credits</span>
          </a>
        </li>
        <li>
          <a
            href={PROVIDER_SUBSCRIPTION_HREF}
            className={styles.menuItem}
            role="menuitem"
            onClick={onEditProfile}
          >
            <SubscriptionIcon />
            <span>Subscription</span>
          </a>
        </li>
        <li>
          <button
            type="button"
            className={styles.menuItem}
            role="menuitem"
            onClick={onSignOut}
            disabled={isSigningOut}
          >
            <LogOutIcon />
            <span>{isSigningOut ? 'Signing out...' : 'Sign out'}</span>
          </button>
        </li>
      </ul>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Icons
// -----------------------------------------------------------------------------

function MenuIcon() {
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
      <line x1="4" y1="6" x2="20" y2="6" />
      <line x1="4" y1="12" x2="20" y2="12" />
      <line x1="4" y1="18" x2="20" y2="18" />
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

function UserIcon() {
  return (
    <svg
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
      <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  );
}

/**
 * Wallet-style icon for the "Buy Credits" menu entry. Two stacked
 * coins with a currency glyph. Readable at 18px -- do not add fine
 * detail, it disappears at this size.
 */
function CreditIcon() {
  return (
    <svg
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
      <ellipse cx="12" cy="7" rx="7" ry="3" />
      <path d="M5 7v6c0 1.66 3.13 3 7 3s7-1.34 7-3V7" />
      <path d="M5 13v4c0 1.66 3.13 3 7 3s7-1.34 7-3v-4" />
    </svg>
  );
}

/**
 * Repeat-arrow icon for the "Subscription" menu entry. Conveys the
 * recurring-billing nature of the page without using a calendar
 * (which would suggest a one-off date rather than a cycle).
 */
function SubscriptionIcon() {
  return (
    <svg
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
      <path d="M21 12a9 9 0 0 1-15 6.7L3 16" />
      <path d="M3 12a9 9 0 0 1 15-6.7L21 8" />
      <polyline points="21 3 21 8 16 8" />
      <polyline points="3 21 3 16 8 16" />
    </svg>
  );
}

function LogOutIcon() {
  return (
    <svg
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
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16 17 21 12 16 7" />
      <line x1="21" y1="12" x2="9" y2="12" />
    </svg>
  );
}