/**
 * @businessplus/worker — pino logger
 *
 * The worker's single pino instance, constructed once at module load
 * and imported by every job handler and the bootstrap module.
 *
 * WHY PINO (MATCHING THE API)
 *
 *   The API uses pino (via `pino-http` for request logging, `pino`
 *   directly elsewhere). Consistency means:
 *     - Logs from API and worker share a JSON shape, so a single
 *       aggregator (Railway's log viewer, Datadog, etc.) can index
 *       both with the same rules.
 *     - Structured fields (`quoteRequestId`, `itemId`, `providerId`)
 *       are logged as data, not interpolated into strings — so
 *       "show me every log for quoteRequestId X" is a field filter,
 *       not a regex grep.
 *
 *   The worker deliberately does NOT import the API's logger. The
 *   API's logger is coupled to `pino-http` (request-scoped child
 *   loggers, `req.id` propagation, HTTP-specific serializers). None
 *   of that applies here — the worker has no HTTP requests.
 *
 * COMPATIBILITY WITH `MatchingLogger`
 *
 *   `apps/api/src/modules/matching/matching.service.ts` exports a
 *   `MatchingLogger` interface whose methods match pino's
 *   `(obj, msg)` signature. The pino instance exported here satisfies
 *   that interface structurally — the matching service accepts it
 *   without any adapter. If the interface ever diverges (e.g. it
 *   grows a `debug()` method pino does not have at the matching
 *   level), TypeScript will catch it at the call site.
 *
 * LOG LEVEL
 *
 *   Driven by `env.LOG_LEVEL` (validated in `config/env.ts`). Defaults
 *   to `info` — enough visibility into job lifecycles without the
 *   noise of `debug`. Production can raise to `warn` via env var
 *   without a redeploy of code.
 *
 * TRANSPORT / PRETTY-PRINTING
 *
 *   In development (`NODE_ENV !== 'production'`), we pipe through
 *   `pino-pretty` for human-readable local output. In production,
 *   stdout is JSON — required by Railway/Render log aggregators.
 *
 *   `pino-pretty` is loaded as a transport target (via pino's
 *   `transport` option), which runs it in a worker thread. This
 *   keeps the main thread free of pretty-printing work — important
 *   when the worker is CPU-bound on matching.
 *
 *   In production, no transport is set: pino writes JSON directly to
 *   stdout with zero overhead. Adding `pino-pretty` in production
 *   would double the log volume and slow the process; the log
 *   aggregator on the other end is expected to render.
 *
 * ERROR SERIALIZATION
 *
 *   pino serializes `Error` objects in the first argument via the
 *   default `err` key convention: `logger.error({ err }, 'msg')`.
 *   Not `{ error: err }` — pino's default serializer only fires on
 *   the `err` key. This is documented inline below because it is a
 *   common footgun: `{ error: someErr }` yields `{}` on the wire.
 *
 * ESM import note:
 *   `pino` is a default export. `pino-pretty` is loaded dynamically
 *   by pino's `transport` mechanism — we do NOT import it ourselves,
 *   so it is a runtime dependency of the pino instance, not of this
 *   module's source.
 */

import pino from 'pino';

import { env } from '../config/env';

// ─────────────────────────────────────────────────────────────────────────────
// Configuration
// ─────────────────────────────────────────────────────────────────────────────

const isProduction = env.NODE_ENV === 'production';

/**
 * Base bindings attached to every log line. Makes it trivial to
 * separate worker logs from API logs in a shared aggregator, and to
 * identify which process emitted a given line during incident
 * triage.
 */
const baseBindings: pino.Bindings = {
  service: 'businessplus-worker',
  pid: process.pid,
};

/**
 * pino options. Extracted so the shape is visible at a glance and
 * so tests can construct an equivalent instance if needed.
 */
const pinoOptions: pino.LoggerOptions = {
  level: env.LOG_LEVEL,
  base: baseBindings,

  // ISO timestamps are sortable and human-readable; the default
  // epoch-millis format is not. The aggregator cost is negligible.
  timestamp: pino.stdTimeFunctions.isoTime,

  // ── Redaction ──
  //
  // Belt-and-suspenders against accidental leakage of secrets into
  // logs. Even if a job handler logs a whole env object or a
  // connection string, these paths are scrubbed before the line
  // hits stdout.
  //
  // The paths are dotted; `*.X` means "X at any top-level key".
  redact: {
    paths: [
      'env.WORKER_REDIS_URL',
      'env.MONGODB_URI',
      'WORKER_REDIS_URL',
      'MONGODB_URI',
      'password',
      '*.password',
      'token',
      '*.token',
      'secret',
      '*.secret',
    ],
    censor: '[redacted]',
  },
};

/**
 * In non-production, pipe through pino-pretty in a worker thread.
 * This option is a discriminated union on the presence of
 * `transport`, so we build the final options object conditionally
 * rather than mutating `pinoOptions`.
 */
const finalOptions: pino.LoggerOptions = isProduction
  ? pinoOptions
  : {
      ...pinoOptions,
      transport: {
        target: 'pino-pretty',
        options: {
          colorize: true,
          translateTime: 'HH:MM:ss.l',
          ignore: 'pid,service',
          singleLine: false,
        },
      },
    };

// ─────────────────────────────────────────────────────────────────────────────
// Export
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The process-wide logger. Import this and call its methods directly:
 *
 *   logger.info({ quoteRequestId }, 'matching.item.completed')
 *   logger.error({ err, assignmentId }, 'matching.transition.failed')
 *
 * Callers that need scoped context (e.g. a job handler that always
 * wants `quoteRequestId` on every line) should call `.child()`:
 *
 *   const jobLog = logger.child({ quoteRequestId })
 *   jobLog.info({ itemId }, 'processing item')
 *
 * Child loggers share the parent's transport and level; only the
 * bindings differ. This is the recommended way to carry request/job
 * context without repeating it in every call.
 *
 * NOTE ON ERROR LOGGING: pino's default serializer expects the key
 * `err`, not `error`. `logger.error({ error: someError }, 'msg')`
 * prints `{}` for the error field. Always use `{ err }`.
 */
export const logger = pino(finalOptions);

/**
 * The type of the exported logger. Useful for functions that accept
 * a logger as a parameter (dependency injection for tests).
 */
export type WorkerLogger = typeof logger;