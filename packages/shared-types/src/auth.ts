/**
 * Authentication and identity contracts.
 *
 * These types are consumed by the API (to shape responses and JWT payloads),
 * by the web app (to type the auth context and login forms), and by the
 * mobile app (to type the same flows on native).
 *
 * Design rules:
 *   - String literal unions, never TS `enum` (see note below).
 *   - The internal `User` document shape lives in the API layer only.
 *     This file exposes the *public* user shape — never anything that
 *     could leak a password hash, reset token, or OAuth secret.
 *   - JWT payloads are their own explicit type, not `Partial<User>`.
 */

// ─────────────────────────────────────────────────────────────
// Roles
// ─────────────────────────────────────────────────────────────

/**
 * Every authenticated user has exactly one role.
 *
 * Why a string literal union and not a TypeScript `enum`:
 *   1. `enum` values are objects at runtime — they add ~20 bytes per
 *      enum to every bundle that imports this file.
 *   2. `enum` has surprising behavior around numeric values and
 *      reverse mapping that trips up beginners.
 *   3. The union is *exactly* the runtime value (`'customer'` IS the
 *      string), so `role === 'customer'` works with no import.
 *   4. If we ever need to iterate all roles at runtime, that belongs
 *      in `@businessplus/shared-config`, not in a types-only package.
 */
export type UserRole = 'customer' | 'provider' | 'admin';

/**
 * Account lifecycle state.
 *
 * - `pending_verification` — registered but email not yet confirmed.
 * - `active`               — normal working state.
 * - `suspended`            — temporarily blocked by an admin.
 * - `deleted`              — soft-deleted; kept for audit trail.
 *
 * The distinction between `suspended` and `deleted` matters because
 * suspension is reversible, deletion is not (from the user's view).
 */
export type UserStatus =
  | 'pending_verification'
  | 'active'
  | 'suspended'
  | 'deleted';

// ─────────────────────────────────────────────────────────────
// OAuth
// ─────────────────────────────────────────────────────────────

/**
 * Supported OAuth providers.
 *
 * We launch with Google only. Facebook and Apple are intentionally
 * excluded for now — both require paid developer accounts and
 * additional domain verification on Vercel that adds friction
 * without proven value at this stage.
 *
 * Adding a new provider later means extending this union AND adding
 * a matching strategy in `apps/api/src/modules/auth/services/`.
 */
export type OAuthProvider = 'google';

// ─────────────────────────────────────────────────────────────
// JWT
// ─────────────────────────────────────────────────────────────

/**
 * The payload embedded inside every access token.
 *
 * Short by design. Every field here costs bytes on every request,
 * and anything not here forces a DB lookup — which is exactly what
 * we're trying to avoid by using JWTs in the first place.
 *
 * - `sub`    — user ID (Mongo ObjectId as string). Standard JWT claim.
 * - `role`   — lets `authorize('provider')` short-circuit without a DB hit.
 * - `email`  — useful for logging and support; NOT used for authorization.
 * - `type`   — distinguishes access tokens from refresh tokens so a
 *              leaked refresh token can't be used as an access token.
 * - `iat` / `exp` — set by the JWT library at signing time.
 */
export interface JwtPayload {
  readonly sub: string;
  readonly role: UserRole;
  readonly email: string;
  readonly type: 'access' | 'refresh';
  readonly iat: number;
  readonly exp: number;
}

/**
 * The pair of tokens returned after successful login or refresh.
 *
 * `accessToken` is short-lived (15 min) and sent as `Authorization: Bearer`.
 * `refreshToken` is long-lived (30 days) and stored as an httpOnly cookie
 * on web / encrypted storage on mobile.
 */
export interface TokenPair {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly accessTokenExpiresAt: number;
  readonly refreshTokenExpiresAt: number;
}

// ─────────────────────────────────────────────────────────────
// Public user shape
// ─────────────────────────────────────────────────────────────

