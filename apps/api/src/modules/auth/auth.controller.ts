/**
 * @businessplus/api — auth controller (HTTP layer)
 *
 * Thin translation layer between HTTP and the auth service. Handlers
 * do exactly three things:
 *   1. Cast `req.body` to the validated shape (middleware already
 *      validated it — see auth.validators.ts).
 *   2. Call the service.
 *   3. Serialize the response and, where applicable, set or clear
 *      the refresh-token cookie.
 *
 * What handlers do NOT do:
 *   - No business logic. Every rule (duplicate email, wrong password,
 *     reuse detection) lives in the service.
 *   - No DB calls. The service owns the repository.
 *   - No try/catch. `asyncHandler` forwards rejections to errorHandler,
 *     which serializes ApiErrors into the standard envelope.
 *
 * Refresh token delivery — dual channel:
 *   Web clients:     refresh token is set as an httpOnly cookie by the
 *                    server. The client never touches it directly; the
 *                    browser sends it automatically on requests
 *                    to /api/v1/auth/*.
 *
 *   Mobile clients:  React Native does not manage cookies reliably
 *                    across app restarts. The refresh token is ALSO
 *                    returned in the response body; the app stores it
 *                    in secure storage (Keychain / Keystore) and sends
 *                    it explicitly in the request body on refresh.
 *
 *   The controller accepts the refresh token from EITHER source, with
 *   the body taking precedence if both are present. This is the only
 *   cross-platform-compatible design that doesn't force us to
 *   maintain two separate refresh endpoints.
 *
 * Cookie scope:
 *   The cookie is scoped to `/api/v1/auth`. This means it is NOT sent
 *   on requests to `/api/v1/catalog`, `/api/v1/quotations`, etc. — the
 *   refresh token only travels to the endpoints that actually need it.
 *   Reduces the attack surface if a downstream route ever logs cookies
 *   by accident.
 *
 * Cookie reading prerequisite:
 *   `req.cookies` is undefined until `cookie-parser` middleware runs.
 *   If it isn't installed yet, refresh requests from cookies fall
 *   through to the body-read path, which works today. Installing
 *   cookie-parser (see app.ts registration order) enables the cookie
 *   path without changing this file.
 *
 * CITY CONTEXT (Phase 8.1)
 *
 *   The `register` handler passes `req.geo!.city` to the service. The
 *   service uses it only on the provider path — to seed the initial
 *   `ProviderProfile` stub with a `cityId` and a placeholder location
 *   (the city center). The customer path ignores the argument, but we
 *   pass it unconditionally so the service signature stays stable
 *   across roles.
 *
 *   `req.geo!` is safe because `geoContext` is mounted globally at
 *   `/api/v1` in `routes/index.ts` and always resolves a city (or
 *   throws before reaching any handler). Same pattern used in
 *   `quote-request.controller.ts`.
 *
 * SCHEMA LOCATION — ALL BODY SCHEMAS LIVE IN validators/auth.validators
 *
 *   `auth.validators.ts` is the single source of truth for every auth
 *   request body schema. This controller imports only the inferred
 *   body TYPES from that module; `auth.routes.ts` imports the schemas
 *   themselves and wires them through `validateBody`.
 *
 *   The avatar endpoint (`PATCH /auth/me/avatar`) follows the same
 *   discipline: `updateAvatarSchema` and its `UpdateAvatarBody` type
 *   live in `auth.validators.ts` alongside every other auth schema.
 *   The `updateAvatar` handler below reads `req.body as
 *   UpdateAvatarBody` — the shape the route-level validation already
 *   enforced.
 */

import { isProduction } from '../../config/env';
import { sendCreated, sendSuccess } from '../../shared/core/ApiResponse';
import { ApiError } from '../../shared/core/ApiError';
import { requireAuth } from '../../shared/middleware/authenticate';
import { asyncHandler } from '../../shared/core/asyncHandler';
import * as authService from './auth.service';

import type { Request, Response } from 'express';
import type {
  ChangePasswordBody,
  ForgotPasswordBody,
  GoogleLoginBody,
  LoginBody,
  RegisterBody,
  ResetPasswordBody,
  UpdateAvatarBody,
  UpdateProfileBody,
} from './validators/auth.validators';

