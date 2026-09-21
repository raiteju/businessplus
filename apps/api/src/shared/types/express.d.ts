/**
 * @businessplus/api — Express type augmentations
 *
 * Express's built-in Request interface is intentionally minimal — it
 * exposes only what the framework itself populates. Middleware in this
 * project attaches additional request-scoped state. This file teaches
 * TypeScript about those additions.
 *
 * Why a global augmentation:
 *   Express types are shipped by @types/express as an ambient namespace
 *   (declare namespace Express { interface Request { ... } }). Any file
 *   that imports Request from 'express' sees the augmented shape. This
 *   is the officially-supported extension pattern — there is no per-call
 *   generic alternative that works across middleware.
 *
 * What is added here (and by whom at runtime):
 *
 *   req.log         — request-scoped pino child logger, bound with the
 *                     request id. Set by pino-http inside requestContext.ts.
 *
 *   req.id          — correlation id for the request. Set by pino-http
 *                     via the genReqId option.
 *
 *   req.user        — auth context attached by the authenticate middleware.
 *                     OPTIONAL because public routes run without it.
 *
 *   req.geo         — resolved GeoContext attached by the geoContext
 *                     middleware. OPTIONAL because geoContext is mounted
 *                     per-router.
 *
 *   req.rawBody     — the raw request body as a UTF-8 string. Captured
 *                     by the `verify` callback on `express.json()` in
 *                     app.ts. REQUIRED for PayPal webhook signature
 *                     verification — PayPal signs the exact bytes it
 *                     sent, and JSON re-serialization would defeat the
 *                     check.
 *
 *                     OPTIONAL on the interface because non-JSON
 *                     requests (GET, urlencoded, multipart) do not go
 *                     through `express.json()` and therefore never have
 *                     a raw body captured. The webhook controller
 *                     defends against the missing case with a clear
 *                     400.
 *
 *                     MEMORY NOTE: the raw body holds a second copy of
 *                     every JSON request in memory (up to BODY_LIMIT,
 *                     which is 1mb). This is the cost of PayPal
 *                     verification. Acceptable at current scale; if
 *                     memory ever becomes a concern, scope the
 *                     `verify` callback to only run when the request
 *                     path starts with `/api/v1/payments/webhook`.
 *
 * What is NOT added here yet (will arrive with its owning middleware):
 *
 *   req.platformConfig  — cached PlatformConfig in Phase 13.
 *
 * Contract:
 *  - req.log and req.id are declared required: every code path that
 *    reaches a route handler or error middleware has passed through
 *    requestContext, so they are guaranteed by the time anything
 *    downstream runs.
 *  - req.user and req.geo are declared optional: neither middleware is
 *    mounted globally in app.ts.
 *  - req.rawBody is declared optional: only JSON requests have it.
 *  - This file is TypeScript-only. It emits no JavaScript.
 *  - Do NOT import this file. It's picked up automatically by inclusion
 *    in the tsconfig's include glob (src/**\/*.ts matches .d.ts).
 */

import type { Logger } from 'pino';

import type { AuthContext, GeoContext } from '@businessplus/shared-types';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /**
       * Request-scoped pino child logger.
       *
       * Set by pino-http in shared/middleware/requestContext.ts.
       * Pre-bound with reqId, so every log line from a request carries
       * the correlation id automatically — no manual '{ reqId }' needed.
       */
      log: Logger;

      /**
       * Correlation id for the request.
       *
       * Set by pino-http via the genReqId option: reads the X-Request-Id
       * header from the incoming request if the client provided one,
       * otherwise generates a fresh UUID v4. Echoed back in the response
       * X-Request-Id header.
       */
      id: string;

      /**
       * Auth context attached by the authenticate middleware.
       * OPTIONAL — public routes run without it.
       *
       * @see shared/middleware/authenticate.ts
       */
      user?: AuthContext;

      /**
       * Resolved geographic context for the request.
       * OPTIONAL — attached only on routers that mount the geoContext
       * middleware.
       *
       * @see shared/middleware/geoContext.ts
       */
      geo?: GeoContext;

      /**
       * Raw request body as a UTF-8 string.
       *
       * Populated by the `verify` callback on `express.json()` in
       * app.ts, BEFORE the JSON parser consumes the stream. This is
       * the exact byte sequence the client sent (decoded as UTF-8),
       * which PayPal signature verification requires.
       *
       * OPTIONAL — non-JSON requests never set this. See the file
       * header for the memory footprint note.
       */
      rawBody?: string;
    }
  }
}

export {};