/**
 * @businessplus/api — BullMQ producer
 *
 * The API-side enqueue path for background jobs. Runs on Vercel
 * Functions and enqueues work onto BullMQ queues consumed by the
 * separate worker app (`apps/worker`).
 *
 * WHY THIS EXISTS SEPARATELY FROM `config/redis.ts`
 *
 *   `config/redis.ts` owns the `@upstash/redis` HTTP client used for
 *   cache reads/writes. That client speaks REST, not the Redis wire
 *   protocol, so it cannot enqueue BullMQ jobs — BullMQ requires a
 *   persistent TCP connection with pub/sub for blocking reads.
 *
 *   This file therefore owns a separate TCP connection via `ioredis`.
 *   The two connections are intentionally distinct:
 *     - HTTP cache: short-lived, stateless, no reconnection concerns.
 *     - TCP queue producer: long-lived within a warm function
 *       instance, reconnects on Redis blips, TLS to Upstash.
 *
 * SERVERLESS CONNECTION LIFECYCLE
 *
 *   On Vercel, a function invocation runs in a process that may be
 *   frozen and reused ("warm") or discarded ("cold"). We therefore:
 *
 *     1. Create the BullMQ Queue lazily on first enqueue.
 *     2. Cache it on `globalThis` so warm invocations reuse the same
 *        underlying ioredis socket.
 *     3. Let ioredis auto-reconnect on transient failures — BullMQ
 *        producers tolerate reconnects without losing queue state.
 *
 *   Cold-start cost is one TLS handshake (~50–100ms to Upstash). That
 *   is acceptable on a background-job enqueue path, and the warm path
 *   pays nothing.
 *
 * WHY A SHARED CONNECTION ACROSS QUEUES
 *
 *   BullMQ permits multiple `Queue` instances to share one ioredis
 *   connection, and each instance creates its own connection when
 *   given options rather than an instance. To keep one TCP socket per
 *   warm process we cache one `Queue` per queue name and let BullMQ
 *   pool internally. If publish throughput ever becomes a bottleneck,
 *   promote the cache to a per-QueueName map of ioredis instances.
 *
 * ENV VAR — `WORKER_REDIS_URL`
 *
 *   Must be a `rediss://` URL (TLS) to Upstash — e.g.
 *     rediss://default:PASSWORD@region.upstash.io:6379
 *
 *   Note that Upstash exposes a different URL for HTTP vs TCP. The
 *   REST URL (used by `config/redis.ts`) will not work here; the
 *   connection will hang trying to speak the Redis wire protocol to
 *   an HTTP port. The env var is intentionally distinct so a typo
 *   surfaces as "missing env var" rather than "silent hang".
 *
 * IDEMPOTENCY
 *
 *   Every enqueue call requires an `idempotencyKey`, which is passed
 *   to BullMQ as the job's `jobId`. BullMQ treats a duplicate `jobId`
 *   as a no-op when the existing job is still queued/active/delayed,
 *   so retries of the API call do not double-enqueue. Once a job
 *   completes, its id is removed (via `removeOnComplete`) and the key
 *   can be reused — so callers should derive the key from a stable
 *   business identifier (e.g. `quoteRequestId`) not a random UUID.
 *
 *   The BullMQ key namespace uses `:` as its delimiter, so
 *   `idempotencyKey` must NOT contain a colon. This file validates
 *   the constraint and throws a clear error rather than letting the
 *   collision surface as mysteriously merged jobs in Redis.
 *
 *   The contract type `Job<T>` in `@businessplus/shared-types` names
 *   this field `idempotencyKey`; this file is the mapping layer
 *   between that wire concept and BullMQ's `jobId`.
 *
 * ESM import note:
 *   BullMQ ships both CJS and ESM. `Queue` is a value export, so a
 *   normal `import` works. `JobsOptions` is a type-only import — no
 *   runtime access, safe under `verbatimModuleSyntax`.
 */

import { Queue } from 'bullmq';

import type { JobsOptions } from 'bullmq';
import type {
  JobName,
  JobPayloadMap,
  QueueName,
} from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Global cache
//
// Vercel reuses the Node process across warm invocations. Caching
// Queue instances on `globalThis` means warm hits skip both the
// ioredis handshake and the BullMQ Queue construction. Cold instances
// pay both once. The `__businessplus` prefix reduces collision risk
// with any other library that also stashes state on `globalThis`.
// ─────────────────────────────────────────────────────────────────────────────

