/**
 * @businessplus/api — User model
 *
 * Mongoose schema and model for the `users` collection. This is the
 * single source of truth for the shape of a User document in MongoDB.
 *
 * Projection discipline:
 *   The PublicUser type in @businessplus/shared-types defines what
 *   clients see. That shape deliberately omits every field below with
 *   select: false. The mapping User -> PublicUser lives in the auth
 *   service, not here — models do not know about wire contracts.
 *
 * Hash strategy:
 *   - passwordHash           -> bcrypt, cost 10. Slow by design; this
 *                               is the credential and must resist
 *                               offline brute-force.
 *   - refreshTokenHash       -> SHA-256. Deterministic and fast so we
 *                               can index and look up directly. The
 *                               token itself is 256 bits of CSPRNG
 *                               output, so slow hashing buys nothing.
 *   - passwordResetTokenHash -> SHA-256, same reasoning.
 *
 * Indexes:
 *   - email           -> unique, the hot path for every login.
 *   - googleId        -> unique + partial (only when googleId is a
 *                        string). See "GOOGLE ID INDEX" note below.
 *   - status + role   -> compound; admin dashboards filter by both.
 *
 * GOOGLE ID INDEX — WHY partialFilterExpression, NOT sparse
 *
 *   The `googleId` field is `default: null`. A naive `{ googleId: 1 },
 *   { unique: true, sparse: true }` looks correct but is broken: MongoDB's
 *   `sparse` flag excludes documents where the field is MISSING, not
 *   where it is explicitly `null`. Since Mongoose writes the default
 *   `null` to every user without a Google account, the sparse index
 *   still contains a `null` entry — and the SECOND user with
 *   `googleId: null` fails with E11000.
 *
 *   The correct primitive is `partialFilterExpression: { googleId: { $type:
 *   'string' } }`, which indexes only documents where `googleId` is
 *   actually a string. Any number of users with `googleId: null` can
 *   coexist; the index only enforces uniqueness among real Google IDs.
 *
 *   This is the general rule (see codebase Lesson #5): never use
 *   `sparse: true` on a field with a `default`. Use
 *   `partialFilterExpression` instead.
 *
 *   Migrating an existing database whose index was built with `sparse`:
 *   the index name stays `google_id_unique`, so simply editing the
 *   schema and re-running `createIndexes()` will NOT rebuild it — the
 *   old index with the same name remains in place. You must drop the
 *   old index first (via mongosh or the Atlas UI) before `createIndexes()`
 *   can install the corrected definition. See docs/MIGRATIONS.md.
 *
 * With autoIndex: false in production (see config/database.ts), the
 * .index() calls below are declarations — the indexes are built by
 * scripts/seed-admin.ts via User.createIndexes(), not by the app at boot.
 *
 * ESM import note:
 *   Mongoose ships separate CJS and ESM builds. The .d.ts files declare
 *   `models` as a named export, but the ESM runtime only exposes it on
 *   the default export (`mongoose.models`). Importing `models` by name
 *   type-checks under tsc but throws under Node's real ESM loader.
 *   We therefore import the default AND named exports, and access
 *   `models` via the default.
 */

import mongoose, {
  model,
  Schema,
  type HydratedDocument,
  type Model,
  type Types,
} from 'mongoose';

import type {
  OAuthProvider,
  UserRole,
  UserStatus,
} from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Enumerations — declared as literals so runtime validation works even
// if shared-types is mid-refactor. `satisfies` catches typos against
// the canonical unions.
// ─────────────────────────────────────────────────────────────────────────────

const USER_ROLES = ['customer', 'provider', 'admin'] as const satisfies readonly UserRole[];

const USER_STATUSES = [
  'pending_verification',
  'active',
  'suspended',
  'deleted',
] as const satisfies readonly UserStatus[];

const OAUTH_PROVIDERS = ['google'] as const satisfies readonly OAuthProvider[];

// ─────────────────────────────────────────────────────────────────────────────
// Document interface
// ─────────────────────────────────────────────────────────────────────────────

export interface UserSchema {
  /** MongoDB primary key. Serialized to PublicUser.id via the id virtual. */
  _id: Types.ObjectId;

  /** Unique, lowercased, trimmed. The login identifier. */
  email: string;

  /** Display name. Trimmed, 1-120 characters. */
  name: string;

  /** Authorization role. Single role per user, per shared-types. */
  role: UserRole;

  /** Account lifecycle state. */
  status: UserStatus;

  /** True once the user has proven control of their email address. */
  emailVerified: boolean;

