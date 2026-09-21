/**
 * @businessplus/api — Upstash Redis client
 *
 * The API app talks to Upstash over **HTTP/REST**, using the
 * `@upstash/redis` SDK — not over TCP like the worker does. This is a
 * deliberate architectural split locked in the master handoff:
 *
 *   API (Vercel Functions)  →  REST transport  →  @upstash/redis
 *   Worker (Railway/Render) →  TCP transport   →  ioredis
 *
 * Why: Vercel Functions are short-lived and can't reliably hold persistent
 * TCP sockets. Every cold start would pay a fresh TLS handshake, and the
 * socket can be torn down mid-request when the instance is recycled. HTTP
 * is stateless and works through Vercel's egress without special config.
 *
 * Contract:
 *  - `isRedisConfigured()` — boolean, safe to call anywhere, cheap.
 *  - `tryGetRedisClient()` — returns the client or `null`. Callers that
 *    can degrade gracefully (cache misses, skipped idempotency) use this.
 *  - `getRedisClient()` — returns the client or throws. Callers that
 *    genuinely cannot proceed without Redis use this (rare).
 *  - `pingRedis()` — health probe for `/health` and admin analytics.
 *
 * Missing config is NOT an error:
 *   During Phase 1 development, UPSTASH_REDIS_REST_URL and
 *   UPSTASH_REDIS_REST_TOKEN may be unset (as in the current `.env`).
 *   The module loads successfully with `client = null`. Middleware that
 *   depends on Redis checks `isRedisConfigured()` and falls back to
 *   its Phase 1 default. This lets the API boot end-to-end before the
 *   Redis instance is provisioned.
 *
 * Do NOT import this module from shared packages — it reads Node globals
 * via `env.ts`.
 */

import { Redis } from '@upstash/redis';

import { env } from './env';

// ─────────────────────────────────────────────────────────────────────────────
// Client construction — runs once at module load
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Build the Upstash client if credentials are present. Returns `null`
 * otherwise. Construction itself is cheap (no network I/O) — the SDK
 * only validates the URL/token shape.
 */
function buildClient(): Redis | null {
  const url = env.UPSTASH_REDIS_REST_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN;

  if (!url || !token) {
    return null;
  }

  try {
    return new Redis({
      url,
      token,
      // Auto-serialize/deserialize JSON values. Default is `true` in
      // recent SDK versions, but declaring it explicitly pins the
      // behavior so a minor version bump can't silently change it.
      automaticDeserialization: true,
    });
  } catch (err) {
    // Malformed URL or token shape. Treat as unconfigured rather than
    // crashing the process — the caller-side fallback path handles it.
    console.error('[redis] failed to construct client — treating as unconfigured', err);
    return null;
  }
}

const client: Redis | null = buildClient();

// ─────────────────────────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────────────────────────

/**
 * True iff `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are
 * both set and the client constructed successfully.
 */
export function isRedisConfigured(): boolean {
  return client !== null;
}

/**
 * Return the client, or `null` if Redis is not configured.
 *
 * Use this in code paths that can degrade gracefully:
 *   - Cache reads → treat `null` as "cache miss, go to DB"
 *   - Cache writes → treat `null` as "skip, best effort"
 *   - Idempotency checks → treat `null` as "bypass, log a warning"
 *
 * Logs a one-time warning the first time it's called with `null`, so
 * development logs indicate the fallback is active without spamming on
 * every request.
 */
let warnedAboutMissingConfig = false;

export function tryGetRedisClient(): Redis | null {
  if (client === null && !warnedAboutMissingConfig) {
    warnedAboutMissingConfig = true;
    console.warn(
      '[redis] not configured — cache, idempotency, and rate-limit will use Phase 1 fallbacks',
    );
  }
  return client;
}

/**
 * Return the client, or throw if Redis is not configured.
 *
 * Use this ONLY in code that genuinely cannot function without Redis.
 * Phase 1 has no such call sites — this exists for Phase 2+ when auth
 * token rotation and idempotency become load-bearing.
 */
export function getRedisClient(): Redis {
  if (client === null) {
    throw new Error(
      '[redis] getRedisClient() called but UPSTASH_REDIS_REST_URL / ' +
        'UPSTASH_REDIS_REST_TOKEN are not both set. ' +
        'Use tryGetRedisClient() if the call site can degrade gracefully.',
    );
  }
  return client;
}

/**
 * Health probe. Returns `true` iff the client is configured AND Upstash
 * responded successfully to a `PING`. Never throws — failures are logged
 * and return `false`.
 */
export async function pingRedis(): Promise<boolean> {
  if (client === null) {
    return false;
  }
  try {
    const result = await client.ping();
    return result === 'PONG';
  } catch (err) {
    console.error('[redis] ping failed', err);
    return false;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Re-exports for consumers that want to type against the client
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The `Redis` class itself, re-exported so downstream code (services,
 * middleware, tests) can write `import type { Redis } from '../config/redis'`
 * without taking a direct dependency on `@upstash/redis`.
 *
 * This keeps the SDK boundary at `config/redis.ts` — if we ever swap the
 * transport (e.g. to Upstash's GraphQL endpoint or a self-hosted Redis
 * proxy), only this file changes.
 */
export type { Redis } from '@upstash/redis';