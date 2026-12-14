'use client';

/**
 * @businessplus/web — HeroNav
 *
 * The top navigation row rendered inside the homepage's <HeroBanner />.
 * Client Component because it owns three pieces of state:
 *
 *   1. The mobile hamburger drawer's open/closed status.
 *   2. The city picker modal's open/closed status.
 *   3. Auth modal triggers, delegated to AuthModalProvider's context.
 *
 * ═════════════════════════════════════════════════════════════════════
 * SIGN IN / REGISTER — BOTH ON THE RIGHT, TWO VARIANTS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Both auth buttons live in the right-side actions block.
 *
 *     Sign In  →  FILLED   — className={styles.registerBtn + styles.signInBtn}
 *     Register →  OUTLINED — className={styles.registerBtn}
 *
 *   Both share the base `.registerBtn` shape (height, padding,
 *   border, radius, font, focus ring). Only the fill and text color
 *   differ between the two variants — see the CSS file's "AUTH
 *   BUTTONS" section for the reasoning.
 *
 *   THE SIGNED-IN CASE IS UNCHANGED. When `currentUser !== null`,
 *   both buttons are hidden and `UserMenu` (avatar dropdown) renders
 *   in their place.
 *
 *   MOBILE IS UNCHANGED. The mobile drawer already has its own
 *   Sign In (nav row) and Register (bottom CTA) — both untouched.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ROLE-ADAPTIVE PRIMARY ACTION (handoff §24 #27)
 * ═════════════════════════════════════════════════════════════════════
 *
 *     signed out            →  (nothing)
 *     signed in, customer   →  "Quote Cart (N)"  →  /cart
 *     signed in, provider   →  "My Leads (0)"    →  /provider/leads
 *     signed in, admin      →  (nothing)
 *
 *   WHY "My Leads (0)" POINTS AT A 404 TODAY: `/provider/leads` does
 *   not exist yet. The same pattern already applies to /cart, /faq,
 *   /blog throughout the header. Honest affordance beats hidden
 *   affordance.
 *
 *   WHY THE PROVIDER COUNT IS ALWAYS 0: the count endpoint does not
 *   exist. Zero is a placeholder, not a real value.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY THE AVATAR IS IN THE DRAWER, NOT THE MOBILE TOP BAR
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The mobile top bar holds: wordmark | [primary action icon,
 *   customer only] | hamburger. Adding an avatar would crowd the row
 *   on small viewports. Instagram, Twitter, and Linear all put user
 *   info in the mobile drawer for the same reason.
 *
 * ═════════════════════════════════════════════════════════════════════
 * DRAWER FOCUS + KEYBOARD
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Escape closes the drawer. Focus moves to the first interactive
 *   element on open and returns to the hamburger on close. Body
 *   scroll locks while open. Tab is trapped inside.
 *
 * ═════════════════════════════════════════════════════════════════════
 * SIGN-OUT FROM THE DRAWER
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Closes the drawer, awaits `signOut()` (the Server Action), then
 *   `router.refresh()` re-renders every Server Component with the
 *   cleared session.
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

import type { OwnProfile } from '@businessplus/shared-types';

import { signOut } from '../../lib/actions/auth.action';

import { useAuthModal } from './AuthModalProvider';
import { CategoriesMenu, type CategoryLink } from './CategoriesMenu';
import { CityPickerModal } from './CityPickerModal';
import { UserMenu } from './UserMenu';

import styles from './HeroNav.module.css';

// ─────────────────────────────────────────────────────────────────────────────
// Public props
// ─────────────────────────────────────────────────────────────────────────────

export interface HeroNavProps {
  readonly cityName: string;
  readonly currentUser: OwnProfile | null;
  readonly cartCount?: number;
  /** Categories for the "Categories" dropdown. Empty = plain link. */
  readonly categories?: readonly CategoryLink[];
  /** Slug of the city the page shows -- tells the picker which to tick. */
  readonly citySlug?: string;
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
 *
 *   signed out            →  null
 *   signed in, customer   →  Quote Cart (N)  →  /cart
 *   signed in, provider   →  My Leads (0)    →  /provider/leads
 *   signed in, admin      →  null
 *
 * Duplicated in `MarketingHeader.tsx`. Per §26, extraction to a
 * shared module is correct when a THIRD consumer appears.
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
 * Links rendered in the desktop center nav AND the mobile drawer.
 * "Change City" is a button (opens the picker modal), not a link.
 * Sign In / Register are in the right actions block, not here.
 */
