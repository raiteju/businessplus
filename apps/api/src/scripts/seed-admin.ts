/**
 * @businessplus/api — admin user seed
 *
 * Creates the initial admin account from `.env` values. Run once after
 * a fresh database is provisioned, or whenever you need to recover
 * access to the admin console.
 *
 * Idempotent: if a user with `SEED_ADMIN_EMAIL` already exists, the
 * script logs a warning and exits without changes. Never overwrites an
 * existing password — that would be a security footgun (the "seed"
 * script becoming a password-reset vector for anyone with .env access).
 *
 * INDEX MANAGEMENT
 *
 *   Two jobs, in this order:
 *
 *     1. MIGRATE — detect and drop any stale index that would conflict
 *        with the current schema's definition. See
 *        `migrateStaleIndexes()` below. Currently handles the
 *        `google_id_unique` migration (sparse: true → partialFilter
 *        Expression); extend as new migrations arise.
 *
 *     2. ENSURE — call `createIndexes()` on the User model, which
 *        creates any missing indexes and leaves existing correct ones
 *        alone.
 *
 *   Why the migration step exists: `createIndexes()` is idempotent for
 *   indexes whose definition has not changed, but REFUSES to overwrite
 *   an index whose KEY PATTERN or OPTIONS differ. When the codebase
 *   changes an index's definition (e.g. sparse → partialFilterExpression)
 *   and keeps the same name, MongoDB raises `IndexKeySpecsConflict`
 *   (code 86) instead of silently rebuilding. That's a safety feature,
 *   not a bug — silently rebuilding a unique index could mask a data
 *   integrity problem. The fix is to explicitly drop the old one first,
 *   which this script now does automatically.
 *
 *   Why NOT `syncIndexes()`: it drops every index not declared in the
 *   schema. If any tooling or manual intervention has added an index
 *   we don't know about, `syncIndexes()` nukes it without warning. Too
 *   dangerous for a script that runs against production data.
 *
 * Usage (from the repo root):
 *
 *   npx tsx --env-file=.env apps/api/src/scripts/seed-admin.ts
 *
 * Or after adding the npm script:
 *
 *   npm run seed:admin --workspace=@businessplus/api
 *
 * Environment variables required:
 *   SEED_ADMIN_EMAIL     — the admin account's email (optional overall;
 *                          if unset, the script exits with a clear
 *                          message rather than crashing)
 *   SEED_ADMIN_PASSWORD  — must be ≥ 8 characters (validated by the
 *                          password utility)
 *   SEED_ADMIN_NAME      — display name, defaults to "Platform Admin"
 *
 * Exit codes:
 *   0 — success, admin exists or was created
 *   0 — success, seed env vars unset (skipped intentionally)
 *   1 — fatal error (DB connection failure, index migration failure,
 *       password too short, etc.)
 */

import { connectDatabase, disconnectDatabase } from '../config/database';
import { env } from '../config/env';
import { hashPassword } from '../modules/auth/utils/password.util';
import { User } from '../shared/models/User.model';
import { baseLogger } from '../shared/middleware/requestContext';

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function log(message: string, data?: Record<string, unknown>): void {
  baseLogger.info(data ?? {}, message);
}

