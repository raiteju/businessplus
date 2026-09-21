'use client';

/**
 * @businessplus/web — AuthModalProvider
 *
 * React Context that owns the auth modal's `open`, `mode`, and `role`
 * state, exposes a `useAuthModal()` hook for trigger points, and
 * renders a single `<AuthModal />` instance at the tree root.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY A PROVIDER (AND NOT LOCAL STATE IN HeroNav)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The auth modal has multiple trigger points across the app:
 *
 *     - HeroNav desktop nav:    "Sign In"   button
 *     - HeroNav desktop nav:    "Register"  button (customer intent)
 *     - HeroNav mobile drawer:  "Sign In"   link
 *     - HeroNav mobile drawer:  "Register"  button (customer intent)
 *     - GetStarted section:     "Get Started Now"       (customer)
 *     - GetStarted section:     "Join BusinessPlus"     (provider)
 *     - Future /cart:           "Sign in to checkout"
 *     - Future /services/:slug: "Sign in to post a request"
 *
 *   Every one of these opens the SAME modal instance, and the modal
 *   must be a singleton — two mounted modals would fight over the
 *   focus trap, body scroll lock, and Escape listeners.
 *
 *   A provider is the standard pattern: single state container at
 *   the root, every consumer calls a hook. No prop drilling.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ROLE — SET AT THE TRIGGER, NOT IN THE FORM
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The API requires `role: 'customer' | 'provider'` on every
 *   registration. Our architecture puts the role selection at the
 *   TRIGGER POINT, not inside the modal — see `AuthModal.tsx`'s
 *   "ROLE — CUSTOMER VS PROVIDER" section for the full rationale.
 *
 *   Consequences for this file:
 *
 *     - `role` is state, not a form field. The modal reads it as a
 *       prop; the user never sees or edits it directly.
 *     - Three public triggers exist, each declaring its intent:
 *         openSignIn()            → sign-in mode, role irrelevant
 *         openRegister()          → register mode, role='customer'
 *         openProviderRegister()  → register mode, role='provider'
 *     - Every register trigger EXPLICITLY sets the role. A stale role
 *       from a previous provider trigger cannot leak into a customer
 *       trigger — the previous version's bug class.
 *
 *   Future surface: when `/become-a-provider` (Phase 8.1 follow-up)
 *   lands as a dedicated onboarding page, `openProviderRegister()` is
 *   replaced by a route navigation to that page. The modal stops
 *   handling provider registration entirely — this is the correct
 *   end state per industry standard (providers get a multi-step flow,
 *   not a modal). Until that page exists, the modal is the honest
 *   interim.
 *
 * ═════════════════════════════════════════════════════════════════════
 * CLIENT BOUNDARY — PROVIDER WRAPS SERVER COMPONENT CHILDREN
 * ═════════════════════════════════════════════════════════════════════
 *
 *   This is a Client Component (`'use client'`). It gets imported and
 *   rendered by the `(marketing)` layout, which is a Server Component.
 *
 *   Passing Server Component children THROUGH a Client Component is
 *   fully supported by React Server Components. The `{children}` prop
 *   arrives at this component as an already-composed React tree — the
 *   client wrapper never sees the children as functions to call.
 *
 *   Consequence: everything inside `<AuthModalProvider>...</...>` in
 *   the layout stays a Server Component. Only this provider file
 *   (plus `AuthModal.tsx` and whatever else opts in with
 *   `'use client'`) ships to the browser as JS.
 *
 * ═════════════════════════════════════════════════════════════════════
 * CONTEXT VALUE — NARROW ON PURPOSE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The context value exposes exactly three functions:
 *
 *     openSignIn()             → sign-in mode
 *     openRegister()           → register mode, customer intent
 *     openProviderRegister()   → register mode, provider intent
 *
 *   Deliberately NOT exposed:
 *
 *     - `isOpen` / `mode` / `role` — callers that need to know the
 *       state are misusing the modal. They should either be the modal
 *       itself (which reads its own props) or a trigger that doesn't
 *       care.
 *     - `close()` — the modal closes itself via its own controls
 *       (Escape, backdrop click, X button, successful submission).
 *       An external `close()` would create a second path to the same
 *       effect and eventually drift.
 *
 * ═════════════════════════════════════════════════════════════════════
 * HOOK FAILS LOUD OUTSIDE THE PROVIDER
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `useAuthModal()` throws if called without an enclosing
 *   `<AuthModalProvider>`. Silent no-ops hide real bugs; a stack
 *   trace pointing at the exact mis-wired component does not.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHERE THIS GETS MOUNTED
 * ═════════════════════════════════════════════════════════════════════
 *
 *   In `apps/web/src/app/(marketing)/layout.tsx` — see that file for
 *   the exact tree. The layout remains a Server Component; this is
 *   the only client boundary in the tree.
 */

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import {
  AuthModal,
  type AuthMode,
  type AuthRegisterRole,
} from './AuthModal';