  /** Absolute URL to a Cloudinary-hosted avatar, or null. */
  avatarUrl: string | null;

  /**
   * Optional phone in international format ("+971501234567"), or null.
   * Set by the owner on their profile. NOT verified yet -- SMS
   * verification is on hold until launch. Shared only under the
   * paid-plan contact rules, never in PublicUser.
   */
  phone: string | null;

  /** bcrypt(password). Null for OAuth-only accounts. Not selected by default. */
  passwordHash: string | null;

  /** Google `sub` claim. Null if Google is not linked. */
  googleId: string | null;

  /** Which OAuth providers the user has linked. */
  linkedProviders: OAuthProvider[];

  /** Last successful login timestamp, or null if never logged in. */
  lastLoginAt: Date | null;

  /** SHA-256 of the current valid refresh token. Not selected by default. */
  refreshTokenHash: string | null;

  /** SHA-256 of the current password-reset token. Not selected by default. */
  passwordResetTokenHash: string | null;

  /** When the password-reset token expires. Not selected by default. */
  passwordResetExpiresAt: Date | null;

  /** Auto-populated by Mongoose `timestamps: true`. */
  createdAt: Date;

  /** Auto-populated by Mongoose `timestamps: true`. */
  updatedAt: Date;
}

export type UserDocument = HydratedDocument<UserSchema>;
export type UserModel = Model<UserSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Schema definition
// ─────────────────────────────────────────────────────────────────────────────

const userSchema = new Schema<UserSchema>(
  {
    email: {
      type: String,
      required: [true, 'email is required'],
      lowercase: true,
      trim: true,
      minlength: [3, 'email must be at least 3 characters'],
      maxlength: [254, 'email must be at most 254 characters'],
    },
    name: {
      type: String,
      required: [true, 'name is required'],
      trim: true,
      minlength: [1, 'name cannot be empty'],
      maxlength: [120, 'name must be at most 120 characters'],
    },
    role: {
      type: String,
      enum: [...USER_ROLES],
      required: true,
      default: 'customer',
    },
    status: {
      type: String,
      enum: [...USER_STATUSES],
      required: true,
      default: 'pending_verification',
    },
    emailVerified: {
      type: Boolean,
      required: true,
      default: false,
    },
    avatarUrl: {
      type: String,
      default: null,
    },
    phone: {
      type: String,
      default: null,
      trim: true,
      maxlength: [16, 'phone must be at most 16 characters'],
    },
    passwordHash: {
      type: String,
      default: null,
      select: false,
    },
    googleId: {
      type: String,
      default: null,
    },
    linkedProviders: {
      type: [String],
      enum: [...OAUTH_PROVIDERS],
      default: [],
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
    refreshTokenHash: {
      type: String,
      default: null,
      select: false,
    },
    passwordResetTokenHash: {
      type: String,
      default: null,
      select: false,
    },
    passwordResetExpiresAt: {
      type: Date,
      default: null,
      select: false,
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: 'users',
    toJSON: {
      virtuals: true,
      transform: (_doc, ret) => {
        const r = ret as Record<string, unknown>;
        delete r.passwordHash;
        delete r.refreshTokenHash;
        delete r.passwordResetTokenHash;
        delete r.passwordResetExpiresAt;
        delete r.googleId;
        return r;
      },
    },
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Indexes
// ─────────────────────────────────────────────────────────────────────────────

userSchema.index({ email: 1 }, { unique: true, name: 'email_unique' });

// Unique ONLY among documents where `googleId` is a string. Because
// `googleId` has `default: null`, `sparse: true` would NOT work here —
// Mongoose writes the literal `null` to every non-Google user, and
// MongoDB's `sparse` flag excludes MISSING fields, not explicit nulls.
// The partial filter excludes both missing AND null, so any number of
// non-Google users can coexist. See the file header for the full
// reasoning and the migration caveat.
userSchema.index(
  { googleId: 1 },
  {
    unique: true,
    name: 'google_id_unique',
    partialFilterExpression: { googleId: { $type: 'string' } },
  },
);

userSchema.index({ status: 1, role: 1 }, { name: 'status_role' });

// ─────────────────────────────────────────────────────────────────────────────
// Model export
//
// Re-registration guard against OverwriteModelError on Vercel warm
// invocations: if the model is already registered on this Node process,
// return the cached one. Accessed via the default mongoose import
// because `models` is not a named ESM export (see file header).
// ─────────────────────────────────────────────────────────────────────────────

export const User: UserModel =
  (mongoose.models.User as UserModel | undefined) ?? model<UserSchema>('User', userSchema);