// ─────────────────────────────────────────────────────────────────────────────
// Cookie configuration
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Cookie name. Prefix `bp_` namespaces it against other apps that might
 * share the domain in dev (e.g. if localhost has multiple projects).
 */
const REFRESH_COOKIE_NAME = 'bp_refresh';

/**
 * Cookie path. Limits where the browser sends the cookie — only our
 * auth endpoints ever see it. The value must match the mount prefix
 * chosen in auth.routes.ts + routes/index.ts + app.ts.
 */
const REFRESH_COOKIE_PATH = '/api/v1/auth';

/**
 * 30 days in milliseconds. Must match JWT_REFRESH_EXPIRES_IN in env,
 * otherwise the cookie outlives (or expires before) the token it
 * carries. Both are set to 30d in .env.example; if one changes, change
 * the other. (The cookie's maxAge is best-effort — the JWT's own `exp`
 * claim is the authoritative expiry check on the server side.)
 */
const REFRESH_COOKIE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function setRefreshCookie(res: Response, refreshToken: string): void {
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax',
    path: REFRESH_COOKIE_PATH,
    maxAge: REFRESH_COOKIE_MAX_AGE_MS,
  });
}

function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax',
    path: REFRESH_COOKIE_PATH,
  });
}

/**
 * Extract the refresh token from either the cookie or the body.
 * Body takes precedence: if a mobile client sends both (unlikely, but
 * possible if a stale cookie exists), the explicit value wins.
 *
 * `req.cookies` is `unknown` here because cookie-parser's Express type
 * augmentation isn't installed yet. We read defensively with a type
 * guard — see the file header for why the cookie path is optional.
 */
