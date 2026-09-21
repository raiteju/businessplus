'use client';

/**
 * @businessplus/web — AuthModal
 *
 * Single modal that presents both the sign-in and register flows,
 * swapping its contents in place based on the `mode` prop. Handles
 * form submission via the `signIn` / `signUp` Server Actions, drives
 * loading state with `useTransition`, and displays the API's error
 * message inline on failure.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ROLE — CUSTOMER VS PROVIDER (FIXED)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The API's `POST /auth/register` requires a `role` field on every
 *   registration. The previous revision of this file (and its
 *   companion `auth.action.ts`) omitted it — every signup failed Zod
 *   validation with "role: Role must be customer or provider".
 *
 *   The role comes from the TRIGGER, not the form. Reasoning:
 *
 *     - Users don't know which role they want mid-form. They know
 *       when they click "Join BusinessPlus" vs "Get Started Now".
 *     - A picker inside the modal forces a decision at the wrong
 *       moment, after the user has mentally committed to signing up.
 *     - Marketing surfaces already express the intent. "Get Started
 *       Now" (customer CTA) and "Join BusinessPlus" (provider CTA)
 *       are the two funnels; the modal just carries the intent.
 *
 *   The `role` prop is set by the provider (`AuthModalProvider`) and
 *   reflects only in the register-mode subtitle — the user sees
 *   "Join as a service provider" vs "Join to post requests". No form
 *   field, no toggle, no picker. The user's intent is honored, not
 *   re-asked.
 *
 *   The nav "Register" button defaults to `'customer'` — the modal
 *   has no way to know the visitor's intent from that click alone.
 *   Future surface: a "Want to offer services? Join as a provider"
 *   link in the register footer or on the post-signup landing. That
 *   lands with the `/become-a-provider` page (Phase 8.1 follow-up).
 *
 * ═════════════════════════════════════════════════════════════════════
 * CONTROLLED COMPONENT — MODE + OPEN LIVE IN THE PROVIDER
 * ═════════════════════════════════════════════════════════════════════
 *
 *   This modal is fully controlled. `open`, `mode`, and `role` are
 *   props; the modal calls `onOpenChange` / `onModeChange` to request
 *   changes.
 *
 *   The reason for a provider (`AuthModalProvider.tsx`) rather than
 *   local state: MULTIPLE trigger points. The mobile drawer has
 *   "Sign In" and "Register" buttons; the desktop nav has the same
 *   two; and future surfaces (cart, checkout, service detail) will
 *   add more. They all need to open the SAME modal instance with a
 *   preset mode and role.
 *
 *   A provider is the standard pattern — a React Context holds the
 *   `open`, `mode`, and `role` state, exposes an `useAuthModal()`
 *   hook that returns `{ openSignIn, openRegister, openProviderRegister }`,
 *   and renders a single `<AuthModal />` at the tree root. Every
 *   trigger just calls the hook.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY ONE MODAL, NOT TWO
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Sign-in and register share ~80% of their structure: same dialog
 *   shell, same email field, same password field (with different
 *   autocomplete hints), same social row, same footer.
 *
 *   Two separate modals would duplicate all of that and require the
 *   provider to keep two pieces of `open` state in sync. One modal
 *   with a `mode` prop keeps the swap atomic.
 *
 *   The mode switch is a link at the bottom ("Don't have an account?
 *   Register"). Clicking it calls `onModeChange('register')`. The
 *   `role` prop persists across mode switches — switching to sign-in
 *   and back to register re-enters the same role.
 *
 * ═════════════════════════════════════════════════════════════════════
 * FORM STATE — CONTROLLED INPUTS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Email, password, and name are controlled via `useState`. That's
 *   more code than `useRef` + uncontrolled inputs, but it buys three
 *   things we need:
 *
 *     1. Clearing the password field on mode switch.
 *     2. Clearing the whole form on close, so reopening starts fresh.
 *     3. Reading the values inside the transition callback without
 *        touching the DOM.
 *
 *   Autocomplete attributes are set per industry standard:
 *     - email:              autoComplete="email"
 *     - sign-in password:   autoComplete="current-password"
 *     - register password:  autoComplete="new-password"
 *     - name:               autoComplete="name"
 *
 * ═════════════════════════════════════════════════════════════════════
 * SUBMISSION VIA useTransition
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `startTransition(async () => { ... })` wraps the Server Action
 *   call. React 19 tracks the returned promise; `isPending` stays
 *   `true` until it settles, at which point React applies any
 *   pending state updates (including the re-render triggered by
 *   `router.refresh()`).
 *
 *   Two critical details:
 *
 *     1. `onSubmit` calls `event.preventDefault()` FIRST. Without it
 *        the browser performs a native form submission, navigates
 *        away, and the transition never runs.
 *
 *     2. The transition callback awaits the Server Action inside
 *        try/catch. Async transition callbacks do NOT reject the
 *        outer promise — an unhandled error inside them bubbles to
 *        the nearest error boundary. So we catch `ApiError`
 *        explicitly and set the error state.
 *
 *   HTML5 native validation (`required`, `type="email"`) runs BEFORE
 *   `onSubmit` fires. If the browser blocks submission, our handler
 *   is never called. That's fine and desirable.
 *
 * ═════════════════════════════════════════════════════════════════════
 * POST-SUCCESS — router.refresh()
 * ═════════════════════════════════════════════════════════════════════
 *
 *   On success, the Server Action has already written the session
 *   cookies via `setSessionCookies()`. Those cookies are on the
 *   RESPONSE, not on the current request — so Server Components
 *   rendered before the action ran still think the user is signed
 *   out.
 *
 *   `router.refresh()` forces a fresh render of the current route.
 *   The modal closes at the same time.
 *
 *   FUTURE: for `role === 'provider'` registrations, we may want to
 *   redirect to a dedicated provider onboarding flow (`/become-a-
 *   provider` or `/dashboard/onboarding`). That lands with the
 *   Phase 8.1 onboarding slice — the redirect target doesn't exist
 *   yet, so we can't wire it here without a 404. For now, provider
 *   registration lands on the homepage like any other sign-up.
 *
 * ═════════════════════════════════════════════════════════════════════
 * GOOGLE OAUTH — PLACEHOLDER, NOT YET WIRED
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The design shows a "Continue with Google" button. The API has
 *   `POST /auth/google`, but OAuth requires a full browser redirect
 *   dance: user → Google consent → API callback → API returns
 *   tokens → Web sets cookies. That flow needs Route Handlers under
 *   `app/api/auth/google/*`.
 *
 *   That's a separate slice. For now, the button is disabled with a
 *   `title` tooltip. When the OAuth slice lands, the button becomes
 *   an `<a href="/api/auth/google/start">` and the disabled
 *   attribute comes off. One-line change.
 *
 * ═════════════════════════════════════════════════════════════════════
 * FOCUS + KEYBOARD BEHAVIOR
 * ═════════════════════════════════════════════════════════════════════
 *
 *   - Focus moves to the first input on open AND on every mode
 *     switch while open.
 *   - Tab is trapped inside the dialog.
 *   - Escape closes (unless a submission is in flight).
 *   - Backdrop click closes (same guard).
 *   - Body scroll is locked while open.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHAT THIS FILE DOES NOT DO
 * ═════════════════════════════════════════════════════════════════════
 *
 *   - No role picker. See "ROLE — CUSTOMER VS PROVIDER" in the
 *     header for why.
 *   - No "Forgot password?" link. Separate slice.
 *   - No email verification UI. The API auto-logs-in on register.
 *   - No field-level error mapping. The API returns a single
 *     `errors[0]` code; we display it as a single banner.
 */

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { useRouter } from 'next/navigation';
import { createPortal } from 'react-dom';

