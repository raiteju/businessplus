/**
 * @businessplus/worker — environment loader
 *
 * Validates the worker's environment at boot with Zod and fails fast
 * with a readable error if anything required is missing or malformed.
 *
 * WHY A WORKER-SPECIFIC ENV LOADER (NOT IMPORTING THE API'S)
 *
 *   The API's `config/env.ts` validates the full HTTP surface: JWT
 *   secrets, cookie settings, Google OAuth client, Cloudinary keys,
 *   port bindings, Vercel-only vars. None of that applies to the
 *   worker — it has no HTTP server, no auth, no media handling.
 *
 *   Importing the API's loader would:
 *     1. Force the worker to satisfy env vars it will never read
 *        (e.g. `JWT_ACCESS_SECRET`), coupling the worker's bootability
 *        to unrelated subsystems.
 *     2. Bind the worker's env contract to the API's, so any future
 *        API env change would silently affect worker deploys.
 *
 *   So this file declares a minimal, worker-owned set. It imports
 *   nothing from `apps/api`.
 *
 * ENV FILE RESOLUTION
 *
 *   Both `npm run dev` and `npm run start` pass
 *   `--env-file=../../.env` (see `apps/worker/package.json`), so this
 *   module reads from `process.env` without touching `dotenv` — the
 *   values are already present by the time the module loads. This is
 *   the same pattern as `apps/api/src/config/env.ts`.
 *
 *   When the worker runs on Railway/Render, the platform injects env
 *   vars directly; `--env-file` is a no-op in that case (the flag is
 *   present but the file may not exist), and `process.env` is
 *   populated by the platform. To make this safe we treat a missing
 *   `--env-file` as non-fatal — Node 20 only warns if the file is
 *   absent, it does not crash.
 *
 * VALIDATION POSTURE
 *
 *   - Required vars have no default and no `.optional()` — a missing
 *     value produces a Zod error listing exactly what is wrong.
 *   - Optional vars have sensible defaults so a dev environment needs
 *     to set as little as possible.
 *   - The parsed `env` object is exported as a frozen, readonly
 *     constant. All downstream code reads from `env`, never from
 *     `process.env` directly. That keeps type safety real (no
 *     `string | undefined` leaking into business logic) and gives
 *     a single source of truth for defaults.
 *
 * FAILURE MODE
 *
 *   On validation failure we print a human-readable summary and then
 *   `process.exit(1)`. There is no "continue with defaults" path for
 *   required vars — a worker started without a Mongo URI or Redis URL
 *   would connect nowhere and consume jobs it cannot process.
 *   Failing to start is the correct posture.
 *
 * ESM import note:
 *   `z` is a value import (the schema builders). `z.infer` is used
 *   for the exported type. Same pattern as `apps/api/src/config/env.ts`.
 */

import { z } from 'zod';

// ─────────────────────────────────────────────────────────────────────────────
// Schema
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The raw schema. Values arrive as strings from `process.env` (or the
 * `--env-file` parser), so every field starts as a string and is
 * coerced into its target type. Defaults are applied AFTER coercion.
 *
 * `MONGODB_URI` is validated by shape (must start with `mongodb://`
 * or `mongodb+srv://`) rather than a full parser — catching the
 * common "pasted the wrong URL" mistake without pulling in a driver.
 */
const envSchema = z.object({
  // ── Runtime ──
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),

  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),

  // ── Mongo ──
  MONGODB_URI: z
    .string()
    .min(1, 'MONGODB_URI is required')
    .refine(
      (v) => v.startsWith('mongodb://') || v.startsWith('mongodb+srv://'),
      { message: 'MONGODB_URI must start with mongodb:// or mongodb+srv://' },
    ),

  MONGODB_DB_NAME: z.string().min(1, 'MONGODB_DB_NAME is required'),

  // ── Queue (BullMQ / ioredis over TLS) ──
  WORKER_REDIS_URL: z
    .string()
    .min(1, 'WORKER_REDIS_URL is required')
    .refine((v) => v.startsWith('rediss://') || v.startsWith('redis://'), {
      message:
        'WORKER_REDIS_URL must be a redis:// or rediss:// URL (TCP — ' +
        'NOT the Upstash HTTP REST URL).',
    }),

  // ── Worker tuning ──
  /**
   * How many jobs a single worker process handles concurrently.
   *
   *   1  → strictly sequential, easiest to reason about; the correct
   *        default for a POC running on a single small instance.
   *   >1 → concurrent; increases throughput but also multiplies DB
   *        and Redis connection pressure. Bump only when the DB
   *        connection pool can absorb it.
   */
  WORKER_CONCURRENCY: z.coerce
    .number()
    .int()
    .min(1, 'WORKER_CONCURRENCY must be >= 1')
    .max(50, 'WORKER_CONCURRENCY must be <= 50')
    .default(1),

  /**
   * When true, the worker logs each BullMQ job event (started,
   * completed, failed) at info level. When false, only failures and
   * the summary line per job are logged. Useful for quieting noisy
   * local dev loops.
   */
  WORKER_VERBOSE_JOB_LOGS: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});

// ─────────────────────────────────────────────────────────────────────────────
// Parse + export
// ─────────────────────────────────────────────────────────────────────────────

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues
    .map((issue) => {
      const path = issue.path.join('.') || '(root)';
      return `  - ${path}: ${issue.message}`;
    })
    .join('\n');

  console.error(
    '\n[worker] Environment validation failed. Fix the following and restart:\n' +
      `${issues}\n`,
  );
  process.exit(1);
}

/**
 * The validated, immutable worker environment.
 *
 * Downstream code imports `env` and reads typed fields directly —
 * no `process.env.X ?? 'fallback'` scattered through the codebase,
 * no `string | undefined` reaching business logic. Adding a new env
 * var is a one-line change here plus the type inference below.
 */
export const env = Object.freeze(parsed.data);

/**
 * The inferred type of the parsed env. Useful for test fixtures that
 * construct a fake env object.
 */
export type WorkerEnv = z.infer<typeof envSchema>;