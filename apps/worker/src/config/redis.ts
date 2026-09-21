/**
 * @businessplus/worker — Redis connection (ioredis / TCP)
 *
 * The worker's single ioredis connection, shared across BullMQ
 * `Worker` instances. BullMQ requires a persistent TCP connection
 * with pub/sub support — this file owns that connection.
 *
 * WHY IOREDIS (NOT @upstash/redis)
 *
 *   Upstash exposes two endpoints per database:
 *     - HTTP/REST  — used by the API's cache layer (`@upstash/redis`).
 *                    Stateless, connectionless, ideal for Vercel
 *                    Functions that can be frozen mid-execution.
 *     - TCP        — required by BullMQ, because BullMQ uses blocking
 *                    commands (BLPOP, BRPOPLPUSH) for job fetching.
 *                    HTTP cannot express a long-poll.
 *
 *   The worker runs on Railway/Render, not Vercel, so it can hold a
 *   long-lived TCP socket open across many jobs. This file is the
 *   worker-side counterpart to the API's `config/redis.ts` — same
 *   Upstash database, different protocol, different client library.
 *
 * WHY A SINGLETON (NOT PER-WORKER CONNECTIONS)
 *
 *   Each BullMQ `Worker` will call `getRedisConnection()` once at
 *   construction. The function caches the instance on `globalThis`
 *   so subsequent calls in the same process return the same socket.
 *   This matters because:
 *
 *     1. Each new ioredis instance opens a new TCP connection with a
 *        TLS handshake (~50–100ms to Upstash). On Railway's free tier
 *        with a small connection pool, opening one per Worker would
 *        consume slots without benefit.
 *
 *     2. Redis pub/sub state (channel subscriptions, command queues)
 *        is per-connection. Sharing one connection means BullMQ's
 *        internal bookkeeping stays coherent across Workers.
 *
 *   The `__businessplus` prefix on the global key namespaces our
 *   cache so a co-installed library that also stashes state on
 *   `globalThis` cannot collide with ours.
 *
 * BULLMQ CONNECTION REQUIREMENTS
 *
 *   Two ioredis options are mandatory when the connection feeds a
 *   BullMQ `Worker`:
 *
 *     - `maxRetriesPerRequest: null` — ioredis's default (20) makes
 *       BullMQ's blocking commands error out during Redis reconnects,
 *       and BullMQ's own bootstrap refuses to start without this.
 *       Setting it to `null` means "retry forever"; BullMQ handles
 *       backoff and dead-connection detection itself.
 *
 *     - `enableReadyCheck: false` — BullMQ issues `INFO` at connect
 *       and blocks its command pipeline until "ready". Blocking
 *       commands (BLPOP) must be allowed to run even when the INFO
 *       check is transiently slow, so BullMQ's docs instruct disabling
 *       the ready check for Worker connections.
 *
 *   These are documented inline below so a future reader doesn't
 *   "clean them up" and re-break the worker in production.
 *
 * LAZY INITIALIZATION — WHY NOT AT MODULE LOAD
 *
 *   `apps/worker/src/config/env.ts` runs `process.exit(1)` on
 *   validation failure. If this file connected to Redis at import
 *   time, it would run BEFORE env validation completes in some import
 *   orders — an unset `WORKER_REDIS_URL` would surface as a confusing
 *   ioredis connection error instead of the clean Zod error we built.
 *
 *   Lazy init sidesteps that. `getRedisConnection()` is called from
 *   `index.ts` after env is known-good, and from tests on demand.
 *
 * LOGGING PRECEDENCE
 *
 *   Connection errors surface via ioredis's `error` event. Node
 *   crashes any process that does not listen to that event, so a
 *   listener is mandatory — not optional. We log those errors via
 *   `console.error` here rather than through the pino logger (File
 *   7f) because:
 *
 *     1. Connection errors can occur before the logger module is
 *        even imported — a chicken-and-egg with the pre-logger boot
 *        phase.
 *     2. Boot-time errors should be visible even if the logger is
 *        misconfigured.
 *
 *   Job-level logs (which fire after a successful connection) go
 *   through the pino logger. This file deliberately keeps its own
 *   errors on the boot-safe channel.
 *
 * GRACEFUL SHUTDOWN
 *
 *   `closeRedis()` is exported for `index.ts` to call during SIGTERM
 *   / SIGINT handling. It calls `quit()` (graceful) rather than
 *   `disconnect()` (immediate) so any in-flight command flushes
 *   before the socket closes. BullMQ's shutdown calls
 *   `close()` on its own Workers first, so by the time this runs
 *   the connection is idle.
 */

