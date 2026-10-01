'use client';

/**
 * @businessplus/web - AuthModal
 *
 * Single modal that presents the sign-in flow, the register flow, and
 * a nested forgot-password subview. Handles email/password submission
 * via the `signIn` / `signUp` Server Actions, Google sign-in via
 * Google Identity Services (GIS) + the `googleLogin` Server Action,
 * password recovery via `requestPasswordReset`, drives loading state
 * with `useTransition`, and displays the API's error message inline
 * on failure.
 *
 * ---------------------------------------------------------------------
 * FORGOT PASSWORD -- SUBVIEW, NOT A THIRD MODE
 * ---------------------------------------------------------------------
 *
 *   `AuthMode` (exported) stays `'sign-in' | 'register'`. The
 *   forgot-password flow is a LOCAL subview toggled by a state
 *   variable, not a new top-level mode.
 *
 *   Why: the modal's `mode` prop is owned by `AuthModalProvider` and
 *   driven by external trigger points ("Sign In" button, "Register"
 *   button, "Get Started Now" provider CTA). Forgot-password is never
 *   triggered externally -- it is always reached by a link inside the
 *   sign-in form. Making it a fourth `AuthMode` value would force the
 *   provider to widen its state union and every consumer to consider
 *   a mode they never open. A local subview keeps the change
 *   contained to this file.
 *
 *   The subview resets to `'form'` whenever `mode` changes (e.g. the
 *   user clicks "Register" from the forgot-password footer).
 *
 * ---------------------------------------------------------------------
 * REMEMBER ME -- WEB-SIDE STORAGE, NOT API-SIDE TTL
 * ---------------------------------------------------------------------
 *
 *   The `remember` state is passed to `signIn` / `signUp` /
 *   `googleLogin`; the Server Action forwards it to
 *   `setSessionCookies`, which sets an explicit `maxAge` when `true`
 *   and omits it when `false` (session cookie). See `lib/session.ts`
 *   "REMEMBER ME" for the full reasoning.
 *
 *   The API's refresh-token TTL is ALWAYS 30 days. "Remember me" only
 *   decides whether the browser drops the cookies on exit.
 *
 *   Default is CHECKED -- matches consumer-marketplace convention
 *   (Amazon, Netflix, AirBnB, Upwork). Users who care uncheck it.
 *
 * ---------------------------------------------------------------------
 * POST-LOGIN ROUTING - ROLE-AWARE, WITH A CART EXCEPTION
 * ---------------------------------------------------------------------
 *
 *   After a successful authentication (email/password OR Google),
 *   `routeByRole` sends the user to their role's home surface:
 *
 *     admin    -> `router.push('/admin')`
 *     provider -> `router.push('/provider')`
 *     customer -> `router.push('/dashboard')` UNLESS on /cart/*,
 *                 in which case `router.refresh()` keeps the route
 *
 *   The admin destination was `/dashboard` in an earlier revision
 *   (a placeholder written before the admin console shipped in v27).
 *   It is now `/admin` -- see the Admin Console slice (handoff v27
 *   Sections 11-12) and the admin shell layout at
 *   app/(marketing)/admin/layout.tsx, which gates on the admin role
 *   and renders the fixed-pane chrome.
 *
 *   The cart exception applies ONLY to customers. An admin or
 *   provider who happens to be on /cart when they sign in is sent
 *   to their own home surface, not left on the cart. Only a customer
 *   mid-purchase has a legitimate reason to stay put.
 *
 * ---------------------------------------------------------------------
 * GOOGLE SIGN-IN -- GIS + REF FOR THE LATEST HANDLER
 * ---------------------------------------------------------------------
 *
 *   Google Identity Services loads lazily when the modal opens, and
 *   its `initialize` call captures a callback closure. That closure
 *   must always see the LATEST `remember` state -- but the effect
 *   that registers the callback does NOT re-run on every toggle
 *   (re-initializing GIS on every keystroke is wasteful and can break
 *   the popup binding).
 *
 *   The fix is a `useRef` holding the current handler. The GIS
 *   callback (registered once) reads `handlerRef.current(...)` and
 *   therefore always dispatches to the latest closure.
 *
 * ---------------------------------------------------------------------
 * FORM STATE - CONTROLLED INPUTS
 * ---------------------------------------------------------------------
 *
 *   Email, password, and name are controlled via `useState`.
 *   `forgotEmail` is a SEPARATE field so toggling into forgot-password
 *   does not disturb the sign-in form. On open, it seeds from the
 *   sign-in email so a user who typed their email first doesn't
 *   retype it.
 *
 * ---------------------------------------------------------------------
 * SUBMISSION VIA useTransition
 * ---------------------------------------------------------------------
 *
 *   `startTransition(async () => { ... })` wraps the Server Action
 *   call. Two critical details:
 *
 *     1. `onSubmit` calls `event.preventDefault()` FIRST.
 *     2. The transition callback awaits inside try/catch -- async
 *        transition callbacks do NOT reject the outer promise.
 *
 *   HTML5 native validation runs BEFORE `onSubmit` fires.
 *
 *   The forgot-password flow does NOT use `useTransition` -- it is a
 *   fire-and-forget POST with no navigation. A plain `isPending`
 *   boolean is simpler and avoids the "flip transition during modal
 *   close" interaction with the primary form.
 *
 * ---------------------------------------------------------------------
 * FOCUS + KEYBOARD BEHAVIOR
 * ---------------------------------------------------------------------
 *
 *   - Focus moves to the first input on open AND on every mode switch
 *     AND on the forgot-password subview transition.
 *   - Tab is trapped inside the dialog.
 *   - Escape closes (unless a submission is in flight).
 *   - Backdrop click closes (same guard).
 *   - Body scroll is locked while open.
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
import { usePathname, useRouter } from 'next/navigation';
import { createPortal } from 'react-dom';

import type { RegisterInput, UserRole } from '@businessplus/shared-types';

import {
  googleLogin,
  requestPasswordReset,
  signIn,
  signUp,
} from '../../lib/actions/auth.action';

import styles from './AuthModal.module.css';

// -----------------------------------------------------------------------------
// Google Identity Services -- minimal global type
// -----------------------------------------------------------------------------

interface GsiCredentialResponse {
  readonly credential: string;
  readonly select_by?: string;
  readonly clientId?: string;
}

interface GsiIdConfiguration {
  readonly client_id: string;
  readonly callback: (response: GsiCredentialResponse) => void;
  readonly auto_select?: boolean;
  readonly cancel_on_tap_outside?: boolean;
  readonly use_fedcm_for_prompt?: boolean;
}

interface GsiButtonConfiguration {
  readonly type?: 'standard' | 'icon';
  readonly theme?: 'outline' | 'filled_blue' | 'filled_black';
  readonly size?: 'large' | 'medium' | 'small';
  readonly text?:
    | 'signin_with'
    | 'signup_with'
    | 'continue_with'
    | 'signin';
  readonly shape?: 'rectangular' | 'pill' | 'circle' | 'square';
  readonly logo_alignment?: 'left' | 'center';
  readonly width?: number;
  readonly locale?: string;
}

interface GsiIdApi {
  initialize: (config: GsiIdConfiguration) => void;
  renderButton: (
    parent: HTMLElement,
    options: GsiButtonConfiguration,
  ) => void;
  disableAutoSelect: () => void;
}

interface GsiAccountsApi {
  readonly id: GsiIdApi;
}

interface GoogleGlobal {
  readonly accounts: GsiAccountsApi;
}

declare global {
  interface Window {
    google?: GoogleGlobal;
  }
}

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
const GIS_SCRIPT_ID = 'google-identity-services';

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

export type AuthMode = 'sign-in' | 'register';
export type AuthRegisterRole = RegisterInput['role'];

/**
 * Local subview state for the sign-in branch. The register branch
 * never uses this -- it is always `'form'`.
 *
 * See "FORGOT PASSWORD -- SUBVIEW, NOT A THIRD MODE" in the file
 * header.
 */
