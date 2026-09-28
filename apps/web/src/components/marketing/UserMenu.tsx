'use client';

/**
 * @businessplus/web -- UserMenu
 *
 * The signed-in user's avatar and dropdown menu, rendered in
 * `<MarketingHeader />` when a session exists. Shows the user's name
 * + email, role-aware navigation links, and the Sign Out action.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY A PLAIN DROPDOWN, NOT role="menu"
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The WAI-ARIA `role="menu"` pattern exists for application
 *   menubars: Tab moves into the menu, arrow keys navigate items,
 *   Escape closes, etc. It has specific requirements -- every direct
 *   child must be a `menuitem`/`menuitemradio`/`menuitemcheckbox`,
 *   and the dropdown header (name + email) is a special case that
 *   must be handled as a non-focusable group.
 *
 *   That complexity is for menus with ten-plus items navigated by
 *   keyboard alone. Our dropdown has three or four things (user info,
 *   a short list of links, Sign Out). The `role="menu"` pattern would
 *   add spec ceremony without improving accessibility -- screen
 *   reader users navigate via Tab just as well.
 *
 *   What it uses instead:
 *     - Plain `<div>` container with no role.
 *     - `<button>` for the trigger with `aria-haspopup="true"` +
 *       `aria-expanded` + `aria-controls`.
 *     - Links and buttons inside as normal focusable elements.
 *     - Escape closes. Click-outside closes. Tab moves through
 *       items normally.
 *
 *   This matches what GitHub, Vercel, and Linear do for their
 *   user dropdowns. ARIA menus are for a different UI vocabulary.
 *
 * ═════════════════════════════════════════════════════════════════════
 * CLICK-OUTSIDE -- mousedown, NOT click
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The outside-click detector listens on `mousedown`, not `click`.
 *   Reasoning: `mousedown` fires before `click`. If a user presses
 *   down on an interactive element outside the menu, we close the
 *   menu on `mousedown`, and the subsequent `click` on that element
 *   fires as intended. If we listened on `click`, the outside
 *   element's own click handler would run FIRST (potentially opening
 *   something else) and then we'd close our menu after -- leaving the
 *   user with two overlapping panels.
 *
 *   Same pattern used by Radix, Headless UI, and every mature dropdown
 *   library.
 *
 * ═════════════════════════════════════════════════════════════════════
 * AVATAR -- SHARED UserAvatar COMPONENT
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The trigger renders `components/shared/UserAvatar` -- the same
 *   component ProviderHeader and MarketingHeader's mobile drawer use.
 *   `size="sm"` (32px) sits cleanly inside the 40x40 trigger button
 *   without clipping against the button's 2px transparent border.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ROLE-AWARE MENU ITEMS (this revision)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `getMenuItemsForRole` was a dormant seam -- it returned `[]` for
 *   every role because none of the target routes existed. The
 *   `/account/profile` page now exists (slice B), so this file
 *   activates the seam and returns a real item list per role:
 *
 *     customer -> Dashboard, Account settings
 *     provider -> Provider profile, Account settings
 *     admin    -> Account settings
 *
 *   Why not also link customers to "My Jobs" and "My Reviews"? Those
 *   already live as top-level nav links on the marketing header for
 *   signed-in customers (see `MarketingHeader.tsx`'s
 *   `CUSTOMER_LINKS`). Duplicating them here would just clutter the
 *   dropdown with items one click away in the chrome above it.
 *
 *   Same for providers: "Dashboard / Leads / Quotations / Reviews /
 *   Profile" are the provider header's own nav. The dropdown is a
 *   secondary surface for things NOT reachable from the header nav --
 *   the account-level settings that live outside `/provider/*`.
 *
 *   So the rule is: the dropdown carries account-level settings and
 *   any role-specific surface that is NOT already in the header.
 *   Right now that's just `/account/profile` and (for providers)
 *   `/provider/profile`.
 *
 * ═════════════════════════════════════════════════════════════════════
 * SIGN-OUT FLOW
 * ═════════════════════════════════════════════════════════════════════
 *
 *   1. User clicks "Sign Out".
 *   2. `signOut()` Server Action runs: best-effort API call + always
 *      clears cookies. Always returns `{ success: true }`.
 *   3. `router.refresh()` re-renders the current route with no
 *      session. `getCurrentUser()` now returns `null`, and the
 *      header re-renders in signed-out state.
 *
 *   The `isPending` transition keeps the button in a "Signing out..."
 *   state during the round-trip. There is no error state -- see
 *   `auth.action.ts`'s "SIGN-OUT" section for why sign-out cannot
 *   fail from the user's perspective.
 */

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
} from 'react';
import { useRouter } from 'next/navigation';

