/**
 * @businessplus/api — operational error class
 *
 * Every route, service, and middleware in the API throws `ApiError`
 * (via the static factories) for expected failure paths. Unexpected
 * failures — raw `TypeError`s, thrown strings, unhandled promises —
 * are wrapped via `ApiError.fromUnknown()` at the `errorHandler` boundary.
 *
 * Contract with `errorHandler.ts`:
 *   - `errorHandler` catches anything and calls `.toResponse()` on ApiErrors,
 *     or wraps non-ApiErrors via `fromUnknown()`.
 *   - `code` is server-side metadata for logging / analytics — it is NOT
 *     serialized into the HTTP response. The wire shape is exactly
 *     `ApiErrorResponse` from `@businessplus/shared-types`.
 *   - `isOperational` distinguishes deliberate 4xx/5xx errors from
 *     unexpected crashes. `errorHandler` uses it to decide whether the
 *     exact `message` can be shown to the client (safe) or must be
 *     replaced with a generic one (unsafe).
 *   - `metadata` is for logs only — never serialized to the response.
 *
 * Design:
 *  - Single class, static factories. No subclasses — one `instanceof`
 *    check in `errorHandler` is simpler than a hierarchy.
 *  - Frozen at construction. An error thrown from a hot path must not
 *    be mutable by any middleware downstream.
 */

import type { ApiErrorResponse } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Options
// ─────────────────────────────────────────────────────────────────────────────

export interface ApiErrorOptions extends ErrorOptions {
  /**
   * HTTP status code. Defaults to `500` when not provided.
   * Every static factory sets this explicitly; direct `new ApiError()`
   * callers should supply it too.
   */
  readonly statusCode?: number;

  /**
   * Machine-readable error code for logs and analytics.
   * Defaults to `HTTP_${statusCode}` when not provided.
   * Examples: `AUTH_INVALID_CREDENTIALS`, `LEAD_EXPIRED`, `QUOTA_EXCEEDED`.
   */
  readonly code?: string;

  /**
   * Per-field or per-rule error strings surfaced to the client.
   * Serialized into the `errors` array on the response envelope.
   */
  readonly errors?: readonly string[];

  /**
   * Server-side context for logging. Never serialized to the client.
   * Examples: `{ field: 'email', attemptedValue: 'x@y' }`.
   */
  readonly metadata?: Readonly<Record<string, unknown>>;

  /**
   * `true`  → deliberate, message is safe to show to the client.
   * `false` → unexpected, `errorHandler` masks the message in production.
   * Defaults to `true`.
   */
  readonly isOperational?: boolean;
}

// ─────────────────────────────────────────────────────────────────────────────
// ApiError
// ─────────────────────────────────────────────────────────────────────────────

export class ApiError extends Error {
  /** HTTP status code to emit. */
  public readonly statusCode: number;

  /** Machine-readable code for logs. Not sent to the client. */
  public readonly code: string;

  /** Per-field error strings for validation-style responses. */
  public readonly errors: readonly string[];

  /** Server-side context. Never serialized. */
  public readonly metadata: Readonly<Record<string, unknown>>;

  /** Whether the message is safe to show to the client. */
  public readonly isOperational: boolean;

