/**
 * @businessplus/api — Express application factory
 *
 * Assembles the middleware chain and returns a configured Express app.
 * Exported as both a factory (createApp) and a singleton (app) so that:
 *
 *   - apps/api/api/index.ts (Vercel entrypoint) imports the singleton.
 *   - apps/api/src/index.ts (local dev bootstrap) imports the singleton.
 *   - Future tests import createApp() to get a fresh, isolated instance
 *     per test file — no shared state, no cross-test pollution.
 *
 * Middleware order is LOCKED. Each position has a reason:
 *
 *   1. requestContext  — must run first so req.log and req.id exist
 *                        before ANY downstream middleware (including
 *                        body parsers, which can throw on malformed
 *                        input and need a logger to report the failure).
 *
 *   2. cookieParser    — parses the Cookie header into req.cookies.
 *
 *   3. body parsers    — express.json and express.urlencoded.
 *                        express.json captures the raw body via the
 *                        `verify` callback so downstream code (the
 *                        PayPal webhook handler) can verify webhook
 *                        signatures. See the RAW BODY CAPTURE note.
 *
 *   4. routes          — the feature routers aggregated under /api/v1.
 *
 *   5. notFound        — terminal middleware for unmatched requests.
 *
 *   6. errorHandler    — the LAST layer. Four-arg middleware.
 *
 * RAW BODY CAPTURE
 *
 *   PayPal webhooks must be signature-verified against the EXACT bytes
 *   PayPal sent. Express's `express.json()` normally consumes the body
 *   stream and discards the raw bytes, so we install a `verify` callback
 *   that stashes the raw body on `req.rawBody` before parsing.
 *
 *   TYPE NOTE
 *
 *     The `verify` callback signature types its first argument as
 *     `http.IncomingMessage`, NOT `Express.Request`. Our ambient
 *     augmentation (shared/types/express.d.ts) extends
 *     `Express.Request`, which is a SUBTYPE of `IncomingMessage` — so
 *     the property is invisible on the callback's parameter without a
 *     narrow assertion. The cast `(req as express.Request)` is sound
 *     (Request extends IncomingMessage) and confined to this one
 *     callback; it is NOT a type hole.
 *
 *     The alternative — augmenting `http.IncomingMessage` in
 *     express.d.ts — would leak `rawBody` onto a much broader type
 *     surface than we need. The narrow cast is the correct scope.
 *
 *   Consequences:
 *     - Every JSON request now holds TWO copies of its body in memory:
 *       the raw string (req.rawBody) and the parsed object (req.body).
 *       Bounded by BODY_LIMIT (1mb), so ~2mb peak per request at the
 *       worst case. Acceptable at POC scale.
 *     - The callback runs on every JSON request. It is synchronous and
 *       cheap (a Buffer→string conversion).
 *
 *   The type `req.rawBody?: string` is declared in
 *   `shared/types/express.d.ts`. It is OPTIONAL because urlencoded and
 *   multipart requests do not go through `express.json()`.
 *
 * Contract:
 *  - This file does NOT connect to MongoDB or Redis. Those are lazy —
 *    connectDatabase() is called from src/index.ts on boot, not from
 *    here. Vercel Functions import app.ts on cold start; adding a DB
 *    connection to that path would add ~300ms to every cold start.
 *  - This file does NOT log directly. All logging is through req.log
 *    (attached by requestContext) or baseLogger (imported from
 *    requestContext.ts) for lifecycle events.
 */

import cookieParser from 'cookie-parser';
import express, { type Express, type RequestHandler } from 'express';

import { env, isProduction } from './config/env';
import { routes } from './routes';
import { sendSuccess } from './shared/core/ApiResponse';
import { errorHandler } from './shared/middleware/errorHandler';
import { notFound } from './shared/middleware/notFound';
import { requestContext } from './shared/middleware/requestContext';

// ─────────────────────────────────────────────────────────────────────────────
// Configuration constants
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Maximum accepted request body size for JSON and urlencoded payloads.
 * Express's default is 100kb. We use 1mb.
 */
const BODY_LIMIT = '1mb';

/**
 * Version string reported by the root `/` and `/health` endpoints.
 */
const API_VERSION = '0.1.0';

// ─────────────────────────────────────────────────────────────────────────────
// Factory
// ─────────────────────────────────────────────────────────────────────────────

export function createApp(): Express {
  const app = express();

  // ── Framework hardening ─────────────────────────────────────────────────

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // ── 1. Request context (FIRST) ──────────────────────────────────────────

  app.use(...requestContext);

  // ── 1b. Dev-only CORS for the mobile app's browser preview ──────────────
  //
  // The website calls this API from its own server, so the API sends no
  // CORS headers. The Expo app previewed in a desktop browser
  // (localhost:8081/8082) calls it from the browser, which needs them.
  // Development only: production never sends these headers.

  if (!isProduction) {
    const devOrigins = new Set([
      'http://localhost:8081',
      'http://localhost:8082',
      'http://127.0.0.1:8081',
      'http://127.0.0.1:8082',
    ]);
    app.use((req, res, next) => {
      const origin = req.headers.origin;
      if (origin && devOrigins.has(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Content-Type, Authorization, ngrok-skip-browser-warning',
        );
        if (req.method === 'OPTIONS') {
          res.status(204).end();
          return;
        }
      }
      next();
    });
  }

  // ── 2. Cookie parser ────────────────────────────────────────────────────

  app.use(cookieParser());

  // ── 3. Body parsers ─────────────────────────────────────────────────────

  // The `verify` callback captures the raw request body as a UTF-8
  // string on req.rawBody before the parser consumes the stream. This
  // is REQUIRED for PayPal webhook signature verification — PayPal
  // signs the exact bytes it sent, and JSON re-serialization would
  // produce a different byte sequence. See the file header.
  //
  // The cast to `express.Request` is required because the callback's
  // `req` parameter is typed as `http.IncomingMessage` by Express's
  // own types — `Express.Request` extends `IncomingMessage`, so the
  // cast is sound. See "TYPE NOTE" in the file header.
  app.use(
    express.json({
      limit: BODY_LIMIT,
      strict: true,
      verify: (req, _res, buf) => {
        (req as express.Request).rawBody = buf.toString('utf8');
      },
    }),
  );

  app.use(
    express.urlencoded({
      extended: true,
      limit: BODY_LIMIT,
    }),
  );

  // ── 4. Root and health endpoints ────────────────────────────────────────

  const rootHandler: RequestHandler = (_req, res) => {
    sendSuccess(
      res,
      {
        name: '@businessplus/api',
        version: API_VERSION,
        env: env.NODE_ENV,
        docs: '/api/v1',
        health: '/health',
      },
      'BusinessPlus API',
    );
  };
  app.get('/', rootHandler);

  const healthHandler: RequestHandler = (_req, res) => {
    sendSuccess(
      res,
      {
        status: 'ok',
        env: env.NODE_ENV,
        version: API_VERSION,
        uptimeSeconds: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
      },
      'Service healthy',
    );
  };
  app.get('/health', healthHandler);
  app.get('/api/health', healthHandler);

  // ── 5. Feature routers under /api/v1 ────────────────────────────────────

  app.use('/api/v1', routes);

  // ── 6. Terminal: 404 fallthrough ────────────────────────────────────────

  app.use(notFound);

  // ── 7. Terminal: error handler (LAST) ───────────────────────────────────

  app.use(errorHandler);

  return app;
}

// ─────────────────────────────────────────────────────────────────────────────
// Singleton — imported by src/index.ts and api/index.ts
// ─────────────────────────────────────────────────────────────────────────────

export const app = createApp();