import { Redis } from 'ioredis';

import { env } from './env';

// ─────────────────────────────────────────────────────────────────────────────
// Global cache
// ─────────────────────────────────────────────────────────────────────────────

interface RedisGlobalCache {
  __businessplusWorkerRedis__?: Redis;
}

const globalScope = globalThis as unknown as RedisGlobalCache;

// ─────────────────────────────────────────────────────────────────────────────
// Connection factory (lazy, cached)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Return the process-wide ioredis connection, creating it on first
 * call. Subsequent calls — from other modules, other BullMQ
 * `Worker` constructions, or test harnesses — receive the same
 * instance.
 *
 * Not marked `async`: ioredis connects in the background and queues
 * commands issued before the socket is ready. BullMQ relies on this
 * behaviour, so no explicit "wait for connect" is needed here.
 */
export function getRedisConnection(): Redis {
  const existing = globalScope.__businessplusWorkerRedis__;
  if (existing !== undefined) {
    return existing;
  }

  const redis = new Redis(env.WORKER_REDIS_URL, {
    // ── BullMQ requirements (see file header) ──
    maxRetriesPerRequest: null,
    enableReadyCheck: false,

    // ── Retry / reconnect posture ──
    //
    // ioredis's default reconnect strategy doubles the delay up to
    // 2s and retries forever. That's correct for a worker: if Redis
    // is unreachable for an hour, we want the connection to keep
    // trying, not to give up and leave a zombie process. The default
    // strategy is therefore kept, not overridden.

    // ── Observability ──
    //
    // `connectionName` shows up in Redis's `CLIENT LIST` output,
    // which is essential when debugging "which process holds this
    // lock?" against a shared Upstash instance.
    connectionName: `businessplus-worker-${String(process.pid)}`,
  });

  redis.on('error', (err) => {
    // Mandatory listener — Node throws on unhandled 'error' events.
    // See "LOGGING PRECEDENCE" in the file header for why this is
    // console and not pino.
    console.error('[worker:redis] connection error', {
      message: err.message,
    });
  });

  redis.on('reconnecting', () => {
    console.warn('[worker:redis] reconnecting…');
  });

  redis.on('ready', () => {
    console.warn('[worker:redis] connection ready');
  });

  globalScope.__businessplusWorkerRedis__ = redis;
  return redis;
}

// ─────────────────────────────────────────────────────────────────────────────
// Shutdown
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Close the connection gracefully. Idempotent — calling twice is a
 * no-op on the second call because the cache is cleared before the
 * underlying `quit()` resolves.
 *
 * `quit()` sends `QUIT` to Redis and waits for pending commands to
 * drain. If Redis is unreachable, `quit()` rejects after ioredis's
 * internal timeout; we swallow that rejection (logging it) and
 * proceed — shutdown must not hang indefinitely on a dead socket.
 */
export async function closeRedis(): Promise<void> {
  const existing = globalScope.__businessplusWorkerRedis__;
  if (existing === undefined) {
    return;
  }
  globalScope.__businessplusWorkerRedis__ = undefined;

  try {
    await existing.quit();
  } catch (err) {
    // A quit() failure means the socket was already dead or Redis
    // refused QUIT. Log and move on — the process is exiting anyway.
    console.warn('[worker:redis] quit() failed during shutdown', {
      message: err instanceof Error ? err.message : String(err),
    });
    // Force-close to release the file descriptor.
    existing.disconnect();
  }
}