  constructor(message: string, options: ApiErrorOptions = {}) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);

    this.name = 'ApiError';
    this.statusCode = options.statusCode ?? 500;
    this.code = options.code ?? `HTTP_${this.statusCode}`;
    this.errors = Object.freeze([...(options.errors ?? [])]);
    this.metadata = Object.freeze({ ...(options.metadata ?? {}) });
    this.isOperational = options.isOperational ?? true;

    // Required for correct `instanceof` under ES2022 output when the
    // class is compiled by a bundler that down-levels. Cheap and always
    // safe to include.
    Object.setPrototypeOf(this, new.target.prototype);
  }

  // ───────────────────────────────────────────────────────────────────────
  // Serialization — matches `ApiErrorResponse` exactly
  // ───────────────────────────────────────────────────────────────────────

  toResponse(): ApiErrorResponse {
    return {
      success: false,
      data: null,
      message: this.message,
      ...(this.errors.length > 0 ? { errors: this.errors } : {}),
    };
  }

  // ───────────────────────────────────────────────────────────────────────
  // Factory: 4xx — client errors (all operational by default)
  // ───────────────────────────────────────────────────────────────────────

  static badRequest(message: string, options: ApiErrorOptions = {}): ApiError {
    return new ApiError(message, { ...options, statusCode: 400 });
  }

  static unauthorized(
    message = 'Authentication required',
    options: ApiErrorOptions = {},
  ): ApiError {
    return new ApiError(message, { ...options, statusCode: 401 });
  }

  static forbidden(
    message = 'You do not have permission to perform this action',
    options: ApiErrorOptions = {},
  ): ApiError {
    return new ApiError(message, { ...options, statusCode: 403 });
  }

  static notFound(message = 'Resource not found', options: ApiErrorOptions = {}): ApiError {
    return new ApiError(message, { ...options, statusCode: 404 });
  }

  static methodNotAllowed(
    message = 'Method not allowed',
    options: ApiErrorOptions = {},
  ): ApiError {
    return new ApiError(message, { ...options, statusCode: 405 });
  }

  static conflict(message: string, options: ApiErrorOptions = {}): ApiError {
    return new ApiError(message, { ...options, statusCode: 409 });
  }

  /** 410 Gone — used for expired leads (Phase 7). */
  static gone(message: string, options: ApiErrorOptions = {}): ApiError {
    return new ApiError(message, { ...options, statusCode: 410 });
  }

  /** 422 — validation failures. `errors` should always be populated. */
  static unprocessableEntity(
    message = 'Validation failed',
    errors: readonly string[],
    options: ApiErrorOptions = {},
  ): ApiError {
    return new ApiError(message, { ...options, statusCode: 422, errors });
  }

  static tooManyRequests(
    message = 'Too many requests',
    options: ApiErrorOptions = {},
  ): ApiError {
    return new ApiError(message, { ...options, statusCode: 429 });
  }

  // ───────────────────────────────────────────────────────────────────────
  // Factory: 5xx — server errors
  // ───────────────────────────────────────────────────────────────────────

  /**
   * 500 Internal Server Error. Defaults to `isOperational: false`
   * because a thrown 500 indicates we hit an unhandled code path —
   * `errorHandler` will mask the message in production.
   */
  static internal(
    message = 'Internal server error',
    options: ApiErrorOptions = {},
  ): ApiError {
    return new ApiError(message, { ...options, statusCode: 500, isOperational: false });
  }

  /**
   * 502 Bad Gateway. Used when an upstream service (PayPal, Cloudinary,
   * OCR.space) returns an unusable response. Non-operational: the message
   * is masked in production, full cause logged.
   */
  static badGateway(
    message = 'Upstream service unavailable',
    options: ApiErrorOptions = {},
  ): ApiError {
    return new ApiError(message, { ...options, statusCode: 502, isOperational: false });
  }

  /**
   * 503 Service Unavailable. Used for controlled outages: Mongo
   * unreachable, Redis offline, feature under maintenance. Operational
   * because the message is meant for the client.
   */
  static serviceUnavailable(
    message = 'Service temporarily unavailable',
    options: ApiErrorOptions = {},
  ): ApiError {
    return new ApiError(message, { ...options, statusCode: 503 });
  }

  // ───────────────────────────────────────────────────────────────────────
  // Wrapper — canonical way to normalize `unknown` throws
  // ───────────────────────────────────────────────────────────────────────

  /**
   * Normalize anything thrown into an `ApiError`.
   *
   * Required because `useUnknownInCatchVariables: true` makes every
   * `catch (err)` block give us `unknown`. This is the ONE place that
   * converts `unknown` into a typed, serializable error.
   *
   * Behavior:
   *   - Already an ApiError → returned unchanged (no double-wrap).
   *   - An `Error`            → wrapped, `isOperational: false`, original
   *                             preserved as `cause`, original message
   *                             stored in `metadata.originalMessage`.
   *   - Anything else         → wrapped, generic message, non-operational.
   */
  static fromUnknown(
    err: unknown,
    fallbackMessage = 'An unexpected error occurred',
  ): ApiError {
    if (err instanceof ApiError) {
      return err;
    }

    if (err instanceof Error) {
      return new ApiError(fallbackMessage, {
        statusCode: 500,
        isOperational: false,
        cause: err,
        metadata: { originalMessage: err.message, originalName: err.name },
      });
    }

    return new ApiError(fallbackMessage, {
      statusCode: 500,
      isOperational: false,
      metadata: { originalType: typeof err },
    });
  }
}