interface QueueCache {
  __businessplusBullQueues__?: Map<QueueName, Queue>;
}

const globalScope = globalThis as unknown as QueueCache;

// ─────────────────────────────────────────────────────────────────────────────
// Env resolution
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Resolve the TCP Redis URL for the queue. Read lazily (at first
 * enqueue), not at module import time, so tests can set the env var
 * after importing this module.
 *
 * Throws loudly if missing or empty — the alternative is a stack of
 * silent ioredis connection errors that point at the symptom rather
 * than the cause.
 */
function getRedisUrl(): string {
  const url = process.env.WORKER_REDIS_URL;
  if (url === undefined || url.length === 0) {
    throw new Error(
      'WORKER_REDIS_URL is not set. BullMQ producer requires a ' +
        'rediss:// URL pointing at Upstash (TCP, not HTTP). ' +
        'See handoff §8 for the env var contract.',
    );
  }
  return url;
}

// ─────────────────────────────────────────────────────────────────────────────
// Queue name derivation
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Extract the queue name from a job name.
 *
 * The convention is `<queue>.<action>` (see `JobName` in
 * `@businessplus/shared-types`). So `matching.distribute_lead` lives
 * on the `matching` queue. Deriving rather than requiring the caller
 * to pass both prevents the class of bug where a job is enqueued on
 * the wrong queue and never consumed.
 *
 * Throws if the name has no dot — that would be a contract violation
 * caught at the call site, not a runtime hazard for well-typed code.
 */
function queueNameFor(jobName: JobName): QueueName {
  const dot = jobName.indexOf('.');
  if (dot <= 0) {
    throw new Error(
      `BullMQ producer: job name '${jobName}' does not follow the ` +
        `'<queue>.<action>' convention. See JobName in shared-types.`,
    );
  }
  return jobName.slice(0, dot) as QueueName;
}

// ─────────────────────────────────────────────────────────────────────────────
// Queue construction (lazy, cached)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Return (and lazily create) the `Queue` instance for a queue name.
 *
 * The connection is configured inline via BullMQ's `connection`
 * option, passing a URL plus the BullMQ-mandated
 * `maxRetriesPerRequest: null`. The `null` is not optional — ioredis's
 * default (20) causes BullMQ's blocking commands to error out during
 * reconnects, and BullMQ refuses to start without it.
 *
 * We do NOT set `enableReadyCheck: false` because Queue producers do
 * not issue blocking commands; only Worker instances need that flag.
 * Producers can rely on the default ready-check behaviour.
 */
function getQueue(queueName: QueueName): Queue {
  const cache = (globalScope.__businessplusBullQueues__ ??= new Map());
  const existing = cache.get(queueName);
  if (existing !== undefined) {
    return existing;
  }

  const queue = new Queue(queueName, {
    connection: {
      url: getRedisUrl(),
      // BullMQ requires this on the underlying ioredis connection.
      maxRetriesPerRequest: null,
    },
    defaultJobOptions: {
      // Match the "at-least-once, bounded retry" posture used elsewhere
      // in the platform. Three attempts with exponential backoff gives
      // transient DB / network blips a chance to resolve without
      // amplifying a hard failure into a retry storm.
      attempts: 3,
      backoff: { type: 'exponential', delay: 2000 },
      // Keep completed jobs briefly for observability, then drop them.
      // Without `removeOnComplete`, Redis accumulates every job ever
      // enqueued — a slow leak that only becomes visible when Redis
      // runs out of memory months later.
      removeOnComplete: { age: 24 * 3600, count: 1000 },
      // Failed jobs stay longer (7 days) so an operator can inspect
      // what went wrong, then auto-expire.
      removeOnFail: { age: 7 * 24 * 3600 },
    },
  });

  cache.set(queueName, queue);
  return queue;
}

// ─────────────────────────────────────────────────────────────────────────────
// Public enqueue API
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Per-call options for `enqueue`. Deliberately narrow — we expose only
 * the BullMQ knobs we actually use. Adding more is a one-line change
 * to the mapping below.
 */
