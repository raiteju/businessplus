/**
 * @businessplus/api — 404 fallthrough middleware
 *
 * Fires when no route matched the incoming request. Registered in
 * app.ts AFTER all routers but BEFORE errorHandler. It does not send
 * a response itself — it constructs an ApiError and forwards it via
 * next(err), so the entire error pipeline (logging, masking,
 * envelope shape, X-Request-Id header) applies to 404s identically
 * to every other failure.
 *
 * Why not respond inline:
 *   The classic shortcut is `res.status(404).json({ error: 'not found' })`.
 *   That bypasses errorHandler, which means:
 *     - 404s never reach the error log (you lose visibility into 404
 *       patterns — a useful signal for spotting broken client links
 *       or enumeration attempts).
 *     - The response shape drifts from ApiErrorResponse the moment
 *       ApiErrorResponse changes.
 *     - The X-Request-Id header is not set (requestContext sets it,
 *       but only on responses that pass through the normal write path).
 *   Routing through next(ApiError.notFound(...)) keeps one pipeline.
 *
 * Arity:
 *   This is a 3-argument middleware. Express distinguishes regular
 *   middleware (2–3 args) from error middleware (exactly 4 args) by
 *   function.length. A 3-arg middleware placed after the last router
 *   runs on the normal path; a 4-arg middleware would only run when
 *   a previous layer called next(err). We want the former — every
 *   request that falls through to here is a "no route matched" case
 *   on the success path, not a propagated error.
 *
 * Registration order in app.ts (locked):
 *   requestContext  →  routes  →  notFound  →  errorHandler
 */

import type { RequestHandler } from 'express';

import { ApiError } from '../core/ApiError';

// ─────────────────────────────────────────────────────────────────────────────
// The middleware
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Express fallthrough middleware for unmatched routes.
 *
 * Constructs a 404 ApiError whose message includes the request method
 * and path, so logs and client responses are immediately actionable
 * without needing to cross-reference the access log.
 *
 * @example
 *   // GET /api/v1/does-not-exist
 *   // → 404 { success: false, data: null, message: 'Route not found: GET /api/v1/does-not-exist' }
 */
export const notFound: RequestHandler = (req, _res, next): void => {
  // `originalUrl` preserves the full path including the mount prefix
  // (e.g. `/api/v1/...`), whereas `req.url` is relative to the router
  // that matched. Since this middleware is registered at the app level,
  // `originalUrl` is the one the client actually hit.
  const path = req.originalUrl;
  const method = req.method;

  next(
    ApiError.notFound(`Route not found: ${method} ${path}`, {
      code: 'ROUTE_NOT_FOUND',
      metadata: { method, path },
    }),
  );
};