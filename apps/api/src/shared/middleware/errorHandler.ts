/**
 * @businessplus/api — centralized error middleware
 *
 * The single place in the entire API where an error becomes an HTTP
 * response. Every route, service, and other middleware forwards errors
 * here via `next(err)` (usually automatically, through `asyncHandler`).
 *
 * Responsibilities:
 *   1. Guard against double-response when headers are already sent.
 *   2. Classify raw throws into ApiError (ApiError passthrough,
 *      body-parser detection, DOMAIN-ERROR mapping, generic unknown
 *      wrap).
 *   3. Log at the appropriate level (warn for 4xx, error for 5xx).
 *   4. Apply production masking for non-operational errors.
 *   5. Serialize to the ApiErrorResponse wire shape.
 *
 * Middleware ordering requirement:
 *   This handler MUST be registered LAST in app.ts — after all routes,
 *   and after notFound.ts. Express only enters 4-arg middleware on the
 *   error path, and the last error middleware wins.
 *
 *   requestContext.ts (pino-http) MUST be registered FIRST — before any
 *   route or body parser. This file logs through `req.log`, which
 *   requestContext attaches. If requestContext is not first, body-parser
 *   errors (which fire before route handlers) would have no logger.
 *
 * Contract with shared-types:
 *   The response body is exactly ApiErrorResponse:
 *     { success: false, data: null, message: string, errors?: string[] }
 *   No extra fields. No `code` on the wire (that's server-side only).
 *
 * ---------------------------------------------------------------------
 * MIGRATION COMPLETE -- ALL TWELVE ADMIN SERVICES DONE
 * ---------------------------------------------------------------------
 *
 *   The `DOMAIN_ERROR_STATUS` map below is now EMPTY. All twelve
 *   admin services throw `ApiError` subclasses (or use `ApiError`
 *   factories directly), so the `err instanceof ApiError` passthrough
 *   branch at the top of `normalizeToApiError` handles every domain
 *   error the admin console can produce. The code -> status map that
 *   used to live here is no longer consulted for any admin surface.
 *
 *   COMPLETED SERVICES:
 *
 *     [x] admin-city.service.ts              -- commit 00e8dc3
 *     [x] admin-country.service.ts
 *     [x] admin-category.service.ts
 *     [x] admin-service.service.ts
 *     [x] admin-service-area.service.ts
 *     [x] admin-user.service.ts              -- already used ApiError factories
 *     [x] admin-provider.service.ts
 *     [x] admin-pricing.service.ts
 *     [x] admin-media.service.ts
 *     [x] admin-moderation.service.ts
 *     [x] admin-platform-config.service.ts
 *     [x] admin-homepage-config.service.ts
 *
 *   The first five services were migrated from custom `Admin*Error
 *   extends Error` classes to `Admin*Error extends ApiError` classes
 *   with local status maps. `admin-user.service.ts` was already
 *   migrated in an earlier iteration (it throws `ApiError.notFound`
 *   and `ApiError.badRequest` factories directly). Every subsequent
 *   slice followed the subclass pattern.
 *
 *   The codes that used to appear in the map, now retired entirely:
 *
 *     CITY (5) / COUNTRY (8) / CATEGORY (3) / SERVICE (3) /
 *     SERVICE_AREA (2) / USER (8) / PROVIDER (4) / PRICING (7) /
 *     MEDIA (3) / MODERATION (3) / PLATFORM_CONFIG (4) /
 *     HOMEPAGE_CONFIG (1)
 *
 *   These codes still appear on the wire, at the same statuses, with
 *   the same messages. What changed is the PATH: instead of the
 *   service throwing a bare-Error domain class, this middleware
 *   mapping the code through a table, and re-wrapping as an
 *   ApiError -- the service now throws an ApiError (subclass or
 *   factory instance) directly, and this middleware's FIRST branch
 *   (`err instanceof ApiError`) passes it through unchanged.
 *
 *   WHY THE MAP AND ITS TWO HELPERS ARE STILL HERE (defensive)
 *   -----------------------------------------------------------------
 *
 *     The `isDomainError` guard, the `domainErrorToApiError`
 *     function, and the (now-empty) `DOMAIN_ERROR_STATUS` map are
 *     retained as a DEFENSIVE SAFETY NET. If a future service ships
 *     a domain error class without migrating to `ApiError` (for
 *     example, a non-admin public service in an unrelated module,
 *     or a worker-only helper that emits a `code`-bearing Error),
 *     the fallback branch catches it, logs a loud warn naming the
 *     missing code, and returns a 500 with the error's message
 *     unmasked. That is exactly the failure mode the pre-migration
 *     bug taught us to make visible.
 *
 *     Retaining the branch costs nothing at runtime (the guard is
 *     a cheap typeof check, and the map is an empty object). Removing
 *     it would mean a future domain-error throw silently becomes an
 *     opaque 500 with a masked message -- the exact class of bug the
 *     domain-error branch was originally added to fix.
 *
 *     If a future service needs the mapping again, the pattern is:
 *
 *       1. Add the service's codes to `DOMAIN_ERROR_STATUS` here
 *          (with their intended HTTP statuses), OR
 *       2. Better: migrate the service to `ApiError` using the
 *          same subclass pattern every admin slice now follows,
 *          and skip the map entirely.
 *
 *     Option 2 is preferred. The map is a transitional mechanism,
 *     not the target shape.
 *
 * ---------------------------------------------------------------------
 * UNKNOWN-CODES FALLBACK -- 500 + A LOUD WARN
 * ---------------------------------------------------------------------
 *
 *   With the map empty, any domain error that reaches
 *   `domainErrorToApiError` immediately hits the fallback:
 *
 *     "Unmapped domain error code 'FOO_BAR' -- falling back to 500.
 *      Add it to DOMAIN_ERROR_STATUS in errorHandler.ts, or migrate
 *      the emitting service to extend ApiError."
 *
 *   That is the intended behavior. Silently 500'ing without a warn
 *   is what caused the original bug this branch was added to fix;
 *   the loud warn makes the next omission visible on the very first
 *   request that triggers it.
 */