import type { OwnProfile } from '@businessplus/shared-types';

import { signOut } from '../../lib/actions/auth.action';
import { UserAvatar } from '../shared/UserAvatar';

import styles from './UserMenu.module.css';

// ─────────────────────────────────────────────────────────────────────────────
// Public props
// ─────────────────────────────────────────────────────────────────────────────

export interface UserMenuProps {
  /**
   * The signed-in user's profile, as returned by `getCurrentUser()`
   * in the parent Server Component and passed down through
   * MarketingHeader.
   */
  readonly currentUser: OwnProfile;
}

// ─────────────────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────────────────

export function UserMenu({ currentUser }: UserMenuProps) {
  const router = useRouter();
  const menuId = useId();

  const [isOpen, setIsOpen] = useState(false);
  const [isPending, startTransition] = useTransition();

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  // ── Click-outside to close ──
  // Uses `mousedown` -- see "CLICK-OUTSIDE" in the file header.
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      const container = containerRef.current;
      if (container === null) {
        return;
      }
      if (!container.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [isOpen]);

  // ── Escape to close ──
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
        // Return focus to the trigger so keyboard users aren't
        // stranded when the menu disappears.
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  // ── Toggle ──
  const toggle = useCallback(() => {
    if (isPending) {
      return;
    }
    setIsOpen((prev) => !prev);
  }, [isPending]);

  // ── Sign out ──
  const handleSignOut = useCallback(() => {
    if (isPending) {
      return;
    }
    startTransition(async () => {
      await signOut();
      // Close the menu before refreshing so it doesn't hang in an
      // open state during the re-render.
      setIsOpen(false);
      // Re-render every Server Component with the cleared session.
      // getCurrentUser() returns null, and the header unmounts this
      // component and shows the signed-out nav.
      router.refresh();
    });
  }, [isPending, router]);

  const menuItems = getMenuItemsForRole(currentUser.role);

  return (
    <div className={styles.container} ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        className={styles.trigger}
        onClick={toggle}
        disabled={isPending}
        aria-haspopup="true"
        aria-expanded={isOpen}
        aria-controls={menuId}
        aria-label={`Open user menu for ${currentUser.name}`}
      >
        <UserAvatar
          name={currentUser.name}
          avatarUrl={currentUser.avatarUrl}
          size="sm"
          alt=""
        />
      </button>

      {isOpen && (
        <div
          id={menuId}
          className={styles.menu}
          role="presentation"
        >
          {/* ── User info header (non-interactive) ── */}
          <div className={styles.header}>
            <p className={styles.name}>{currentUser.name}</p>
            <p className={styles.email}>{currentUser.email}</p>
            <span className={styles.roleBadge}>
              {currentUser.role === 'provider'
                ? 'Provider'
                : currentUser.role === 'admin'
                  ? 'Admin'
                  : 'Customer'}
            </span>
          </div>

          {menuItems.length > 0 && (
            <>
              <div className={styles.divider} aria-hidden="true" />
              <nav className={styles.items}>
                {menuItems.map((item) => (
                  <a
                    key={item.href}
                    href={item.href}
                    className={styles.item}
                    onClick={() => setIsOpen(false)}
                  >
                    {item.label}
                  </a>
                ))}
              </nav>
            </>
          )}

          <div className={styles.divider} aria-hidden="true" />

          <button
            type="button"
            className={styles.signOut}
            onClick={handleSignOut}
            disabled={isPending}
          >
            {isPending ? 'Signing out…' : 'Sign Out'}
          </button>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

interface MenuItem {
  readonly href: string;
  readonly label: string;
}

/**
 * Return the account-level navigation items for the given role.
 *
 * See "ROLE-AWARE MENU ITEMS" in the file header for the design rule:
 * this dropdown carries account-level settings and any role-specific
 * surface NOT already in the header's own nav. It is not a second
 * copy of the top-level links.
 *
 *   customer -> /account/profile
 *   provider -> /provider/profile, /account/profile
 *   admin    -> /account/profile
 *
 * The `_role` underscore convention is dropped here because the
 * parameter is now read. The switch below is exhaustive at the type
 * level: adding a new `UserRole` value without a case here is a
 * compile error.
 */
function getMenuItemsForRole(
  role: OwnProfile['role'],
): readonly MenuItem[] {
  switch (role) {
    case 'provider':
      return [
        { href: '/provider/profile', label: 'Provider profile' },
        { href: '/account/profile', label: 'Account settings' },
      ];
    case 'customer':
      return [
        { href: '/account/profile', label: 'Account settings' },
      ];
    case 'admin':
      return [
        { href: '/account/profile', label: 'Account settings' },
      ];
  }
}