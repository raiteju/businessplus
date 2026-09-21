/**
 * @businessplus/api — Vercel Functions entrypoint
 *
 * Every request to the deployed API lands here, regardless of path.
 * `vercel.json` rewrites `/(.*)` → `/api/index`, so this single function
 * is the only deployed endpoint. Path-based dispatch is handled inside
 * Express (Phase 1, File ~15).
 *
 * Current state: PLACEHOLDER.
 *   This file returns a static JSON health payload so the deployment
 *   pipeline can be exercised end-to-end before Express lands. It has
 *   no routing, no middleware, no database access.
 *
 * Phase 1 will replace the body with a two-line delegation:
 *
 *   import app from '../src/app';
 *   export default app;
 *
 * Vercel's Node.js runtime accepts an Express app directly — it's
 * a `(req, res) => void` handler under the hood, which is exactly
 * what an `http.Server` listener is.
 *
 * Contract:
 *  - No Express import yet. `express` isn't installed; that happens
 *    when `src/app.ts` is written.
 *  - Types come from `node:http`, provided by `@types/node` (declared
 *    in `apps/api/package.json` devDependencies).
 *  - Runtime: `nodejs20.x` per `vercel.json`. No edge runtime —
 *    Mongoose, ioredis, and BullMQ all require full Node APIs.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';

// ─────────────────────────────────────────────────────────────────────────────
// Constants — mirrored from `src/index.ts` placeholder so that once both
// files are removed in Phase 1, no coordination is needed between them.
// ─────────────────────────────────────────────────────────────────────────────

const API_WORKSPACE_NAME = '@businessplus/api' as const;
const API_VERSION = '0.1.0' as const;
const API_BUILD_STAGE = 'skeleton' as const;

// ─────────────────────────────────────────────────────────────────────────────
// Response payload
// ─────────────────────────────────────────────────────────────────────────────

interface HealthPayload {
  readonly success: true;
  readonly data: {
    readonly workspace: typeof API_WORKSPACE_NAME;
    readonly version: typeof API_VERSION;
    readonly stage: typeof API_BUILD_STAGE;
    readonly message: string;
  };
  readonly message: string;
}

function buildHealthPayload(): HealthPayload {
  return {
    success: true,
    data: {
      workspace: API_WORKSPACE_NAME,
      version: API_VERSION,
      stage: API_BUILD_STAGE,
      message:
        'Vercel function is live. Phase 1 will replace this placeholder with the Express app.',
    },
    message: 'BusinessPlus API — placeholder health check',
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Vercel function handler
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Vercel Node runtime invokes the default export as an HTTP listener:
 * the same `(req, res) => void` signature Node's `http.createServer`
 * expects. `_req` is unused today (the placeholder ignores the path)
 * and is `_`-prefixed to satisfy `noUnusedParameters`.
 *
 * Returning `void` (not a Promise) is correct for the Node runtime —
 * Vercel waits for `res.end()` internally.
 */
export default function handler(_req: IncomingMessage, res: ServerResponse): void {
  const payload = buildHealthPayload();
  const body = JSON.stringify(payload);

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-BusinessPlus-Stage', API_BUILD_STAGE);
  res.end(body);
}