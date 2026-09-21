'use server';

/**
 * @businessplus/web — auth Server Actions
 *
 * Server Actions that mediate the Web app's sign-in, sign-up, and
 * sign-out flows. Each action:
 *
 *   - POSTs to the API's auth endpoint.
 *   - Writes or clears session cookies via `setSessionCookies()` /
 *     `clearSessionCookies()`.
 *   - Returns a structured result the calling UI can render.
 *
 * ═════════════════════════════════════════════════════════════════════
 * THE NESTED RESPONSE BUG WE FIXED
 * ═════════════════════════════════════════════════════════════════════
 *
 *   A previous revision declared a LOCAL `AuthTokensResponse` shape
 *   that read `response.accessToken` at the TOP level of the API
 *   response. The API's actual shape nests it:
 *
 *     { data: { user: {...}, tokens: { accessToken, refreshToken } } }
 *
 *   Result: `response.accessToken` was `undefined`, so the cookie
 *   was set to the literal string `"undefined"`. Confirmed in DevTools
 *   by cookie size (9 and 10 bytes — exactly `"undefined"`).
 *
 *   The fix: import `AuthResult` from `@businessplus/shared-types` —
 *   the single source of truth for the wire shape. Plus a runtime
 *   guard (`extractValidTokens`) so a future contract drift fails
 *   gracefully instead of silently writing garbage cookies.
 *
 *   Lesson captured here so it doesn't repeat: **never declare a
 *   local interface to shape an API response.** Always import the
 *   shared type. The compiler cannot catch a mismatch you've told it
 *   to trust.
 *
 * ═════════════════════════════════════════════════════════════════════
 * REGISTRATION REQUIRES A ROLE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The API's `RegisterInput` requires four fields:
 *
 *     { email, password, name, role: 'customer' | 'provider' }
 *
 *   `signUp` takes `role` as its fourth parameter, typed as
 *   `RegisterInput['role']` so a bad value is a compile error.
 *
 *   The role originates at the TRIGGER POINT, not inside the modal:
 *
 *     - "Get Started Now" (customer CTA)   → openRegister()          → 'customer'
 *     - "Join BusinessPlus" (provider CTA) → openProviderRegister()  → 'provider'
 *     - Nav "Register" button               → openRegister()          → 'customer'
 *
 * ═════════════════════════════════════════════════════════════════════
 * SIGN-OUT — TWO STEPS, SECOND MUST NOT DEPEND ON FIRST
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `signOut()` performs two actions in a strict order:
 *
 *     1. POST /auth/logout to the API (with the current access
 *        token). Server-side, this nulls the user's refresh-token
 *        hash — every device is signed out. Security-critical: a
 *        leaked refresh token from a signed-out user is otherwise
 *        valid until its 30-day expiry.
 *
 *     2. Clear our Web-side cookies (`bp_access`, `bp_refresh`).
 *        This is what actually signs the user out of the Next.js
 *        app.
 *
 *   **The cookie clear MUST happen unconditionally**, even if the
 *   API call fails. If the network hiccups and we skip the clear,
 *   the user clicks "Sign out" and stays signed in — the worst
 *   possible failure mode for a logout button. A silently-retained
 *   server-side token is a security caveat; a broken logout is a UX
 *   disaster.
 *
 *   So the API call is wrapped in try/catch that logs but does not
 *   re-throw, and the cookie clear runs after regardless.
 *
 *   The action always returns `{ success: true }`. There is no
 *   "logout failed" state to surface to the user — the browser
 *   cookies are gone, the app treats them as signed out, done. If
 *   the API call failed, that's an ops concern captured in the logs,
 *   not a user-facing concern.
 *
 * ═════════════════════════════════════════════════════════════════════
 * 'USE SERVER' FILE CONSTRAINT — ASYNC FUNCTIONS ONLY
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Next.js enforces that a file marked `'use server'` can ONLY
 *   export async functions. Constants, classes, sync functions fail
 *   the build. `AuthActionResult` and `extractValidTokens` are
 *   module-private — not exported — so they're allowed.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ERROR POSTURE — RETURN, NEVER THROW
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Every expected failure returns a structured error. Programming
 *   bugs (TypeError) still re-throw to the error boundary. The
 *   try/catch only intercepts `ApiError` (structured API failure).
 */

import type {
  AuthResult,
  RegisterInput,
  TokenPair,
} from '@businessplus/shared-types';

import { ApiError, apiFetch, authedApiFetch } from '../api';
import { clearSessionCookies, setSessionCookies } from '../session';

// ─────────────────────────────────────────────────────────────────────────────
// Result type
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Discriminated union returned by `signIn` and `signUp`. The boolean
 * `success` literal is the discriminant.
 *
 * Not exported — see "'USE SERVER' FILE CONSTRAINT" in the header.
 */
