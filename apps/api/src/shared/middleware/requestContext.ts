/**
 * @businessplus/api — request context (pino + pino-http)
 *
 * Owns two concerns that belong together:
 *
 *   1. The base pino logger — process-wide config (level, formatters,
 *      redaction, base fields). Exported as baseLogger so non-request
 *      code (graceful shutdown, worker bootstrap, one-off scripts) can
 *      log without a request in scope.
 *
 *   2. The per-request HTTP logger — a pino-http middleware that
 *      attaches req.log (a child logger pre-bound with req.id), sets
 *      req.id from X-Request-Id or a fresh UUID v4, and emits one
 *      structured line per completed request.
 *
 * What this file guarantees to every downstream consumer:
 *   - req.log exists on every request that reached a route handler
 *     or error middleware (see express.d.ts).
 *   - req.id exists and is either the client-supplied X-Request-Id or
 *     a server-generated UUID v4.
 *   - Every response — success or error — carries X-Request-Id.
 *   - Sensitive fields (authorization, cookies, passwords, tokens) are
 *     redacted from log lines. Redaction rules live HERE, not scattered
 *     across log call sites.
 *
 * Registration order in app.ts (locked):
 *   requestContext  ->  body parsers  ->  routes  ->  notFound  ->  errorHandler
 *
 * Why requestContext is FIRST:
 *   If body-parser errors fire before requestContext, errorHandler
 *   (which calls req.log) would crash on an undefined logger. The
 *   base pino config also needs to be established before any other
 *   middleware can spawn child loggers.
 *
 * Why this is exported as an ARRAY:
 *   Express supports passing an array of middlewares to app.use().
 *   Both the pino-http logger and the tiny X-Request-Id header
 *   wrapper must run, in order, and treating them as one unit
 *   prevents app.ts from accidentally registering them out of order.
 */

import { randomUUID } from 'node:crypto';

import pino from 'pino';
import pinoHttp from 'pino-http';

import type { RequestHandler } from 'express';
import type { Options as PinoHttpOptions } from 'pino-http';

import { env, isProduction } from '../../config/env';

// ─────────────────────────────────────────────────────────────────────────────
// Base logger — process-wide configuration
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Redaction paths. `*` matches any key at any depth, so `*.password`
 * redacts `req.body.password`, `user.password`, `payload.auth.password`.
 *
 * Redacting at the logger level (not at each call site) is essential:
 * a single missed redaction at a log call becomes a credential leak in
 * Vercel's log retention.
 */
const REDACT_PATHS: readonly string[] = Object.freeze([
  // HTTP headers — pino-http's default serializer includes these
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  // Web -> API shared secret (see rateLimit.ts#resolveClientIp).
  'req.headers["x-bp-internal-secret"]',
  'res.headers["set-cookie"]',

  // Request/response payload bodies
  'req.body.password',
  'req.body.currentPassword',
  'req.body.newPassword',
  'req.body.passwordConfirm',
  'req.body.token',
  'req.body.accessToken',
  'req.body.refreshToken',
  'req.body.idToken',
  'res.body.token',
  'res.body.accessToken',
  'res.body.refreshToken',

  // Deep redaction catches nested auth payloads that slip through
  // the body-level rules.
  '*.password',
  '*.passwordHash',
  '*.accessToken',
  '*.refreshToken',
  '*.idToken',
  '*.apiKey',
  '*.secret',
]);

/**
 * Base pino logger. Level is `debug` in development for verbose local
 * output, `info` in production to keep log volume (and Vercel's monthly
 * log quota) reasonable.
 */
