/**
 * @businessplus/api — JWT authentication middleware
 *
 * Three exports, one responsibility split:
 *
 *   - `authenticate`         — REQUIRED auth. Rejects with 401 if no
 *                              valid access token is present. Used on
 *                              every route that must have a user.
 *
 *   - `optionalAuthenticate` — BEST-EFFORT auth. Attaches req.user if a
 *                              valid token is present, otherwise passes
 *                              through as anonymous. Used on endpoints
 *                              that behave differently for logged-in vs
 *                              anonymous users (e.g. "recommended for
 *                              you" vs "popular overall").
 *
 *   - `requireAuth(req)`     — Runtime assertion helper. Handlers behind
 *                              `authenticate` call this to get a
 *                              non-optional AuthContext. Centralizes the
 *                              undefined check and its error message so
 *                              no handler writes its own 401.
 *
 * Token source:
 *   Only the `Authorization: Bearer <token>` header is read. We do NOT
 *   read the access token from a cookie. The refresh token lives in an
 *   httpOnly cookie, but that's a different token with a different
 *   secret and a different purpose — reading it here would blur the
 *   access/refresh boundary that token.util.ts enforces.
 *
 * What this middleware does NOT do:
 *   - Does not hit the database. JWT verification is cryptographic;
 *     req.user is built from the token's claims. If a route needs the
 *     full User document, the handler queries the repository. This is
 *     the point of using JWTs — auth without a DB round-trip.
 *   - Does not check user.status (active/suspended/deleted). A suspended
 *     user with a valid token is still "authenticated" at this layer;
 *     the suspension is enforced by a separate middleware (Phase 2.5)
 *     or by the route handler. Keeping status checks out of authenticate
 *     means suspension can be applied without invalidating every token.
 *   - Does not rotate tokens. Refresh is a separate endpoint that reads
 *     the refresh token cookie and issues a new access token.
 */

import { verifyAccessToken } from '../../modules/auth/utils/token.util';
import { ApiError } from '../core/ApiError';

import type { RequestHandler } from 'express';
import type { AuthContext } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Header parsing
// ─────────────────────────────────────────────────────────────────────────────

const BEARER_PREFIX = 'Bearer ';

/**
 * Extract the raw JWT from the Authorization header, or return null.
 *
 * Grammar (RFC 6750):
 *   Authorization: Bearer <token>
 *
 * The scheme name (`Bearer`) is case-insensitive per RFC 7235. We accept
 * any casing. The token itself is case-sensitive; we don't touch it.
 *
 * Any malformed header returns null — the caller decides whether that's
 * a 401 (`authenticate`) or a silent anonymous pass (`optionalAuthenticate`).
 */
function extractBearerToken(header: string | undefined): string | null {
  if (!header || header.length === 0) {
    return null;
  }
  // Case-insensitive scheme check without allocating a lowercase copy of
  // the whole header (which could be long if the token is malformed).
  if (header.length <= BEARER_PREFIX.length) {
    return null;
  }
  const scheme = header.slice(0, BEARER_PREFIX.length);
  if (scheme.toLowerCase() !== BEARER_PREFIX.toLowerCase()) {
    return null;
  }
  const token = header.slice(BEARER_PREFIX.length).trim();
  return token.length > 0 ? token : null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Middleware: required authentication
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Reject the request with 401 unless a valid access token is present.
 * On success, attaches req.user.
 *
 * Idempotency: if req.user is already populated (e.g. optionalAuthenticate
 * ran earlier in the chain), skip verification. Avoids duplicate JWT
 * decodes on routes where multiple middlewares mount auth.
 */
export const authenticate: RequestHandler = (req, _res, next): void => {
  if (req.user) {
    next();
    return;
  }

  const token = extractBearerToken(req.headers.authorization);
  if (!token) {
    next(
      ApiError.unauthorized('Authentication required', {
        code: 'AUTH_MISSING_TOKEN',
        metadata: { path: req.originalUrl },
      }),
    );
    return;
  }

  const payload = verifyAccessToken(token);
  if (!payload) {
    // Failed verification: expired, tampered, wrong secret, wrong type,
    // malformed. All surface the same 401 — distinguishing them would
    // leak information to attackers (e.g. "your token is expired" tells
    // them the signature was valid).
    next(
      ApiError.unauthorized('Invalid or expired token', {
        code: 'AUTH_INVALID_TOKEN',
        metadata: { path: req.originalUrl },
      }),
    );
    return;
  }

  req.user = {
    userId: payload.sub,
    role: payload.role,
    email: payload.email,
  };
  next();
};

// ─────────────────────────────────────────────────────────────────────────────
// Middleware: optional authentication
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Attach req.user if a valid access token is present; otherwise pass
 * through as anonymous. Never rejects.
 *
 * Used on endpoints where the response shape adapts to identity but
 * does not require it — e.g. a service list that highlights "recommended
 * for you" sections when a user is logged in, and shows generic
 * "popular services" otherwise.
 *
 * Security note: a request with an INVALID token is treated as anonymous,
 * not rejected. This is intentional — optional endpoints shouldn't
 * suddenly start failing because a stale token is in the client's
 * storage. The client's next authenticated request will get a clean 401
 * and can refresh.
 */
export const optionalAuthenticate: RequestHandler = (req, _res, next): void => {
  if (req.user) {
    next();
    return;
  }

  const token = extractBearerToken(req.headers.authorization);
  if (!token) {
    next();
    return;
  }

  const payload = verifyAccessToken(token);
  if (payload) {
    req.user = {
      userId: payload.sub,
      role: payload.role,
      email: payload.email,
    };
  }
  next();
};

// ─────────────────────────────────────────────────────────────────────────────
// Handler helper: assert auth is present
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Narrow req.user from `AuthContext | undefined` to `AuthContext`.
 *
 * Every handler mounted behind `authenticate` should start with:
 *
 *   const user = requireAuth(req);
 *
 * ...instead of `req.user!` or `if (!req.user) throw ...`. The helper
 * guarantees:
 *   - A single error message and code across the entire API.
 *   - The check cannot be forgotten — TS forces the call to access user.
 *   - The exception is a proper ApiError, going through the standard
 *     error envelope, not an ad-hoc response.
 *
 * The unlikely-but-possible case this guards against: a route mounted
 * with `optionalAuthenticate` by mistake, then a handler assuming auth
 * is present. Without this helper, req.user is `undefined` and the
 * handler crashes with a TypeError at some arbitrary line — much harder
 * to debug than a clean 401.
 */
export function requireAuth(req: { user?: AuthContext }): AuthContext {
  if (!req.user) {
    throw ApiError.unauthorized('Authentication required', {
      code: 'AUTH_REQUIRED',
    });
  }
  return req.user;
}