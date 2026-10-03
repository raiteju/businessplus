/**
 * @businessplus/api -- media assets index seed
 *
 * Ensures the indexes declared on `MediaAsset.model.ts` exist in
 * the connected MongoDB database. Seeds ZERO documents.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY A "SEED" SCRIPT WITH NO SEED DATA
 * ─────────────────────────────────────────────────────────────────
 *
 *   Every other `seed-*.ts` in this folder inserts documents. This
 *   one does not, and that is intentional: `media_assets` is 100%
 *   user-generated -- every row is a real upload from a real
 *   account, and inventing placeholder assets would pollute the
 *   admin console, the picker, and any storage-cost analysis with
 *   fake data.
 *
 *   What the collection DOES need is its indexes. Per the codebase
 *   rule (see handoff §6.6 "Mongoose `autoIndex: false` in
 *   production; indexes built by seed scripts"), production
 *   connections never build indexes at boot -- the schema
 *   declarations are inert until an operator runs a script that
 *   calls `createIndexes()`. Because there is no other artifact in
 *   the repo whose job is "materialize `MediaAsset`'s indexes in
 *   this environment", this file exists. It follows the naming
 *   convention of its siblings (`seed-*` = "the script that makes
 *   this collection ready in a fresh environment") rather than
 *   inventing a new verb like `ensure-*` that would be a
 *   one-script deviation from the folder's convention.
 *
 * ─────────────────────────────────────────────────────────────────
 * createIndexes(), NOT syncIndexes()
 * ─────────────────────────────────────────────────────────────────
 *
 *   `Model.createIndexes()` creates each index declared on the
 *   schema, in parallel, and no-ops on any index that already
 *   exists with a matching spec. It does NOT touch indexes that
 *   exist in the DB but not on the schema.
 *
 *   `Model.syncIndexes()` (the other tempting one-liner) DROPS
 *   every index in the collection that is not declared on the
 *   schema, in addition to creating the missing ones. That is a
 *   destructive default: a maintainer adding an emergency index
 *   directly via the Atlas UI, or a future migration step that
 *   adds a partial index from another module, would have it
 *   silently dropped the next time this script runs.
 *
 *   The failure modes are asymmetric. A MISSING index is a
 *   performance problem -- a slow query, a visible full collection
 *   scan. A DROPPED index can be a correctness problem -- for
 *   example, dropping `media_public_id_unique_live` (the partial
 *   unique index on `publicId`) would allow a second live row to
 *   share a `publicId`, which would let one user's delete destroy
 *   another user's Cloudinary file via the ownership check passing
 *   on the shared row. No convenience is worth that. So: additive
 *   only, and cleanup (if ever needed) is a manual, deliberate
 *   operation.
 *
 * ─────────────────────────────────────────────────────────────────
 * IDEMPOTENT
 * ─────────────────────────────────────────────────────────────────
 *
 *   `createIndexes()` is safe to re-run. On a fully-indexed
 *   database it walks the schema's index list, finds each already
 *   present with a matching spec, and does nothing. On a partially
 *   indexed database it creates only the missing ones. Running it
 *   twice in a row is a no-op the second time.
 *
 *   This matters because the script may be invoked from several
 *   places -- a deployment pipeline step, an operator running it
 *   by hand after a schema change, a `npm run seed:all` chain. All
 *   of them must be safe to run at any time, on any environment.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHAT IT ENSURES -- THE FIVE DECLARED INDEXES
 * ─────────────────────────────────────────────────────────────────
 *
 *   Pulled from `MediaAsset.model.ts`. Kept here as a literal list
 *   so this header documents the INTENT of the script without
 *   requiring the reader to open the model:
 *
 *     1. media_public_id_unique_live
 *        { publicId: 1 } UNIQUE, partial { deletedAt: null }
 *        -- global uniqueness among live assets only.
 *
 *     2. media_owner_recent
 *        { ownerId: 1, deletedAt: 1, createdAt: -1 }
 *        -- "my live assets, newest first" (`GET /uploads/mine`).
 *
 *     3. media_owner_type_recent
 *        { ownerId: 1, resourceType: 1, deletedAt: 1, createdAt: -1 }
 *        -- "my live assets of these types, newest first".
 *
 *     4. media_purge_sweep
 *        { deletedAt: 1, createdAt: 1 }
 *        -- the worker's hard-delete scan (oldest soft-deleted
 *           first).
 *
 *     5. media_admin_recent
 *        { deletedAt: 1, createdAt: -1 }
 *        -- the admin console's platform-wide list (newest first).
 *
 *   If a sixth index is added to the model later, this script does
 *   NOT need to change -- it calls `createIndexes()` on the model
 *   object, and the model's declarations ARE the source of truth.
 *   The list above is documentation, not configuration.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHEN TO RUN
 * ─────────────────────────────────────────────────────────────────
 *
 *   - On a fresh database, after the app's `config/database.ts`
 *     has connected at least once (no dependency on other seeds --
 *     `media_assets` references `users` only by ObjectId, not by a
 *     strict foreign key, so it does not need `seed-admin` to have
 *     run).
 *
 *   - After any change to `MediaAsset.model.ts`'s index list.
 *
 *   - Any time the operator suspects an index is missing (query
 *     slow, `explain()` showing COLLSCAN). Running it is a cheap
 *     no-op if nothing is missing.
 *
 *   It does NOT need to run in a specific order relative to the
 *   other seeds -- there is no data dependency.
 *
 * Usage (from the repo root, matching the sibling seeds):
 *
 *   npm run seed:media-assets --workspace=@businessplus/api
 *
 *   or directly:
 *
 *   npx tsx apps/api/src/scripts/seed-media-assets.ts
 *
 * Environment variables required:
 *   MONGODB_URI, MONGODB_DB_NAME -- same as the API.
 *
 * Exit codes:
 *   0 -- success (all declared indexes exist)
 *   1 -- fatal error (connection failure, index creation failure)
 */