type SubView = 'form' | 'forgot-password';

type ActionResult = Awaited<ReturnType<typeof signIn>>;
type ForgotResult = Awaited<ReturnType<typeof requestPasswordReset>>;

export interface AuthModalProps {
  readonly open: boolean;
  readonly mode: AuthMode;
  readonly role: AuthRegisterRole;
  readonly onOpenChange: (open: boolean) => void;
  readonly onModeChange: (mode: AuthMode) => void;
}

// -----------------------------------------------------------------------------
// Copy
// -----------------------------------------------------------------------------

interface ModeCopy {
  readonly title: string;
  readonly subtitle: string;
  readonly submitLabel: string;
  readonly submitPendingLabel: string;
  readonly footerText: string;
  readonly footerCta: string;
  readonly footerTargetMode: AuthMode;
}

const COPY: Record<AuthMode, ModeCopy> = {
  'sign-in': {
    title: 'Sign in to BusinessPlus',
    subtitle: 'Welcome back. Enter your details to continue.',
    submitLabel: 'Sign in',
    submitPendingLabel: 'Signing in...',
    footerText: 'Don\u2019t have an account?',
    footerCta: 'Register',
    footerTargetMode: 'register',
  },
  register: {
    title: 'Create your account',
    subtitle: '',
    submitLabel: 'Create account',
    submitPendingLabel: 'Creating account...',
    footerText: 'Already have an account?',
    footerCta: 'Sign in',
    footerTargetMode: 'sign-in',
  },
};

