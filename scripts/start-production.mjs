/**
 * BusinessPlus — production start for a single host (Render Free).
 *
 * Render's free plan has no background-worker service, so the API alone was
 * deployed and the BullMQ worker never ran in production: quote requests were
 * saved but never matched to providers, and no notifications or maintenance
 * jobs (expiries, digests, auto-complete) ran.
 *
 * This launcher runs BOTH in one Render web service, as two separate
 * processes (never one process — each has its own DB connection, shutdown
 * handling and logger):
 *
 *   apps/api     tsx src/index.ts   (serves HTTP on $PORT)
 *   apps/worker  tsx src/index.ts   (consumes the BullMQ queues)
 *
 * Behaviour:
 *   - Both read their settings from the environment Render provides
 *     (no .env file is used in production).
 *   - If either process exits, the other is stopped and the launcher exits
 *     with the same code, so Render restarts the whole service — never a
 *     half-running API without its worker.
 *   - SIGTERM / SIGINT (Render deploys and restarts) are passed to both,
 *     so each closes its connections cleanly.
 *   - RUN_WORKER=false starts the API only (for example once the worker
 *     moves to its own paid service).
 *
 * Start command on Render:   node scripts/start-production.mjs
 */

import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runWorker = (process.env.RUN_WORKER ?? 'true').toLowerCase() !== 'false';

/**
 * Run tsx's CLI with this same Node binary rather than through `npx`: npx
 * would add an extra Node process per app, and memory is tight on the
 * free plan (512 MB). Falls back to npx if tsx's CLI cannot be resolved.
 */
function tsxCommand() {
  try {
    const cli = createRequire(path.join(root, 'package.json')).resolve('tsx/cli');
    return { cmd: process.execPath, args: [cli, 'src/index.ts'] };
  } catch {
    return { cmd: 'npx', args: ['tsx', 'src/index.ts'] };
  }
}

/** @type {Map<string, import('node:child_process').ChildProcess>} */
const children = new Map();
let stopping = false;
/** Exit code of the first stop: a crash keeps its non-zero code. */
let finalCode = 0;

function start(name, dir) {
  const { cmd, args } = tsxCommand();
  const child = spawn(cmd, args, {
    cwd: path.join(root, dir),
    env: process.env,
    stdio: 'inherit',
  });
  children.set(name, child);

  child.on('exit', (code, signal) => {
    children.delete(name);
    console.log(`[start] ${name} exited (code=${code ?? 'null'}, signal=${signal ?? 'none'})`);
    // A process that stops on its own (not asked to) is a failure, even with code 0.
    stopAll(stopping ? 0 : code || 1);
  });

  child.on('error', (err) => {
    console.error(`[start] could not start ${name}: ${err.message}`);
    stopAll(1);
  });

  console.log(`[start] ${name} started (pid ${child.pid})`);
}

function stopAll(exitCode) {
  if (!stopping) {
    stopping = true;
    finalCode = exitCode;
    for (const child of children.values()) child.kill('SIGTERM');
  }
  if (children.size === 0) process.exit(finalCode);
}

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    console.log(`[start] ${sig} received, stopping`);
    stopAll(0);
  });
}

start('api', 'apps/api');
if (runWorker) start('worker', 'apps/worker');
else console.log('[start] RUN_WORKER=false: worker not started');