function extractRefreshToken(req: Request): string | null {
  const bodyToken = (req.body as { refreshToken?: unknown } | undefined)?.refreshToken;
  if (typeof bodyToken === 'string' && bodyToken.length > 0) {
    return bodyToken;
  }

  const cookies = (req as Request & { cookies?: Record<string, unknown> }).cookies;
  const cookieToken = cookies?.[REFRESH_COOKIE_NAME];
  if (typeof cookieToken === 'string' && cookieToken.length > 0) {
    return cookieToken;
  }

  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Handlers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * POST /api/v1/auth/register
 *
 * Body validated by `validateBody(registerSchema)` upstream. On success,
 * sets the refresh cookie and returns the created user + token pair.
 *
 * `req.geo!.city` is passed to the service so the provider-stub path
 * can seed the initial ProviderProfile with the correct city context.
 * The customer path ignores it. See the file header for the safety
 * argument on the `!`.
 */
export const register = asyncHandler(async (req, res) => {
  const body = req.body as RegisterBody;
  const result = await authService.register(body, req.geo!.city);

  setRefreshCookie(res, result.tokens.refreshToken);
  sendCreated(res, result, 'Account created');
});

/**
 * POST /api/v1/auth/login
 *
 * Body validated by `validateBody(loginSchema)`. Uniform 401 for every
 * credential failure (see auth.service.ts for the enumeration-prevention
 * rationale).
 */
export const login = asyncHandler(async (req, res) => {
  const body = req.body as LoginBody;
  const result = await authService.login(body);

  setRefreshCookie(res, result.tokens.refreshToken);
  sendSuccess(res, result, 'Signed in');
});

/**
 * POST /api/v1/auth/google
 *
 * Body validated by `validateBody(googleLoginSchema)`. The `idToken` is
 * a Google-issued JWT — the service verifies it via google-auth-library.
 */
export const googleLogin = asyncHandler(async (req, res) => {
  const body = req.body as GoogleLoginBody;
  const result = await authService.loginWithGoogle(body);

  setRefreshCookie(res, result.tokens.refreshToken);
  sendSuccess(res, result, 'Signed in with Google');
});

/**
 * POST /api/v1/auth/refresh
 *
 * Reads the refresh token from cookie or body (see extractRefreshToken).
 * Rotates the session — the response contains a NEW refresh token, and
 * the old one is invalidated server-side. The client MUST persist the
 * new token; reusing the old one triggers reuse detection.
 */
export const refresh = asyncHandler(async (req, res) => {
  const token = extractRefreshToken(req);
  if (!token) {
    throw ApiError.unauthorized('Refresh token missing', {
      code: 'AUTH_REFRESH_MISSING',
    });
  }

  const result = await authService.refresh(token);

  setRefreshCookie(res, result.tokens.refreshToken);
  sendSuccess(res, result, 'Session refreshed');
});

/**
 * POST /api/v1/auth/logout
 *
 * Requires authentication. Clears the refresh-token hash server-side
 * (revoking the ability to extend the session) AND clears the cookie.
 * The access token remains valid until its natural expiry — JWTs are
 * not revoked by design (see auth.service.ts for the reasoning).
 */
export const logout = asyncHandler(async (req, res) => {
  const user = requireAuth(req);
  await authService.logout(user.userId);

  clearRefreshCookie(res);
  sendSuccess(res, {}, 'Signed out');
});

/**
 * GET /api/v1/auth/me
 *
 * Returns the authenticated user's own profile. Requires authentication.
 */
export const me = asyncHandler(async (req, res) => {
  const user = requireAuth(req);
  const profile = await authService.getOwnProfile(user.userId);

  sendSuccess(res, profile, 'Profile loaded');
});

/**
 * PATCH /api/v1/auth/me/avatar
 *
 * Body validated by `validateBody(updateAvatarSchema)` upstream (see
 * `auth.routes.ts`). Sets or clears the caller's `avatarUrl`. Both
 * roles (customer, provider) can call it — the field is user-scoped,
 * not role-scoped. See `auth.service.ts` "AVATAR UPDATE (updateAvatar)"
 * for the design rationale.
 *
 * Returns the refreshed `OwnProfile` so the client can render the new
 * avatar URL without a follow-up GET.
 *
 * Does NOT touch the refresh cookie. An avatar change is not a
 * credential change and does not invalidate the session.
 */
/**
 * `PATCH /auth/me` -- change the caller's display name and/or phone.
 *
 * Returns the refreshed `OwnProfile`. Not a credential change, so the
 * session and refresh cookie are left alone.
 */
export const updateProfile = asyncHandler(async (req, res) => {
  const user = requireAuth(req);
  const body = req.body as UpdateProfileBody;

  const profile = await authService.updateProfile(user.userId, body);

  sendSuccess(res, profile, 'Profile updated');
});

export const updateAvatar = asyncHandler(async (req, res) => {
  const user = requireAuth(req);
  const body = req.body as UpdateAvatarBody;

  const profile = await authService.updateAvatar(user.userId, body.avatarUrl);

  sendSuccess(res, profile, 'Avatar updated');
});

/**
 * POST /api/v1/auth/forgot-password
 *
 * Always returns 200, even for unregistered emails — enumeration
 * prevention. See auth.service.ts for the full rationale.
 */
export const forgotPassword = asyncHandler(async (req, res) => {
  const body = req.body as ForgotPasswordBody;
  await authService.forgotPassword(body);

  sendSuccess(
    res,
    {},
    'If that email is registered, a reset link has been sent.',
  );
});

/**
 * POST /api/v1/auth/reset-password
 *
 * The `token` field comes from the reset link. On success, the user's
 * password is updated, the reset token is invalidated (single-use),
 * and all existing sessions are revoked (refresh hashes cleared).
 */
export const resetPassword = asyncHandler(async (req, res) => {
  const body = req.body as ResetPasswordBody;
  await authService.resetPassword(body.token, body.password);

  clearRefreshCookie(res);
  sendSuccess(res, {}, 'Password reset. Please sign in again.');
});

/**
 * POST /api/v1/auth/change-password
 *
 * Requires authentication. Verifies the current password before
 * accepting the new one. On success, revokes all sessions — the user
 * must re-login everywhere, which is the correct behavior after a
 * credential change.
 */
export const changePassword = asyncHandler(async (req, res) => {
  const user = requireAuth(req);
  const body = req.body as ChangePasswordBody;

  await authService.changePassword(user.userId, body.currentPassword, body.newPassword);

  clearRefreshCookie(res);
  sendSuccess(res, {}, 'Password changed. Please sign in again.');
});