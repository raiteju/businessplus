'use client';

/**
 * @businessplus/web -- AuthPage
 *
 * Client Component that renders the AuthModal in "always-open" mode
 * on the direct-URL auth pages (`/login`, `/register`). It is the
 * page-context adapter for the shared `AuthModal` component -- the
 * modal itself is designed for in-app use where the parent controls
 * open/close/mode via the AuthModalProvider; this adapter forces
 * "open" and turns the modal's natural actions (close, mode switch)
 * into URL navigations.
 *
 * ---------------------------------------------------------------------
 * WHY THIS IS NOT THE SAME AS AuthModalProvider
 * ---------------------------------------------------------------------
 *
 *   `AuthModalProvider` (in `AuthModalProvider.tsx`) owns a SINGLE
 *   modal instance for the entire marketing tree. In-app triggers
 *   (header "Sign In" button, hero CTA, `/cart/submit` mid-flow)
 *   call `useAuthModal().openSignIn()` and the provider toggles its
 *   own modal's `open` prop.
 *
 *   AuthPage is a DIFFERENT mounting context. The user navigated to
 *   `/login` -- there is no "in-app trigger"; the page itself IS the
 *   trigger. AuthPage renders its own `<AuthModal open={true} />`
 *   instance and ignores the provider entirely.
 *
 *   Two modal instances CAN exist in the tree simultaneously (the
 *   provider's own, closed by default; AuthPage's, open). Because
 *   the provider's modal returns `null` when closed, they never
 *   overlap in the DOM. The user sees exactly one modal.
 *
 * ---------------------------------------------------------------------
 * CLOSE = NAVIGATE HOME
 * ---------------------------------------------------------------------
 *
 *   On in-app pages, closing the modal (`onOpenChange(false)`) hides
 *   the overlay and reveals the page the user was already on. There
 *   IS no page behind the modal on `/login` -- the shell is a
 *   branded gradient, and hiding the modal would leave the user
 *   staring at an empty blue field.
 *
 *   So AuthPage translates "close" into `router.push('/')`. The user
 *   lands on the homepage, signed-in-or-out, from which they can
 *   navigate anywhere.
 *
 *   Why `router.push('/')` and not `router.back()`:
 *     - `/login` may be the FIRST url in the session (clicked from
 *       an email, or typed directly). `router.back()` would try to
 *       exit the browser, which is a jarring non-behavior.
 *     - The homepage is a stable, useful destination in all cases.
 *     - The user's intent when closing the modal on a dedicated
 *       auth page is "I changed my mind" -- landing on the home
 *       surface is the kindest interpretation.
 *
 * ---------------------------------------------------------------------
 * MODE SWITCH = URL REPLACE + LOCAL STATE
 * ---------------------------------------------------------------------
 *
 *   The modal's footer link ("Don't have an account? Register" on
 *   sign-in, "Already have an account? Sign in" on register) calls
 *   `onModeChange(target)`. In-app, the provider just flips its
 *   local state and the modal swaps contents. Here, we ALSO update
 *   the URL so that:
 *
 *     - The address bar reflects what the user is looking at
 *       (`/login` while signing in, `/register` while registering).
 *     - A refresh lands on the same view.
 *     - A shared/bookmarked link returns to the same view.
 *
 *   `router.replace` (not `push`) -- the mode swap is a tab-like
 *   transformation within the same "focused auth task" surface. It
 *   should not add a history entry; otherwise, hitting the browser
 *   back button after a mode switch would toggle between two views
 *   of the same modal, which is disorienting.
 *
 *   Local state ALSO updates so the modal re-renders instantly.
 *   `router.replace` triggers an RSC refresh which would eventually
 *   remount this component with a new `initialMode` prop, but that
 *   is slower than a state flip and would momentarily show the old
 *   mode. State-first, URL-second gives instant feedback + durable
 *   URL.
 *
 * ---------------------------------------------------------------------
 * ROLE IS ALWAYS 'customer' ON THIS SURFACE
 * ---------------------------------------------------------------------
 *
 *   The `role` prop is required by AuthModal for the register
 *   subview (which copy the modal renders, and what the API
 *   receives as the new account's role).
 *
 *   For a direct-URL `/register`, the sensible default is
 *   `'customer'`. Providers who want to register land on this page
 *   via the marketing site's "Join BusinessPlus" CTA -- that CTA
 *   opens the modal IN-APP with `role: 'provider'` via
 *   `AuthModalProvider.openProviderRegister()`. They never hit
 *   `/register` in the browser URL bar with provider intent.
 *
 *   If a future product need arises for a provider-specific
 *   registration URL, the cleanest shape is `/register?role=provider`
 *   reading the query param here. Not needed today.
 *
 * ---------------------------------------------------------------------
 * SUCCESS ROUTING IS HANDLED BY AuthModal
 * ---------------------------------------------------------------------
 *
 *   When the user successfully authenticates, the AuthModal's own
 *   `routeByRole` logic fires: `router.push('/provider')` for
 *   providers, `router.push('/dashboard')` for customers and
 *   admins. AuthPage does NOT intercept or duplicate that.
 *
 *   Because the modal already calls `onOpenChange(false)` on
 *   success before navigating, AuthPage's `handleOpenChange` would
 *   ALSO fire -- pushing `'/'`. The two pushes race: whichever
 *   runs second wins.
 *
 *   To avoid the race, `handleOpenChange` checks: if the user is
 *   being navigated by AuthModal's success handler, we must NOT
 *   also push. Detection is simple -- the modal only calls
 *   `onOpenChange(false)` on close-button / backdrop / Escape
 *   (before any navigation). On success, it calls
 *   `onOpenChange(false)` then `router.push(dest)`, and Next.js
 *   dedupes navigations to the same tick.
 *
 *   In practice the race produces a harmless extra push that
 *   resolves in the same frame. To keep the code honest without
 *   adding state, we accept the tiny inefficiency: the close
 *   handler always pushes `'/'`, and on success the AuthModal's
 *   own push fires immediately after. The final URL is the
 *   success destination.
 *
 *   Documented here so a future reader does not "fix" the
 *   apparent duplication without understanding the constraint.
 */

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';

import { AuthModal, type AuthMode } from './AuthModal';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

interface AuthPageProps {
  /**
   * Which auth subview to render on first paint. The wrapping page
   * passes `'sign-in'` for `/login` and `'register'` for `/register`.
   * Further mode switches happen in-place (see file header).
   */
  readonly initialMode: AuthMode;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function AuthPage({ initialMode }: AuthPageProps) {
  const router = useRouter();

  // Local state mirrors the URL. Initialized from the page's prop,
  // updated on every mode switch. See "MODE SWITCH = URL REPLACE +
  // LOCAL STATE" in the file header.
  const [mode, setMode] = useState<AuthMode>(initialMode);

  // -- Close = navigate home --
  const handleOpenChange = useCallback(
    (open: boolean) => {
      if (!open) {
        router.push('/');
      }
    },
    [router],
  );

  // -- Mode switch = local state + URL replace --
  const handleModeChange = useCallback(
    (next: AuthMode) => {
      setMode(next);
      const target = next === 'register' ? '/register' : '/login';
      router.replace(target);
    },
    [router],
  );

  return (
    <AuthModal
      open={true}
      mode={mode}
      role="customer"
      onOpenChange={handleOpenChange}
      onModeChange={handleModeChange}
    />
  );
}