/**
 * Upper bound on one `queue.add`. The connection uses
 * `maxRetriesPerRequest: null`, so when Redis is unreachable (DNS
 * failure, deleted database, network down) `add` waits FOREVER --
 * that froze quote submission past the web app's 10s timeout. Every
 * caller already treats an enqueue failure as non-fatal and logs it,
 * so failing fast here lets the request finish normally.
 */
const ENQUEUE_TIMEOUT_MS = 3000;

function withTimeout<T>(promise: Promise<T>, jobName: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(
        new Error(
          `BullMQ producer: enqueue of '${jobName}' timed out after ` +
            `${ENQUEUE_TIMEOUT_MS}ms -- is WORKER_REDIS_URL reachable?`,
        ),
      );
    }, ENQUEUE_TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  });
}

export interface EnqueueOptions {
  /**
   * Stable key used as BullMQ's `jobId`. Retrying an API call with
   * the same key while the existing job is still pending is a no-op.
   * Derive this from a business identifier (e.g. quoteRequestId),
   * not a random value, or idempotency is defeated.
   *
   * MUST NOT contain `:` — that character is BullMQ's internal key
   * delimiter. Use `-` or `_` as a separator instead. Validated below.
   */
  readonly idempotencyKey: string;

  /**
   * Delay before the worker picks the job up, in milliseconds.
   * Omit for immediate processing. Used for scheduled sweeps
   * (Phase 12) but harmless for the Phase 7 matching flow.
   */
  readonly delayMs?: number;

  /**
   * BullMQ priority. Lower number = higher priority (1 is highest).
   * Omit to use the default (0, which means "no priority"). Reserved
   * for future work; not used by Phase 7.
   */
  readonly priority?: number;

  /**
   * Override the default attempts count for this job. Defaults to 3
   * (set in `defaultJobOptions` above).
   */
  readonly attempts?: number;
}

/**
 * Enqueue a job on the appropriate queue.
 *
 * Returns the BullMQ job id (which is the caller-supplied
 * `idempotencyKey`). TypeScript enforces that `payload` matches the
 * payload shape for the given `name` — an incorrect pairing is a
 * compile error at the call site.
 *
 * Does NOT catch errors from BullMQ. A Redis outage will propagate
 * up to the caller, which must decide whether to fail the surrounding
 * request or log-and-continue. The submission flow treats matching
 * enqueue failures as non-fatal; that policy lives in the service
 * layer, not here.
 */
export async function enqueue<T extends JobName>(
  name: T,
  payload: JobPayloadMap[T],
  options: EnqueueOptions,
): Promise<string> {
  if (options.idempotencyKey.includes(':')) {
    throw new Error(
      `BullMQ producer: idempotencyKey '${options.idempotencyKey}' ` +
        `contains ':' which is BullMQ's internal key delimiter. ` +
        `Use '-' or '_' as a separator instead.`,
    );
  }
  if (options.idempotencyKey.length === 0) {
    throw new Error('BullMQ producer: idempotencyKey must not be empty.');
  }

  const queue = getQueue(queueNameFor(name));

  const jobOpts: JobsOptions = {
    jobId: options.idempotencyKey,
    ...(options.delayMs !== undefined ? { delay: options.delayMs } : {}),
    ...(options.priority !== undefined ? { priority: options.priority } : {}),
    ...(options.attempts !== undefined ? { attempts: options.attempts } : {}),
  };

  const job = await withTimeout(queue.add(name, payload, jobOpts), name);

  // BullMQ always assigns an id when we supply `jobId`, so `job.id`
  // is non-null in practice. Falling back to the input key makes the
  // return type a plain `string` without a defensive throw.
  return job.id ?? options.idempotencyKey;
}

/**
 * Close all cached queues and release their connections.
 *
 * Intended for graceful shutdown in local dev (`process.on('SIGINT')`)
 * and for tests that want to release Redis sockets between runs. On
 * Vercel, do NOT call this — the platform manages process lifetime,
 * and closing a cached connection mid-warm would defeat the cache.
 */
export async function closeQueues(): Promise<void> {
  const cache = globalScope.__businessplusBullQueues__;
  if (cache === undefined) {
    return;
  }
  const queues = Array.from(cache.values());
  cache.clear();
  await Promise.all(queues.map((q) => q.close()));
}