import type { ErrorRequestHandler } from 'express';

import { ApiError } from '../core/ApiError';
import { isProduction } from '../../config/env';

import type { ApiErrorResponse } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Body-parser error detection
// ─────────────────────────────────────────────────────────────────────────────

interface BodyParserErrorLike extends Error {
  readonly type: string;
  readonly status?: number;
  readonly statusCode?: number;
}

function isBodyParserError(err: unknown): err is BodyParserErrorLike {
  if (err === null || typeof err !== 'object') {
    return false;
  }
  const candidate = err as { type?: unknown };
  return typeof candidate.type === 'string' && candidate.type.startsWith('entity.');
}

function bodyParserToApiError(err: BodyParserErrorLike): ApiError {
  const metadata = Object.freeze({
    parserType: err.type,
    ...(err.status !== undefined ? { parserStatus: err.status } : {}),
  });

  if (err.type === 'entity.parse.failed') {
    return ApiError.badRequest('Invalid JSON in request body', { metadata });
  }
  if (err.type === 'entity.too.large') {
    return new ApiError('Request body too large', {
      statusCode: 413,
      code: 'REQUEST_BODY_TOO_LARGE',
      metadata,
    });
  }
  if (err.type === 'entity.verify.failed') {
    return ApiError.badRequest('Request body failed verification', { metadata });
  }
  return ApiError.badRequest('Malformed request body', { metadata });
}

// ─────────────────────────────────────────────────────────────────────────────
// Domain-error detection + code -> status mapping
//
// This branch is now a DEFENSIVE SAFETY NET. Every admin service has
// migrated to ApiError, so the passthrough branch above handles every
// domain error the admin console produces. The map below is empty.
// See "WHY THE MAP AND ITS TWO HELPERS ARE STILL HERE" in the file
// header for why the branch is retained.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The mapping from a service-layer error code to the HTTP status the
 * client receives.
 *
 * THIS MAP IS NOW EMPTY. Every admin service has migrated to
 * `ApiError` (subclass or factory). The map remains in place as a
 * hook for any FUTURE domain-error-emitting service that has not
 * migrated, per the "WHY THE MAP AND ITS TWO HELPERS ARE STILL
 * HERE" note in the file header.
 *
 * If a future service ships a domain error and needs a specific
 * status, add its code here. The preferred path, though, is to
 * migrate the service to `ApiError` and skip the map entirely.
 */
const DOMAIN_ERROR_STATUS: Readonly<Record<string, number>> = {
  // (empty -- all services have migrated to ApiError)
};

/**
 * Narrow type guard: does this error look like a domain error?
 *
 * The check is deliberately structural rather than `instanceof`. A
 * hypothetical un-migrated service's error class would not share a
 * base class with any other -- it would extend `Error` directly. A
 * class instance with a string `code` property that is NOT an
 * ApiError is the contract.
 *
 * NOTE: migrated services' error classes extend `ApiError`, which
 * ALSO has a string `code` property. Those instances are caught by
 * the earlier `err instanceof ApiError` branch and never reach this
 * guard. If a migrated service somehow reaches here, the map is
 * empty, so `domainErrorToApiError` would fall back to 500 with the
 * loud warn -- the correct defensive outcome.
 */
function isDomainError(
  err: unknown,
): err is { readonly code: string; readonly message: string } & Error {
  if (err === null || typeof err !== 'object') {
    return false;
  }
  const candidate = err as { code?: unknown; message?: unknown };
  return (
    typeof candidate.code === 'string' &&
    candidate.code.length > 0 &&
    typeof candidate.message === 'string'
  );
}

/**
 * Convert a domain error into an `ApiError`. The original error is
 * preserved as `cause` so `logError` below surfaces its stack rather
 * than this wrapper's.
 *
 * With `DOMAIN_ERROR_STATUS` now empty, every call to this function
 * takes the fallback path: a 500 with a loud warn naming the
 * unmapped code. See "UNKNOWN-CODES FALLBACK" in the file header for
 * why that is the correct behavior.
 */