export const baseLogger = pino({
  name: '@businessplus/api',
  level: isProduction ? 'info' : 'debug',

  // Static fields attached to every log line. Makes log aggregation
  // trivial: filter by `service`, `env`, or `version` in Vercel's UI.
  base: {
    service: '@businessplus/api',
    env: env.NODE_ENV,
    version: '0.1.0',
  },

  // ISO 8601 timestamps — human-readable in raw logs, parseable by
  // every log aggregator on the market. Unix epoch (pino's default)
  // is more compact but requires mental math when eyeballing output.
  timestamp: pino.stdTimeFunctions.isoTime,

  // Emit `level: "info"` instead of `level: 30`. Costs a few bytes per
  // line; saves a lookup table in every log reader's head.
  formatters: {
    level: (label) => ({ level: label }),
  },

  redact: {
    paths: [...REDACT_PATHS],
    censor: '[REDACTED]',
    remove: false,
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// Per-request logger
// ─────────────────────────────────────────────────────────────────────────────

const httpLoggerOptions: PinoHttpOptions = {
  logger: baseLogger,

  /**
   * Correlation id resolution. Honor a client-supplied X-Request-Id
   * (typical when a reverse proxy or a frontend tracing SDK injects
   * one), otherwise generate a fresh UUID v4. The value is attached
   * to `req.id` and echoed back in the response header below.
   */
  genReqId: (req) => {
    const header = req.headers['x-request-id'];
    if (typeof header === 'string' && header.length > 0) {
      return header;
    }
    if (Array.isArray(header) && header.length > 0 && typeof header[0] === 'string') {
      return header[0];
    }
    return randomUUID();
  },

  /**
   * Log level by response outcome:
   *   2xx / 3xx -> info    (normal traffic)
   *   4xx       -> warn    (client errors; grep-able without alerting)
   *   5xx / err -> error   (server errors; drive alerting)
   */
  customLogLevel: (_req, res, err) => {
    if (err || res.statusCode >= 500) {
      return 'error';
    }
    if (res.statusCode >= 400) {
      return 'warn';
    }
    return 'info';
  },

  /**
   * Log message for successful responses. Kept short — the structured
   * fields (method, url, statusCode, responseTime) carry the real
   * signal; the message is just a human-readable summary.
   */
  customSuccessMessage: (req, res) => {
    return `${req.method ?? 'UNKNOWN'} ${req.url ?? '/'} -> ${res.statusCode}`;
  },

  /**
   * Log message for responses that ended in an error. `err` is the raw
   * throw — errorHandler serializes it separately, so we only include
   * the error name here to avoid double-logging the stack.
   */
  customErrorMessage: (req, res) => {
    return `${req.method ?? 'UNKNOWN'} ${req.url ?? '/'} -> ${res.statusCode} (error)`;
  },

  /**
   * Skip health-check noise. `/health` is polled by Vercel's monitoring
   * and by external uptime probes; logging every ping would flood
   * logs with thousands of identical 200 lines.
   *
   * Note: we check `req.url` (relative) rather than `req.originalUrl`
   * because pino-http runs BEFORE Express's routing layer, at which
   * point the two are equivalent.
   */
  autoLogging: {
    ignore: (req) => {
      const url = req.url ?? '';
      return url === '/health' || url === '/api/health' || url === '/favicon.ico';
    },
  },
};

const httpLogger = pinoHttp(httpLoggerOptions);

// ─────────────────────────────────────────────────────────────────────────────
// X-Request-Id response header
// ─────────────────────────────────────────────────────────────────────────────

/**
 * pino-http sets `req.id` but does NOT emit a response header. We add
 * one so clients can correlate their request with a server log line
 * when they file a support ticket. The id is already on req at this
 * point (pino-http ran first).
 *
 * `req.id` is typed as pino-http's `ReqId` (`string | number | object`)
 * because pino-http supports structured ids for OpenTelemetry tracing.
 * Our `genReqId` always returns a string, so `String()` is a no-op at
 * runtime. The cast is for `res.setHeader`'s narrower signature.
 */
const attachRequestIdHeader: RequestHandler = (req, res, next) => {
  res.setHeader('X-Request-Id', String(req.id));
  next();
};

// ─────────────────────────────────────────────────────────────────────────────
// Public export — registered as an array in app.ts
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Register in app.ts as: app.use(requestContext);
 *
 * Express processes arrays of middleware in order, so the pino-http
 * logger always runs before the header attach step.
 */
export const requestContext: readonly RequestHandler[] = [
  httpLogger,
  attachRequestIdHeader,
];

// Re-export the pino types consumers need (e.g. services building
// child loggers). Keeps the pino package boundary at this file.
export type { Logger } from 'pino';