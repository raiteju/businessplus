/**
 * @businessplus/api — MongoDB connection management
 *
 * Mongoose connection tuned for two hard constraints:
 *
 *   1. Vercel Functions (Hobby) have a 10-second execution cap. Every
 *      timeout here is under that ceiling, so a Mongo outage surfaces
 *      as a clean error rather than a killed function.
 *
 *   2. MongoDB Atlas M0 free tier caps total connections at ~500. Vercel
 *      can spawn many concurrent function instances, so the per-instance
 *      pool stays deliberately small.
 *
 * Serverless lifecycle:
 *   Vercel reuses a warm function instance for consecutive requests, but
 *   cold-starts a fresh Node process at unpredictable intervals. Caching
 *   the connection on `globalThis` survives module re-evaluation and lets
 *   warm invocations skip the TCP/TLS handshake (~200–500ms on Atlas).
 *
 * Contract:
 *  - `connectDatabase()` is idempotent. Call it from anywhere; concurrent
 *    calls share a single in-flight promise and never double-connect.
 *  - Queries NEVER buffer. `bufferCommands: false` makes a query against
 *    a disconnected client throw immediately instead of hanging for the
 *    full `serverSelectionTimeoutMS`.
 *  - Do NOT call `mongoose.connect()` elsewhere. This file owns the one
 *    and only connection.
 */

import mongoose, { type ConnectOptions, type Mongoose } from 'mongoose';

import { env, isProduction } from './env';

// ─────────────────────────────────────────────────────────────────────────────
// Global singleton cache
//
// `globalThis` (not a module-level `let`) because Vercel may re-evaluate
// the module across warm invocations while keeping the same Node process.
// A plain module-scope variable would reset; a `globalThis` property does
// not.
// ─────────────────────────────────────────────────────────────────────────────

interface MongooseCache {
  conn: Mongoose | null;
  promise: Promise<Mongoose> | null;
}

const globalScope = globalThis as typeof globalThis & {
  __businessplusMongooseCache?: MongooseCache;
};

if (!globalScope.__businessplusMongooseCache) {
  globalScope.__businessplusMongooseCache = { conn: null, promise: null };
}

const cache: MongooseCache = globalScope.__businessplusMongooseCache;

// ─────────────────────────────────────────────────────────────────────────────
// Connection options
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Tunings and why each one exists:
 *
 *   maxPoolSize: 10               — M0-friendly; leave headroom for other clients.
 *   minPoolSize: 0                — No idle sockets when the function is quiet.
 *   serverSelectionTimeoutMS: 5000 — Fail at 5s, not Mongoose's 30s default,
 *                                    so Vercel's 10s cap never gets hit.
 *   socketTimeoutMS: 45000        — Standard; kill hung sockets.
 *   connectTimeoutMS: 10000       — Initial TCP handshake ceiling.
 *   heartbeatFrequencyMS: 10000   — Cheap liveness probe; default is fine.
 *   family: 4                     — Force IPv4; some hosts resolve to IPv6
 *                                    and hang on Atlas SRV lookups.
 *   bufferCommands: false         — Fail fast when disconnected.
 *   autoIndex: false (prod)       — Atlas builds indexes on write; on M0
 *                                    that burns storage. Indexes are created
 *                                    by scripts/seed.ts, not the app.
 *   autoCreate: false (prod)      — Same reasoning; collections are created
 *                                    by the seed script.
 */
const CONNECTION_OPTIONS: ConnectOptions = {
  dbName: env.MONGODB_DB_NAME,
  maxPoolSize: 10,
  minPoolSize: 0,
  serverSelectionTimeoutMS: 5000,
  socketTimeoutMS: 45000,
  connectTimeoutMS: 10000,
  heartbeatFrequencyMS: 10000,
  family: 4,
  bufferCommands: false,
  autoIndex: !isProduction,
  autoCreate: !isProduction,
};

// ─────────────────────────────────────────────────────────────────────────────
// Global Mongoose settings
// ─────────────────────────────────────────────────────────────────────────────

// Reject queries that reference schema fields not defined on the model.
// Prevents silent typos like `{ emial: 'x@y.com' }` from returning everything.
mongoose.set('strictQuery', true);

// ─────────────────────────────────────────────────────────────────────────────
// Connection lifecycle listeners — attached once per Node process
// ─────────────────────────────────────────────────────────────────────────────

mongoose.connection.on('connected', () => {
  console.warn(`[db] connected — ${env.MONGODB_DB_NAME}`);
});

mongoose.connection.on('disconnected', () => {
  console.warn('[db] disconnected');
});

mongoose.connection.on('error', (err: unknown) => {
  console.error('[db] connection error', err);
});

// ─────────────────────────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Establish (or reuse) the MongoDB connection.
 *
 * Safe to call multiple times, including concurrently. All callers share
 * a single in-flight promise. If the in-flight attempt fails, the cache
 * is reset so the next caller retries from scratch.
 */
export async function connectDatabase(): Promise<Mongoose> {
  if (cache.conn) {
    return cache.conn;
  }

  if (!cache.promise) {
    cache.promise = mongoose
      .connect(env.MONGODB_URI, CONNECTION_OPTIONS)
      .catch((err: unknown) => {
        // Reset so the next caller starts a fresh attempt instead of
        // awaiting the same rejected promise forever.
        cache.promise = null;
        console.error('[db] connection attempt failed', err);
        throw err;
      });
  }

  cache.conn = await cache.promise;
  return cache.conn;
}

/**
 * Close the connection and clear the cache.
 *
 * Called from:
 *  - `src/index.ts` on SIGTERM/SIGINT (local dev shutdown)
 *  - Jest teardown (tests/api/)
 *  - NOT called by Vercel Functions — the process is destroyed by the
 *    platform when the instance is evicted.
 */
export async function disconnectDatabase(): Promise<void> {
  if (!cache.conn) {
    return;
  }
  await mongoose.disconnect();
  cache.conn = null;
  cache.promise = null;
}

/**
 * Normalized connection state — friendlier than Mongoose's numeric
 * `readyState`. Consumed by `/health` (Phase 1) and admin analytics.
 */
export type DatabaseState =
  | 'disconnected'
  | 'connected'
  | 'connecting'
  | 'disconnecting';

export function getDatabaseState(): DatabaseState {
  const state = mongoose.connection.readyState;
  if (state === 1) {
    return 'connected';
  }
  if (state === 2) {
    return 'connecting';
  }
  if (state === 3) {
    return 'disconnecting';
  }
  return 'disconnected';
}

/**
 * Boolean form for hot paths where constructing the string is wasteful.
 */
export function isDatabaseConnected(): boolean {
  return mongoose.connection.readyState === 1;
}