/**
 * @businessplus/api — async route wrapper
 *
 * Express 4 does NOT auto-catch rejected promises from async route
 * handlers. Without this wrapper, every async route needs a manual
 * try/catch, and a single missed one becomes an unhandled rejection
 * that crashes the function instance (or, worse on Vercel, silently
 * drops the request with no response).
 *
 * Express 5 fixes this at the framework level. We pinned Express 4
 * (see apps/api/package.json) for ecosystem stability, so this
 * wrapper is non-negotiable: every async route handler MUST be
 * wrapped in asyncHandler.
 *
 * Contract with errorHandler.ts:
 *   - asyncHandler does NOT inspect or normalize the caught value.
 *     It forwards the raw unknown to next(err). All classification
 *     (ApiError vs Error vs raw throw), status-code mapping, and
 *     message masking happen in one place — errorHandler.
 *   - Catching here and classifying in errorHandler is deliberate:
 *     a single source of truth for how failures become HTTP responses.
 *
 * Contract with route files:
 *   - The wrapped handler returns Promise<unknown>, not Promise<void>.
 *     Our response helpers (sendSuccess, etc.) return void, but some
 *     handlers accidentally 'return res.json(...)' — unknown accepts
 *     both without forcing a refactor. The return value is discarded.
 *   - Handlers that call next() themselves (e.g. to skip to another
 *     route) are supported. The wrapper only fires next on rejection.
 *
 * Sync handlers do NOT need this wrapper — Express catches synchronous
 * throws natively. Only wrap functions declared async or returning
 * a Promise.
 */

import type {
  NextFunction,
  Request,
  RequestHandler,
  Response,
} from 'express';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The shape of an async route handler before wrapping. Return type is
 * unknown so both Promise<void> (our canonical style) and accidental
 * Promise<Response> pass the type gate without a cast.
 */
export type AsyncRouteHandler = (
  req: Request,
  res: Response,
  next: NextFunction,
) => Promise<unknown>;

// ─────────────────────────────────────────────────────────────────────────────
// Wrapper
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Wrap an async Express handler so rejections are forwarded to the
 * centralized error middleware.
 *
 * @example
 *   router.get(
 *     '/:id',
 *     asyncHandler(async (req, res) => {
 *       const item = await service.findById(req.params.id);
 *       if (!item) {
 *         throw ApiError.notFound('Item not found');
 *       }
 *       sendSuccess(res, item, 'Item fetched');
 *     }),
 *   );
 */
export function asyncHandler(handler: AsyncRouteHandler): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    try {
      // Promise.resolve() normalizes the return into a thenable even if
      // the handler returns something non-Promise-shaped (shouldn't happen
      // given the type, but cheap insurance against a down-leveling
      // bundler or a caller passing a hand-rolled function).
      Promise.resolve(handler(req, res, next)).catch(next);
    } catch (err) {
      // The handler threw synchronously, before returning a Promise.
      // TypeScript allows this even with Promise<unknown> as the return
      // type, so we handle it explicitly rather than letting the throw
      // escape the arrow function and bypass next entirely.
      next(err);
    }
  };
}