import type { RegisterInput } from '@businessplus/shared-types';

import { signIn, signUp } from '../../lib/actions/auth.action';

import styles from './AuthModal.module.css';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The two modes this modal supports. Declared locally because the
 * provider (a sibling file) needs the same union.
 */
export type AuthMode = 'sign-in' | 'register';

/**
 * The role assigned to a register submission. Reuses the shared-types
 * union (`Extract<UserRole, 'customer' | 'provider'>`) so a bad value
 * is a compile error at the call site, not a runtime surprise from
 * the API's validator.
 */
export type AuthRegisterRole = RegisterInput['role'];

/**
 * Inferred return type of the Server Actions. The action file is
 * `'use server'` so it cannot export types (see its header), but the
 * inferred shape is fully available via TypeScript's utility types.
 */
type ActionResult = Awaited<ReturnType<typeof signIn>>;

export interface AuthModalProps {
  /** Whether the modal is open. Controlled by the provider. */
  readonly open: boolean;

  /** Which form to show. Controlled by the provider. */
  readonly mode: AuthMode;

  /**
   * The role assigned to a register submission. Ignored while in
   * sign-in mode. See "ROLE — CUSTOMER VS PROVIDER" in the file
   * header for why this is a prop and not a form field.
   */
  readonly role: AuthRegisterRole;

