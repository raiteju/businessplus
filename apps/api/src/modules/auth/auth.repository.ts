/**
 * @businessplus/api — auth repository (data access)
 *
 * The ONLY module in the codebase that imports `User` (the Mongoose
 * model). Services call these functions; they never touch Mongoose
 * directly.
 *
 * Return type: `LeanUser` — plain objects, not Mongoose documents.
 *
 * Select discipline:
 *   The schema declares `select: false` on `passwordHash`,
 *   `refreshTokenHash`, `passwordResetTokenHash`, and
 *   `passwordResetExpiresAt`. Each method opts IN via `.select('+field')`
 *   only for the fields its callers genuinely need:
 *
 *   - findByEmail           -> +passwordHash (login/change-password verify)
 *   - findById              -> +passwordHash (so `hasPassword` is accurate
 *                              on /auth/me; the field is stripped by the
 *                              public mappers so it never reaches clients)
 *   - findByPasswordResetHash -> +passwordResetTokenHash +passwordResetExpiresAt
 *   - refreshTokenHashMatches -> +refreshTokenHash
 *
 *   Default reads (findByGoogleId) do NOT select sensitive fields.
 *
 * HARD DELETE (deleteUserById)
 *
 *   Added in Phase 8.1 as the compensating action for the register
 *   rollback path (see `auth.service.ts`). This is the ONLY hard-delete
 *   path in the codebase — every other "delete" is a soft-delete via
 *   `status: 'deleted'`. The rationale is documented on the function
 *   itself.
 *
 * SET AVATAR (setAvatarUrl)
 *
 *   Added alongside the Web-side avatar picker on /provider/profile.
 *   `avatarUrl` is a scalar field on the User document — the write is
 *   a single `$set`, no side effects, no cascade.
 *
 *   The stored value is a Cloudinary public_id (e.g.
 *   `businessplus/avatars/xyz`) for Cloudinary-uploaded avatars, OR
 *   an absolute URL for Google OAuth avatars (`payload.picture`). The
 *   Web-side `UserAvatar` component handles both shapes at render
 *   time — see `apps/web/src/lib/cloudinary-url.ts`
 *   "ABSOLUTE-URL PASSTHROUGH" for why a mixed shape is tolerated.
 *
 *   Passing `null` clears the avatar (reverts to initials). This is
 *   the explicit-clear semantics every other nullable field in this
 *   module uses (`serviceRadiusKm` on the provider profile,
 *   `passwordResetTokenHash` here).
 */

import { Types } from 'mongoose';

import { User } from '../../shared/models/User.model';

import type { UserSchema } from '../../shared/models/User.model';
import type { OAuthProvider, UserRole, UserStatus } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export type LeanUser = UserSchema;

export interface CreateUserInput {
  readonly email: string;
  readonly name: string;
  readonly role: Extract<UserRole, 'customer' | 'provider'>;
  readonly passwordHash?: string | null;
  readonly googleId?: string | null;
  readonly linkedProviders?: readonly OAuthProvider[];
  readonly emailVerified?: boolean;
  readonly avatarUrl?: string | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Reads
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Find a user by ID.
 *
 * Includes `+passwordHash` so that the `/auth/me` mapper can compute
 * `hasPassword` accurately. The field is stripped by `toPublicUser` and
 * `toOwnProfile` before the response is serialized, so it never reaches
 * clients. Selecting it here is safe as long as every caller projects
 * the result through one of those mappers — which they all do.
 *
 * Returns `null` for nonexistent users, malformed ObjectId strings, and
 * soft-deleted users.
 */
export async function findById(id: string): Promise<LeanUser | null> {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }
  return User.findOne({ _id: id, status: { $ne: 'deleted' } })
    .select('+passwordHash')
    .lean<LeanUser>()
    .exec();
}

/**
 * Find a user by email. Normalizes to lowercase+trim (matches the
 * schema's own normalization so lookups always hit the same index
 * entry). Includes `+passwordHash` — every caller is doing an
 * authentication flow that needs to verify or update the credential.
 */
export async function findByEmail(email: string): Promise<LeanUser | null> {
  return User.findOne({
    email: email.toLowerCase().trim(),
    status: { $ne: 'deleted' },
  })
    .select('+passwordHash')
    .lean<LeanUser>()
    .exec();
}