type AuthActionResult =
  | { readonly success: true }
  | {
      readonly success: false;
      /** Human-readable message, ready for inline display. */
      readonly error: string;
      /**
       * Stable machine-readable code from the API, or a synthetic
       * code for client-side failures (`INVALID_AUTH_RESPONSE`).
       */
      readonly code: string | null;
    };

// ─────────────────────────────────────────────────────────────────────────────
// Defensive token extraction
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Validate the token pair inside an `AuthResult` before it reaches
 * `setSessionCookies()`.
 *
 * Returns the tokens if they're non-empty strings; `null` otherwise.
 * See "THE NESTED RESPONSE BUG WE FIXED" in the file header for why
 * this runtime check exists despite TypeScript's blessing.
 */
function extractValidTokens(result: AuthResult): TokenPair | null {
  const { tokens } = result;

  if (
    tokens === undefined ||
    typeof tokens.accessToken !== 'string' ||
    typeof tokens.refreshToken !== 'string' ||
    tokens.accessToken.length === 0 ||
    tokens.refreshToken.length === 0
  ) {
    return null;
  }

  return tokens;
}

// ─────────────────────────────────────────────────────────────────────────────
// signIn
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Sign the visitor in with email + password.
 *
 * On success: writes the access + refresh cookies via
 * `setSessionCookies()` and returns `{ success: true }`. The caller
 * (AuthModal) handles `router.refresh()` and closing the modal.
 */
export async function signIn(
  email: string,
  password: string,
): Promise<AuthActionResult> {
  try {
    const result = await apiFetch<AuthResult>('/auth/login', {
      method: 'POST',
      body: { email, password },
    });

    const tokens = extractValidTokens(result);
    if (tokens === null) {
      // eslint-disable-next-line no-console
      console.error(
        '[auth] signIn: /auth/login returned a response without valid ' +
          'tokens. Raw response body:',
        JSON.stringify(result),
      );
      return {
        success: false,
        error:
          'Signed in but the session could not be established. ' +
          'Please try again.',
        code: 'INVALID_AUTH_RESPONSE',
      };
    }

    await setSessionCookies({
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    });

    return { success: true };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// signUp
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Register a new account with the specified role.
 *
 * The API auto-logs-in on successful registration (auth.controller.ts
 * — the `register` handler sets the refresh cookie on the response),
 * so this action writes the session cookies exactly like `signIn`.
 *
 * @param name - The user's display name.
 * @param email - Unique across all accounts.
 * @param password - Minimum enforced client-side; the API enforces
 *                   the real constraint.
 * @param role - `'customer'` or `'provider'`.
 */
export async function signUp(
  name: string,
  email: string,
  password: string,
  role: RegisterInput['role'],
): Promise<AuthActionResult> {
  try {
    const result = await apiFetch<AuthResult>('/auth/register', {
      method: 'POST',
      body: {
        name,
        email,
        password,
        role,
      } satisfies RegisterInput,
    });

    const tokens = extractValidTokens(result);
    if (tokens === null) {
      // eslint-disable-next-line no-console
      console.error(
        '[auth] signUp: /auth/register returned a response without valid ' +
          'tokens. Raw response body:',
        JSON.stringify(result),
      );
      return {
        success: false,
        error:
          'Account created but the session could not be established. ' +
          'Please sign in to continue.',
        code: 'INVALID_AUTH_RESPONSE',
      };
    }

    await setSessionCookies({
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    });

    return { success: true };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// signOut
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Sign the visitor out.
 *
 * Two steps, second must not depend on first — see "SIGN-OUT" in the
 * file header for the full reasoning. In short:
 *
 *   1. Best-effort `POST /auth/logout` to revoke the refresh-token
 *      hash server-side. `try/catch` that logs but does not throw.
 *   2. Unconditional `clearSessionCookies()` — this is what actually
 *      signs the user out of the Next.js app.
 *
 * Always returns `{ success: true }`. There is no "logout failed"
 * state to surface — the browser cookies are gone either way.
 *
 * **Caller responsibility:** after this action resolves, the calling
 * component should `router.refresh()` so Server Components re-render
 * with the cleared session and the UI transitions to the signed-out
 * state. The `UserMenu` component does this on the client side.
 */
export async function signOut(): Promise<{ readonly success: true }> {
  // ── Step 1: revoke server-side (best effort) ──
  //
  // `authedApiFetch` reads the access token from the `bp_access`
  // cookie and attaches it as a Bearer header. If the token is
  // expired or missing, the API returns 401 — we don't care, the
  // cookie clear below still runs.
  try {
    await authedApiFetch('/auth/logout', { method: 'POST' });
  } catch (err) {
    // Swallow — see "SIGN-OUT" in the file header. The user's
    // experience is identical whether or not this succeeds.
    // eslint-disable-next-line no-console
    console.warn(
      '[auth] signOut: /auth/logout failed — proceeding with local ' +
        'cookie clear anyway:',
      err instanceof Error ? err.message : err,
    );
  }

  // ── Step 2: clear our cookies (unconditional) ──
  await clearSessionCookies();

  return { success: true };
}