  /** Request an open/closed change. */
  readonly onOpenChange: (open: boolean) => void;

  /** Request a mode change (fired by the footer link). */
  readonly onModeChange: (mode: AuthMode) => void;
}

// ─────────────────────────────────────────────────────────────────────────────
// Copy — mode-dependent strings, kept in one place
// ─────────────────────────────────────────────────────────────────────────────

interface ModeCopy {
  readonly title: string;
  readonly subtitle: string;
  readonly submitLabel: string;
  readonly submitPendingLabel: string;
  readonly footerText: string;
  readonly footerCta: string;
  /** The mode the footer CTA switches TO. */
  readonly footerTargetMode: AuthMode;
}

const COPY: Record<AuthMode, ModeCopy> = {
  'sign-in': {
    title: 'Sign in to BusinessPlus',
    subtitle: 'Welcome back. Enter your details to continue.',
    submitLabel: 'Sign in',
    submitPendingLabel: 'Signing in…',
    footerText: 'Don’t have an account?',
    footerCta: 'Register',
    footerTargetMode: 'register',
  },
  register: {
    title: 'Create your account',
    // Subtitle is role-aware — see `getRegisterSubtitle()` below.
    subtitle: '',
    submitLabel: 'Create account',
    submitPendingLabel: 'Creating account…',
    footerText: 'Already have an account?',
    footerCta: 'Sign in',
    footerTargetMode: 'sign-in',
  },
};

/**
 * Role-specific subtitle for register mode. Communicates to the user
 * which funnel they're in so the sign-up doesn't feel ambiguous.
 *
 * Kept as a small helper rather than a computed field inside `COPY`
 * because the `role` isn't part of `AuthMode` — the copy table keys
 * by mode only.
 */
function getRegisterSubtitle(role: AuthRegisterRole): string {
  return role === 'provider'
    ? 'Join as a service provider and grow your business.'
    : 'Join to post requests and receive quotations.';
}

// ─────────────────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────────────────