// ─────────────────────────────────────────────────────────────────────────────
// Context
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The narrow public surface of the auth modal, as consumed by any
 * component in the tree.
 */
interface AuthModalContextValue {
  /** Open the modal in sign-in mode. Role is irrelevant. */
  readonly openSignIn: () => void;

  /**
   * Open the modal in register mode with a CUSTOMER role.
   * The resulting account can post requests and receive quotations
   * but cannot offer services.
   */
  readonly openRegister: () => void;

  /**
   * Open the modal in register mode with a PROVIDER role.
   * The API seeds a `ProviderProfile` stub for these accounts (see
   * `auth.controller.ts`). The resulting user can respond to leads.
   */
  readonly openProviderRegister: () => void;
}

/**
 * The context itself. Default value is `null` — the hook throws if it
 * reads null, which is exactly the "no provider" case.
 */
const AuthModalContext = createContext<AuthModalContextValue | null>(null);

// ─────────────────────────────────────────────────────────────────────────────
// Provider
// ─────────────────────────────────────────────────────────────────────────────

interface AuthModalProviderProps {
  readonly children: ReactNode;
}

export function AuthModalProvider({ children }: AuthModalProviderProps) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<AuthMode>('sign-in');
  // The role is only meaningful in `register` mode. Initialized to
  // `'customer'` so a first-open path with no explicit set (there
  // isn't one today — every register trigger sets it — but defensive)
  // produces the safe default.
  const [role, setRole] = useState<AuthRegisterRole>('customer');

  // ── Public API ──
  //
  // Each trigger explicitly sets BOTH mode AND role. There's no
  // "remember last role" behavior — every entry point declares its
  // intent, and any prior state is overwritten. See "ROLE — SET AT
  // THE TRIGGER" in the file header.

  const openSignIn = useCallback(() => {
    setMode('sign-in');
    // Role is not reset here — it's ignored in sign-in mode, and
    // leaving it alone preserves the last intent if the user switches
    // to register via the footer link (e.g. they clicked "Register"
    // from GetStarted, switched to sign-in to check their password,
    // then switched back — the customer role they arrived with is
    // still set).
    setOpen(true);
  }, []);

  const openRegister = useCallback(() => {
    setMode('register');
    setRole('customer');
    setOpen(true);
  }, []);

  const openProviderRegister = useCallback(() => {
    setMode('register');
    setRole('provider');
    setOpen(true);
  }, []);

  // ── Internal callbacks passed to <AuthModal /> ──

  const handleOpenChange = useCallback((next: boolean) => {
    setOpen(next);
  }, []);

  const handleModeChange = useCallback((next: AuthMode) => {
    setMode(next);
  }, []);

  // ── Stable context value ──
  //
  // `useMemo` guards against a new object identity on every render,
  // which would force every consumer to re-render whenever the
  // provider's own state changes (open/mode/role flips). With the
  // memo, consumers only re-render when the functions change — and
  // they never do (all three have empty dependency arrays).
  const value = useMemo<AuthModalContextValue>(
    () => ({ openSignIn, openRegister, openProviderRegister }),
    [openSignIn, openRegister, openProviderRegister],
  );

  return (
    <AuthModalContext.Provider value={value}>
      {children}

      {/*
        Single modal instance. Rendered as a sibling of `children` so
        every consumer of `useAuthModal()` — regardless of where it
        lives in the tree — reaches the same modal.

        The modal is not conditionally rendered based on `open` here;
        `AuthModal` itself returns `null` when closed. This keeps the
        mount/unmount cycle deterministic and preserves the modal's
        internal `mounted` flag behavior (used for the SSR-safe
        portal).
      */}
      <AuthModal
        open={open}
        mode={mode}
        role={role}
        onOpenChange={handleOpenChange}
        onModeChange={handleModeChange}
      />
    </AuthModalContext.Provider>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Hook
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Access the auth modal's public API from any component inside the
 * provider.
 *
 * Usage:
 *
 *     const { openSignIn, openRegister, openProviderRegister } = useAuthModal();
 *     <button onClick={openSignIn}>Sign In</button>
 *     <button onClick={openRegister}>Register</button>
 *     <button onClick={openProviderRegister}>Join as a provider</button>
 *
 * @throws {Error} If called from a component not wrapped in
 *         `<AuthModalProvider>`.
 */
export function useAuthModal(): AuthModalContextValue {
  const context = useContext(AuthModalContext);
  if (context === null) {
    throw new Error(
      'useAuthModal must be used within a <AuthModalProvider>. ' +
        'Wrap your tree in the provider — see AuthModalProvider.tsx ' +
        'for the mount location.',
    );
  }
  return context;
}