/**
 * Find a user by their Google `sub` claim. Used only during the OAuth
 * callback to link or retrieve an existing account.
 */
export async function findByGoogleId(googleId: string): Promise<LeanUser | null> {
  return User.findOne({ googleId, status: { $ne: 'deleted' } })
    .lean<LeanUser>()
    .exec();
}

/**
 * Find a user by the SHA-256 hash of their password-reset token.
 * Includes the reset-token fields so the caller can verify expiry.
 */
export async function findByPasswordResetHash(
  tokenHash: string,
): Promise<LeanUser | null> {
  return User.findOne({
    passwordResetTokenHash: tokenHash,
    status: { $ne: 'deleted' },
  })
    .select('+passwordResetTokenHash +passwordResetExpiresAt')
    .lean<LeanUser>()
    .exec();
}

/**
 * Cheap existence check. Uses the unique email index for an
 * index-covered query.
 */
export async function existsByEmail(email: string): Promise<boolean> {
  const found = await User.exists({
    email: email.toLowerCase().trim(),
    status: { $ne: 'deleted' },
  });
  return found !== null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Writes
// ─────────────────────────────────────────────────────────────────────────────

export async function createUser(input: CreateUserInput): Promise<LeanUser> {
  const doc = await User.create({
    email: input.email.toLowerCase().trim(),
    name: input.name.trim(),
    role: input.role,
    status: 'active',
    emailVerified: input.emailVerified ?? false,
    avatarUrl: input.avatarUrl ?? null,
    passwordHash: input.passwordHash ?? null,
    googleId: input.googleId ?? null,
    linkedProviders: [...(input.linkedProviders ?? [])],
    lastLoginAt: null,
    refreshTokenHash: null,
    passwordResetTokenHash: null,
    passwordResetExpiresAt: null,
  });

  return doc.toObject() as LeanUser;
}

export async function updateLastLogin(userId: string): Promise<void> {
  if (!Types.ObjectId.isValid(userId)) {
    return;
  }
  await User.updateOne(
    { _id: userId },
    { $set: { lastLoginAt: new Date() } },
  ).exec();
}

export async function setRefreshTokenHash(
  userId: string,
  hash: string | null,
): Promise<void> {
  if (!Types.ObjectId.isValid(userId)) {
    return;
  }
  await User.updateOne(
    { _id: userId },
    { $set: { refreshTokenHash: hash } },
  ).exec();
}

export async function setPasswordResetToken(
  userId: string,
  tokenHash: string | null,
  expiresAt: Date | null,
): Promise<void> {
  if (!Types.ObjectId.isValid(userId)) {
    return;
  }

  if (tokenHash === null || expiresAt === null) {
    await User.updateOne(
      { _id: userId },
      { $set: { passwordResetTokenHash: null, passwordResetExpiresAt: null } },
    ).exec();
    return;
  }

  await User.updateOne(
    { _id: userId },
    { $set: { passwordResetTokenHash: tokenHash, passwordResetExpiresAt: expiresAt } },
  ).exec();
}

export async function updatePasswordHash(
  userId: string,
  passwordHash: string,
): Promise<void> {
  if (!Types.ObjectId.isValid(userId)) {
    return;
  }
  await User.updateOne(
    { _id: userId },
    { $set: { passwordHash } },
  ).exec();
}

/**
 * Set or clear the user's avatar.
 *
 * The stored value is either a Cloudinary public_id or an absolute URL
 * — see the file header "SET AVATAR (setAvatarUrl)" for the two
 * supported shapes and why the field tolerates both.
 *
 * Passing `null` clears the avatar; the Web-side renderer falls back to
 * initials. Same explicit-clear semantics as every other nullable
 * field in this module.
 *
 * Silent no-op on a malformed ObjectId, matching the pattern of
 * `setRefreshTokenHash` / `updatePasswordHash`. The service layer
 * pre-checks user existence via `findById`, so a missing-user case
 * surfaces as a 404 there rather than a silent no-op here.
 */
/**
 * Set the user's display name. The name is read live wherever it is
 * shown (headers, provider cards), so no copies need updating; names
 * already stored on past quotations and reviews stay as they were.
 */
export async function setName(userId: string, name: string): Promise<void> {
  if (!Types.ObjectId.isValid(userId)) {
    return;
  }
  await User.updateOne({ _id: userId }, { $set: { name } }).exec();
}

/** Set or clear (null) the phone number. Already normalized by the validator. */
export async function setPhone(
  userId: string,
  phone: string | null,
): Promise<void> {
  if (!Types.ObjectId.isValid(userId)) {
    return;
  }
  await User.updateOne({ _id: userId }, { $set: { phone } }).exec();
}

export async function setAvatarUrl(
  userId: string,
  avatarUrl: string | null,
): Promise<void> {
  if (!Types.ObjectId.isValid(userId)) {
    return;
  }
  await User.updateOne(
    { _id: userId },
    { $set: { avatarUrl } },
  ).exec();
}

/**
 * Link a Google account to an existing user (email-match case).
 *
 * The `$addToSet` operator deduplicates — linking Google twice won't
 * produce `['google', 'google']`.
 */
export async function linkGoogleAccount(
  userId: string,
  googleId: string,
  avatarUrl: string | null,
): Promise<void> {
  if (!Types.ObjectId.isValid(userId)) {
    return;
  }

  const update: Record<string, unknown> = {
    $set: { googleId, emailVerified: true },
    $addToSet: { linkedProviders: 'google' },
  };

  if (avatarUrl) {
    const existing = await User.findById(userId).select('avatarUrl').lean().exec();
    if (existing && !existing.avatarUrl) {
      (update.$set as Record<string, unknown>).avatarUrl = avatarUrl;
    }
  }

  await User.updateOne({ _id: userId }, update).exec();
}

/**
 * Hard-delete a user by ID. Returns `true` when a document was
 * actually deleted, `false` when no user matched the ID.
 *
 * USAGE — COMPENSATING ACTION ONLY
 *
 *   This is called by `auth.service.register` when provider-stub
 *   creation fails AFTER the User was already inserted. The rollback
 *   path deletes the just-created User so the email becomes available
 *   again and the user can retry registration cleanly.
 *
 *   It is NOT a general-purpose delete endpoint. All other
 *   user-deletion flows in the platform use `status: 'deleted'`
 *   (soft delete) — see `User.model.ts` for that contract.
 *
 * WHY HARD DELETE, NOT SOFT
 *
 *   A soft-deleted user still occupies the unique `email` index entry
 *   (`status: 'deleted'` rows are filtered out of *reads*, but the
 *   index is unconditional). Leaving a soft-deleted stub would
 *   permanently lock that email out of re-registration — exactly the
 *   stuck state the rollback exists to prevent. The register flow
 *   never created a "real" account, so hard delete is the honest
 *   compensating action.
 *
 * IDEMPOTENT
 *
 *   A second call with the same ID returns `false` (nothing to delete).
 *   Callers should treat both `true` and `false` as rollback success —
 *   the goal is "no orphaned User with this ID exists", not "we
 *   performed a write".
 *
 * INVALID ID
 *
 *   Returns `false` without a DB round-trip. There is nothing to
 *   delete for a malformed ID, and throwing would push a data bug
 *   into the rollback path where the primary error is more important.
 */
export async function deleteUserById(userId: string): Promise<boolean> {
  if (!Types.ObjectId.isValid(userId)) {
    return false;
  }
  const result = await User.deleteOne({ _id: userId }).exec();
  return result.deletedCount > 0;
}

// ─────────────────────────────────────────────────────────────────────────────
// Diagnostics
// ─────────────────────────────────────────────────────────────────────────────

export async function countByStatus(status: UserStatus): Promise<number> {
  return User.countDocuments({ status }).exec();
}

export async function refreshTokenHashMatches(
  userId: string,
  candidateHash: string,
): Promise<boolean> {
  if (!Types.ObjectId.isValid(userId)) {
    return false;
  }
  const doc = await User.findById(userId)
    .select('+refreshTokenHash')
    .lean<{ refreshTokenHash?: string | null }>()
    .exec();
  if (!doc || !doc.refreshTokenHash) {
    return false;
  }
  return doc.refreshTokenHash === candidateHash;
}