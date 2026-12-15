/**
 * @businessplus/api — auth routes
 *
 * Express router that binds every auth handler to its URL, plus the
 * middleware chain that runs before each handler.
 *
 * Mounting in the app (see routes/index.ts and app.ts):
 *   app.use('/api/v1/auth', authRouter);
 *
 * Final URL layout (with the /api/v1 prefix and this router's paths):
 *
 *   POST   /api/v1/auth/register           (public)
 *   POST   /api/v1/auth/login              (public)
 *   POST   /api/v1/auth/google             (public)
 *   POST   /api/v1/auth/refresh            (public — token in cookie or body)
 *   POST   /api/v1/auth/logout             (authenticated)
 *   GET    /api/v1/auth/me                 (authenticated)
 *   PATCH  /api/v1/auth/me/avatar          (authenticated — self-scoped)
 *   POST   /api/v1/auth/forgot-password    (public)
 *   POST   /api/v1/auth/reset-password     (public — token in body)
 *   POST   /api/v1/auth/change-password    (authenticated)
 *
 * Middleware order per route:
 *   authenticate (if needed)  →  validateBody(schema)  →  handler
 *
 * ROUTE ORDERING — WHY /me/avatar IS DECLARED AFTER /me
 *
 *   `/me` and `/me/avatar` are both static segments — the express
 *   matcher will not confuse them. `GET /me` matches only `/me`
 *   exactly; `PATCH /me/avatar` matches only `/me/avatar` exactly.
 *   No ordering constraint.
 *
 *   That said, keeping `/me/avatar` adjacent to `/me` in the file
 *   makes the self-scoped cluster obvious at a glance. Same posture
 *   the codebase takes for `/provider/profile` (adjacent to the
 *   provider's other self-scoped endpoints).
 *
 * HTTP METHOD — PATCH, NOT POST
 *
 *   Every other authenticated endpoint in this router is POST
 *   (`/logout`, `/change-password`). This one is PATCH because it is
 *   a partial update to a single field of a resource that already
 *   exists (`/me`). Semantically PATCH.
 *
 *   The other endpoints are POST because they are actions with
 *   side effects on OTHER state (session termination, credential
 *   change). PATCH fits `/me/avatar` better than POST, and the two
 *   cannot be confused once the reader knows the intent.
 *
 * SCHEMA IMPORT SOURCE
 *
 *   Every request-body schema this router wires through
 *   `validateBody` comes from `./validators/auth.validators`.
 *   `updateAvatarSchema` follows the same rule — it lives in the
 *   validators module alongside `registerSchema`, `loginSchema`,
 *   etc., not in `auth.controller.ts`.
 *
 *   The controller imports only the inferred body TYPE
 *   (`UpdateAvatarBody`); the router imports the SCHEMA. Same split
 *   used for every other route here.
 */

import { Router } from 'express';

import {
  AUTH_RATE_LIMIT_MAX_ATTEMPTS,
  AUTH_RATE_LIMIT_WINDOW_SECONDS,
} from '@businessplus/shared-config';
import { authenticate } from '../../shared/middleware/authenticate';
import { rateLimit } from '../../shared/middleware/rateLimit';
import { validateBody } from '../../shared/middleware/validate';

import * as authController from './auth.controller';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  googleLoginSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  updateAvatarSchema,
  updateProfileSchema,
} from './validators/auth.validators';

// ─────────────────────────────────────────────────────────────────────────────
// Router
// ─────────────────────────────────────────────────────────────────────────────

export const authRouter = Router();

// Keyed by the normalized email in the validated body, NOT by IP: the web
// app calls these routes from the Next.js server, so every user shares
// one source IP. See shared/middleware/rateLimit.ts.
const loginLimiter = rateLimit({
  name: 'auth-login',
  windowSeconds: AUTH_RATE_LIMIT_WINDOW_SECONDS,
  max: AUTH_RATE_LIMIT_MAX_ATTEMPTS,
  keyBy: 'email',
  message: 'Too many sign-in attempts for this account. Please try again later.',
});

// Per visitor IP (web-forwarded, secret-verified). Caps account spam.
const registerLimiter = rateLimit({
  name: 'auth-register',
  windowSeconds: AUTH_RATE_LIMIT_WINDOW_SECONDS,
  max: AUTH_RATE_LIMIT_MAX_ATTEMPTS,
  keyBy: 'ip',
  message: 'Too many sign-ups from this network. Please try again later.',
});

const forgotPasswordLimiter = rateLimit({
  name: 'auth-forgot',
  windowSeconds: AUTH_RATE_LIMIT_WINDOW_SECONDS,
  max: AUTH_RATE_LIMIT_MAX_ATTEMPTS,
  keyBy: 'email',
  message: 'Too many reset requests for this email. Please try again later.',
});

// ── Public: registration and sign-in ────────────────────────────────────────

authRouter.post(
  '/register',
  validateBody(registerSchema),
  registerLimiter,
  authController.register,
);

authRouter.post(
  '/login',
  validateBody(loginSchema),
  loginLimiter,
  authController.login,
);

authRouter.post(
  '/google',
  validateBody(googleLoginSchema),
  authController.googleLogin,
);

// ── Public: session refresh ────────────────────────────────────────────────
//
// No `validateBody` here. The refresh token may come from the cookie
// (no body at all) or from the body (mobile clients). Requiring a body
// schema would reject the cookie-only path.

authRouter.post('/refresh', authController.refresh);

// ── Authenticated: session termination, profile, avatar ────────────────────

authRouter.post(
  '/logout',
  authenticate,
  authController.logout,
);

authRouter.get(
  '/me',
  authenticate,
  authController.me,
);

// Self-scoped name change. Only `name` is accepted (strict schema).

authRouter.patch(
  '/me',
  authenticate,
  validateBody(updateProfileSchema),
  authController.updateProfile,
);

// Self-scoped avatar write. PATCH because it is a partial update to a
// single field on the caller's own `/me` resource — not an action.
// See "HTTP METHOD — PATCH, NOT POST" in the file header.

authRouter.patch(
  '/me/avatar',
  authenticate,
  validateBody(updateAvatarSchema),
  authController.updateAvatar,
);

// ── Public: password recovery (enumeration-safe) ────────────────────────────

authRouter.post(
  '/forgot-password',
  validateBody(forgotPasswordSchema),
  forgotPasswordLimiter,
  authController.forgotPassword,
);

authRouter.post(
  '/reset-password',
  validateBody(resetPasswordSchema),
  authController.resetPassword,
);

// ── Authenticated: credential change ────────────────────────────────────────

authRouter.post(
  '/change-password',
  authenticate,
  validateBody(changePasswordSchema),
  authController.changePassword,
);