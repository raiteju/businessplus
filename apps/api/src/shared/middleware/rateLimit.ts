/**
 * @businessplus/api -- fixed-window rate limiter
 *
 * WHY KEYED BY EMAIL / USER, NOT BY IP
 *
 *   The web app calls this API from the Next.js server (Server
 *   Components and Server Actions via `next/headers`). Every end user's
 *   request therefore reaches the API from the SAME source IP -- the
 *   web server's. A per-IP limit would put all users in one bucket and
 *   lock everyone out the moment ten people log in within 15 minutes.
 *
 *   So each limiter picks a key that identifies the real subject:
 *     - 'email' -- the normalized `email` from the validated body. Used
 *                  on login and forgot-password: stops brute force and
 *                  reset-email bombing against one account.
 *     - 'user'  -- `req.user.userId`. Used on authenticated writes such
 *                  as quote-request submission.
 *     - 'ip'    -- the visitor IP (see CLIENT IP below). Used on register.
 *   If the chosen key is missing, the limiter falls back to the IP.
 *
 * CLIENT IP
 *
 *   The web server sends the visitor's IP in `x-bp-client-ip` together
 *   with `x-bp-internal-secret`. The header is trusted ONLY when the
 *   secret matches `INTERNAL_API_SECRET` (constant-time compare);
 *   otherwise anyone could spoof it to dodge limits. Without a valid
 *   secret the limiter uses `req.ip`.
 *
 * ORDERING
 *
 *   An 'email' limiter reads `req.body.email`, so it MUST be mounted
 *   AFTER `validateBody(...)`. A 'user' limiter MUST be mounted AFTER
 *   `authenticate`.
 *
 * STORE
 *
 *   Upstash Redis (HTTP) when configured: INCR on a key that embeds the
 *   window index, EXPIRE on first hit. Works across Vercel function
 *   instances. When Redis is not configured (local dev) or a Redis call
 *   fails, an in-process Map is used instead. The in-memory store is
 *   per-instance, which is acceptable for dev and as a degraded mode --
 *   the limiter fails OPEN on store errors rather than blocking logins.
 *
 * RESPONSE
 *
 *   Sets `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`
 *   on every limited request. On rejection: `Retry-After` plus a 429
 *   `ApiError` (code `RATE_LIMITED`) passed to the error handler, so
 *   the standard `{ success: false, data: null, message }` envelope
 *   is preserved.
 */

import { timingSafeEqual } from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import { env } from '../../config/env';
import { tryGetRedisClient } from '../../config/redis';
import { ApiError } from '../core/ApiError';

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

export type RateLimitKeySource = 'email' | 'user' | 'ip';

export interface RateLimitOptions {
  /** Short bucket name, unique per limiter, e.g. 'auth-login'. */
  readonly name: string;
  readonly windowSeconds: number;
  readonly max: number;
  readonly keyBy: RateLimitKeySource;
  /** Message returned with the 429. */
  readonly message?: string;
}

interface HitResult {
  readonly count: number;
  readonly resetAtMs: number;
}

// -----------------------------------------------------------------------------
// In-memory fallback store
// -----------------------------------------------------------------------------

const memoryStore = new Map<string, HitResult>();
const MEMORY_PRUNE_THRESHOLD = 5000;

function hitMemory(key: string, resetAtMs: number): HitResult {
  const now = Date.now();

  if (memoryStore.size > MEMORY_PRUNE_THRESHOLD) {
    for (const [k, v] of memoryStore) {
      if (v.resetAtMs <= now) {
        memoryStore.delete(k);
      }
    }
  }

  const existing = memoryStore.get(key);
  const next: HitResult =
    existing && existing.resetAtMs > now
      ? { count: existing.count + 1, resetAtMs: existing.resetAtMs }
      : { count: 1, resetAtMs };
  memoryStore.set(key, next);
  return next;
}

// -----------------------------------------------------------------------------
// Store dispatch
// -----------------------------------------------------------------------------

let warnedAboutRedisFailure = false;

async function hit(key: string, windowSeconds: number): Promise<HitResult> {
  const windowMs = windowSeconds * 1000;
  const windowIndex = Math.floor(Date.now() / windowMs);
  const resetAtMs = (windowIndex + 1) * windowMs;
  const windowKey = `rl:${key}:${windowIndex}`;

  const redis = tryGetRedisClient();
  if (redis) {
    try {
      const count = await redis.incr(windowKey);
      if (count === 1) {
        await redis.expire(windowKey, windowSeconds);
      }
      return { count, resetAtMs };
    } catch (err) {
      if (!warnedAboutRedisFailure) {
        warnedAboutRedisFailure = true;
        console.error('[rateLimit] redis failed -- using in-memory store', err);
      }
    }
  }

  return hitMemory(windowKey, resetAtMs);
}

// -----------------------------------------------------------------------------
// Key resolution
// -----------------------------------------------------------------------------

function readBodyEmail(req: Request): string | null {
  const body: unknown = req.body;
  if (typeof body !== 'object' || body === null) {
    return null;
  }
  const email = (body as Record<string, unknown>).email;
  if (typeof email !== 'string') {
    return null;
  }
  const normalized = email.trim().toLowerCase();
  return normalized.length > 0 ? normalized : null;
}

export const CLIENT_IP_HEADER = 'x-bp-client-ip';
export const INTERNAL_SECRET_HEADER = 'x-bp-internal-secret';

function secretMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Visitor IP: the web-forwarded header when the shared secret checks
 * out, otherwise the socket/proxy IP Express resolved.
 */
export function resolveClientIp(req: Request): string {
  const expected = env.INTERNAL_API_SECRET;
  const provided = req.get(INTERNAL_SECRET_HEADER);
  const forwarded = req.get(CLIENT_IP_HEADER)?.trim();
  if (expected && provided && forwarded && secretMatches(provided, expected)) {
    return forwarded;
  }
  return req.ip ?? 'unknown';
}

function resolveSubject(req: Request, keyBy: RateLimitKeySource): string {
  if (keyBy === 'email') {
    const email = readBodyEmail(req);
    if (email) {
      return `email:${email}`;
    }
  } else if (keyBy === 'user') {
    const userId = req.user?.userId;
    if (userId) {
      return `user:${userId}`;
    }
  }
  return `ip:${resolveClientIp(req)}`;
}

// -----------------------------------------------------------------------------
// Middleware factory
// -----------------------------------------------------------------------------

export function rateLimit(options: RateLimitOptions): RequestHandler {
  const { name, windowSeconds, max, keyBy } = options;
  const message =
    options.message ?? 'Too many requests. Please wait a moment and try again.';

  return (req, res, next): void => {
    const subject = resolveSubject(req, keyBy);

    hit(`${name}:${subject}`, windowSeconds)
      .then(({ count, resetAtMs }) => {
        const resetSeconds = Math.max(1, Math.ceil((resetAtMs - Date.now()) / 1000));
        res.setHeader('RateLimit-Limit', String(max));
        res.setHeader('RateLimit-Remaining', String(Math.max(0, max - count)));
        res.setHeader('RateLimit-Reset', String(resetSeconds));

        if (count > max) {
          res.setHeader('Retry-After', String(resetSeconds));
          next(
            ApiError.tooManyRequests(message, {
              code: 'RATE_LIMITED',
              metadata: { limiter: name, keyBy, max, windowSeconds },
            }),
          );
          return;
        }

        next();
      })
      .catch((err: unknown) => {
        // Fail open: a limiter bug must never block a legitimate login.
        console.error('[rateLimit] unexpected error -- allowing request', err);
        next();
      });
  };
}