const PRIMARY_LINKS: readonly NavLink[] = [
  { href: '/catalog', label: 'Categories' },
  { href: '/faq', label: 'FAQ' },
];

// ─────────────────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────────────────

export function HeroNav({
  cityName,
  currentUser,
  cartCount = 0,
  categories = [],
  citySlug,
}: HeroNavProps) {
  const router = useRouter();

  const { openSignIn, openRegister } = useAuthModal();

  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [isCityPickerOpen, setIsCityPickerOpen] = useState(false);
  const [cityAnchor, setCityAnchor] = useState<HTMLElement | null>(null);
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
      <div className={styles.root}>
        <a href="/" className={styles.wordmark} aria-label="BusinessPlus home">
          <WordmarkSVG className={styles.wordmarkSvg} />
          <span className={styles.tagline}>{cityName}</span>
        </a>

        <nav aria-label="Primary" className={styles.links}>
          <button
            type="button"
            className={styles.link}
            onClick={openCityPicker}
          >
            Change City
            <ChevronDownIcon className={styles.chevron} />
          </button>

          {PRIMARY_LINKS.map((link) =>
            link.label === 'Categories' && categories.length > 0 ? (
              <CategoriesMenu
                key={link.href}
                categories={categories}
                triggerClassName={styles.link}
                chevronClassName={styles.chevron}
              />
            ) : (
              <a key={link.href} href={link.href} className={styles.link}>
                {link.label}
              </a>
            ),
          )}
        </nav>

        <div className={styles.actions}>
          {isSignedIn ? (
            <UserMenu currentUser={currentUser} />
          ) : (
            <>
              {/*
                Sign In — FILLED variant. Composed of two classes:
                the shared shape (`.registerBtn`) plus the filled
                modifier (`.signInBtn`). See the CSS file's "AUTH
                BUTTONS" section.
              */}
              <button
                type="button"
                className={`${styles.registerBtn} ${styles.signInBtn}`}
                onClick={openSignIn}
              >
                Sign In
              </button>

              {/* Register — OUTLINED variant, base class only. */}
              <button
                type="button"
                className={styles.registerBtn}
                onClick={openRegister}
              >
                Register
              </button>
            </>
          )}

          {primaryAction !== null && (
            <a href={primaryAction.href} className={styles.cartBtn}>
              {primaryAction.label} ({primaryAction.count})
            </a>
          )}
        </div>

        <div className={styles.mobileActions}>
          {primaryAction?.kind === 'cart' && (
            <a
              href={primaryAction.href}
              className={styles.cartIconBtn}
              aria-label={`${primaryAction.label}, ${primaryAction.count} items`}
            >
              <CartIcon />
              {primaryAction.count > 0 && (
                <span className={styles.cartBadge} aria-hidden="true">
                  {primaryAction.count}
                </span>
              )}
            </a>
          )}

          <button
            ref={triggerRef}
            type="button"
            className={styles.burgerBtn}
            aria-label={isDrawerOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={isDrawerOpen}
            aria-controls="hero-mobile-drawer"
            onClick={toggleDrawer}
          >
            <BurgerIcon open={isDrawerOpen} />
          </button>
        </div>
      </div>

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
              id="hero-mobile-drawer"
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
                  <WordmarkSVG className={styles.drawerWordmarkSvg} />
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
                  onClick={() => openCityPicker()}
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
        anchor={cityAnchor}
        currentCitySlug={citySlug ?? null}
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

// ─────────────────────────────────────────────────────────────────────────────
// Wordmark — duplicated across HeroBanner, HeroNav, MarketingHeader.
// Extraction to a shared component is a future slice.
// ─────────────────────────────────────────────────────────────────────────────

function WordmarkSVG({ className }: IconProps) {
  return (
    <svg
      className={className}
      viewBox="0 0 117 41"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <g clipPath="url(#heronav-wordmark-clip)">
        <path
          d="M16.4257 18.9897C15.027 19.8979 13.3825 20.4345 11.6436 20.4345C15.405 20.4345 18.4482 23.8197 18.3537 27.9479C18.2592 31.9522 15.1782 35.1103 11.5113 35.1103H3.42124C2.9676 35.1103 2.58956 34.6974 2.58956 34.2021V20.4345V17.5448V3.79794C2.58956 3.30255 2.9676 2.88973 3.42124 2.88973H11.5113C15.1782 2.88973 18.2592 6.0478 18.3537 10.0521C18.4482 14.1597 15.405 17.5448 11.6436 17.5448C13.3825 17.5448 15.027 18.0815 16.4257 18.9897C19.1854 17.1939 21.0189 13.8914 21 10.1141C20.9622 4.49973 16.6337 0 11.4734 0H2.58956H0.831683C0.378038 0 0 0.412819 0 0.908202V2.88973V17.5448V20.4345V35.0896V37.0712C0 37.5665 0.378038 37.9794 0.831683 37.9794H2.60846H11.4923C16.6526 37.9794 20.9622 33.5003 21.0189 27.8446C21.0378 24.1086 19.1854 20.8061 16.4257 18.9897Z"
          fill="currentColor"
        />
        <path
          d="M16.4258 18.9897C15.7264 18.5356 14.9703 18.1847 14.1764 17.937V17.5448H11.6436H11.1521H10.7363V17.5654C7.7687 17.7925 5.42487 20.5171 5.42487 23.799V36.7409H8.07113V23.799C8.07113 21.9413 9.45097 20.4345 11.1521 20.4345H11.6436H14.1764V20.0424C14.9892 19.8153 15.7453 19.4438 16.4258 18.9897Z"
          fill="currentColor"
        />
      </g>
      <path
        d="M35.506 35.312V35.284C35.506 34.6307 35.3427 34.122 35.016 33.758C34.6893 33.3847 34.2413 33.0907 33.672 32.876C33.8493 32.7827 34.0127 32.6707 34.162 32.54C34.3207 32.4093 34.456 32.26 34.568 32.092C34.6893 31.9147 34.7827 31.7187 34.848 31.504C34.9227 31.2893 34.96 31.042 34.96 30.762V30.734C34.96 29.9593 34.6707 29.3433 34.092 28.886C33.5227 28.4287 32.734 28.2 31.726 28.2H27.176V38H31.838C32.3887 38 32.888 37.944 33.336 37.832C33.7933 37.72 34.1807 37.552 34.498 37.328C34.8247 37.104 35.072 36.824 35.24 36.488C35.4173 36.152 35.506 35.76 35.506 35.312ZM32.818 31.126C32.818 31.49 32.678 31.756 32.398 31.924C32.118 32.0827 31.74 32.162 31.264 32.162H29.276V30.09H31.404C31.8613 30.09 32.2113 30.1787 32.454 30.356C32.6967 30.524 32.818 30.7713 32.818 31.098V31.126ZM33.364 35.046C33.364 35.41 33.2287 35.6807 32.958 35.858C32.6873 36.026 32.314 36.11 31.838 36.11H29.276V33.954H31.768C32.328 33.954 32.734 34.052 32.986 34.248C33.238 34.4347 33.364 34.6913 33.364 35.018V35.046ZM43.8735 38V30.496H41.7455V34.682C41.7455 35.186 41.6242 35.5687 41.3815 35.83C41.1482 36.082 40.8262 36.208 40.4155 36.208C40.0048 36.208 39.6875 36.082 39.4635 35.83C39.2395 35.5687 39.1275 35.186 39.1275 34.682V30.496H36.9995V35.354C36.9995 36.222 37.2188 36.9033 37.6575 37.398C38.1055 37.8927 38.7355 38.14 39.5475 38.14C39.8182 38.14 40.0608 38.1073 40.2755 38.042C40.4902 37.9767 40.6862 37.888 40.8635 37.776C41.0408 37.664 41.1995 37.538 41.3395 37.398C41.4888 37.2487 41.6242 37.0947 41.7455 36.936V38H43.8735ZM51.2802 35.718V35.69C51.2802 35.3447 51.2102 35.0507 51.0702 34.808C50.9302 34.5653 50.7528 34.36 50.5382 34.192C50.3235 34.024 50.0808 33.884 49.8102 33.772C49.5395 33.6507 49.2735 33.548 49.0122 33.464C48.8068 33.3987 48.6108 33.3333 48.4242 33.268C48.2468 33.2027 48.0882 33.1373 47.9482 33.072C47.8082 32.9973 47.6962 32.9227 47.6122 32.848C47.5282 32.764 47.4862 32.6707 47.4862 32.568V32.54C47.4862 32.3907 47.5515 32.2693 47.6822 32.176C47.8128 32.0733 48.0088 32.022 48.2702 32.022C48.5408 32.022 48.8535 32.0873 49.2082 32.218C49.5628 32.3393 49.9268 32.5073 50.3002 32.722L51.1122 31.252C50.7015 30.9813 50.2488 30.7713 49.7542 30.622C49.2688 30.4633 48.7882 30.384 48.3122 30.384C47.9295 30.384 47.5702 30.4353 47.2342 30.538C46.9075 30.6407 46.6182 30.7947 46.3662 31C46.1235 31.2053 45.9275 31.4573 45.7782 31.756C45.6382 32.0453 45.5682 32.3813 45.5682 32.764V32.792C45.5682 33.156 45.6335 33.464 45.7642 33.716C45.9042 33.968 46.0815 34.1827 46.2962 34.36C46.5108 34.528 46.7488 34.668 47.0102 34.78C47.2808 34.8827 47.5468 34.9713 47.8082 35.046C48.0135 35.1113 48.2095 35.172 48.3962 35.228C48.5828 35.284 48.7462 35.3447 48.8862 35.41C49.0355 35.466 49.1522 35.536 49.2362 35.62C49.3202 35.704 49.3622 35.802 49.3622 35.914V35.942C49.3622 36.11 49.2875 36.2453 49.1382 36.348C48.9982 36.4507 48.7742 36.502 48.4662 36.502C48.1115 36.502 47.7288 36.4273 47.3182 36.278C46.9168 36.1287 46.5108 35.9047 46.1002 35.606L45.1902 37.006C45.6942 37.398 46.2215 37.6873 46.7722 37.874C47.3322 38.0513 47.8782 38.14 48.4102 38.14C48.8115 38.14 49.1848 38.0933 49.5302 38C49.8848 37.8973 50.1928 37.748 50.4542 37.552C50.7155 37.356 50.9162 37.1087 51.0562 36.81C51.2055 36.502 51.2802 36.138 51.2802 35.718ZM55.0875 29.67V27.78H52.8475V29.67H55.0875ZM55.0315 38V30.496H52.9035V38H55.0315ZM63.9041 38V33.142C63.9041 32.274 63.6801 31.5927 63.2321 31.098C62.7935 30.6033 62.1681 30.356 61.3561 30.356C61.0855 30.356 60.8428 30.3887 60.6281 30.454C60.4135 30.5193 60.2175 30.608 60.0401 30.72C59.8628 30.832 59.6995 30.9627 59.5501 31.112C59.4101 31.252 59.2795 31.4013 59.1581 31.56V30.496H57.0301V38H59.1581V33.814C59.1581 33.31 59.2748 32.932 59.5081 32.68C59.7508 32.4187 60.0775 32.288 60.4881 32.288C60.8988 32.288 61.2161 32.4187 61.4401 32.68C61.6641 32.932 61.7761 33.31 61.7761 33.814V38H63.9041ZM72.7528 34.458V34.43C72.7528 33.898 72.6781 33.3893 72.5288 32.904C72.3888 32.4093 72.1648 31.9753 71.8568 31.602C71.5581 31.2193 71.1801 30.916 70.7228 30.692C70.2654 30.468 69.7241 30.356 69.0988 30.356C68.5481 30.356 68.0441 30.4587 67.5868 30.664C67.1388 30.8693 66.7514 31.1493 66.4248 31.504C66.0981 31.8587 65.8414 32.274 65.6548 32.75C65.4774 33.226 65.3888 33.73 65.3888 34.262V34.29C65.3888 34.8687 65.4868 35.396 65.6828 35.872C65.8788 36.3387 66.1494 36.7447 66.4948 37.09C66.8494 37.4353 67.2648 37.7013 67.7408 37.888C68.2261 38.0747 68.7488 38.168 69.3088 38.168C69.9901 38.168 70.5828 38.0467 71.0868 37.804C71.5908 37.552 72.0201 37.2067 72.3748 36.768L71.1568 35.69C70.8581 35.9607 70.5688 36.1567 70.2888 36.278C70.0088 36.3993 69.6914 36.46 69.3368 36.46C68.8608 36.46 68.4594 36.3387 68.1328 36.096C67.8154 35.844 67.6054 35.4753 67.5028 34.99H72.7248C72.7341 34.8873 72.7388 34.7987 72.7388 34.724C72.7481 34.6493 72.7528 34.5607 72.7528 34.458ZM70.6808 33.66H67.4748C67.5588 33.1747 67.7361 32.7873 68.0068 32.498C68.2868 32.2087 68.6508 32.064 69.0988 32.064C69.5468 32.064 69.9061 32.2133 70.1768 32.512C70.4474 32.8013 70.6154 33.184 70.6808 33.66ZM79.8407 35.718V35.69C79.8407 35.3447 79.7707 35.0507 79.6307 34.808C79.4907 34.5653 79.3134 34.36 79.0987 34.192C78.8841 34.024 78.6414 33.884 78.3707 33.772C78.1001 33.6507 77.8341 33.548 77.5727 33.464C77.3674 33.3987 77.1714 33.3333 76.9847 33.268C76.8074 33.2027 76.6487 33.1373 76.5087 33.072C76.3687 32.9973 76.2567 32.9227 76.1727 32.848C76.0887 32.764 76.0467 32.6707 76.0467 32.568V32.54C76.0467 32.3907 76.1121 32.2693 76.2427 32.176C76.3734 32.0733 76.5694 32.022 76.8307 32.022C77.1014 32.022 77.4141 32.0873 77.7687 32.218C78.1234 32.3393 78.4874 32.5073 78.8607 32.722L79.6727 31.252C79.2621 30.9813 78.8094 30.7713 78.3147 30.622C77.8294 30.4633 77.3487 30.384 76.8727 30.384C76.4901 30.384 76.1307 30.4353 75.7947 30.538C75.4681 30.6407 75.1787 30.7947 74.9267 31C74.6841 31.2053 74.4881 31.4573 74.3387 31.756C74.1987 32.0453 74.1287 32.3813 74.1287 32.764V32.792C74.1287 33.156 74.1941 33.464 74.3247 33.716C74.4647 33.968 74.6421 34.1827 74.8567 34.36C75.0714 34.528 75.3094 34.668 75.5707 34.78C75.8414 34.8827 76.1074 34.9713 76.3687 35.046C76.5741 35.1113 76.7701 35.172 76.9567 35.228C77.1434 35.284 77.3067 35.3447 77.4467 35.41C77.5961 35.466 77.7127 35.536 77.7967 35.62C77.8807 35.704 77.9227 35.802 77.9227 35.914V35.942C77.9227 36.11 77.8481 36.2453 77.6987 36.348C77.5587 36.4507 77.3347 36.502 77.0267 36.502C76.6721 36.502 76.2894 36.4273 75.8787 36.278C75.4774 36.1287 75.0714 35.9047 74.6607 35.606L73.7507 37.006C74.2547 37.398 74.7821 37.6873 75.3327 37.874C75.8927 38.0513 76.4387 38.14 76.9707 38.14C77.3721 38.14 77.7454 38.0933 78.0907 38C78.4454 37.8973 78.7534 37.748 79.0147 37.552C79.2761 37.356 79.4767 37.1087 79.6167 36.81C79.7661 36.502 79.8407 36.138 79.8407 35.718ZM86.8681 35.718V35.69C86.8681 35.3447 86.7981 35.0507 86.6581 34.808C86.5181 34.5653 86.3407 34.36 86.1261 34.192C85.9114 34.024 85.6687 33.884 85.3981 33.772C85.1274 33.6507 84.8614 33.548 84.6001 33.464C84.3947 33.3987 84.1987 33.3333 84.0121 33.268C83.8347 33.2027 83.6761 33.1373 83.5361 33.072C83.3961 32.9973 83.2841 32.9227 83.2001 32.848C83.1161 32.764 83.0741 32.6707 83.0741 32.568V32.54C83.0741 32.3907 83.1394 32.2693 83.2701 32.176C83.4007 32.0733 83.5967 32.022 83.8581 32.022C84.1287 32.022 84.4414 32.0873 84.7961 32.218C85.1507 32.3393 85.5147 32.5073 85.8881 32.722L86.7001 31.252C86.2894 30.9813 85.8367 30.7713 85.3421 30.622C84.8567 30.4633 84.3761 30.384 83.9001 30.384C83.5174 30.384 83.1581 30.4353 82.8221 30.538C82.4954 30.6407 82.2061 30.7947 81.9541 31C81.7114 31.2053 81.5154 31.4573 81.3661 31.756C81.2261 32.0453 81.1561 32.3813 81.1561 32.764V32.792C81.1561 33.156 81.2214 33.464 81.3521 33.716C81.4921 33.968 81.6694 34.1827 81.8841 34.36C82.0987 34.528 82.3367 34.668 82.5981 34.78C82.8687 34.8827 83.1347 34.9713 83.3961 35.046C83.6014 35.1113 83.7974 35.172 83.9841 35.228C84.1707 35.284 84.3341 35.3447 84.4741 35.41C84.6234 35.466 84.7401 35.536 84.8241 35.62C84.9081 35.704 84.9501 35.802 84.9501 35.914V35.942C84.9501 36.11 84.8754 36.2453 84.7261 36.348C84.5861 36.4507 84.3621 36.502 84.0541 36.502C83.6994 36.502 83.3167 36.4273 82.9061 36.278C82.5047 36.1287 82.0987 35.9047 81.6881 35.606L80.7781 37.006C81.2821 37.398 81.8094 37.6873 82.3601 37.874C82.9201 38.0513 83.4661 38.14 83.9981 38.14C84.3994 38.14 84.7727 38.0933 85.1181 38C85.4727 37.8973 85.7807 37.748 86.0421 37.552C86.3034 37.356 86.5041 37.1087 86.6441 36.81C86.7934 36.502 86.8681 36.138 86.8681 35.718Z"
        fill="currentColor"
      />
      <path
        d="M96.3734 31.616V31.588C96.3734 31.084 96.2847 30.6267 96.1074 30.216C95.9394 29.796 95.6921 29.4367 95.3654 29.138C95.0481 28.8393 94.6561 28.6107 94.1894 28.452C93.7321 28.284 93.2094 28.2 92.6214 28.2H88.6174V38H90.7734V35.06H92.4114C92.9621 35.06 93.4754 34.99 93.9514 34.85C94.4367 34.7007 94.8567 34.4813 95.2114 34.192C95.5754 33.9027 95.8601 33.5433 96.0654 33.114C96.2707 32.6847 96.3734 32.1853 96.3734 31.616ZM94.1894 31.658C94.1894 32.078 94.0401 32.4327 93.7414 32.722C93.4427 33.002 93.0227 33.142 92.4814 33.142H90.7734V30.146H92.4394C92.9807 30.146 93.4054 30.272 93.7134 30.524C94.0307 30.776 94.1894 31.1447 94.1894 31.63V31.658ZM99.971 38V27.78H97.843V38H99.971ZM108.788 38V30.496H106.66V34.682C106.66 35.186 106.538 35.5687 106.296 35.83C106.062 36.082 105.74 36.208 105.33 36.208C104.919 36.208 104.602 36.082 104.378 35.83C104.154 35.5687 104.042 35.186 104.042 34.682V30.496H101.914V35.354C101.914 36.222 102.133 36.9033 102.572 37.398C103.02 37.8927 103.65 38.14 104.462 38.14C104.732 38.14 104.975 38.1073 105.19 38.042C105.404 37.9767 105.6 37.888 105.778 37.776C105.955 37.664 106.114 37.538 106.254 37.398C106.403 37.2487 106.538 37.0947 106.66 36.936V38H108.788ZM116.194 35.718V35.69C116.194 35.3447 116.124 35.0507 115.984 34.808C115.844 34.5653 115.667 34.36 115.452 34.192C115.238 34.024 114.995 33.884 114.724 33.772C114.454 33.6507 114.188 33.548 113.926 33.464C113.721 33.3987 113.525 33.3333 113.338 33.268C113.161 33.2027 113.002 33.1373 112.862 33.072C112.722 32.9973 112.61 32.9227 112.526 32.848C112.442 32.764 112.4 32.6707 112.4 32.568V32.54C112.4 32.3907 112.466 32.2693 112.596 32.176C112.727 32.0733 112.923 32.022 113.184 32.022C113.455 32.022 113.768 32.0873 114.122 32.218C114.477 32.3393 114.841 32.5073 115.214 32.722L116.026 31.252C115.616 30.9813 115.163 30.7713 114.668 30.622C114.183 30.4633 113.702 30.384 113.226 30.384C112.844 30.384 112.484 30.4353 112.148 30.538C111.822 30.6407 111.532 30.7947 111.28 31C111.038 31.2053 110.842 31.4573 110.692 31.756C110.552 32.0453 110.482 32.3813 110.482 32.764V32.792C110.482 33.156 110.548 33.464 110.678 33.716C110.818 33.968 110.996 34.1827 111.21 34.36C111.425 34.528 111.663 34.668 111.924 34.78C112.195 34.8827 112.461 34.9713 112.722 35.046C112.928 35.1113 113.124 35.172 113.31 35.228C113.497 35.284 113.66 35.3447 113.8 35.41C113.95 35.466 114.066 35.536 114.15 35.62C114.234 35.704 114.276 35.802 114.276 35.914V35.942C114.276 36.11 114.202 36.2453 114.052 36.348C113.912 36.4507 113.688 36.502 113.38 36.502C113.026 36.502 112.643 36.4273 112.232 36.278C111.831 36.1287 111.425 35.9047 111.014 35.606L110.104 37.006C110.608 37.398 111.136 37.6873 111.686 37.874C112.246 38.0513 112.792 38.14 113.324 38.14C113.726 38.14 114.099 38.0933 114.444 38C114.799 37.8973 115.107 37.748 115.368 37.552C115.63 37.356 115.83 37.1087 115.97 36.81C116.12 36.502 116.194 36.138 116.194 35.718Z"
        fill="currentColor"
      />
      <defs>
        <clipPath id="heronav-wordmark-clip">
          <rect width="21" height="38" fill="currentColor" />
        </clipPath>
      </defs>
    </svg>
  );
}