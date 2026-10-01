'use client';

/**
 * @businessplus/web -- admin shell (top bar + sidebar + main)
 *
 * The stateful Client Component that wraps every `/admin/*` page.
 * Owns three pieces of state:
 *
 *   1. `collapsed`       -- whether the sidebar is a 260px column or
 *                            a 64px icon rail. Persisted to
 *                            localStorage so the choice survives
 *                            navigation.
 *   2. `openDropdown`    -- single state union for the bell / avatar
 *                            dropdowns. Only one can be open at a
 *                            time.
 *   3. `isSigningOut`    -- disables the "Sign out" menu item while
 *                            the sign-out Server Action is in flight.
 *
 * Receives `user`, `unreadCount`, and `recentNotifications` as props
 * from the Server Component layout (`admin/layout.tsx`), which
 * fetches them in parallel before rendering.
 *
 * ---------------------------------------------------------------------
 * BRAND LOCKUP -- SHARED <Logo /> MARK, NOT TEXT
 * ---------------------------------------------------------------------
 *
 *   The top bar renders the same `<Logo />` SVG wordmark the rest of
 *   the app uses (marketing header, provider header, footer). Two
 *   reasons:
 *
 *     1. ONE SOURCE OF TRUTH. When the brand mark ever changes, the
 *        SVG is edited in `components/brand/Logo.tsx` and every
 *        surface updates. A hand-rendered text span would drift.
 *
 *     2. THE MARK IS TWO-TONE. The "B" glyph and the "Plus" suffix
 *        carry the brand blue; "Business" is dark ink. Reproducing
 *        that with styled text would require two spans, matching
 *        kerning, and re-implementing the visual weight the SVG
 *        already encodes.
 *
 *   The "Admin" pill sits to the right of the mark, separated by the
 *   `.brand` element's `gap`. That is the ONLY visual differentiator
 *   between this header and the public site's header -- the mark is
 *   identical.
 *
 *   The `height={32}` prop is deliberate. The top bar's vertical
 *   padding is 12px top + 12px bottom, so the bar's total height is
 *   12 + 32 + 12 = 56px, the standard admin chrome height. A 40px
 *   logo (the component's default) would push the bar to 64px and
 *   make the collapse button (36px) and avatar (40px) look short
 *   by comparison.
 *
 * ---------------------------------------------------------------------
 * WHY A SEPARATE CLIENT COMPONENT (NOT INLINE IN THE LAYOUT)
 * ---------------------------------------------------------------------
 *
 *   The layout (`admin/layout.tsx`) must stay a Server Component --
 *   it reads `cookies()` via `requireSession()`, which is
 *   Server-only. If we added `'use client'` to the layout, the
 *   session gate would break.
 *
 *   So the shell is a Client Component that the layout RENDERS
 *   INSIDE, passing props down. This is the standard Next.js
 *   pattern: Server Component fetches, Client Component manages
 *   interactivity. Same split the provider surface uses.
 *
 * ---------------------------------------------------------------------
 * COLLAPSE STATE -- LIFTED, PERSISTED, FLASH-TOLERANT
 * ---------------------------------------------------------------------
 *
 *   `collapsed` lives HERE, not in `AdminSidebar`, because two
 *   things depend on it:
 *
 *     1. The sidebar's own rendering (icons-only vs icon+label).
 *     2. The `.body` grid's track width (`64px 1fr` vs `260px 1fr`).
 *
 *   PERSISTENCE: mirrored to `localStorage` under
 *   `bp_admin_sidebar_collapsed`. On mount, a `useEffect` reads it
 *   back -- a POST-MOUNT read, not a synchronous initialization, so
 *   the server and client first render agree (the server cannot
 *   read localStorage and always renders `collapsed: false`).
 *
 *   The consequence: a brief flash of the EXPANDED sidebar on the
 *   first paint of a session where the user had collapsed it. That
 *   is the standard trade-off for localStorage-backed UI state in
 *   Next.js Server Components. See the previous revision's header
 *   for the migration path (cookie-backed init) if the flash ever
 *   becomes a complaint.
 *
 * ---------------------------------------------------------------------
 * DROPDOWN STATE -- SINGLE UNION, ONE OPEN AT A TIME
 * ---------------------------------------------------------------------
 *
 *   `openDropdown: 'bell' | 'avatar' | null`. Same pattern as
 *   `ProviderHeader.tsx`. Two booleans would allow both open
 *   simultaneously, which fights for the same screen space and
 *   breaks focus management.
 *
 *   The `NotificationBell` is a CONTROLLED component -- it receives
 *   `isOpen` / `onToggle` / `onClose` and owns its own outside-click
 *   and Escape listeners. This component owns the avatar's
 *   outside-click listener (see the `useEffect` below).
 *
 * ---------------------------------------------------------------------
 * REUSED COMPONENTS
 * ---------------------------------------------------------------------
 *
 *   - `Logo` (shared, `components/brand/Logo.tsx`) -- the brand mark.
 *     Self-sufficient: renders with the correct two-tone colors
 *     without any parent style setup.
 *
 *   - `NotificationBell` (shared) -- identical to the one on the
 *     provider and marketing surfaces. The `variant="provider"` prop
 *     is used because the visual treatment (white background, grey
 *     icon) matches the admin surface, and no `variant="admin"`
 *     exists. Adding one is a single-file change to the shared
 *     component if ever wanted.
 *
 *   - `UserAvatar` (shared) -- identical to the one used by the
 *     provider header. Handles Cloudinary public_ids, absolute
 *     URLs, and the initials fallback automatically.
 *
 *   - `signOut` (Server Action from `lib/actions/auth.action.ts`)
 *     -- same call the provider header makes. On success, uses
 *     `window.location.href = '/'` (full page navigation) rather
 *     than `router.push`, because the Router Cache may hold a
 *     prefetched RSC payload for `/` rendered while the user was
 *     signed in.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { usePathname } from 'next/navigation';

import type { Notification, OwnProfile } from '@businessplus/shared-types';
import type { ReactNode } from 'react';

import { signOut } from '../../lib/actions/auth.action';
import { Logo } from '../brand/Logo';
import { NotificationBell } from '../shared/NotificationBell';
import { UserAvatar } from '../shared/UserAvatar';
import { AdminSidebar } from './AdminSidebar';

import styles from './AdminShell.module.css';

// -----------------------------------------------------------------------------
// Types and constants
// -----------------------------------------------------------------------------

interface AdminShellProps {
  /** The signed-in admin's profile. Passed from `admin/layout.tsx`. */
  readonly user: OwnProfile;

  /** Unread notification count. 0 renders no badge. */
  readonly unreadCount: number;

  /**
   * The most recent unread notifications, already limited server-side.
   * The dropdown renders these in order -- no client-side slicing.
   */
  readonly recentNotifications: readonly Notification[];

  /** The page content to render inside `<main>`. */
  readonly children: ReactNode;
}

