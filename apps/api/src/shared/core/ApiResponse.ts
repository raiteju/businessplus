/**
 * @businessplus/api — success envelope helpers
 *
 * Companion to ApiError.ts. Every controller returns through one of
 * these helpers, so no route invents its own envelope shape. Together
 * with ApiError.toResponse(), this closes the wire contract declared
 * in @businessplus/shared-types/api.ts:
 *
 *   Success -> { success: true,  data: T,       message: string }
 *   Error   -> { success: false, data: null,    message: string, errors? }
 *
 * Contract:
 *  - All helpers return 'void'. Callers do NOT 'return sendSuccess(...)'.
 *    Route handlers are (req, res) => void under asyncHandler, and
 *    noImplicitReturns stays satisfied because no branch returns a value.
 *  - 204 No Content is deliberately NOT supported. The handoff locks all
 *    responses to a single envelope — DELETE operations return 200 with
 *    'data: {}' via sendEmpty(), not a bodyless 204. Uniform parsing on
 *    the client is worth one extra byte on the wire.
 *  - The errors field is never present on success. ApiSuccessResponse
 *    types it as 'errors?: never', so construction here omits it entirely.
 *  - Helpers do not log. Request/response logging is pino-http's job
 *    (wired in app.ts); duplicating that here would double every line.
 */

import type { Response } from 'express';
import type {
  ApiSuccessResponse,
  EmptyPayload,
  Paginated,
} from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Defaults
// ─────────────────────────────────────────────────────────────────────────────

const STATUS_OK = 200;
const STATUS_CREATED = 201;

const MESSAGE_OK = 'OK';
const MESSAGE_CREATED = 'Created';

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Send a 200 OK success response with a typed payload.
 *
 * Prefer the more specific helpers (sendCreated, sendEmpty,
 * sendPaginated) when they fit. Reach for sendSuccess directly only
 * when the status code genuinely differs from the defaults.
 *
 * @example
 *   sendSuccess(res, { id: user.id, email: user.email }, 'Profile fetched');
 */
export function sendSuccess<T>(
  res: Response,
  data: T,
  message: string = MESSAGE_OK,
  statusCode: number = STATUS_OK,
): void {
  const payload: ApiSuccessResponse<T> = {
    success: true,
    data,
    message,
  };
  res.status(statusCode).json(payload);
}

/**
 * Send a 201 Created success response.
 *
 * Use after successfully creating a resource — POST endpoints that
 * return the created entity (e.g. a quote request, a review).
 *
 * @example
 *   sendCreated(res, { id: request.id }, 'Quote request submitted');
 */
export function sendCreated<T>(
  res: Response,
  data: T,
  message: string = MESSAGE_CREATED,
): void {
  sendSuccess(res, data, message, STATUS_CREATED);
}

/**
 * Send a 200 OK response with an empty data object.
 *
 * Reserved for operations whose success is the entire payload — DELETE,
 * revoke, unsubscribe, fire-and-forget actions. Matches the EmptyPayload
 * type from shared-types, which is Record<string, never>.
 *
 * NOT a 204. See the module header for why.
 *
 * @example
 *   sendEmpty(res, 'Address deleted');
 */
export function sendEmpty(res: Response, message: string = MESSAGE_OK): void {
  sendSuccess<EmptyPayload>(res, {}, message);
}

/**
 * Send a 200 OK response wrapping a paginated payload.
 *
 * The caller builds the Paginated<T> object (via buildPaginationMeta
 * from @businessplus/shared-config, wired in the repository layer).
 * This helper only serializes it into the standard success envelope.
 *
 * @example
 *   sendPaginated(res, {
 *     items: services,
 *     page: 1, pageSize: 20, totalItems: 143, totalPages: 8,
 *     hasNextPage: true, hasPrevPage: false,
 *   }, 'Services fetched');
 */
export function sendPaginated<T>(
  res: Response,
  paginated: Paginated<T>,
  message: string = MESSAGE_OK,
): void {
  sendSuccess<Paginated<T>>(res, paginated, message);
}