import { connectDatabase, disconnectDatabase } from '../config/database';
import { env } from '../config/env';
import { MediaAsset } from '../shared/models/MediaAsset.model';
import { baseLogger } from '../shared/middleware/requestContext';

// ─────────────────────────────────────────────────────────────────────────────
// Helpers (mirror seed-catalog.ts)
// ─────────────────────────────────────────────────────────────────────────────

function log(message: string, data?: Record<string, unknown>): void {
  baseLogger.info(data ?? {}, message);
}

function fail(message: string, err?: unknown): never {
  if (err) {
    baseLogger.error({ err }, message);
  } else {
    baseLogger.error(message);
  }
  process.exit(1);
}

// ─────────────────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  log('seed:media-assets starting', {
    env: env.NODE_ENV,
    db: env.MONGODB_DB_NAME,
  });

  // ── 1. Connect to MongoDB ──────────────────────────────────────────────

  try {
    await connectDatabase();
    log('MongoDB connected');
  } catch (err) {
    fail('MongoDB connection failed', err);
  }

  // ── 2. Ensure indexes exist ────────────────────────────────────────────
  //
  // See the file header "createIndexes(), NOT syncIndexes()" for why
  // this call -- and only this call -- is used. It is additive and
  // idempotent: missing indexes are created, existing ones are left
  // alone, nothing else in the collection is touched.

  try {
    await MediaAsset.createIndexes();
    log('MediaAsset indexes ensured');
  } catch (err) {
    fail('Failed to create MediaAsset indexes', err);
  }

  // ── 3. Done ────────────────────────────────────────────────────────────
  //
  // No integrity checks and no seed data. The collection's contents
  // are entirely user-generated, so there is nothing to verify on a
  // fresh run beyond "the indexes were created without error".

  log('seed:media-assets complete');
}

// ─────────────────────────────────────────────────────────────────────────────
// Entrypoint (mirrors seed-catalog.ts)
// ─────────────────────────────────────────────────────────────────────────────

(async () => {
  try {
    await main();
  } catch (err) {
    fail('Unexpected error during seed', err);
  } finally {
    try {
      await disconnectDatabase();
    } catch (err) {
      baseLogger.error({ err }, 'error disconnecting MongoDB');
    }
    process.exit(0);
  }
})();