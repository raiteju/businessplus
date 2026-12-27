'use server';

/**
 * @businessplus/web - auth Server Actions
 *
 * Server Actions that mediate the Web app's sign-in, sign-up, and
 * sign-out flows. Seven actions today:
 *
 *   signIn(email, password, remember)      POST   /auth/login
 *   signUp(...)                            POST   /auth/register
 *   googleLogin(idToken, remember)         POST   /auth/google
 *   requestPasswordReset(email)            POST   /auth/forgot-password
 *   resetPassword(token, newPassword)      POST   /auth/reset-password
 *   updateAvatar(avatarUrl)                PATCH  /auth/me/avatar
 *   signOut()                              POST   /auth/logout + clear cookies
 *
 * ---------------------------------------------------------------------
 * RESULT CARRIES ROLE
 * ---------------------------------------------------------------------
 *
 *   `signIn`, `signUp`, and `googleLogin` all return the authenticated
 *   user's role, so the CALLER can route appropriately:
 *
 *     provider -> /provider
 *     customer -> /dashboard (or stay where they are on /cart/*)
 *     admin    -> /dashboard (temporary; /admin doesn't exist yet)
 *
 * ---------------------------------------------------------------------
 * REMEMBER ME -- WHERE THE COOKIE WRITE HAPPENS
 * ---------------------------------------------------------------------
 *
 *   The three authenticate-and-set-cookies actions accept a `remember`
 *   boolean and pass it through to `setSessionCookies`. That helper
 *   also writes a non-secret `bp_remember` marker so the user's choice
 *   survives token rotation on both refresh paths. See
 *   `lib/session.ts` "REMEMBER ME" for the full contract.
 *
 * ---------------------------------------------------------------------
 * FORGOT PASSWORD -- TWO HALVES OF ONE FLOW
 * ---------------------------------------------------------------------
 *
 *   The password-reset flow spans two actions and two pages:
 *
 *     1. `requestPasswordReset(email)` -- called from the AuthModal's
 *        forgot-password subview. Enumeration-safe: the API returns
 *        200 for both registered and unregistered emails.
 *
 *     2. `resetPassword(token, newPassword)` -- called from the
 *        `/reset-password` page, which the user reaches via the link
 *        in the email. The token arrives in the URL's `?token=` query
 *        param; this action forwards it to the API.
 *
 *   The reset action is NOT enumeration-safe (the token IS the
 *   credential). On success, the API clears the user's refresh-token
 *   hash -- every existing session is invalidated. The user must
 *   sign in again with the new password. This is the correct
 *   security posture after a credential change.
 *
 * ---------------------------------------------------------------------
 * UPDATE AVATAR -- WHY IT LIVES HERE, NOT IN provider.action.ts
 * ---------------------------------------------------------------------
 *
 *   `updateAvatar(avatarUrl)` sets or clears the authenticated
 *   caller's `avatarUrl` field. The endpoint is `PATCH /auth/me/avatar`
 *   (see `apps/api/.../auth.controller.ts`) -- it lives in the auth
 *   module because `avatarUrl` is a field on the `User` document, not
 *   on `ProviderProfile`.
 *
 *   The Web-side action belongs in this file for the same reason:
 *   it is an authenticated self-mutation on the /auth surface, exactly
 *   like `signOut` and `resetPassword`. Placing it in
 *   `provider.action.ts` would be wrong -- a customer can also change
 *   their avatar from a future `/account/profile` page, and that
 *   file is gated on provider role at the API layer.
 *
 *   REVALIDATION -- UNLIKE THE OTHER ACTIONS IN THIS FILE:
 *
 *   Every other action here either sets cookies (signIn/signUp/
 *   googleLogin/signOut) or produces a transient modal message
 *   (forgotPassword/resetPassword). None of them mutate RSC-visible
 *   data, so none revalidate. `updateAvatar` DOES mutate RSC-visible
 *   data: the header's `UserAvatar` (rendered by every layout) shows
 *   the new image on the next render pass. It therefore follows the
 *   `review.action.ts` pattern -- `revalidatePath('/', 'layout')` on
 *   success, and the CALLER must still call `router.refresh()`. The
 *   revalidation marks the cached RSC payload stale; the refresh
 *   fetches the fresh one. See `review.action.ts` "REVALIDATION
 *   CONTRACT" for the two-half contract.
 *
 *   NO COOKIE CHANGES. An avatar update is not a credential change
 *   -- the session stays valid. Unlike `signOut` and `resetPassword`,
 *   this action does not touch `bp_access` / `bp_refresh` /
 *   `bp_remember`.
 *
 * ---------------------------------------------------------------------
 * THE NESTED RESPONSE BUG WE FIXED
 * ---------------------------------------------------------------------
 *
 *   The API's login response nests tokens under `data.tokens`. A
 *   previous revision read `response.accessToken` at the top level,
 *   producing cookies with the literal string "undefined". The fix
 *   is the `AuthResult` type from shared-types plus the runtime guard
 *   in `extractValidTokens`.
 *
 * ---------------------------------------------------------------------
 * GOOGLE OAUTH FLOW -- WHY AN ID TOKEN, NOT A REDIRECT
 * ---------------------------------------------------------------------
 *
 *   `googleLogin(idToken, remember)` forwards a Google Identity
 *   Services (GIS) ID token to the API. The API verifies it against
 *   Google's public keys, upserts the user, and returns a normal
 *   `AuthResult` -- exactly like the email/password flows.
 *
 * ---------------------------------------------------------------------
 * SIGN-OUT - TWO STEPS, SECOND MUST NOT DEPEND ON FIRST
 * ---------------------------------------------------------------------
 *
 *   `signOut()` does:
 *
 *     1. Best-effort `POST /auth/logout`. Wrapped in try/catch that
 *        logs but does not throw.
 *
 *     2. Unconditional `clearSessionCookies()`.
 *
 *   The clear runs regardless of the API call's outcome.
 *
 * ---------------------------------------------------------------------
 * 'USE SERVER' FILE CONSTRAINT - ASYNC FUNCTIONS ONLY
 * ---------------------------------------------------------------------
 *
 *   Next.js enforces that a file marked `'use server'` can ONLY
 *   export async functions. Types and constants used here are
 *   module-private.
 */