function warn(message: string, data?: Record<string, unknown>): void {
  baseLogger.warn(data ?? {}, message);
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
// Index migration
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Shape of the index metadata Mongoose returns. Only the fields we
 * actually inspect are declared — the real return type includes
 * `v`, `key`, `ns`, and driver internals that are irrelevant here.
 */
interface ExistingIndex {
  readonly name?: string;
  readonly sparse?: boolean;
  readonly partialFilterExpression?: unknown;
}

/**
 * Detect and drop any index that would block `createIndexes()` from
 * installing the current schema's definition.
 *
 * Currently handles ONE case: `google_id_unique`. The old definition
 * used `{ sparse: true }`, which — because the schema field has
 * `default: null` — silently treated every non-Google user as a
 * duplicate of every other non-Google user. The new definition uses
 * `{ partialFilterExpression: { googleId: { $type: 'string' } } }`,
 * which excludes both missing AND null values.
 *
 * Detection rule: if the existing index named `google_id_unique` has
 * `sparse: true` (and no `partialFilterExpression`), it is the stale
 * shape → drop it. Otherwise, leave it alone — either it's already
 * correct, or the operator has intentionally customized the index
 * and we shouldn't be second-guessing them.
 *
 * Callers: `main()` invokes this BEFORE `createIndexes()`. If the
 * migration fails, the seed fails loudly — silently leaving a broken
 * index in place would cause the next user insert to crash with a
 * confusing E11000, which is far worse.
 */
async function migrateStaleIndexes(): Promise<void> {
  // `User.collection` is the raw MongoDB driver collection. We use it
  // rather than Mongoose's schema-based API because we're inspecting
  // indexes that are NOT currently declared on the schema — the whole
  // point of this function is to clean up drift between the DB and
  // the model.
  const collection = User.collection;

  let indexes: ExistingIndex[];
  try {
    indexes = (await collection.indexes()) as ExistingIndex[];
  } catch (err) {
    // `indexes()` throws a `NamespaceNotFound` (code 26) on a fresh
    // database where the collection has never been written to. That's
    // not a migration failure — there is simply nothing to migrate.
    // Any other error is genuine and propagates.
    if (isNamespaceNotFound(err)) {
      log('No existing users collection — nothing to migrate');
      return;
    }
    throw err;
  }

  const googleIdIndex = indexes.find(
    (ix) => ix.name === 'google_id_unique',
  );

  if (!googleIdIndex) {
    // No existing index — `createIndexes()` will build the correct one.
    log('google_id_unique not present — will be created fresh');
    return;
  }

  if (googleIdIndex.partialFilterExpression !== undefined) {
    // Already the corrected shape. Idempotent no-op.
    log('google_id_unique already uses partialFilterExpression — no action');
    return;
  }

  if (googleIdIndex.sparse !== true) {
    // Some other definition with the same name. This is unexpected and
    // should be investigated manually rather than blindly dropped —
    // the operator may have a legitimate reason for the current shape.
    warn(
      'google_id_unique exists but matches neither the old sparse shape ' +
        'nor the current partialFilterExpression shape. Skipping migration; ' +
        'if createIndexes() fails below, inspect the index manually.',
    );
    return;
  }

  // Stale sparse shape detected. Drop it so `createIndexes()` can
  // install the corrected definition.
  log(
    'Detected stale google_id_unique (sparse: true). Dropping to allow ' +
      'rebuild with partialFilterExpression...',
  );
  try {
    await collection.dropIndex('google_id_unique');
    log('Dropped stale google_id_unique index');
  } catch (err) {
    fail(
      'Failed to drop the stale google_id_unique index. Manual ' +
        'intervention may be required (see docs/MIGRATIONS.md).',
      err,
    );
  }
}

/**
 * True if `err` is a MongoDB `NamespaceNotFound` (code 26). Used to
 * swallow the "collection doesn't exist yet" case during migration —
 * a fresh database has nothing to migrate.
 *
 * Cast through `unknown` because driver errors are plain objects with
 * a `code` field, not instances of `Error` in every driver version.
 */
function isNamespaceNotFound(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) {
    return false;
  }
  const e = err as { code?: unknown };
  return e.code === 26;
}

