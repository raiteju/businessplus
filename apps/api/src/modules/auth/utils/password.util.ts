/**
 * @businessplus/api — password hashing utilities
 *
 * Thin, well-tested wrapper around bcryptjs. Every place in the codebase
 * that hashes or verifies a password goes through these three functions.
 *
 * Why a wrapper and not direct bcryptjs calls:
 *   1. The cost factor lives in ONE place. Bumping from 10 to 12 for a
 *      future security review is a one-line change here, plus a
 *      `needsRehash` check that already exists in every login flow.
 *   2. Tests can spy on `hashPassword` to assert the service called it,
 *      instead of asserting on bcryptjs's internal behavior.
 *   3. If we ever migrate to argon2, only this file changes. Callers see
 *      the same three-function surface.
 *
 * Why bcryptjs and not bcrypt:
 *   `bcrypt` is a native C++ addon requiring node-gyp + VS Build Tools
 *   on Windows and prebuilt binaries on Vercel. `bcryptjs` is pure
 *   JavaScript — works everywhere, no build step. ~2.5x slower per
 *   hash, which is irrelevant for our auth throughput.
 *
 * Cost factor:
 *   BCRYPT_COST = 10. Each increment doubles the work. On a modern
 *   desktop, cost 10 ≈ 100ms per hash. Cost 12 ≈ 400ms. Cost 10 is
 *   the OWASP minimum for bcrypt and is what we ship for the POC.
 *   Do NOT lower this. If anything, raise it in Phase 16 hardening.
 */

import bcrypt from 'bcryptjs';

// ─────────────────────────────────────────────────────────────────────────────
// Configuration
// ─────────────────────────────────────────────────────────────────────────────

/**
 * bcrypt cost factor. Encoded into every hash string itself (as the
 * `$2a$10$...` prefix), which is how `needsRehash` knows what cost the
 * stored hash uses.
 */
const BCRYPT_COST = 10;

/**
 * Minimum accepted password length. Applied at the Zod validation layer
 * too; this is a defensive duplicate for direct callers.
 */
const MIN_PASSWORD_LENGTH = 8;

/**
 * bcrypt silently truncates input beyond 72 bytes. Rather than let that
 * happen invisibly (a user could set a 200-char password, only the first
 * 72 bytes matter), we reject over-long passwords at the boundary.
 *
 * 72 bytes, not 72 characters — a string with emoji or non-ASCII could
 * exceed 72 bytes well before 72 characters. We check both.
 */
const MAX_PASSWORD_BYTES = 72;

// ─────────────────────────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Hash a plaintext password. The returned string is safe to store in
 * MongoDB's `passwordHash` field.
 *
 * @throws Error if the password is shorter than MIN_PASSWORD_LENGTH or
 *         longer than MAX_PASSWORD_BYTES when UTF-8 encoded.
 */
export async function hashPassword(plaintext: string): Promise<string> {
  assertPasswordShape(plaintext);
  return bcrypt.hash(plaintext, BCRYPT_COST);
}

/**
 * Verify a plaintext password against a stored bcrypt hash.
 *
 * Returns `false` for any mismatch, including malformed hashes (bcryptjs
 * would otherwise throw). This function never throws on bad input — the
 * caller treats every `false` as "credentials invalid" and moves on.
 *
 * Timing note: bcryptjs's `compare` is constant-time with respect to
 * the hash comparison itself. However, the overall login endpoint is
 * NOT constant-time because a missing user (no passwordHash to compare
 * against) returns faster than a wrong password. That's intentional —
 * we accept the timing signal to avoid the complexity of always
 * hashing a dummy string on the missing-user path. See
 * `auth.service.ts` for the full trade-off discussion.
 */
export async function verifyPassword(
  plaintext: string,
  hash: string,
): Promise<boolean> {
  if (typeof plaintext !== 'string' || typeof hash !== 'string') {
    return false;
  }
  if (plaintext.length === 0 || hash.length === 0) {
    return false;
  }
  try {
    return await bcrypt.compare(plaintext, hash);
  } catch {
    // Malformed hash string (corrupt DB row, truncated copy, etc.).
    // Fail closed — the caller treats this as "credentials invalid".
    return false;
  }
}

/**
 * Return the bcrypt cost factor encoded in a stored hash string.
 *
 * The bcrypt format is `$2a$COST$SALT+HASH` where COST is a 2-digit
 * number. Returns `null` if the string is not a valid bcrypt hash.
 */
export function getHashCost(hash: string): number | null {
  const match = /^\$2[aby]?\$(\d{2})\$/.exec(hash);
  if (!match || match[1] === undefined) {
    return null;
  }
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * True if the stored hash uses an older cost factor than the current
 * BCRYPT_COST. Called on every successful login; if `true`, the auth
 * service transparently re-hashes the user's password at the new cost
 * and updates the stored hash.
 *
 * This is how we upgrade costs over time without forcing users to
 * reset their passwords. The check is cheap (regex on a short string)
 * and only one write per user ever gets triggered.
 *
 * Returns `false` for malformed hashes — we don't rehash garbage; the
 * auth service will fail verification before this is reached.
 */
export function needsRehash(hash: string): boolean {
  const storedCost = getHashCost(hash);
  if (storedCost === null) {
    return false;
  }
  return storedCost < BCRYPT_COST;
}

// ─────────────────────────────────────────────────────────────────────────────
// Internal validation
// ─────────────────────────────────────────────────────────────────────────────

function assertPasswordShape(plaintext: string): void {
  if (typeof plaintext !== 'string') {
    throw new Error('password must be a string');
  }
  if (plaintext.length < MIN_PASSWORD_LENGTH) {
    throw new Error(
      `password must be at least ${MIN_PASSWORD_LENGTH} characters`,
    );
  }
  const byteLength = Buffer.byteLength(plaintext, 'utf8');
  if (byteLength > MAX_PASSWORD_BYTES) {
    throw new Error(
      `password must be at most ${MAX_PASSWORD_BYTES} bytes when UTF-8 encoded`,
    );
  }
}