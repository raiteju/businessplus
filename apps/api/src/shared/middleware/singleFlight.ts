/**
 * @businessplus/api -- single-flight guard (one in-flight request per user)
 *
 * WHY THIS EXISTS
 *
 *   Some writes read state, do slow work, and only clear that state at
 *   the end. `submitCartAsQuoteRequest` is the clearest case: it loads
 *   the cart, validates and moderates every item, creates the quote
 *   request, enqueues matching, and only THEN deletes the cart. A
 *   double-click or a network retry can start a second request before
 *   the first deletes the cart -- both see the same cart and the
 *   customer gets two quote requests (and providers get the lead
 *   twice). Checkout has the same shape (two pending orders).
 *
 *   This guard lets exactly one such request per user (per lock name)
 *   run at a time. A concurrent duplicate gets 409
 *   `REQUEST_IN_PROGRESS` immediately; once the first finishes, the
 *   lock is released and normal requests work again. The second
 *   attempt then sees the real post-state (e.g. "cart is empty").
 *
 * WHAT IT IS NOT
 *
 *   Not a response cache: it does not replay the first response.
 *   Payment calls already carry `PayPal-Request-Id`, webhooks dedupe by
 *   event id, and matching jobs are keyed per quote request -- the gap
 *   this closes is purely the concurrent window.
 *
 * ORDERING
 *
 *   Mount AFTER `authenticate` (keys on `req.user.userId`). A request
 *   without a user passes through untouched.
 *
 * STORE
 *
 *   Upstash Redis when configured (`SET NX EX`, works across Vercel
 *   instances); in-process Map otherwise (dev). The lock has a TTL so a
 *   crashed request can never hold it forever. Fails OPEN on store
 *   errors -- a broken lock must not block legitimate submissions.
 */

import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import { tryGetRedisClient } from '../../config/redis';
import { ApiError } from '../core/ApiError';

export interface SingleFlightOptions {
  /** Lock name, shared by every route that must not overlap, e.g. 'checkout'. */
  readonly name: string;
  /** Upper bound on how long one request may hold the lock. */
  readonly ttlSeconds: number;
  readonly message?: string;
}

// -----------------------------------------------------------------------------
// In-memory fallback
// -----------------------------------------------------------------------------

const memoryLocks = new Map<string, { token: string; expiresAtMs: number }>();

function acquireMemory(key: string, token: string, ttlSeconds: number): boolean {
  const now = Date.now();
  const existing = memoryLocks.get(key);
  if (existing && existing.expiresAtMs > now) {
    return false;
  }
  memoryLocks.set(key, { token, expiresAtMs: now + ttlSeconds * 1000 });
  return true;
}

function releaseMemory(key: string, token: string): void {
  if (memoryLocks.get(key)?.token === token) {
    memoryLocks.delete(key);
  }
}

// -----------------------------------------------------------------------------
// Store dispatch
// -----------------------------------------------------------------------------

async function acquire(key: string, token: string, ttlSeconds: number): Promise<boolean> {
  const redis = tryGetRedisClient();
  if (redis) {
    try {
      const result = await redis.set(key, token, { nx: true, ex: ttlSeconds });
      return result === 'OK';
    } catch (err) {
      console.error('[singleFlight] redis acquire failed -- using memory', err);
    }
  }
  return acquireMemory(key, token, ttlSeconds);
}

async function release(key: string, token: string): Promise<void> {
  releaseMemory(key, token);
  const redis = tryGetRedisClient();
  if (redis) {
    try {
      // Only delete our own lock. Get-then-del is not atomic, but the
      // worst case is releasing a lock a TTL early -- acceptable here.
      const current = await redis.get<string>(key);
      if (current === token) {
        await redis.del(key);
      }
    } catch (err) {
      console.error('[singleFlight] redis release failed -- TTL will expire it', err);
    }
  }
}

// -----------------------------------------------------------------------------
// Middleware factory
// -----------------------------------------------------------------------------

export function singleFlight(options: SingleFlightOptions): RequestHandler {
  const { name, ttlSeconds } = options;
  const message =
    options.message ??
    'This request is already being processed. Please wait a moment.';

  return (req, res, next): void => {
    const userId = req.user?.userId;
    if (!userId) {
      next();
      return;
    }

    const key = `sf:${name}:${userId}`;
    const token = randomUUID();

    acquire(key, token, ttlSeconds)
      .then((acquired) => {
        if (!acquired) {
          next(
            ApiError.conflict(message, {
              code: 'REQUEST_IN_PROGRESS',
              metadata: { lock: name },
            }),
          );
          return;
        }

        let released = false;
        const releaseOnce = (): void => {
          if (released) {
            return;
          }
          released = true;
          void release(key, token);
        };
        // Release ONLY when the response is actually sent. NOT on 'close':
        // if the client disconnects (e.g. a browser timeout), the handler
        // is still running, and releasing early would let a retry run
        // concurrently -- exactly the duplicate this guard exists to stop.
        // If 'finish' never fires, the TTL frees the lock.
        res.on('finish', releaseOnce);

        next();
      })
      .catch((err: unknown) => {
        console.error('[singleFlight] unexpected error -- allowing request', err);
        next();
      });
  };
}
