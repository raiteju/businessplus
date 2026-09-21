'use client';

/**
 * @businessplus/web — UserMenu
 *
 * The signed-in user's avatar and dropdown menu, rendered in
 * `<HeroNav />` when a session exists. Shows the user's name + email
 * and provides the Sign Out action.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY A PLAIN DROPDOWN, NOT role="menu"
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The WAI-ARIA `role="menu"` pattern exists for application
 *   menubars: Tab moves into the menu, arrow keys navigate items,
 *   Escape closes, etc. It has specific requirements — every direct
 *   child must be a `menuitem`/`menuitemradio`/`menuitemcheckbox`,
 *   and the dropdown header (name + email) is a special case that
 *   must be handled as a non-focusable group.
 *
 *   That complexity is for menus with ten-plus items navigated by
 *   keyboard alone. Our dropdown has two things (user info + one
 *   action). The `role="menu"` pattern would add spec ceremony
 *   without improving accessibility — screen reader users navigate
 *   via Tab just as well.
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
 * CLICK-OUTSIDE — mousedown, NOT click
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The outside-click detector listens on `mousedown`, not `click`.
 *   Reasoning: `mousedown` fires before `click`. If a user presses
 *   down on an interactive element outside the menu, we close the
 *   menu on `mousedown`, and the subsequent `click` on that element
 *   fires as intended. If we listened on `click`, the outside
 *   element's own click handler would run FIRST (potentially opening
 *   something else) and then we'd close our menu after — leaving the
 *   user with two overlapping panels.
 *
 *   Same pattern used by Radix, Headless UI, and every mature dropdown
 *   library.
 *
 * ═════════════════════════════════════════════════════════════════════
 * AVATAR — IMAGE OR INITIAL
 * ═════════════════════════════════════════════════════════════════════
 *
 *   When the user has an `avatarUrl` (from Google OAuth or an upload),
 *   show the image. When not, show the first letter of their name in
 *   a colored circle. That's the pattern every modern app uses for
 *   a "not set" avatar — no generic person-silhouette fallback.
 *
 *   The circle's background is a hash of the user's ID, producing a
 *   deterministic color per user. Two users with the same initial
 *   get different colors, so the avatar is visually distinguishable
 *   in screenshots and demos. The palette is small (6 values) to
 *   avoid muddy colors.
 *
 * ═════════════════════════════════════════════════════════════════════
 * SIGN-OUT FLOW
 * ═════════════════════════════════════════════════════════════════════
 *
 *   1. User clicks "Sign Out".
 *   2. `signOut()` Server Action runs: best-effort API call + always
 *      clears cookies. Always returns `{ success: true }`.
 *   3. `router.refresh()` re-renders the current route with no
 *      session. HeroBanner's `getCurrentUser()` now returns `null`,
 *      HeroNav re-renders in signed-out state, this component
 *      unmounts.
 *
 *   The `isPending` transition keeps the button in a "Signing out…"
 *   state during the round-trip. There's no error state — see
 *   `auth.action.ts`'s "SIGN-OUT" section for why sign-out cannot
 *   fail from the user's perspective.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHAT THIS FILE DOES NOT DO (YET)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The menu currently shows: user name, user email, Sign Out. No
 *   dashboard links. Reason: the routes they'd point at don't exist
 *   yet — a menu full of 404s is worse than a menu with one honest
 *   action. When the following slices land, add menu items here:
 *
 *     - /dashboard          (customer home)
 *     - /provider/dashboard (provider home)
 *     - /provider/profile   (Phase 8.1)
 *     - /settings           (account settings)
 *
 *   Each is 3 lines: an `<a className={styles.item} href="...">`.
 *   The `getMenuItemsForRole()` helper at the bottom of this file is
 *   the seam — it's already role-aware, returns an empty list today,
 *   and becomes the single place those items get declared.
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

import styles from './UserMenu.module.css';

// ─────────────────────────────────────────────────────────────────────────────
// Public props
// ─────────────────────────────────────────────────────────────────────────────

export interface UserMenuProps {
  /**
   * The signed-in user's profile, as returned by `getCurrentUser()`
   * in the parent Server Component and passed down through HeroNav.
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
  // Uses `mousedown` — see "CLICK-OUTSIDE" in the file header.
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
      // HeroBanner's getCurrentUser() returns null → HeroNav unmounts
      // this component and shows the signed-out nav.
      router.refresh();
    });
  }, [isPending, router]);

  // ── Derived display values ──
  const initial = getInitial(currentUser.name);
  const avatarBackground = pickAvatarColor(currentUser.id);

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
        {currentUser.avatarUrl !== null ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={currentUser.avatarUrl}
            alt=""
            className={styles.avatarImage}
          />
        ) : (
          <span
            className={styles.avatarInitial}
            style={{ backgroundColor: avatarBackground }}
            aria-hidden="true"
          >
            {initial}
          </span>
        )}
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
              {currentUser.role === 'provider' ? 'Provider' : 'Customer'}
            </span>
          </div>

          {/*
            Future: role-aware nav links (My Requests, My Leads,
            Provider Profile, Settings). Currently empty — see
            "WHAT THIS FILE DOES NOT DO" in the file header.
          */}
          {getMenuItemsForRole(currentUser.role).length > 0 && (
            <>
              <div className={styles.divider} aria-hidden="true" />
              <nav className={styles.items}>
                {getMenuItemsForRole(currentUser.role).map((item) => (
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

/**
 * First character of the user's name, uppercased. Falls back to `?`
 * if the name is empty for any reason — a defensive null-guard that
 * should never fire given the API's validation, but a placeholder
 * character is better than a crash.
 */
function getInitial(name: string): string {
  const first = name.trim().charAt(0);
  return first.length > 0 ? first.toUpperCase() : '?';
}

/**
 * Deterministic avatar color per user. Same user → same color every
 * render (hash of ID). Different users with the same initial get
 * different colors.
 *
 * The palette is six medium-saturation values — readable against the
 * white circle's white text, harmonious side by side, and distinct
 * enough that no two avatars in a normal-sized screenshot look the
 * same.
 */
const AVATAR_COLORS = [
  '#2563eb', // brand blue
  '#0891b2', // cyan
  '#7c3aed', // violet
  '#db2777', // pink
  '#ea580c', // orange
  '#16a34a', // green
] as const;

function pickAvatarColor(userId: string): string {
  // Sum char codes — cheap, deterministic, and stable across
  // runtimes. Not cryptographic; the color is decoration.
  let hash = 0;
  for (let i = 0; i < userId.length; i++) {
    hash = (hash + userId.charCodeAt(i)) | 0;
  }
  const index = Math.abs(hash) % AVATAR_COLORS.length;
  return AVATAR_COLORS[index]!;
}

interface MenuItem {
  readonly href: string;
  readonly label: string;
}

/**
 * Return the menu items for a given role. Currently returns an empty
 * list — none of the target routes exist yet. See "WHAT THIS FILE
 * DOES NOT DO" in the file header for the shape this takes when the
 * dashboard slices land.
 *
 * The function exists now (rather than being a literal `[]` inline)
 * so the call site is already shaped correctly for when we add items.
 * The commented-out entries below document the intent.
 *
 * The parameter is prefixed with `_` because it's not yet read —
 * TypeScript's `noUnusedParameters` (enabled via the project's "all
 * strict flags on" policy) treats leading-underscore PARAMETERS as
 * intentionally unused. This is the standard convention; it does NOT
 * apply to local variables (which is why an earlier revision's
 * `const _role = role;` failed the build).
 */
function getMenuItemsForRole(
  _role: OwnProfile['role'],
): readonly MenuItem[] {
  // switch (_role) {
  //   case 'provider':
  //     return [
  //       { href: '/provider/dashboard', label: 'Dashboard' },
  //       { href: '/provider/leads',     label: 'My Leads' },
  //       { href: '/provider/quotations',label: 'My Quotations' },
  //       { href: '/provider/profile',   label: 'Business Profile' },
  //       { href: '/settings',           label: 'Account Settings' },
  //     ];
  //   case 'customer':
  //     return [
  //       { href: '/dashboard',  label: 'My Requests' },
  //       { href: '/reviews/me', label: 'My Reviews' },
  //       { href: '/settings',   label: 'Account Settings' },
  //     ];
  //   case 'admin':
  //     return [
  //       { href: '/admin',      label: 'Admin Console' },
  //       { href: '/settings',   label: 'Account Settings' },
  //     ];
  // }
  return [];
}