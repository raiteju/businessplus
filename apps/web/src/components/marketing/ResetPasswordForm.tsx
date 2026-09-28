'use client';

/**
 * @businessplus/web -- reset password form
 *
 * Client Component that renders the new-password form on
 * `/reset-password`. Owns four pieces of state:
 *
 *   password         -- the new password the user types
 *   confirmPassword  -- the retype for typo prevention
 *   showPassword /
 *   showConfirm      -- visibility toggles, one per field
 *   isPending        -- disable controls while the Server Action runs
 *   error            -- surface an API error inline
 *   success          -- flip to the confirmation view after a
 *                       successful reset
 *
 * ---------------------------------------------------------------------
 * WHY A CLIENT COMPONENT
 * ---------------------------------------------------------------------
 *
 *   Controlled inputs, pending state, error display, and the two-mode
 *   swap between "form" and "success" are all client concerns. The
 *   page above stays a Server Component and passes the extracted
 *   `token` down as a prop.
 *
 *   Same split as the AuthModal's subviews, but simpler: one mode
 *   union (`'form' | 'success'`) with no external triggers, no
 *   routing on success.
 *
 * ---------------------------------------------------------------------
 * TWO VISUAL STATES
 * ---------------------------------------------------------------------
 *
 *   form    -- the interactive form. Two password fields, submit
 *              button, optional error, footer link.
 *
 *   success -- replaces the form entirely. A checkmark icon, a
 *              confirmation message, and a "Back to sign in" link.
 *
 *   The success state does NOT auto-navigate. The user has just
 *   changed a credential; a moment of stillness with an explicit
 *   next step is the pattern every auth surface uses (Stripe,
 *   Linear, GitHub). Auto-redirect feels jarring and robs the user
 *   of the confirmation moment.
 *
 * ---------------------------------------------------------------------
 * CLIENT-SIDE VALIDATION
 * ---------------------------------------------------------------------
 *
 *   Two rules, both mirrored from the register form:
 *
 *     - Minimum 8 characters (matches `minLength={8}` on the
 *       register form's password field).
 *     - Confirm must equal password.
 *
 *   The submit button is disabled until both pass. The rules are
 *   UX affordances, not security boundaries -- the API re-validates
 *   everything and returns a 422 on a violation.
 *
 *   The mismatch check only fires when `confirmPassword.length > 0`
 *   -- otherwise the user sees "Passwords do not match" the moment
 *   they type the first character of the password, which is
 *   misleading. Same for the length hint: only shown once the
 *   user has started typing.
 *
 * ---------------------------------------------------------------------
 * ERROR HANDLING
 * ---------------------------------------------------------------------
 *
 *   On `resetPassword` failure, the API's `error` message is
 *   rendered inline above the submit button. The most likely
 *   failures are:
 *
 *     AUTH_RESET_TOKEN_INVALID   -- token was truncated / already used
 *     AUTH_RESET_TOKEN_EXPIRED   -- token older than 30 minutes
 *     AUTH_RESET_USER_INACTIVE   -- user suspended or deleted
 *     AUTH_VALIDATION_FAILED     -- password too short, etc.
 *
 *   We do NOT special-case the token errors in the UI. The API's
 *   message is already actionable ("This password reset link is
 *   invalid or expired"), and the footer's "Back to sign in" link
 *   is where the user goes to request a fresh reset. Adding a
 *   bespoke "Request new link" button here would duplicate the
 *   forgot-password flow that already exists in the AuthModal.
 *
 * ---------------------------------------------------------------------
 * NO AUTOCOMPLETE FOR OLD PASSWORD
 * ---------------------------------------------------------------------
 *
 *   Both password fields use `autoComplete="new-password"`. That
 *   tells the browser to offer a generated password (Chrome/Safari
 *   show a strong-password suggestion) and NOT to autofill the
 *   user's old credential.
 *
 *   `current-password` would be wrong here -- the user is setting,
 *   not entering, a password.
 *
 * ---------------------------------------------------------------------
 * AUTOFOCUS ON THE FIRST FIELD
 * ---------------------------------------------------------------------
 *
 *   `autoFocus` on the new-password input. The page's whole purpose
 *   is "type a new password"; the field is the only interactive
 *   thing above the fold, so moving focus to it is the right default.
 *
 *   The AuthModal uses a `useEffect` + `setTimeout(0)` pattern
 *   instead, but that's because the modal opens and closes and needs
 *   to re-focus on each open. A page mounts once, so `autoFocus` is
 *   the simpler tool.
 */