function domainErrorToApiError(
  err: { readonly code: string; readonly message: string } & Error,
  req: { log: { warn: Function } },
): ApiError {
  const mappedStatus = DOMAIN_ERROR_STATUS[err.code];

  if (mappedStatus === undefined) {
    req.log.warn(
      { code: err.code, name: err.name },
      `Unmapped domain error code '${err.code}' -- falling back to 500. ` +
        `Add it to DOMAIN_ERROR_STATUS in errorHandler.ts, or migrate ` +
        `the emitting service to extend ApiError.`,
    );
    return new ApiError(err.message, {
      statusCode: 500,
      code: err.code,
      cause: err,
      // A domain error is always raised deliberately -- it is
      // operational by definition. The 500 here is a CODE MAPPING
      // failure, not a bug in the request path. Production masking
      // would strip the message, which is exactly what the fallback
      // warning above exists to avoid -- so we mark it operational
      // and let the message through.
      isOperational: true,
    });
  }

  return new ApiError(err.message, {
    statusCode: mappedStatus,
    code: err.code,
    cause: err,
    // Domain errors are business-rule violations. They are always
    // operational and their messages are safe to ship to clients.
    isOperational: true,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Classification
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Convert any thrown value into an ApiError. This is the ONLY place
 * in the API where `unknown` throws are classified.
 *
 * Order matters:
 *   1. `ApiError` passthrough -- already transport-shaped. EVERY
 *      migrated service (all twelve admin services) hits this
 *      branch. Every public service in the codebase today also uses
 *      `ApiError` factories directly, so they hit this branch too.
 *   2. Body-parser detection -- needs its own status/message shaping.
 *   3. Domain-error mapping -- defensive fallback. Any domain error
 *      that reaches this branch with the map empty falls through to
 *      500 + a loud warn. See "UNKNOWN-CODES FALLBACK" in the file
 *      header.
 *   4. Generic unknown -- everything else, wrapped as a 500.
 */
function normalizeToApiError(
  err: unknown,
  req: { log: { warn: Function } },
): ApiError {
  if (err instanceof ApiError) {
    return err;
  }
  if (isBodyParserError(err)) {
    return bodyParserToApiError(err);
  }
  if (isDomainError(err)) {
    return domainErrorToApiError(err, req);
  }
  return ApiError.fromUnknown(err);
}

// ─────────────────────────────────────────────────────────────────────────────
// Logging
// ─────────────────────────────────────────────────────────────────────────────

function logError(
  req: { log: { warn: Function; error: Function } },
  apiError: ApiError,
): void {
  // Prefer the original throw (`.cause`) for stack traces — it holds the
  // real call site. Fall back to the ApiError itself when there is no cause.
  const originalError: Error =
    apiError.cause instanceof Error ? apiError.cause : apiError;

  const logData: Record<string, unknown> = {
    err: originalError,
    statusCode: apiError.statusCode,
    code: apiError.code,
    isOperational: apiError.isOperational,
  };

  if (Object.keys(apiError.metadata).length > 0) {
    logData.metadata = apiError.metadata;
  }

  // 4xx → warn (expected client failures, don't pollute error dashboards)
  // 5xx → error (unexpected or upstream failures, needs attention)
  if (apiError.statusCode >= 500) {
    req.log.error(logData, apiError.message);
  } else {
    req.log.warn(logData, apiError.message);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Response serialization with production masking
// ─────────────────────────────────────────────────────────────────────────────

function buildClientResponse(apiError: ApiError): ApiErrorResponse {
  // Non-operational errors carry internal detail (stack context, upstream
  // messages, DB errors). In production, replace the message with a generic
  // one and drop the errors[] array entirely. The full detail is available
  // in the server logs via the log line above.
  //
  // Domain-error conversions (see domainErrorToApiError) and the
  // migrated services' error classes explicitly set `isOperational:
  // true`, so their messages reach the client unmasked — which is
  // exactly the point of the mapping branch and the migration.
  if (isProduction && !apiError.isOperational) {
    return {
      success: false,
      data: null,
      message: 'Internal server error',
    };
  }
  return apiError.toResponse();
}

// ─────────────────────────────────────────────────────────────────────────────
// The middleware
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Express error middleware. Four parameters are required — Express
 * detects error handlers by arity. TypeScript enforces the arity via
 * ErrorRequestHandler.
 *
 * `err` is typed `unknown` (not `any`) so classification is forced
 * through the narrow helpers above. This is assignable to Express's
 * `any` because `unknown` is a supertype of `any` in parameter position.
 */
export const errorHandler: ErrorRequestHandler = (
  err: unknown,
  req,
  res,
  next,
): void => {
  // Headers already sent → response is partially written. We cannot send
  // a fresh JSON body without triggering ERR_HTTP_HEADERS_SENT. Delegate
  // to Express's default handler, which will close the connection.
  if (res.headersSent) {
    next(err);
    return;
  }

  const apiError = normalizeToApiError(err, req);

  logError(req, apiError);

  const body = buildClientResponse(apiError);
  res.status(apiError.statusCode).json(body);
};