/**
 * Single state union. Only one dropdown can be open at a time; see
 * "DROPDOWN STATE" in the file header.
 */
type OpenDropdown = 'bell' | 'avatar' | null;

/**
 * The localStorage key that persists the collapsed preference. Kept
 * as a named constant so a future "reset preferences" feature can
 * clear it without grep-and-replace.
 */
const COLLAPSED_STORAGE_KEY = 'bp_admin_sidebar_collapsed';

/**
 * Destination for the bell dropdown's "View all notifications"
 * footer link. The admin inbox does not exist yet -- we point at
 * the same notifications page the marketing chrome uses, which
 * renders the caller's inbox regardless of role.
 */
const ADMIN_NOTIFICATIONS_HREF = '/notifications';

/**
 * Height of the brand logo in the top bar. See "BRAND LOCKUP" in
 * the file header for the sizing rationale.
 */
const BRAND_LOGO_HEIGHT = 32;

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function AdminShell({
  user,
  unreadCount,
  recentNotifications,
  children,
}: AdminShellProps) {
  const pathname = usePathname() ?? '';

  const [collapsed, setCollapsed] = useState(false);
  const [openDropdown, setOpenDropdown] = useState<OpenDropdown>(null);
  const [isSigningOut, setIsSigningOut] = useState(false);

  const avatarWrapperRef = useRef<HTMLDivElement>(null);

  const closeDropdown = useCallback(() => setOpenDropdown(null), []);

  // -- Restore collapsed preference from localStorage on mount. --
  //
  // Post-mount read, not synchronous init. See "COLLAPSE STATE" in
  // the file header for the hydration-mismatch reasoning.
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(COLLAPSED_STORAGE_KEY);
      if (stored === '1') {
        setCollapsed(true);
      }
    } catch {
      // localStorage can throw in private mode / sandboxed iframes.
      // Failing to restore the preference is cosmetic.
    }
  }, []);

  // -- Persist collapsed preference whenever it changes. --
  useEffect(() => {
    try {
      window.localStorage.setItem(
        COLLAPSED_STORAGE_KEY,
        collapsed ? '1' : '0',
      );
    } catch {
      // Same as above -- persistence failure is cosmetic.
    }
  }, [collapsed]);

  // -- Outside-click + Escape for the avatar dropdown. --
  //
  // The bell owns its own outside-click listener (it is a shared
  // controlled component). This listener handles ONLY the avatar.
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

  // -- Close dropdowns on route change. --
  useEffect(() => {
    setOpenDropdown(null);
  }, [pathname]);

  // -- Handlers --

  const handleToggleCollapse = useCallback(() => {
    setCollapsed((current) => !current);
  }, []);

  const toggleBell = useCallback(() => {
    setOpenDropdown((current) => (current === 'bell' ? null : 'bell'));
  }, []);

  const toggleAvatar = useCallback(() => {
    setOpenDropdown((current) =>
      current === 'avatar' ? null : 'avatar',
    );
  }, []);

  const handleSignOut = useCallback(async (): Promise<void> => {
    if (isSigningOut) {
      return;
    }
    setIsSigningOut(true);
    try {
      await signOut();
      // Full page navigation -- see "REUSED COMPONENTS" in the file
      // header for why not router.push.
      window.location.href = '/';
    } catch {
      // Sign-out failed (extremely rare -- the action always returns
      // success and swallows API errors). Re-enable the menu item so
      // the admin can retry.
      setIsSigningOut(false);
    }
  }, [isSigningOut]);

  return (
    <div className={styles.shell}>
      <header className={styles.topBar}>
        <div className={styles.topBarInner}>
          <div className={styles.topBarLeft}>
            <button
              type="button"
              onClick={handleToggleCollapse}
              className={styles.collapseButton}
              aria-label={
                collapsed ? 'Expand sidebar' : 'Collapse sidebar'
              }
              aria-expanded={!collapsed}
              title={
                collapsed ? 'Expand sidebar' : 'Collapse sidebar'
              }
            >
              <MenuIcon />
            </button>

            <a href="/admin" className={styles.brand}>
              <Logo height={BRAND_LOGO_HEIGHT} />
              <span className={styles.brandBadge}>Admin</span>
            </a>
          </div>

          <div className={styles.actions}>
            <NotificationBell
              variant="provider"
              isOpen={openDropdown === 'bell'}
              onToggle={toggleBell}
              onClose={closeDropdown}
              unreadCount={unreadCount}
              notifications={recentNotifications}
              viewAllHref={ADMIN_NOTIFICATIONS_HREF}
            />

            <div ref={avatarWrapperRef} className={styles.dropdownWrap}>
              <button
                type="button"
                onClick={toggleAvatar}
                className={styles.avatarButton}
                aria-label={`Account menu for ${user.name}`}
                aria-haspopup="menu"
                aria-expanded={openDropdown === 'avatar'}
              >
                <UserAvatar
                  name={user.name}
                  avatarUrl={user.avatarUrl}
                  size="sm"
                  alt=""
                />
              </button>

              {openDropdown === 'avatar' && (
                <AvatarDropdown
                  userName={user.name}
                  userEmail={user.email}
                  isSigningOut={isSigningOut}
                  onNavigate={closeDropdown}
                  onSignOut={handleSignOut}
                />
              )}
            </div>
          </div>
        </div>
      </header>

      <div
        className={`${styles.body} ${
          collapsed ? styles.bodyCollapsed : ''
        }`}
      >
        <AdminSidebar collapsed={collapsed} />
        <main id="main-content" className={styles.main}>
          {children}
        </main>
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Avatar dropdown
// -----------------------------------------------------------------------------

interface AvatarDropdownProps {
  readonly userName: string;
  readonly userEmail: string;
  readonly isSigningOut: boolean;
  readonly onNavigate: () => void;
  readonly onSignOut: () => void;
}

function AvatarDropdown({
  userName,
  userEmail,
  isSigningOut,
  onNavigate,
  onSignOut,
}: AvatarDropdownProps) {
  return (
    <div className={styles.dropdown} role="menu" aria-label="Account menu">
      <div className={styles.dropdownHeader}>
        <span className={styles.dropdownTitle} title={userName}>
          {userName}
        </span>
        <span className={styles.dropdownSubtitle} title={userEmail}>
          {userEmail}
        </span>
      </div>

      <ul className={styles.menuList}>
        <li>
          <a
            href="/"
            className={styles.menuItem}
            role="menuitem"
            onClick={onNavigate}
          >
            <GlobeIcon />
            <span>Back to site</span>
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
      <line x1="4" y1="6" x2="20" y2="6" />
      <line x1="4" y1="12" x2="20" y2="12" />
      <line x1="4" y1="18" x2="20" y2="18" />
    </svg>
  );
}

function GlobeIcon() {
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
      <circle cx="12" cy="12" r="10" />
      <line x1="2" y1="12" x2="22" y2="12" />
      <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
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