import { revalidatePath } from 'next/cache';

import type {
  AuthResult,
  ForgotPasswordInput,
  GoogleLoginInput,
  OwnProfile,
  RegisterInput,
  ResetPasswordInput,
  TokenPair,
  UserRole,
} from '@businessplus/shared-types';

import { ApiError, apiFetch, authedApiFetch } from '../api';
import { clearSessionCookies, setSessionCookies } from '../session';

// -----------------------------------------------------------------------------
// Result types
// -----------------------------------------------------------------------------

/**
 * Discriminated union returned by the three authenticate-and-set-cookies
 * actions.
 *
 * Not exported -- see the file-header 'use server' constraint.
 */
type AuthActionResult =
  | { readonly success: true; readonly role: UserRole }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

/**
 * Result of `requestPasswordReset`.
 *
 * Deliberately does NOT carry a role or user id -- the flow is
 * enumeration-safe and produces the same success outcome for every
 * input. See "FORGOT PASSWORD" in the file header.
 */
type RequestPasswordResetResult =
  | { readonly success: true }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

/**
 * Result of `resetPassword`.
 *
 * On success, the user's password is updated AND all existing
 * sessions are invalidated server-side. The caller (the
 * `/reset-password` page) navigates to the sign-in view so the
 * customer can authenticate with the new password.
 */
type ResetPasswordResult =
  | { readonly success: true }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

/**
 * Result of `updateAvatar`.
 *
 * The success branch carries the refreshed `OwnProfile` so the caller
 * can update any local state without a follow-up GET -- the API's
 * `PATCH /auth/me/avatar` returns the full profile.
 *
 * The failure branch matches the shape every other action in this
 * file uses: `error` (human-readable), `code` (machine-readable from
 * the API's `ApiError.code`).
 */
type UpdateAvatarResult =
  | { readonly success: true; readonly profile: OwnProfile }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

