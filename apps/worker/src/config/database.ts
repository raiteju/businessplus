/**
 * @businessplus/worker — MongoDB connection (Mongoose)
 *
 * The worker's single Mongoose connection, opened once at boot and
 * reused across every job for the lifetime of the process.
 *
 * WHY THIS FILE IS NOT A COPY OF THE API'S `config/database.ts`
 *
 *   The API runs on Vercel Functions, where the execution model is:
 *   a process may be frozen mid-invocation and resumed later, or
 *   discarded at any moment. The API's database module is therefore
 *   built around aggressive caching on `globalThis` and defensive
 *   re-connection logic tuned for that freeze/thaw pattern.
 *
 *   The worker runs on Railway/Render as a long-lived Node process:
 *   one connection opened at boot, held open for the life of the
 *   container, closed on shutdown. There is no freeze, no thaw, no
 *   warm-vs-cold distinction. Copying the API's caching gymnastics
 *   here would add complexity that solves a problem this process
 *   does not have.
 *
 *   What DOES carry over from the API's module:
 *     - `autoIndex: false` (Locked Decision #15 — indexes are built
 *       by seed/migration scripts, never at boot).
 *     - Strict Mongoose 8 usage (`mongoose.connect()` returns the
 *       default connection; there is no separate Connection object
 *       to juggle).
 *     - Fail-fast on connect error at boot — a worker that cannot
 *       reach Mongo cannot process any job, and starting anyway
 *       would consume jobs it cannot handle.
 *
 * CONNECTION LIFECYCLE
 *
 *   - `connectDatabase()` is called once, from `index.ts`, after env
 *     validation succeeds and before any BullMQ `Worker` is
 *     constructed. This ordering matters: if we built the Worker
 *     first, BullMQ might fetch a job from Redis and start processing
 *     it before Mongo was reachable, producing a spurious job
 *     failure that would go into the retry queue.
 *
 *   - The connection is held for the process lifetime. Mongoose's
 *     built-in heartbeat (every 10s by default) keeps it alive and
 *     transparently reconnects if Atlas drops the socket.
 *
 *   - `disconnectDatabase()` is called from the SIGTERM / SIGINT
 *     handler in `index.ts`, AFTER all BullMQ Workers have stopped
 *     pulling jobs and AFTER their in-flight jobs have drained. This
 *     prevents "connection closed mid-query" failures during
 *     shutdown.
 *
 * ATLAS M0 CONSTRAINTS
 *
 *   The free tier caps the connection count at 500 across all clients.
 *   We open exactly one connection per worker process, and the POC
 *   runs a single worker instance — so we're using 1 of 500. Even if
 *   the deployment scales to a handful of workers, we stay well under
 *   the cap. We therefore do NOT set `maxPoolSize` — Mongoose's
 *   default of 100 is irrelevant when only one process connects, and
 *   overriding it would be premature.
 *
 *   `serverSelectionTimeoutMS` is set to 10s. The default (30s) is
 *   long enough that a bad MONGODB_URI would leave the worker
 *   apparently hung for half a minute before failing; 10s is enough
 *   time for a slow Atlas handshake and short enough for a boot
 *   failure to be obvious.
 *
 * ESM import note:
 *   `mongoose` is a default-only ESM import. `mongoose.connect()`
 *   returns a promise that resolves to `typeof mongoose`, which we
 *   do NOT store — the models registered by importing them elsewhere
 *   in the worker bind to the global default connection. Storing the
 *   return value would invite confusion about which connection is
 *   "the" connection.
 */

import mongoose from 'mongoose';

import { env } from './env';

// ─────────────────────────────────────────────────────────────────────────────
// State
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Tracks whether this process has an open connection. Guards against
 * the two hazards of duplicate-connect and post-shutdown-query:
 *
 *   - Two calls to `connectDatabase()` would race on Mongoose's
 *     internal state; the second would log a benign warning but the
 *     first connection would still be in use. Simpler to be idempotent.
 *
 *   - A `disconnectDatabase()` followed by a stray model call would
 *     throw `MongooseError: Connection was force closed`. Tracking
 *     the closed state here lets the shutdown path refuse to
 *     re-open, so the error surfaces at the call site instead of
 *     deep inside a driver buffer timeout.
 */
let connectionState: 'idle' | 'connecting' | 'ready' | 'closed' = 'idle';

// ─────────────────────────────────────────────────────────────────────────────
// Connect
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Open the process-wide connection. Idempotent: safe to call multiple
 * times; only the first call does work.
 *
 * Throws on connection failure — callers (specifically `index.ts`)
 * must NOT catch and continue. A worker without Mongo is dead weight.
 */
export async function connectDatabase(): Promise<void> {
  if (connectionState === 'ready') {
    return;
  }
  if (connectionState === 'connecting') {
    // Very unlikely in practice (index.ts calls this once, serially),
    // but if a future refactor parallelizes boot, this branch keeps
    // the second caller from racing the first.
    throw new Error(
      'connectDatabase() called while a connection attempt is in flight; ' +
        'await the first call before retrying.',
    );
  }
  if (connectionState === 'closed') {
    throw new Error(
      'connectDatabase() called after disconnectDatabase(); the worker ' +
        'process must not reopen the connection during shutdown.',
    );
  }

  connectionState = 'connecting';

  // Mongoose 8: `connect()` returns a promise that resolves to the
  // mongoose module itself. We don't store it. The `dbName` option
  // selects the target database within the cluster — Atlas URIs
  // typically omit it, so it must be supplied explicitly.
  mongoose.set('autoIndex', false);
  mongoose.set('strictQuery', true);

  try {
    await mongoose.connect(env.MONGODB_URI, {
      dbName: env.MONGODB_DB_NAME,
      serverSelectionTimeoutMS: 10_000,
    });
  } catch (err) {
    connectionState = 'idle';
    // Re-throw with context. The raw driver error is often a long
    // stack trace with an unhelpful top-level message; adding the
    // database name and a hint makes incident triage faster.
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(
      `MongoDB connection failed for database '${env.MONGODB_DB_NAME}': ${message}`,
    );
  }

  connectionState = 'ready';

  // Attach lifecycle listeners AFTER a successful initial connect so
  // we do not log noisy "disconnected" events during the first
  // handshake. These listeners fire on transient network blips
  // and are informational — Mongoose reconnects automatically.
  const connection = mongoose.connection;

  connection.on('disconnected', () => {
    console.warn('[worker:mongo] disconnected — driver will retry');
  });

  connection.on('reconnected', () => {
    console.warn('[worker:mongo] reconnected');
  });

  connection.on('error', (err: unknown) => {
    // Mandatory listener — Mongoose emits 'error' on the connection
    // for post-connect failures (e.g. auth revocation). Without this
    // the event would be silently swallowed.
    const message = err instanceof Error ? err.message : String(err);
    console.error('[worker:mongo] connection error after ready', { message });
  });

  console.warn('[worker:mongo] connection ready', {
    database: env.MONGODB_DB_NAME,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Disconnect
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Close the connection. Called from the SIGTERM / SIGINT handler in
 * `index.ts` after BullMQ Workers have stopped. Idempotent — a second
 * call is a no-op.
 *
 * Uses `mongoose.disconnect()` (not `connection.close()`) because
 * `disconnect()` also clears the driver's internal connection state,
 * which prevents a subsequent accidental query from silently
 * succeeding on a half-closed socket.
 */
export async function disconnectDatabase(): Promise<void> {
  if (connectionState !== 'ready') {
    return;
  }
  connectionState = 'closed';
  await mongoose.disconnect();
  console.warn('[worker:mongo] connection closed');
}