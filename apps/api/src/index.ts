/**
 * @businessplus/api — local dev bootstrap
 *
 * This file runs ONLY in local development. It is imported by
 * `npm run dev` (see apps/api/package.json → scripts.dev).
 *
 * Vercel does NOT execute this file. The deployed entrypoint is
 * apps/api/api/index.ts, which imports the Express app singleton
 * from ./app and lets the Vercel Node runtime invoke it directly.
 *
 * Responsibilities here:
 *   1. Connect to MongoDB (unless the URI is a placeholder — see below).
 *   2. Start the HTTP server on env.PORT.
 *   3. Install SIGTERM/SIGINT handlers for graceful shutdown.
 *   4. Install crash handlers for unhandled rejections/exceptions.
 *
 * Placeholder-DB escape hatch:
 *   If MONGODB_URI still contains the placeholder tokens from
 *   .env.example ('<username>' or '<password>'), boot skips the DB
 *   connect and logs a warning. This lets us smoke-test the HTTP
 *   layer (routing, logging, error envelopes, 404 fallthrough)
 *   before a real database is provisioned.
 *
 *   The branch auto-deactivates once a real URI is set. It exists
 *   only to unblock Phase 1 validation. Phase 2 (auth) will rewrite
 *   this file with real DB-required boot semantics.
 */

import type { Server } from 'node:http';

import { app } from './app';
import { connectDatabase, disconnectDatabase } from './config/database';
import { env } from './config/env';
import { baseLogger } from './shared/middleware/requestContext';

// ─────────────────────────────────────────────────────────────────────────────
// Shutdown budget
// ─────────────────────────────────────────────────────────────────────────────

/**
 * After receiving a shutdown signal, wait this long for in-flight
 * requests to finish before forcibly closing their sockets.
 */
const SHUTDOWN_GRACE_MS = 10_000;

/**
 * Hard ceiling on total shutdown duration. If we somehow haven't exited
 * by this point (a hung DB disconnect, a stuck socket), kill the process.
 * Set higher than SHUTDOWN_GRACE_MS to give the graceful phase a chance.
 */
const SHUTDOWN_HARD_KILL_MS = 15_000;

// ─────────────────────────────────────────────────────────────────────────────
// Placeholder detection
// ─────────────────────────────────────────────────────────────────────────────

function isPlaceholderMongoUri(uri: string): boolean {
  return uri.includes('<username>') || uri.includes('<password>');
}

// ─────────────────────────────────────────────────────────────────────────────
// Module-scope state
// ─────────────────────────────────────────────────────────────────────────────

let server: Server | null = null;
let shuttingDown = false;
let databaseConnected = false;

// ─────────────────────────────────────────────────────────────────────────────
// Boot
// ─────────────────────────────────────────────────────────────────────────────

async function start(): Promise<void> {
  baseLogger.info(
    { env: env.NODE_ENV, port: env.PORT, pid: process.pid },
    'booting API',
  );

  // ── 1. MongoDB ────────────────────────────────────────────────────────────

  if (isPlaceholderMongoUri(env.MONGODB_URI)) {
    baseLogger.warn(
      'MONGODB_URI contains placeholder tokens (<username>/<password>) — skipping DB connect. Set a real URI to enable persistence.',
    );
  } else {
    try {
      await connectDatabase();
      databaseConnected = true;
      baseLogger.info({ db: env.MONGODB_DB_NAME }, 'MongoDB connected');
    } catch (err) {
      baseLogger.fatal({ err }, 'MongoDB connection failed during boot — exiting');
      process.exit(1);
    }
  }

  // ── 2. HTTP server ────────────────────────────────────────────────────────

  server = app.listen(env.PORT);

  server.on('listening', () => {
    baseLogger.info(
      { url: `http://localhost:${env.PORT}` },
      `listening on http://localhost:${env.PORT}`,
    );
    baseLogger.info('press Ctrl+C to stop');
  });

  server.on('error', (err) => {
    baseLogger.fatal({ err }, 'HTTP server error — exiting');
    process.exit(1);
  });

  // ── 3. Signal handlers ────────────────────────────────────────────────────

  installSignalHandlers();
  installCrashHandlers();
}

// ─────────────────────────────────────────────────────────────────────────────
// Shutdown
// ─────────────────────────────────────────────────────────────────────────────

async function shutdown(signal: string, exitCode: number = 0): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;

  baseLogger.info({ signal, exitCode }, 'shutdown signal received');

  const hardKillTimer = setTimeout(() => {
    baseLogger.error(
      { timeoutMs: SHUTDOWN_HARD_KILL_MS },
      'graceful shutdown exceeded hard kill budget — forcing exit',
    );
    process.exit(1);
  }, SHUTDOWN_HARD_KILL_MS);
  hardKillTimer.unref();

  // ── 1. Stop accepting new connections ─────────────────────────────────────

  if (server) {
    const activeServer = server;
    server = null;

    await new Promise<void>((resolve) => {
      const forceCloseTimer = setTimeout(() => {
        baseLogger.warn(
          { graceMs: SHUTDOWN_GRACE_MS },
          'grace window elapsed — closing active connections',
        );
        activeServer.closeAllConnections();
      }, SHUTDOWN_GRACE_MS);
      forceCloseTimer.unref();

      activeServer.close((err) => {
        clearTimeout(forceCloseTimer);
        if (err) {
          baseLogger.error({ err }, 'error while closing HTTP server');
        } else {
          baseLogger.info('HTTP server closed');
        }
        resolve();
      });

      activeServer.closeIdleConnections();
    });
  }

  // ── 2. Disconnect MongoDB (only if we actually connected) ─────────────────

  if (databaseConnected) {
    try {
      await disconnectDatabase();
      baseLogger.info('MongoDB disconnected');
    } catch (err) {
      baseLogger.error({ err }, 'error disconnecting MongoDB');
    }
  }

  clearTimeout(hardKillTimer);
  baseLogger.info({ signal }, 'shutdown complete');
  process.exit(exitCode);
}

// ─────────────────────────────────────────────────────────────────────────────
// Signal handlers
// ─────────────────────────────────────────────────────────────────────────────

function installSignalHandlers(): void {
  process.once('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
  process.once('SIGINT', () => {
    void shutdown('SIGINT');
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Crash handlers
// ─────────────────────────────────────────────────────────────────────────────

function installCrashHandlers(): void {
  process.on('unhandledRejection', (reason) => {
    baseLogger.fatal({ err: reason }, 'unhandled promise rejection — exiting');
    void shutdown('unhandledRejection', 1);
  });

  process.on('uncaughtException', (err) => {
    baseLogger.fatal({ err }, 'uncaught exception — exiting');
    void shutdown('uncaughtException', 1);
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Kick off
// ─────────────────────────────────────────────────────────────────────────────

start().catch((err: unknown) => {
  baseLogger.fatal({ err }, 'fatal error during boot');
  process.exit(1);
});