// ─────────────────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  log('seed:admin starting', {
    env: env.NODE_ENV,
    db: env.MONGODB_DB_NAME,
  });

  // ── 1. Check for the required seed env vars ────────────────────────────
  //
  // These are optional in the schema (env.ts marks them so) because the
  // API shouldn't refuse to boot when they're absent — only the seed
  // script needs them. We check here rather than at module load so a
  // dev who hasn't set up seeding can still run the API.
  //
  // NOTE: the env check runs BEFORE the DB connection. If the vars are
  // missing, we skip the whole run — including index migration — since
  // there's nothing for the caller to do with this invocation anyway.
  // Migration happens as a side-effect of the normal "ensure indexes"
  // path below.

  const email = env.SEED_ADMIN_EMAIL;
  const password = env.SEED_ADMIN_PASSWORD;
  const name = env.SEED_ADMIN_NAME || 'Platform Admin';

  if (!email || !password) {
    warn(
      'SEED_ADMIN_EMAIL or SEED_ADMIN_PASSWORD not set — nothing to do. ' +
        'Set both in .env and re-run to create an admin account.',
    );
    return;
  }

  // ── 2. Connect to MongoDB ──────────────────────────────────────────────

  try {
    await connectDatabase();
    log('MongoDB connected');
  } catch (err) {
    fail('MongoDB connection failed', err);
  }

  // ── 3. Migrate stale indexes ───────────────────────────────────────────

  try {
    await migrateStaleIndexes();
  } catch (err) {
    fail('Index migration failed', err);
  }

  // ── 4. Ensure indexes exist ────────────────────────────────────────────
  //
  // `createIndexes()` is idempotent: it creates missing indexes and
  // leaves existing ones alone. Combined with the migration step above,
  // this brings the DB's index set in line with the current schema —
  // including rebuilds after a definition change.
  //
  // Declared indexes on User:
  //   - email:           unique, hot path for auth lookups
  //   - google_id_unique: unique + partialFilterExpression, OAuth lookups
  //   - status_role:     compound, admin dashboard filters
  try {
    await User.createIndexes();
    log('User indexes ensured');
  } catch (err) {
    fail('Failed to create User indexes', err);
  }

  // ── 5. Idempotency check ───────────────────────────────────────────────
  //
  // Look up by email (case-insensitive — the schema normalizes to
  // lowercase). If an account exists, we do NOT touch it. Never
  // overwrite an existing admin's password from a seed script — that
  // would turn "re-run the seed" into an account takeover primitive
  // for anyone who can read .env.

  const existing = await User.findOne({ email: email.toLowerCase().trim() })
    .select('_id role status')
    .lean<{ _id: { toString(): string }; role: string; status: string }>()
    .exec();

  if (existing) {
    warn(
      'An account with SEED_ADMIN_EMAIL already exists — seed is a no-op. ' +
        'Delete the account or change SEED_ADMIN_EMAIL to create a new one.',
      {
        existingUserId: existing._id.toString(),
        existingRole: existing.role,
        existingStatus: existing.status,
      },
    );
    return;
  }

  // ── 6. Hash the password and create the admin user ─────────────────────
  //
  // hashPassword enforces the same minimum length (8 chars) as the
  // registration flow. A short SEED_ADMIN_PASSWORD throws here with a
  // clear message before any DB write happens.

  let passwordHash: string;
  try {
    passwordHash = await hashPassword(password);
  } catch (err) {
    fail(
      'SEED_ADMIN_PASSWORD failed validation. ' +
        'It must be at least 8 characters. See the error for details.',
      err,
    );
  }

  const admin = await User.create({
    email: email.toLowerCase().trim(),
    name: name.trim(),
    role: 'admin',
    status: 'active',
    emailVerified: true,
    avatarUrl: null,
    passwordHash,
    googleId: null,
    linkedProviders: [],
    lastLoginAt: null,
    refreshTokenHash: null,
    passwordResetTokenHash: null,
    passwordResetExpiresAt: null,
  });

  log('Admin user created', {
    userId: admin._id.toString(),
    email: admin.email,
    role: admin.role,
  });

  baseLogger.warn(
    'IMPORTANT: change SEED_ADMIN_PASSWORD immediately after first login, ' +
      'and remove SEED_ADMIN_PASSWORD from .env. See docs/ROLLOUT.md.',
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Entrypoint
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