import {
  useCallback,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';

import { resetPassword } from '../../lib/actions/auth.action';

import styles from './ResetPasswordForm.module.css';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Minimum password length. Mirrors `minLength={8}` on the register
 * form's password field and the API's Zod schema. Client-side
 * enforcement is a UX affordance; the API re-validates.
 */
const MIN_PASSWORD_LENGTH = 8;

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

interface ResetPasswordFormProps {
  /** The opaque reset token extracted from `?token=` by the page. */
  readonly token: string;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function ResetPasswordForm({ token }: ResetPasswordFormProps) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  // -- Derived validation --

  const passwordTooShort =
    password.length > 0 && password.length < MIN_PASSWORD_LENGTH;
  const passwordsDontMatch =
    confirmPassword.length > 0 && password !== confirmPassword;

  const canSubmit =
    password.length >= MIN_PASSWORD_LENGTH &&
    password === confirmPassword &&
    !isPending;

  // -- Field handlers --

  const handlePasswordChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setPassword(event.target.value);
      if (error !== null) {
        setError(null);
      }
    },
    [error],
  );

  const handleConfirmChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setConfirmPassword(event.target.value);
      if (error !== null) {
        setError(null);
      }
    },
    [error],
  );

  // -- Submit --

  const handleSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>): Promise<void> => {
      event.preventDefault();

      if (!canSubmit) {
        return;
      }

      setIsPending(true);
      setError(null);

      try {
        const result = await resetPassword(token, password);

        if (result.success) {
          // Flip to the success view. Do NOT reset isPending --
          // the form unmounts immediately after this render.
          setSuccess(true);
          return;
        }

        setError(result.error);
        setIsPending(false);
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('[ResetPasswordForm] unexpected error:', err);
        setError('Something went wrong. Please try again.');
        setIsPending(false);
      }
    },
    [canSubmit, token, password],
  );

  // ---------------------------------------------------------------------------
  // Success state
  // ---------------------------------------------------------------------------

  if (success) {
    return (
      <>
        <div className={styles.successBlock}>
          <CheckCircleIcon className={styles.successIcon} />
          <h1 className={styles.successTitle}>Password updated</h1>
          <p className={styles.successBody}>
            Your password has been changed. Sign in with your new
            password to continue.
          </p>
        </div>

        <a href="/" className={styles.primaryLink}>
          Back to sign in
        </a>
      </>
    );
  }

  // ---------------------------------------------------------------------------
  // Form state
  // ---------------------------------------------------------------------------

  return (
    <>
      <header className={styles.header}>
        <h1 className={styles.title}>Choose a new password</h1>
        <p className={styles.subtitle}>
          Pick something at least {MIN_PASSWORD_LENGTH} characters
          long. You&rsquo;ll use it to sign in to BusinessPlus.
        </p>
      </header>

      <form className={styles.form} onSubmit={handleSubmit} noValidate>
        {/* -- New password -- */}
        <label className={styles.field}>
          <span className={styles.label}>New password</span>
          <span className={styles.inputWrap}>
            <input
              type={showPassword ? 'text' : 'password'}
              name="password"
              className={`${styles.input} ${styles.inputWithToggle}`}
              value={password}
              onChange={handlePasswordChange}
              autoComplete="new-password"
              autoFocus
              disabled={isPending}
              placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
              minLength={MIN_PASSWORD_LENGTH}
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
          {passwordTooShort && (
            <span className={styles.fieldHint}>
              Password must be at least {MIN_PASSWORD_LENGTH} characters.
            </span>
          )}
        </label>

        {/* -- Confirm password -- */}
        <label className={styles.field}>
          <span className={styles.label}>Confirm password</span>
          <span className={styles.inputWrap}>
            <input
              type={showConfirm ? 'text' : 'password'}
              name="confirmPassword"
              className={`${styles.input} ${styles.inputWithToggle}`}
              value={confirmPassword}
              onChange={handleConfirmChange}
              autoComplete="new-password"
              disabled={isPending}
              placeholder="Retype your new password"
            />
            <button
              type="button"
              className={styles.toggleVisibility}
              onClick={() => setShowConfirm((v) => !v)}
              disabled={isPending}
              aria-label={
                showConfirm ? 'Hide password' : 'Show password'
              }
              tabIndex={-1}
            >
              {showConfirm ? <EyeOffIcon /> : <EyeIcon />}
            </button>
          </span>
          {passwordsDontMatch && (
            <span className={styles.fieldHintError}>
              Passwords do not match.
            </span>
          )}
        </label>

        {/* -- Error -- */}
        {error !== null && (
          <div className={styles.error} role="alert">
            <AlertIcon className={styles.errorIcon} />
            <span>{error}</span>
          </div>
        )}

        {/* -- Submit -- */}
        <button
          type="submit"
          className={styles.submit}
          disabled={!canSubmit}
        >
          {isPending ? (
            <>
              <SpinnerIcon />
              Updating password...
            </>
          ) : (
            'Update password'
          )}
        </button>
      </form>

      <p className={styles.footer}>
        <a href="/" className={styles.footerLink}>
          &larr; Back to sign in
        </a>
      </p>
    </>
  );
}

// -----------------------------------------------------------------------------
// Icons
// -----------------------------------------------------------------------------

interface IconProps {
  readonly className?: string;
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

function CheckCircleIcon({ className }: IconProps) {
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
      <circle cx="12" cy="12" r="10" />
      <path d="m9 12 2 2 4-4" />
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