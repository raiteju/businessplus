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
 *   POST   /api/v1/auth/forgot-password    (public)
 *   POST   /api/v1/auth/reset-password     (public — token in body)
 *   POST   /api/v1/auth/change-password    (authenticated)
 *
 * Middleware order per route:
 *   validateBody(schema)  →  authenticate (if needed)  →  handler
 */

import { Router } from 'express';

import { authenticate } from '../../shared/middleware/authenticate';
import { validateBody } from '../../shared/middleware/validate';

import * as authController from './auth.controller';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  googleLoginSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
} from './validators/auth.validators';

// ─────────────────────────────────────────────────────────────────────────────
// Router
// ─────────────────────────────────────────────────────────────────────────────

export const authRouter = Router();

// ── Public: registration and sign-in ────────────────────────────────────────

authRouter.post(
  '/register',
  validateBody(registerSchema),
  authController.register,
);

authRouter.post(
  '/login',
  validateBody(loginSchema),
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

// ── Authenticated: session termination and profile ──────────────────────────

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

// ── Public: password recovery (enumeration-safe) ────────────────────────────

authRouter.post(
  '/forgot-password',
  validateBody(forgotPasswordSchema),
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