// -----------------------------------------------------------------------------
// Defensive token extraction
// -----------------------------------------------------------------------------

/**
 * Validate the token pair inside an `AuthResult` before it reaches
 * `setSessionCookies()`.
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

// -----------------------------------------------------------------------------
// signIn
// -----------------------------------------------------------------------------

/**
 * Sign the visitor in with email + password.
 *
 * `remember` controls whether the cookies are persistent or
 * session-scoped. See "REMEMBER ME" in the file header.
 */
export async function signIn(
  email: string,
  password: string,
  remember: boolean,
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

    await setSessionCookies(
      {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
      },
      { remember },
    );

    return { success: true, role: result.user.role };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// signUp
// -----------------------------------------------------------------------------

/**
 * Register a new account with the specified role.
 *
 * `remember` controls whether the cookies are persistent or
 * session-scoped. See "REMEMBER ME" in the file header.
 */
export async function signUp(
  name: string,
  email: string,
  password: string,
  role: RegisterInput['role'],
  remember: boolean,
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

    await setSessionCookies(
      {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
      },
      { remember },
    );

    return { success: true, role: result.user.role };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// googleLogin
// -----------------------------------------------------------------------------

/**
 * Sign the visitor in with a Google Identity Services ID token.
 *
 * `remember` controls whether the cookies are persistent or
 * session-scoped. See "REMEMBER ME" in the file header.
 */
export async function googleLogin(
  idToken: string,
  remember: boolean,
): Promise<AuthActionResult> {
  try {
    const result = await apiFetch<AuthResult>('/auth/google', {
      method: 'POST',
      body: { idToken } satisfies GoogleLoginInput,
    });

    const tokens = extractValidTokens(result);
    if (tokens === null) {
      // eslint-disable-next-line no-console
      console.error(
        '[auth] googleLogin: /auth/google returned a response without valid ' +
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

    await setSessionCookies(
      {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
      },
      { remember },
    );

    return { success: true, role: result.user.role };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// requestPasswordReset
// -----------------------------------------------------------------------------

/**
 * Request a password reset link for the given email.
 *
 * ENUMERATION-SAFE: the API returns 200 for both registered and
 * unregistered emails. This action only returns `{ success: false }`
 * on network failures, 500s, or rate-limit errors -- never on
 * "email not found".
 *
 * On success, does NOT revalidate any path. The response is a
 * transient modal message, not a data change.
 */
export async function requestPasswordReset(
  email: string,
): Promise<RequestPasswordResetResult> {
  try {
    await apiFetch<unknown>('/auth/forgot-password', {
      method: 'POST',
      body: { email } satisfies ForgotPasswordInput,
    });

    return { success: true };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// resetPassword
// -----------------------------------------------------------------------------

/**
 * Complete the password reset using the token from the email link.
 *
 * The token arrives in the URL's `?token=` query param on the
 * `/reset-password` page. The page extracts it and passes it here as
 * the first argument; the API's `POST /auth/reset-password` verifies
 * it (single-use, 30-minute expiry) and updates the password.
 *
 * On success:
 *   - The user's password hash is updated.
 *   - The reset token is cleared (single-use).
 *   - ALL existing sessions are invalidated server-side (the API
 *     clears the refresh-token hash).
 *
 * The caller should navigate the user to the sign-in view and
 * encourage them to authenticate with the new password. The API does
 * NOT auto-login after a reset -- forcing a re-auth is the standard
 * security posture after a credential change.
 *
 * Failure modes:
 *   - Malformed / unknown / expired token -> 400 with code
 *     `AUTH_RESET_TOKEN_INVALID` or `AUTH_RESET_TOKEN_EXPIRED`
 *   - Suspended or deleted user -> 400 with `AUTH_RESET_USER_INACTIVE`
 *   - Validation error (password too short, etc.) -> 422
 *   - Network failure -> NETWORK_ERROR
 *
 * The caller renders `result.error` inline. The page offers a link
 * back to the sign-in view where the user can request a fresh reset
 * if their token expired.
 */
export async function resetPassword(
  token: string,
  newPassword: string,
): Promise<ResetPasswordResult> {
  try {
    await apiFetch<unknown>('/auth/reset-password', {
      method: 'POST',
      body: {
        token,
        password: newPassword,
      } satisfies ResetPasswordInput,
    });

    return { success: true };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// updateAvatar
// -----------------------------------------------------------------------------

/**
 * Set or clear the authenticated caller's avatar.
 *
 * `avatarUrl` is a Cloudinary public_id (returned by the signed-upload
 * flow in `lib/cloudinary.ts`), an absolute URL (a Google OAuth
 * `picture` claim), or `null` to clear the avatar entirely. The
 * Web-side `UserAvatar` component handles both string shapes at
 * render time -- see `lib/cloudinary-url.ts` "ABSOLUTE-URL
 * PASSTHROUGH".
 *
 * On success:
 *   - The User's `avatarUrl` is updated in MongoDB.
 *   - The API returns the refreshed `OwnProfile`, which this action
 *     passes through unchanged.
 *   - `revalidatePath('/', 'layout')` invalidates every cached RSC
 *     payload, so the header's `UserAvatar` re-renders on the next
 *     fetch. The CALLER is responsible for `router.refresh()` to
 *     trigger that fetch -- this action only marks the cache stale.
 *     See "UPDATE AVATAR -- WHY IT LIVES HERE" in the file header.
 *
 * Does NOT touch cookies. An avatar change is not a credential
 * change; the session stays valid across all devices.
 *
 * Failure modes the caller may branch on:
 *   - 401 AUTH_REQUIRED           -- no valid session
 *   - 404 AUTH_USER_NOT_FOUND     -- user deleted mid-session
 *   - 422 VALIDATION_ERROR        -- avatarUrl missing or > 500 chars
 *   - NETWORK_ERROR / TIMEOUT     -- upstream unreachable
 *
 * The caller renders `result.error` inline.
 */
export async function updateAvatar(
  avatarUrl: string | null,
): Promise<UpdateAvatarResult> {
  try {
    const profile = await authedApiFetch<OwnProfile>('/auth/me/avatar', {
      method: 'PATCH',
      body: { avatarUrl },
    });

    revalidatePath('/', 'layout');

    return { success: true, profile };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// updateName
// -----------------------------------------------------------------------------

/**
 * Change the signed-in user's display name (`PATCH /auth/me`). The API
 * trims it and enforces 1-120 characters. Revalidates the layout so the
 * header shows the new name.
 */
export async function updateName(name: string): Promise<UpdateAvatarResult> {
  try {
    const profile = await authedApiFetch<OwnProfile>('/auth/me', {
      method: 'PATCH',
      body: { name },
    });

    revalidatePath('/', 'layout');

    return { success: true, profile };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// updatePhone
// -----------------------------------------------------------------------------

/**
 * Set or remove (empty string) the signed-in user's phone number
 * (`PATCH /auth/me`). The API normalizes it to international format
 * and rejects a number without a country code.
 */
export async function updatePhone(phone: string): Promise<UpdateAvatarResult> {
  try {
    const profile = await authedApiFetch<OwnProfile>('/auth/me', {
      method: 'PATCH',
      body: { phone },
    });

    revalidatePath('/', 'layout');

    return { success: true, profile };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// signOut
// -----------------------------------------------------------------------------

/**
 * Sign the visitor out. Always returns `{ success: true }`.
 *
 * **Caller responsibility:** after this action resolves, the calling
 * component should `router.refresh()` so Server Components re-render
 * with the cleared session.
 */
export async function signOut(): Promise<{ readonly success: true }> {
  // -- Step 1: revoke server-side (best effort) --
  try {
    await authedApiFetch('/auth/logout', { method: 'POST' });
  } catch (err) {
    // Swallow. See "SIGN-OUT" in the file header.
    // eslint-disable-next-line no-console
    console.warn(
      '[auth] signOut: /auth/logout failed - proceeding with local ' +
        'cookie clear anyway:',
      err instanceof Error ? err.message : err,
    );
  }

  // -- Step 2: clear our cookies (unconditional) --
  await clearSessionCookies();

  return { success: true };
}