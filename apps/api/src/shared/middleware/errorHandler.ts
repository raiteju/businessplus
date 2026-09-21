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
 *      body-parser detection, generic unknown wrap).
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
 */

import type { ErrorRequestHandler } from 'express';

import { ApiError } from '../core/ApiError';
import { isProduction } from '../../config/env';

import type { ApiErrorResponse } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Body-parser error detection
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Shape of errors thrown by express.json() / express.urlencoded().
 * They carry a `type` discriminator, an HTTP status, and a message.
 * The base `Error` shape is preserved so downstream wrappers can still
 * read `.stack` and `.message`.
 */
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
// Classification
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Convert any thrown value into an ApiError. This is the ONLY place
 * in the API where `unknown` throws are classified.
 */
function normalizeToApiError(err: unknown): ApiError {
  if (err instanceof ApiError) {
    return err;
  }
  if (isBodyParserError(err)) {
    return bodyParserToApiError(err);
  }
  return ApiError.fromUnknown(err);
}

// ─────────────────────────────────────────────────────────────────────────────
// Logging
// ─────────────────────────────────────────────────────────────────────────────

function logError(req: { log: { warn: Function; error: Function } }, apiError: ApiError): void {
  // Prefer the original throw (`.cause`) for stack traces — it holds the
  // real call site. Fall back to the ApiError itself when there is no cause.
  const originalError: Error = apiError.cause instanceof Error ? apiError.cause : apiError;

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

  const apiError = normalizeToApiError(err);

  logError(req, apiError);

  const body = buildClientResponse(apiError);
  res.status(apiError.statusCode).json(body);
};