const FORGOT_COPY = {
  title: 'Reset your password',
  subtitle:
    'Enter the email you registered with and we\u2019ll send a reset link.',
} as const;

const FORGOT_SENT_COPY = {
  title: 'Check your inbox',
  subtitle:
    'If that email is registered, we\u2019ve sent a password reset link. ' +
    'The link expires in 30 minutes.',
} as const;

function getRegisterSubtitle(role: AuthRegisterRole): string {
  return role === 'provider'
    ? 'Join as a service provider and grow your business.'
    : 'Join to post requests and receive quotations.';
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function AuthModal({
  open,
  mode,
  role,
  onOpenChange,
  onModeChange,
}: AuthModalProps) {
  const router = useRouter();
  const pathname = usePathname();
  const titleId = useId();

  // -- Sign-in / register form state --
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(true);

  // -- Forgot-password subview state --
  const [subView, setSubView] = useState<SubView>('form');
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotSuccess, setForgotSuccess] = useState(false);
  const [isForgotPending, setIsForgotPending] = useState(false);

  // -- Shared error state --
  const [error, setError] = useState<{
    message: string;
    code: string | null;
  } | null>(null);

  // -- Transition for the email/password Server Action --
  const [isPending, startTransition] = useTransition();

  // -- Google sign-in state --
  const [gisReady, setGisReady] = useState(false);
  const [isGooglePending, setIsGooglePending] = useState(false);

  // -- Mounted flag for the portal --
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  // -- Refs --
  const dialogRef = useRef<HTMLDivElement>(null);
  const firstInputRef = useRef<HTMLInputElement>(null);
  const googleBtnRef = useRef<HTMLDivElement>(null);

  /**
   * Latest Google-credential handler. The GIS callback (registered
   * once by the effect below) reads through this ref so it always
   * sees the current `remember` value. See "GOOGLE SIGN-IN -- GIS +
   * REF FOR THE LATEST HANDLER" in the file header.
   */
  const googleHandlerRef = useRef<(idToken: string) => void>(() => {});

  const copy = COPY[mode];
  const subtitle =
    mode === 'register' ? getRegisterSubtitle(role) : copy.subtitle;

  const googleClientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ?? '';

  // Combined pending flag for sign-in/register forms. Forgot-password
  // has its own pending flag -- see "SUBMISSION VIA useTransition".
  const anyPending = isPending || isGooglePending || isForgotPending;

  // -- Reset everything when the modal closes --
  useEffect(() => {
    if (!open) {
      setName('');
      setEmail('');
      setPassword('');
      setShowPassword(false);
      setRemember(true);
      setSubView('form');
      setForgotEmail('');
      setForgotSuccess(false);
      setIsForgotPending(false);
      setError(null);
      setIsGooglePending(false);
    }
  }, [open]);

  // -- Clear password / error / subview on mode switch --
  useEffect(() => {
    setPassword('');
    setShowPassword(false);
    setSubView('form');
    setForgotEmail('');
    setForgotSuccess(false);
    setError(null);
  }, [mode]);

  // -- Focus the first input on open, mode switch, and subview switch --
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
  }, [open, mode, subView, forgotSuccess]);

  // -- Escape closes (unless a submission is in flight) --
  const close = useCallback(() => {
    if (anyPending) {
      return;
    }
    onOpenChange(false);
  }, [anyPending, onOpenChange]);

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

  // -- Body scroll lock while open --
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

  // -- Focus trap --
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

  // ---------------------------------------------------------------------------
  // Subview transitions
  // ---------------------------------------------------------------------------

  const handleOpenForgot = useCallback(() => {
    if (anyPending) {
      return;
    }
    // Seed the forgot email from whatever the user already typed --
    // a small courtesy that saves retyping.
    setForgotEmail(email);
    setForgotSuccess(false);
    setError(null);
    setSubView('forgot-password');
  }, [anyPending, email]);

  const handleBackToSignIn = useCallback(() => {
    if (anyPending) {
      return;
    }
    setSubView('form');
    setForgotSuccess(false);
    setError(null);
    // If the user typed a forgot-email, carry it back into the
    // sign-in form so they don't retype it.
    if (forgotEmail.length > 0) {
      setEmail(forgotEmail);
    }
  }, [anyPending, forgotEmail]);

  const handleModeSwitch = useCallback(() => {
    if (anyPending) {
      return;
    }
    onModeChange(copy.footerTargetMode);
  }, [anyPending, onModeChange, copy.footerTargetMode]);

  // ---------------------------------------------------------------------------
  // Shared routing helper -- used by both email/password and Google flows.
  // ---------------------------------------------------------------------------

  const routeByRole = useCallback(
    (userRole: UserRole) => {
      onOpenChange(false);

      if (userRole === 'admin') {
        router.push('/admin');
        return;
      }
      if (userRole === 'provider') {
        router.push('/provider');
        return;
      }

      // Customer.
      if (pathname.startsWith('/cart')) {
        router.refresh();
        return;
      }
      router.push('/dashboard');
    },
    [onOpenChange, pathname, router],
  );

  // ---------------------------------------------------------------------------
  // GIS script load -- runs once when the modal is open, no-ops on
  // subsequent opens because the script tag persists in <head>.
  // ---------------------------------------------------------------------------

  useEffect(() => {
    if (!open || googleClientId.length === 0) {
      return;
    }

    if (typeof window !== 'undefined' && window.google?.accounts?.id) {
      setGisReady(true);
      return;
    }

    if (document.getElementById(GIS_SCRIPT_ID) !== null) {
      return;
    }

    const script = document.createElement('script');
    script.id = GIS_SCRIPT_ID;
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      setGisReady(true);
    };
    script.onerror = () => {
      // eslint-disable-next-line no-console
      console.error(
        '[AuthModal] Failed to load Google Identity Services script. ' +
          'Google sign-in will be unavailable.',
      );
    };
    document.head.appendChild(script);
  }, [open, googleClientId]);

  // ---------------------------------------------------------------------------
  // GIS button render -- only when the script is loaded AND the modal
  // is open AND a client ID is configured.
  //
  // The callback dispatches through `googleHandlerRef.current` so it
  // always sees the LATEST handler, without needing the effect to
  // re-run on every `remember` toggle.
  // ---------------------------------------------------------------------------

  useEffect(() => {
    if (!gisReady || !open || googleClientId.length === 0) {
      return;
    }
    const container = googleBtnRef.current;
    const gsi = window.google?.accounts?.id;
    if (!container || !gsi) {
      return;
    }

    container.innerHTML = '';

    gsi.initialize({
      client_id: googleClientId,
      callback: (response: GsiCredentialResponse) => {
        googleHandlerRef.current(response.credential);
      },
      auto_select: false,
      cancel_on_tap_outside: true,
      use_fedcm_for_prompt: true,
    });

    gsi.renderButton(container, {
      type: 'standard',
      theme: 'outline',
      size: 'large',
      text: mode === 'register' ? 'signup_with' : 'continue_with',
      shape: 'rectangular',
      logo_alignment: 'left',
      width: 320,
    });
  }, [gisReady, open, googleClientId, mode]);

  // ---------------------------------------------------------------------------
  // Google credential handler
  // ---------------------------------------------------------------------------

  const handleGoogleCredential = useCallback(
    async (idToken: string): Promise<void> => {
      if (idToken.length === 0) {
        setError({
          message: 'Google returned an empty credential.',
          code: 'GOOGLE_EMPTY_CREDENTIAL',
        });
        return;
      }

      setIsGooglePending(true);
      setError(null);

      try {
        const result: ActionResult = await googleLogin(idToken, remember);

        if (result.success) {
          routeByRole(result.role);
          return;
        }

        setError({ message: result.error, code: result.code });
        setIsGooglePending(false);
      } catch (err) {
        setError({
          message:
            err instanceof Error
              ? err.message
              : 'Something went wrong. Please try again.',
          code: null,
        });
        setIsGooglePending(false);
      }
    },
    [remember, routeByRole],
  );

  // Keep the ref in sync with the latest handler.
  useEffect(() => {
    googleHandlerRef.current = (idToken: string) => {
      void handleGoogleCredential(idToken);
    };
  }, [handleGoogleCredential]);

  // ---------------------------------------------------------------------------
  // Email/password submit handler (sign-in or register)
  // ---------------------------------------------------------------------------

  const handleSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setError(null);

      startTransition(async () => {
        try {
          const result: ActionResult =
            mode === 'sign-in'
              ? await signIn(email, password, remember)
              : await signUp(name, email, password, role, remember);

          if (result.success) {
            routeByRole(result.role);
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
      remember,
      routeByRole,
      startTransition,
    ],
  );

  // ---------------------------------------------------------------------------
  // Forgot-password submit handler
  // ---------------------------------------------------------------------------

  const handleForgotSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>): Promise<void> => {
      event.preventDefault();

      if (isForgotPending) {
        return;
      }

      setIsForgotPending(true);
      setError(null);

      try {
        const result: ForgotResult = await requestPasswordReset(forgotEmail);

        if (result.success) {
          setForgotSuccess(true);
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
      } finally {
        setIsForgotPending(false);
      }
    },
    [forgotEmail, isForgotPending],
  );

  if (!mounted || !open) {
    return null;
  }

  // ---- Derived ----

  const isForgotView = subView === 'forgot-password';

  const headerTitle = isForgotView
    ? forgotSuccess
      ? FORGOT_SENT_COPY.title
      : FORGOT_COPY.title
    : copy.title;

  const headerSubtitle = isForgotView
    ? forgotSuccess
      ? FORGOT_SENT_COPY.subtitle
      : FORGOT_COPY.subtitle
    : subtitle;

  const showGoogleButton = googleClientId.length > 0;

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
              {headerTitle}
            </h2>
            <p className={styles.subtitle}>{headerSubtitle}</p>
          </div>
          <button
            type="button"
            className={styles.close}
            onClick={close}
            disabled={anyPending}
            aria-label="Close"
          >
            <CloseIcon />
          </button>
        </header>

        {/* ============================================================
            Forgot-password subview
           ============================================================ */}
        {isForgotView && (
          <>
            {forgotSuccess ? (
              <div className={styles.forgotSuccess}>
                <MailSentIcon className={styles.forgotSuccessIcon} />
                <p className={styles.forgotSuccessBody}>
                  We sent a reset link to{' '}
                  <strong>{forgotEmail}</strong>.
                </p>
              </div>
            ) : (
              <form
                className={styles.form}
                onSubmit={(e) => {
                  void handleForgotSubmit(e);
                }}
              >
                <label className={styles.field}>
                  <span className={styles.label}>Email</span>
                  <span className={styles.inputWrap}>
                    <input
                      ref={firstInputRef}
                      type="email"
                      name="forgot-email"
                      className={styles.input}
                      value={forgotEmail}
                      onChange={(e) => setForgotEmail(e.target.value)}
                      autoComplete="email"
                      required
                      disabled={isForgotPending}
                      placeholder="you@example.com"
                    />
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
                  disabled={isForgotPending}
                >
                  {isForgotPending ? (
                    <>
                      <SpinnerIcon />
                      Sending...
                    </>
                  ) : (
                    'Send reset link'
                  )}
                </button>
              </form>
            )}

            <p className={styles.footer}>
              <button
                type="button"
                className={styles.footerLink}
                onClick={handleBackToSignIn}
                disabled={isForgotPending}
              >
                &larr; Back to sign in
              </button>
            </p>
          </>
        )}

        {/* ============================================================
            Sign-in / register form
           ============================================================ */}
        {!isForgotView && (
          <>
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
                      disabled={anyPending}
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
                    disabled={anyPending}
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
                    disabled={anyPending}
                    placeholder={
                      mode === 'register'
                        ? 'At least 8 characters'
                        : 'Your password'
                    }
                  />
                  <button
                    type="button"
                    className={styles.toggleVisibility}
                    onClick={() => setShowPassword((v) => !v)}
                    disabled={anyPending}
                    aria-label={
                      showPassword ? 'Hide password' : 'Show password'
                    }
                    tabIndex={-1}
                  >
                    {showPassword ? <EyeOffIcon /> : <EyeIcon />}
                  </button>
                </span>
              </label>

              {/* -- Remember me / Forgot password -- */}
              <div className={styles.rememberRow}>
                <label className={styles.checkboxLabel}>
                  <input
                    type="checkbox"
                    className={styles.checkbox}
                    checked={remember}
                    onChange={(e) => setRemember(e.target.checked)}
                    disabled={anyPending}
                  />
                  <span>Remember me</span>
                </label>

                {mode === 'sign-in' && (
                  <button
                    type="button"
                    className={styles.forgotLink}
                    onClick={handleOpenForgot}
                    disabled={anyPending}
                  >
                    Forgot password?
                  </button>
                )}
              </div>

              {error !== null && (
                <div className={styles.error} role="alert">
                  <AlertIcon className={styles.errorIcon} />
                  <span>{error.message}</span>
                </div>
              )}

              <button
                type="submit"
                className={styles.submit}
                disabled={anyPending}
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
                {showGoogleButton ? (
                  <div
                    ref={googleBtnRef}
                    className={styles.googleButtonSlot}
                    aria-busy={isGooglePending}
                  />
                ) : (
                  <button
                    type="button"
                    className={styles.socialBtn}
                    disabled
                    title="Set NEXT_PUBLIC_GOOGLE_CLIENT_ID to enable Google sign-in"
                  >
                    <GoogleIcon />
                    Continue with Google
                  </button>
                )}
              </div>
            </form>

            <p className={styles.footer}>
              {copy.footerText}{' '}
              <button
                type="button"
                className={styles.footerLink}
                onClick={handleModeSwitch}
                disabled={anyPending}
              >
                {copy.footerCta}
              </button>
            </p>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

// -----------------------------------------------------------------------------
// Icons
// -----------------------------------------------------------------------------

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

function MailSentIcon({ className }: IconProps) {
  return (
    <svg
      className={className}
      width="40"
      height="40"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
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