export function AuthModal({
  open,
  mode,
  role,
  onOpenChange,
  onModeChange,
}: AuthModalProps) {
  const router = useRouter();
  const titleId = useId();

  // ── Controlled form state ──
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<{
    message: string;
    code: string | null;
  } | null>(null);

  // ── Transition for the Server Action ──
  const [isPending, startTransition] = useTransition();

  // ── Mounted flag for the portal ──
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  // ── Refs ──
  const dialogRef = useRef<HTMLDivElement>(null);
  const firstInputRef = useRef<HTMLInputElement>(null);

  const copy = COPY[mode];
  const subtitle =
    mode === 'register' ? getRegisterSubtitle(role) : copy.subtitle;

  // ── Reset form when the modal closes ──
  useEffect(() => {
    if (!open) {
      setName('');
      setEmail('');
      setPassword('');
      setShowPassword(false);
      setError(null);
    }
  }, [open]);

  // ── Clear password + error on mode switch ──
  useEffect(() => {
    setPassword('');
    setShowPassword(false);
    setError(null);
  }, [mode]);

  // ── Focus the first input on open AND on every mode switch ──
  useEffect(() => {
    if (!open) {
      return;
    }
    const handle = window.setTimeout(() => {
      firstInputRef.current?.focus();
    }, 0);
    return () => {
      window.clearTimeout(handle);
    };
  }, [open, mode]);

  // ── Escape closes (unless a submission is in flight) ──
  const close = useCallback(() => {
    if (isPending) {
      return;
    }
    onOpenChange(false);
  }, [isPending, onOpenChange]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        close();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, close]);

  // ── Body scroll lock while open ──
  useEffect(() => {
    if (!open) {
      return;
    }
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  // ── Focus trap ──
  const handleDialogKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.key !== 'Tab') {
        return;
      }
      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
        'input:not([disabled]), button:not([disabled]), a[href], select, textarea, [tabindex]:not([tabindex="-1"])',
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

  // ── Mode switch ──
  const handleModeSwitch = useCallback(() => {
    if (isPending) {
      return;
    }
    onModeChange(copy.footerTargetMode);
  }, [isPending, onModeChange, copy.footerTargetMode]);

  // ── Form submission ──
  const handleSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setError(null);

      startTransition(async () => {
        try {
          const result: ActionResult =
            mode === 'sign-in'
              ? await signIn(email, password)
              : await signUp(name, email, password, role);

          if (result.success) {
            router.refresh();
            onOpenChange(false);
          } else {
            setError({ message: result.error, code: result.code });
          }
        } catch (err) {
          setError({
            message:
              err instanceof Error
                ? err.message
                : 'Something went wrong. Please try again.',
            code: null,
          });
        }
      });
    },
    [
      mode,
      email,
      password,
      name,
      role,
      router,
      onOpenChange,
      startTransition,
    ],
  );

  if (!mounted || !open) {
    return null;
  }

  return createPortal(
    <div className={styles.layer} role="presentation">
      <div className={styles.backdrop} onClick={close} aria-hidden="true" />

      <div
        ref={dialogRef}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={handleDialogKeyDown}
      >
        <header className={styles.header}>
          <div className={styles.titleGroup}>
            <h2 id={titleId} className={styles.title}>
              {copy.title}
            </h2>
            <p className={styles.subtitle}>{subtitle}</p>
          </div>
          <button
            type="button"
            className={styles.close}
            onClick={close}
            disabled={isPending}
            aria-label="Close"
          >
            <CloseIcon />
          </button>
        </header>

        <form className={styles.form} onSubmit={handleSubmit}>
          {mode === 'register' && (
            <label className={styles.field}>
              <span className={styles.label}>Full name</span>
              <span className={styles.inputWrap}>
                <input
                  ref={firstInputRef}
                  type="text"
                  name="name"
                  className={styles.input}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="name"
                  required
                  disabled={isPending}
                  placeholder="Your name"
                />
              </span>
            </label>
          )}

          <label className={styles.field}>
            <span className={styles.label}>Email</span>
            <span className={styles.inputWrap}>
              <input
                ref={mode === 'sign-in' ? firstInputRef : undefined}
                type="email"
                name="email"
                className={styles.input}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                required
                disabled={isPending}
                placeholder="you@example.com"
              />
            </span>
          </label>

          <label className={styles.field}>
            <span className={styles.label}>Password</span>
            <span className={styles.inputWrap}>
              <input
                type={showPassword ? 'text' : 'password'}
                name="password"
                className={`${styles.input} ${styles.inputWithToggle}`}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={
                  mode === 'register' ? 'new-password' : 'current-password'
                }
                required
                minLength={mode === 'register' ? 8 : undefined}
                disabled={isPending}
                placeholder={
                  mode === 'register' ? 'At least 8 characters' : 'Your password'
                }
              />
              <button
                type="button"
                className={styles.toggleVisibility}
                onClick={() => setShowPassword((v) => !v)}
                disabled={isPending}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                tabIndex={-1}
              >
                {showPassword ? <EyeOffIcon /> : <EyeIcon />}
              </button>
            </span>
          </label>

          {error !== null && (
            <div className={styles.error} role="alert">
              <AlertIcon className={styles.errorIcon} />
              <span>{error.message}</span>
            </div>
          )}

          <button
            type="submit"
            className={styles.submit}
            disabled={isPending}
          >
            {isPending ? (
              <>
                <SpinnerIcon />
                {copy.submitPendingLabel}
              </>
            ) : (
              copy.submitLabel
            )}
          </button>

          <div className={styles.divider} aria-hidden="true">
            or continue with
          </div>

          <div className={styles.socialRow}>
            <button
              type="button"
              className={styles.socialBtn}
              disabled
              title="Google sign-in coming soon"
            >
              <GoogleIcon />
              Continue with Google
            </button>
          </div>
        </form>

        <p className={styles.footer}>
          {copy.footerText}{' '}
          <button
            type="button"
            className={styles.footerLink}
            onClick={handleModeSwitch}
            disabled={isPending}
          >
            {copy.footerCta}
          </button>
        </p>
      </div>
    </div>,
    document.body,
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Icons (Lucide paths, MIT)
// ─────────────────────────────────────────────────────────────────────────────

interface IconProps {
  readonly className?: string;
}

function CloseIcon() {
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
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

function EyeIcon() {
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
      <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function EyeOffIcon() {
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
      <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
      <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
      <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
      <line x1="2" y1="2" x2="22" y2="22" />
    </svg>
  );
}

function AlertIcon({ className }: IconProps) {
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
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="8" x2="12" y2="12" />
      <line x1="12" y1="16" x2="12.01" y2="16" />
    </svg>
  );
}

function SpinnerIcon() {
  return (
    <svg
      className={styles.spinner}
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" opacity="0.25" />
      <path d="M21 12a9 9 0 0 0-9-9" />
    </svg>
  );
}

function GoogleIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 18 18"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M17.64 9.2045c0-.6381-.0573-1.2518-.1636-1.8409H9v3.4814h4.8436c-.2086 1.125-.8427 2.0782-1.7959 2.7164v2.2581h2.9087c1.7018-1.5668 2.6836-3.874 2.6836-6.615Z"
        fill="#4285F4"
      />
      <path
        d="M9 18c2.43 0 4.4673-.806 5.9564-2.1805l-2.9087-2.2581c-.8059.54-1.8368.8591-3.0477.8591-2.3441 0-4.3282-1.5831-5.0359-3.7105H.9573v2.3318C2.4382 15.9832 5.4818 18 9 18Z"
        fill="#34A853"
      />
      <path
        d="M3.9641 10.71c-.18-.54-.2822-1.1168-.2822-1.71s.1023-1.17.2822-1.71V4.9582H.9573A8.9965 8.9965 0 0 0 0 9c0 1.4523.3477 2.8268.9573 4.0418l3.0068-2.3318Z"
        fill="#FBBC05"
      />
      <path
        d="M9 3.5795c1.3214 0 2.5077.4541 3.4405 1.346l2.5813-2.5814C13.4627.891 11.4255 0 9 0 5.4818 0 2.4382 2.0168.9573 4.9582L3.9641 7.29C4.6718 5.1627 6.6559 3.5795 9 3.5795Z"
        fill="#EA4335"
      />
    </svg>
  );
}