/**
 * The sanitized user shape returned to clients.
 *
 * This is **not** the Mongoose document. It is the projection we
 * deliberately expose. Fields that must never leave the server:
 *   - `passwordHash`
 *   - `passwordResetTokenHash` / `passwordResetExpiresAt`
 *   - `googleId` (internals of OAuth — the client doesn't need it)
 *   - any admin notes, moderation flags, or internal flags
 *
 * Any time a controller returns user data, it returns a `PublicUser`,
 * never the raw document. A single careless `res.json(user)` is how
 * password hashes leak into logs and bug reports.
 */
export interface PublicUser {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly role: UserRole;
  readonly status: UserStatus;
  readonly avatarUrl: string | null;
  readonly emailVerified: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/**
 * The authenticated user's view of their own account.
 *
 * A superset of `PublicUser` — includes fields the owner is allowed
 * to see but other users aren't, e.g. linked OAuth providers, active
 * subscription tier, and personal preferences.
 *
 * Separating this from `PublicUser` matters because an admin viewing
 * someone else's profile should get `PublicUser`, while the user
 * viewing their own profile gets `OwnProfile`.
 */
export interface OwnProfile extends PublicUser {
  readonly linkedProviders: readonly OAuthProvider[];
  readonly lastLoginAt: string | null;
  readonly hasPassword: boolean;
  readonly hasGoogleLinked: boolean;
  /**
   * Optional phone in international format ("+971501234567"), or null.
   * Not verified yet. Only the owner sees it here; others see it only
   * under the paid-plan contact rules.
   */
  readonly phone: string | null;
}

// ─────────────────────────────────────────────────────────────
// Auth context (what lives on `req.user`)
// ─────────────────────────────────────────────────────────────

/**
 * The shape attached to `req.user` by the `authenticate` middleware.
 *
 * Deliberately minimal — just what downstream middleware and controllers
 * need to make authorization decisions without hitting the database.
 *
 * If a controller needs the full user document, it queries the
 * repository. Don't cache the full user here — it goes stale between
 * requests and creates confusing bugs (e.g. a role change not taking
 * effect until the access token expires).
 */
export interface AuthContext {
  readonly userId: string;
  readonly role: UserRole;
  readonly email: string;
}

// ─────────────────────────────────────────────────────────────
// Input DTOs
// ─────────────────────────────────────────────────────────────

/**
 * Request body for `POST /auth/register`.
 *
 * Both `customer` and `provider` use the same endpoint. The choice is
 * explicit at signup — we don't auto-detect it. A provider who signs up
 * as a customer and later wants to switch goes through the provider
 * onboarding flow (Phase 8).
 */
export interface RegisterInput {
  readonly email: string;
  readonly password: string;
  readonly name: string;
  readonly role: Extract<UserRole, 'customer' | 'provider'>;
}

/**
 * Request body for `POST /auth/login`.
 */
export interface LoginInput {
  readonly email: string;
  readonly password: string;
}

/**
 * Request body for `POST /auth/google`.
 *
 * The client sends the Google ID token it received from the Google
 * Sign-In SDK. The server verifies it against Google's public keys,
 * then upserts the user. The client NEVER sends us the user's Google
 * password — that would be a phishing vector.
 */
export interface GoogleLoginInput {
  readonly idToken: string;
}

/**
 * Request body for `POST /auth/forgot-password`.
 */
export interface ForgotPasswordInput {
  readonly email: string;
}

/**
 * Request body for `POST /auth/reset-password`.
 *
 * The `token` comes from the reset link emailed to the user.
 * The `password` is the new password they chose.
 */
export interface ResetPasswordInput {
  readonly token: string;
  readonly password: string;
}

/**
 * Request body for `POST /auth/change-password` (authenticated).
 *
 * Requires the current password — a user with a stolen laptop shouldn't
 * be able to lock the real owner out by changing the password without
 * proving knowledge of the old one.
 */
export interface ChangePasswordInput {
  readonly currentPassword: string;
  readonly newPassword: string;
}

// ─────────────────────────────────────────────────────────────
// Auth response payloads
// ─────────────────────────────────────────────────────────────

/**
 * Response body of a successful login, register, or refresh call.
 *
 * Returned inside `ApiSuccessResponse<AuthResult>`.
 */
export interface AuthResult {
  readonly user: PublicUser;
  readonly tokens: TokenPair;
} 