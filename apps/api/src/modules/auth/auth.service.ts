/**
 * @businessplus/api -- auth service (business logic)
 *
 * Every authentication rule lives here. The controller parses HTTP
 * and calls into this file; the repository handles data access. This
 * file is where the actual decisions happen -- whether a login is
 * valid, whether an email is already taken, what happens on a replay
 * attempt, how OAuth email matches are resolved.
 *
 * Dependency direction:
 *   controller  ->  service  ->  repository
 *   controller  ->  service  ->  password.util / token.util / token-hash.util
 *   controller  ->  service  ->  notification queue (Phase 12)
 *
 * The service never sees Express types (`Request`, `Response`). It
 * takes typed inputs and returns typed outputs, which means:
 *   - Tests can call it without an HTTP server.
 *   - The same functions can be invoked from CLI scripts, workers, or
 *     a future GraphQL layer without modification.
 *   - Errors are always ApiError, never raw HttpExceptions, so the
 *     middleware chain treats every failure path identically.
 *
 * PROVIDER STUB ON REGISTRATION (Phase 8.1)
 *
 *   When `role === 'provider'`, the register flow creates a minimal
 *   `ProviderProfile` stub (empty services, city center as placeholder
 *   location) immediately after the User is inserted. This keeps the
 *   1:1 invariant `User(role:provider) <-> ProviderProfile` intact
 *   from the moment of registration.
 *
 *   The stub carries no services, so the provider is not matchable
 *   until they complete their profile via `PATCH /provider/profile`.
 *   That is the intended flow -- registration captures identity;
 *   onboarding captures services + location.
 *
 *   ROLLBACK: if stub creation fails, we hard-delete the just-inserted
 *   User (via `authRepo.deleteUserById`) and throw a 500. The
 *   alternative -- leaving an orphan User with no profile -- would
 *   occupy the unique email index entry forever and permanently lock
 *   the user out of re-registering with that email. The rollback's
 *   own failure mode (delete also fails) is logged at error and does
 *   not obscure the primary error: the operator must clean up manually,
 *   and the log line names the exact userId + email.
 *
 * Session model (single refresh token per user):
 *   The User schema stores exactly one `refreshTokenHash`. This means
 *   logging in on a new device ROTATES the session -- the previous
 *   device's refresh token immediately stops working. Its access token
 *   stays valid until its 15-minute expiry, so the user isn't abruptly
 *   kicked mid-action; they simply can't extend the session.
 *
 *   Trade-off: simpler schema, simpler reuse-detection logic, and a
 *   security posture of "one active session per account". Users with
 *   a phone + laptop habit will log in on the laptop, then again on
 *   the phone, and the laptop will silently lose refresh ability.
 *
 *   If this becomes a real UX problem, the fix is a sessions
 *   collection (one document per active session) and a shift to
 *   "detect replay of a revoked session" reuse detection. Deferred
 *   to a future phase -- documented here so the constraint is explicit.
 *
 * Reuse detection:
 *   On refresh, if the token verifies cryptographically (valid
 *   signature, not expired) but its hash does NOT match the stored
 *   hash, we treat it as a replay. The stored hash is cleared
 *   (revoking the current session) and the response is 401. This is
 *   the standard "token family invalidation" defense against stolen
 *   refresh tokens.
 *
 *   Rationale: legitimate refresh always sends the CURRENT token; if
 *   a client sends an OLD token, either the client has a bug, or an
 *   attacker captured a token that has since been rotated. We can't
 *   distinguish the two -- so we fail closed.
 *
 * ---------------------------------------------------------------------
 * PASSWORD RESET EMAIL -- ENQUEUED, NOT SENT INLINE
 * ---------------------------------------------------------------------
 *
 *   `forgotPassword` does NOT send the reset email directly. It
 *   persists the token hash on the User document and enqueues a
 *   `notifications.send_password_reset` job on the BullMQ queue.
 *   The worker's `notification.service.ts` resolves the recipient,
 *   renders the email via `renderPasswordReset`, and sends it via
 *   SMTP (or logs it to the worker's stdout when SMTP is unset).
 *
 *   Why enqueue instead of sending inline:
 *
 *     1. An SMTP round-trip can take hundreds of milliseconds to
 *        several seconds. The API's `/auth/forgot-password` endpoint
 *        must return quickly -- it is enumeration-safe and returns
 *        200 for every input, including unknown emails. Blocking that
 *        response on an SMTP send is a poor experience and couples
 *        request latency to the mail server.
 *
 *     2. Retries. SMTP blips are transient; the queue retries with
 *        backoff. An inline send has no retry mechanism without
 *        writing one in the request path.
 *
 *     3. The notification pipeline already exists. `resolvePasswordReset`
 *        and `renderPasswordReset` were written in Phase 12 and are
 *        unused until this enqueue lands. Wiring the enqueue completes
 *        the contract without duplicating the render logic.
 *
 *   FAILURE HANDLING: if the enqueue itself throws (queue down, Redis
 *   unreachable), the error is logged and swallowed. The API MUST
 *   still return 200 -- returning 500 on a queue outage would both
 *   break the user's experience and (worse) leak that an email IS
 *   registered when the enqueue happens to succeed for some requests
 *   and fail for others.
 *
 * ---------------------------------------------------------------------
 * AVATAR UPDATE (updateAvatar)
 * ---------------------------------------------------------------------
 *
 *   Sets or clears `User.avatarUrl` for the authenticated caller.
 *   Mirrors `changePassword`'s shape: authenticated self-mutation,
 *   returns the refreshed `OwnProfile` so the client can render the
 *   new state without a follow-up GET.
 *
 *   WHERE THIS LIVES AND WHY
 *
 *     `avatarUrl` is a field on the `User` document, not on
 *     `ProviderProfile`. The provider profile editor
 *     (`/provider/profile`) is the Web UI that surfaces it, but the
 *     write itself is a User-field mutation, and the User-field
 *     mutation surface belongs to the auth module. The endpoint is
 *     `PATCH /auth/me/avatar`, parallel in shape to
 *     `POST /auth/change-password`.
 *
 *     This means both providers AND customers can set an avatar --
 *     the endpoint has no role gate. A customer changing their avatar
 *     from a future `/account/profile` page hits the same handler.
 *     Correct, because the field is role-agnostic.
 *
 *   NO MODERATION
 *
 *     The value is either a Cloudinary public_id (generated by the
 *     signed-upload flow, which our server authorized) or an absolute
 *     URL (from Google's OAuth `picture` claim -- which Google
 *     vouches for). Neither is user-authored free text. Passing them
 *     through the anti-bypass moderation pipeline would be measuring
 *     the wrong thing.
 *
 *     If a client sends a bogus string, the Web-side `UserAvatar`
 *     renders a broken image, its `onError` fires, and initials fall
 *     back. No server-side check needed.
 *
 *   NO NOTIFICATION
 *
 *     A user changing their own avatar is not a notifiable event for
 *     any other party. The endpoint fires no queue job.
 *
 *   NO SESSION REVOCATION
 *
 *     Unlike `changePassword`, this does NOT clear the refresh token
 *     hash. Changing an avatar is not a credential change -- there is
 *     no security reason to force re-login. A user who updates their
 *     avatar stays signed in on every device.
 */

import { OAuth2Client } from 'google-auth-library';
import { env } from '../../config/env';
import { ApiError } from '../../shared/core/ApiError';
import { enqueue } from '../../shared/queue/bullmq-producer';
import { generateOpaqueToken, hashOpaqueToken } from './utils/token-hash.util';
import { hashPassword, needsRehash, verifyPassword } from './utils/password.util';
import {
  signTokenPair,
  verifyRefreshToken,
} from './utils/token.util';

import * as authRepo from './auth.repository';
import * as providerService from '../provider/provider.service';
import * as mediaRepo from '../upload/media.repository';

import type { LeanUser } from './auth.repository';
import type {
  AuthResult,
  City,
  ForgotPasswordInput,
  GoogleLoginInput,
  LoginInput,
  OwnProfile,
  PublicUser,
  RegisterInput,
  TokenPair,
  UserRole,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Configuration constants
// -----------------------------------------------------------------------------

/**
 * Password-reset token lifetime. The reset link in the email is valid
 * for this window -- after that, the user must request a new one.
 *
 * 30 minutes is a compromise: short enough that a leaked email doesn't
 * grant indefinite account access, long enough that a user checking
 * their inbox after a meeting can still complete the flow. Most
 * products land between 15 and 60 minutes; 30 is the median.
 */
const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;

// -----------------------------------------------------------------------------
// Google OAuth client (lazily initialized)
// -----------------------------------------------------------------------------

/**
 * The Google client is created once at module load IF the config is
 * present. In dev, `GOOGLE_CLIENT_ID` may be unset -- in that case
 * `googleClient` is `null` and `loginWithGoogle` fails with a clear
 * 503 error instead of crashing at import time. This mirrors the
 * pattern from `redis.ts` -- optional subsystems must not take down
 * boot.
 */
const googleClient: OAuth2Client | null =
  env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_ID.length > 0
    ? new OAuth2Client(env.GOOGLE_CLIENT_ID)
    : null;

// -----------------------------------------------------------------------------
// Registration
// -----------------------------------------------------------------------------

/**
 * Create a new account. Fails with 409 if the email is already taken.
 *
 * The service handles two duplicate cases:
 *   1. Pre-check via `existsByEmail` -- the common path, produces a clean
 *      conflict error before any password hashing happens (which would
 *      otherwise waste ~100ms of CPU).
 *   2. Post-insert duplicate-key error -- the race case, where two
 *      concurrent registrations both passed the pre-check. Mongoose
 *      throws `MongoServerError: E11000`, which we catch and translate.
 *
 * Both cases must be handled; the pre-check is fast but not atomic.
 *
 * PROVIDER STUB (Phase 8.1)
 *
 *   For `role === 'provider'`, after the User is inserted we call
 *   `providerService.createStubForProvider` to create the 1:1
 *   `ProviderProfile`. The stub carries an empty services array and
 *   the city center as placeholder location -- the provider fills in
 *   real values via `PATCH /provider/profile`.
 *
 *   If stub creation fails, we roll back the User (hard delete) and
 *   throw 500. The email becomes available again; the caller can
 *   retry the whole registration. See the file header for the full
 *   rationale.
 *
 * CITY CONTEXT
 *
 *   The `city` argument comes from `req.geo.city` (resolved by
 *   `geoContext` middleware). It is used for both the `cityId` and
 *   the placeholder `location` (city center) of the stub. A customer
 *   registration ignores the argument entirely -- it is only consulted
 *   on the provider path. Passing it unconditionally keeps the
 *   service signature stable across roles, avoiding an overload with
 *   two nearly-identical bodies.
 */
export async function register(
  input: RegisterInput,
  city: City,
): Promise<AuthResult> {
  const email = input.email.toLowerCase().trim();

  if (await authRepo.existsByEmail(email)) {
    throw ApiError.conflict('An account with this email already exists', {
      code: 'AUTH_EMAIL_TAKEN',
      metadata: { email },
    });
  }

  const passwordHash = await hashPassword(input.password);

  let user: LeanUser;
  try {
    user = await authRepo.createUser({
      email,
      name: input.name,
      role: input.role,
      passwordHash,
      googleId: null,
      linkedProviders: [],
      emailVerified: false,
      avatarUrl: null,
    });
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      // Race condition: another request inserted between existsByEmail
      // and createUser. Same user-visible error as the pre-check path.
      throw ApiError.conflict('An account with this email already exists', {
        code: 'AUTH_EMAIL_TAKEN',
        metadata: { email },
      });
    }
    throw err;
  }

  // -- Provider stub (Phase 8.1) --
  //
  // Only on the provider path. If this throws, we roll back the User
  // and propagate a 500. See the file header for the failure-mode
  // reasoning and the reason hard-delete (not soft-delete) is correct
  // here.
  if (input.role === 'provider') {
    try {
      await providerService.createStubForProvider(
        user._id.toString(),
        city.id,
        city.center,
      );
    } catch (stubErr) {
      // Log the primary failure with the exact identifiers needed for
      // manual cleanup if the rollback also fails.
      console.error(
        '[auth] provider stub creation failed -- attempting user rollback',
        {
          userId: user._id.toString(),
          email: user.email,
          err: stubErr,
        },
      );

      // Best-effort rollback. If this also fails, log at error and
      // still throw -- the operator needs the userId + email to clean
      // up, which the log line above already names. We do NOT try to
      // undo the rollback attempt itself: there is no deeper safety
      // net, and adding one would hide the fact that manual
      // intervention is required.
      try {
        await authRepo.deleteUserById(user._id.toString());
      } catch (rollbackErr) {
        console.error(
          '[auth] REGISTRATION ROLLBACK FAILED -- orphan user requires ' +
            'manual cleanup',
          {
            userId: user._id.toString(),
            email: user.email,
            err: rollbackErr,
          },
        );
      }

      throw ApiError.internal(
        'Registration could not be completed. Please try again.',
        {
          code: 'AUTH_PROVIDER_STUB_FAILED',
          metadata: { email: user.email },
        },
      );
    }
  }

  const tokens = await issueFreshSession(user._id.toString(), user.role, user.email);
  await authRepo.updateLastLogin(user._id.toString());

  return {
    user: toPublicUser(user),
    tokens,
  };
}

// -----------------------------------------------------------------------------
// Login (password)
// -----------------------------------------------------------------------------

/**
 * Authenticate with email + password.
 *
 * Every failure path returns the SAME 401 error message ("Invalid email
 * or password"). Distinguishing "no such user" from "wrong password"
 * would leak which emails are registered -- a low-cost but real
 * enumeration vector that botnets exploit to build target lists.
 *
 * The one exception is an OAuth-only account (has a Google ID but no
 * password hash) -- we return a distinct error there, because it's
 * actionable: the user needs to click "Sign in with Google". This
 * exception is safe because it reveals only that the account exists
 * AND has Google linked, which the user would find out anyway by
 * trying Google login.
 */
export async function login(input: LoginInput): Promise<AuthResult> {
  const email = input.email.toLowerCase().trim();
  const user = await authRepo.findByEmail(email);

  if (!user) {
    // Constant-time-ish: always run a bcrypt compare even for missing
    // users, using a fixed dummy hash. This prevents timing analysis
    // from distinguishing "no user" from "wrong password".
    //
    // The dummy hash is a precomputed bcrypt of a random string at cost
    // 10 -- mathematically equivalent to any real hash for timing
    // purposes. We do NOT throw before this point so the timing is
    // dominated by bcrypt, not by the repository lookup.
    await verifyPassword(input.password, DUMMY_BCRYPT_HASH);
    throw ApiError.unauthorized('Invalid email or password', {
      code: 'AUTH_INVALID_CREDENTIALS',
    });
  }

  // OAuth-only account. The user has no password hash; verification
  // cannot succeed. Return a distinct, actionable error.
  if (!user.passwordHash) {
    throw ApiError.badRequest(
      'This account uses Google Sign-In. Please sign in with Google.',
      { code: 'AUTH_OAUTH_ONLY_ACCOUNT' },
    );
  }

  const ok = await verifyPassword(input.password, user.passwordHash);
  if (!ok) {
    throw ApiError.unauthorized('Invalid email or password', {
      code: 'AUTH_INVALID_CREDENTIALS',
    });
  }

  // Transparent cost upgrade. If we've bumped BCRYPT_COST since this
  // user registered, re-hash at the new cost and update. Users never
  // notice; the stored hash gradually modernizes.
  if (needsRehash(user.passwordHash)) {
    const newHash = await hashPassword(input.password);
    await authRepo.updatePasswordHash(user._id.toString(), newHash);
  }

  const tokens = await issueFreshSession(user._id.toString(), user.role, user.email);
  await authRepo.updateLastLogin(user._id.toString());

  return {
    user: toPublicUser(user),
    tokens,
  };
}

/**
 * Precomputed bcrypt hash used ONLY for constant-time comparison on
 * missing-user paths. Value is `bcrypt('not-a-real-password-9f3a7c', 10)`.
 * Regenerate if BCRYPT_COST ever changes.
 */
const DUMMY_BCRYPT_HASH =
  '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';

// -----------------------------------------------------------------------------
// Login (Google OAuth)
// -----------------------------------------------------------------------------

/**
 * Authenticate via Google ID token.
 *
 * The client sends a JWT issued by Google after the user completes the
 * Google Sign-In SDK flow. We verify it against Google's public keys
 * (network call, cached by the library), then map the result to one of
 * three account states:
 *
 *   1. `googleId` matches an existing user -> log in.
 *   2. `email` matches an existing user (no googleId yet) -> link Google
 *      to that account, log in. This is the "I registered with email,
 *      now I want to use Google" case. Safe because Google verified the
 *      email -- same person controls the address.
 *   3. No match -> create a new customer account with `emailVerified: true`
 *      (Google proved the address) and `role: 'customer'`.
 *
 * Role assignment for case 3 is 'customer'. Providers sign up via the
 * email/password flow, where role selection is explicit. If a provider
 * wants Google login, they link it after registering.
 */
export async function loginWithGoogle(input: GoogleLoginInput): Promise<AuthResult> {
  if (!googleClient) {
    throw ApiError.serviceUnavailable(
      'Google Sign-In is not configured on this environment',
      { code: 'AUTH_GOOGLE_NOT_CONFIGURED' },
    );
  }

  const ticket = await googleClient.verifyIdToken({
    idToken: input.idToken,
    audience: env.GOOGLE_CLIENT_ID!,
  }).catch(() => null);

  if (!ticket) {
    throw ApiError.unauthorized('Google sign-in failed', {
      code: 'AUTH_GOOGLE_INVALID_TOKEN',
    });
  }

  const payload = ticket.getPayload();
  if (!payload || !payload.sub || !payload.email) {
    throw ApiError.unauthorized('Google sign-in failed', {
      code: 'AUTH_GOOGLE_INVALID_PAYLOAD',
    });
  }

  const googleId = payload.sub;
  const email = payload.email.toLowerCase().trim();
  const name = (payload.name ?? email.split('@')[0] ?? 'User').trim();
  const avatarUrl = payload.picture ?? null;

  // -- Case 1: existing googleId match --
  let user = await authRepo.findByGoogleId(googleId);

  if (user) {
    // Known Google account. Update last login, issue tokens.
    const tokens = await issueFreshSession(user._id.toString(), user.role, user.email);
    await authRepo.updateLastLogin(user._id.toString());
    return { user: toPublicUser(user), tokens };
  }

  // -- Case 2: existing email match --
  user = await authRepo.findByEmail(email);

  if (user) {
    // Link Google to the existing account. The repository handles
    // marking emailVerified=true and adding to linkedProviders.
    await authRepo.linkGoogleAccount(user._id.toString(), googleId, avatarUrl);

    // Re-fetch so the returned user reflects the link (googleId,
    // linkedProviders, and possibly avatarUrl are now different).
    const refreshed = await authRepo.findById(user._id.toString());
    const resolved = refreshed ?? user;

    const tokens = await issueFreshSession(
      resolved._id.toString(),
      resolved.role,
      resolved.email,
    );
    await authRepo.updateLastLogin(resolved._id.toString());
    return { user: toPublicUser(resolved), tokens };
  }

  // -- Case 3: brand-new user --
  try {
    user = await authRepo.createUser({
      email,
      name,
      role: 'customer',
      passwordHash: null,
      googleId,
      linkedProviders: ['google'],
      emailVerified: true,
      avatarUrl,
    });
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      // Extremely rare: another request created the account between
      // our findByEmail and createUser. Retry the lookup once.
      user = await authRepo.findByGoogleId(googleId);
      if (!user) {
        throw ApiError.conflict(
          'This email was just registered. Please try signing in again.',
          { code: 'AUTH_REGISTRATION_RACE' },
        );
      }
    } else {
      throw err;
    }
  }

  const tokens = await issueFreshSession(user._id.toString(), user.role, user.email);
  await authRepo.updateLastLogin(user._id.toString());

  return { user: toPublicUser(user), tokens };
}

// -----------------------------------------------------------------------------
// Refresh (rotation + reuse detection)
// -----------------------------------------------------------------------------

/**
 * Rotate a refresh token. Every successful refresh returns a NEW
 * refresh token and invalidates the old one -- the client must store
 * the new value.
 *
 * Reuse detection: if the token verifies cryptographically (i.e. it was
 * issued by us and hasn't expired) but its hash does NOT match the
 * stored value, we treat it as a replay of a previously rotated token
 * and revoke the session. This is the standard defense against a
 * stolen refresh token being used after the legitimate client has
 * already rotated past it.
 */
export async function refresh(rawRefreshToken: string): Promise<AuthResult> {
  const payload = verifyRefreshToken(rawRefreshToken);
  if (!payload) {
    // Signature invalid, expired, wrong type, or malformed. No session
    // to revoke -- the token never belonged to us.
    throw ApiError.unauthorized('Invalid or expired refresh token', {
      code: 'AUTH_INVALID_REFRESH_TOKEN',
    });
  }

  const userId = payload.sub;
  const candidateHash = hashOpaqueToken(rawRefreshToken);

  // Check if this token matches the currently-stored hash. If not, it's
  // either a valid old token (replay) or a token whose hash was cleared
  // (logout on another device). Either way, fail closed.
  const matches = await authRepo.refreshTokenHashMatches(userId, candidateHash);

  if (!matches) {
    // Reuse detected. The safest response is to revoke the current
    // session entirely -- clear the stored hash so even the legitimate
    // client can't refresh with the token it's still holding. Forces
    // a re-login on both the legitimate device and the attacker.
    await authRepo.setRefreshTokenHash(userId, null);

    throw ApiError.unauthorized(
      'Session expired. Please sign in again.',
      {
        code: 'AUTH_REFRESH_REUSE_DETECTED',
        metadata: { userId },
      },
    );
  }

  // Token is valid AND current. Load the user to confirm they're still
  // active and to build the AuthResult.
  const user = await authRepo.findById(userId);
  if (!user) {
    // User was deleted between issuance and refresh. Revoke and 401.
    await authRepo.setRefreshTokenHash(userId, null);
    throw ApiError.unauthorized('Session expired. Please sign in again.', {
      code: 'AUTH_USER_GONE',
    });
  }

  if (user.status === 'suspended') {
    await authRepo.setRefreshTokenHash(userId, null);
    throw ApiError.forbidden('Your account has been suspended', {
      code: 'AUTH_ACCOUNT_SUSPENDED',
    });
  }

  // Rotate: issue a fresh session. This overwrites the stored hash
  // with the new refresh token's hash, atomically invalidating the
  // old one.
  const tokens = await issueFreshSession(userId, user.role, user.email);
  await authRepo.updateLastLogin(userId);

  return { user: toPublicUser(user), tokens };
}

// -----------------------------------------------------------------------------
// Logout
// -----------------------------------------------------------------------------

/**
 * Revoke the current session. The access token stays valid until its
 * 15-minute expiry -- JWT revocation lists are out of scope -- but the
 * refresh token is cleared, so the session cannot be extended.
 *
 * Returns silently if the user has no active session. Logout is
 * idempotent -- a client calling it twice, or after a stale refresh,
 * should not see an error.
 */
export async function logout(userId: string): Promise<void> {
  await authRepo.setRefreshTokenHash(userId, null);
}

// -----------------------------------------------------------------------------
// Forgot password (enumeration-safe)
// -----------------------------------------------------------------------------

/**
 * Initiate a password reset. ALWAYS returns successfully, regardless
 * of whether the email is registered.
 *
 * Enumeration prevention is the entire reason for the silent-success
 * contract: if we returned 404 for unknown emails, an attacker could
 * POST a list of candidate emails and learn which are registered. The
 * cost is that a user who mistypes their email gets a "check your
 * inbox" message and never receives an email -- but that's the standard
 * trade-off every major service accepts.
 *
 * If the email IS registered:
 *   1. Generate a fresh opaque token (256-bit CSPRNG).
 *   2. Hash it with SHA-256 and store + set a 30-minute expiry.
 *      (Overwrites any previous pending reset -- issuing a new one
 *      invalidates the old link, which is a good security property.)
 *   3. Enqueue a `notifications.send_password_reset` job on the
 *      BullMQ queue. The worker's notification service resolves the
 *      recipient, renders the email via `renderPasswordReset`, and
 *      sends it via SMTP.
 *
 *   WHY ENQUEUE, NOT SEND INLINE:
 *   See the file header "PASSWORD RESET EMAIL -- ENQUEUED, NOT SENT
 *   INLINE". TL;DR -- SMTP latency must not block the request, retries
 *   come free via the queue, and the Phase 12 pipeline already exists.
 *
 *   FAILURE POLICY:
 *   If the enqueue itself throws (queue down, Redis unreachable), the
 *   error is logged and swallowed. The API MUST still return 200 --
 *   returning 500 on a queue outage would break the enumeration-safe
 *   contract AND would leak which emails are registered (200 for the
 *   enqueue-ok case, 500 for the enqueue-fail case, on the same input).
 */
export async function forgotPassword(input: ForgotPasswordInput): Promise<void> {
  const email = input.email.toLowerCase().trim();
  const user = await authRepo.findByEmail(email);

  if (!user) {
    // Silent no-op. The controller returns 200 regardless.
    // Intentionally do NOT log at info level -- a log line per unknown
    // email would itself be an enumeration signal to anyone with log
    // access. The controller's request log is the only record.
    return;
  }

  if (user.status === 'suspended' || user.status === 'deleted') {
    // Same silent no-op -- do not send reset links to unusable accounts.
    return;
  }

  const rawToken = generateOpaqueToken();
  const tokenHash = hashOpaqueToken(rawToken);
  const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);

  await authRepo.setPasswordResetToken(user._id.toString(), tokenHash, expiresAt);

  // -- Enqueue the reset email --
  //
  // The worker's `notification.service.ts` owns the URL construction
  // and template rendering -- see `resolvePasswordReset` there. All
  // this service passes is the identifying triple: who, where, and
  // the raw token (the worker builds the URL from `WEB_BASE_URL`).
  //
  // The idempotency key includes the raw token so that a BullMQ retry
  // of the SAME job does not double-send (same key), while a NEW
  // forgot-password request (fresh token) enqueues cleanly. This
  // matches the pattern used for the review notifications.
  try {
    await enqueue(
      'notifications.send_password_reset',
      {
        userId: user._id.toString(),
        email: user.email,
        resetToken: rawToken,
      },
      { idempotencyKey: `password-reset-${rawToken}` },
    );
  } catch (err) {
    // Non-fatal. The API contract is enumeration-safe (always 200).
    // A queue outage must not break the response or leak which
    // emails are registered.
    console.error(
      '[auth] forgotPassword: failed to enqueue password_reset notification',
      {
        userId: user._id.toString(),
        err: err instanceof Error ? err.message : String(err),
      },
    );
  }
}

// -----------------------------------------------------------------------------
// Reset password
// -----------------------------------------------------------------------------

/**
 * Complete a password reset using a token from the email link.
 *
 * Failure modes and how they surface:
 *   - Malformed or unknown token -> 400 (invalid link)
 *   - Expired token -> 400 (invalid link, same message -- do not leak
 *     that the token WAS valid once)
 *   - Suspended/deleted user -> 400 (same generic message)
 *
 * On success:
 *   - Password hash updated.
 *   - Reset token cleared (single-use).
 *   - Refresh token cleared (all sessions invalidated -- the user must
 *     re-login on every device, which is the security-correct behavior
 *     after a credential change).
 */
export async function resetPassword(
  rawToken: string,
  newPassword: string,
): Promise<void> {
  const tokenHash = hashOpaqueToken(rawToken);
  const user = await authRepo.findByPasswordResetHash(tokenHash);

  if (!user) {
    throw ApiError.badRequest('This password reset link is invalid or expired', {
      code: 'AUTH_RESET_TOKEN_INVALID',
    });
  }

  const expiresAt = user.passwordResetExpiresAt;
  if (!expiresAt || expiresAt.getTime() < Date.now()) {
    // Expired. Clear the stale fields and reject. Same error message as
    // the "unknown token" case -- do not leak that this token existed.
    await authRepo.setPasswordResetToken(user._id.toString(), null, null);
    throw ApiError.badRequest('This password reset link is invalid or expired', {
      code: 'AUTH_RESET_TOKEN_EXPIRED',
    });
  }

  if (user.status === 'suspended' || user.status === 'deleted') {
    throw ApiError.badRequest('This password reset link is invalid or expired', {
      code: 'AUTH_RESET_USER_INACTIVE',
    });
  }

  const newHash = await hashPassword(newPassword);

  await authRepo.updatePasswordHash(user._id.toString(), newHash);
  await authRepo.setPasswordResetToken(user._id.toString(), null, null);
  await authRepo.setRefreshTokenHash(user._id.toString(), null);
}

// -----------------------------------------------------------------------------
// Change password (authenticated)
// -----------------------------------------------------------------------------

/**
 * Change password for a logged-in user. Requires the current password.
 *
 * Rejects OAuth-only accounts -- they have no password to change. If a
 * user wants to add a password to a Google-only account, that's a
 * separate "set initial password" flow (not yet implemented; the user
 * can go through forgot-password after adding an email, or we add
 * an explicit "link password" endpoint in a future phase).
 *
 * On success, the refresh token is cleared -- all other sessions are
 * invalidated. The current device's access token stays valid for its
 * remaining lifetime; the user must re-login after that.
 */
export async function changePassword(
  userId: string,
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  const user = await authRepo.findByEmail(
    (await authRepo.findById(userId))?.email ?? '',
  );

  if (!user || user._id.toString() !== userId) {
    throw ApiError.notFound('Account not found', {
      code: 'AUTH_USER_NOT_FOUND',
    });
  }

  if (!user.passwordHash) {
    throw ApiError.badRequest(
      'This account uses Google Sign-In and has no password to change.',
      { code: 'AUTH_OAUTH_ONLY_ACCOUNT' },
    );
  }

  const currentOk = await verifyPassword(currentPassword, user.passwordHash);
  if (!currentOk) {
    throw ApiError.unauthorized('Current password is incorrect', {
      code: 'AUTH_CURRENT_PASSWORD_WRONG',
    });
  }

  const newHash = await hashPassword(newPassword);

  await authRepo.updatePasswordHash(userId, newHash);
  await authRepo.setRefreshTokenHash(userId, null);
}

// -----------------------------------------------------------------------------
// Update avatar (authenticated)
// -----------------------------------------------------------------------------

/**
 * Set or clear the authenticated user's avatar.
 *
 * See the file header "AVATAR UPDATE (updateAvatar)" for the design
 * decisions: why this lives in the auth module, why it has no role
 * gate, why no moderation, why no notification, and why the session
 * is not revoked.
 *
 * `avatarUrl` is a Cloudinary public_id or null (clear). Older rows
 * may hold an absolute URL; the Web-side renderer normalizes both
 * string shapes at display time -- see `apps/web/src/lib/cloudinary-url.ts`.
 *
 * SECURITY: a new avatar must be a live IMAGE in the caller's own
 * media library. The avatar is shown publicly (provider profiles,
 * reviews), so accepting any string would let a caller display
 * someone else's private photo or an arbitrary external link.
 *
 * Returns the refreshed `OwnProfile` so the caller can render the new
 * state without a follow-up GET. Same posture as `getOwnProfile`, just
 * with a write in front.
 *
 * The user-existence pre-check is not strictly required -- `setAvatarUrl`
 * is a silent no-op on a missing user and `getOwnProfile` would 404
 * anyway -- but doing it up-front avoids a wasted write in the
 * (unlikely) race where the user was deleted mid-request.
 */
/**
 * Change the authenticated user's display name and/or phone number and
 * return the refreshed `OwnProfile`. Validation and normalization happen
 * in `updateProfileSchema`; a field left `undefined` is not touched and
 * `phone: null` removes the number. The session is not affected.
 */
export async function updateProfile(
  userId: string,
  changes: { readonly name?: string; readonly phone?: string | null },
): Promise<OwnProfile> {
  const existing = await authRepo.findById(userId);
  if (!existing) {
    throw ApiError.notFound('Account not found', {
      code: 'AUTH_USER_NOT_FOUND',
    });
  }

  if (changes.name !== undefined) {
    await authRepo.setName(userId, changes.name);
  }
  if (changes.phone !== undefined) {
    await authRepo.setPhone(userId, changes.phone);
  }

  return getOwnProfile(userId);
}

export async function updateAvatar(
  userId: string,
  avatarUrl: string | null,
): Promise<OwnProfile> {
  const existing = await authRepo.findById(userId);
  if (!existing) {
    throw ApiError.notFound('Account not found', {
      code: 'AUTH_USER_NOT_FOUND',
    });
  }

  if (avatarUrl !== null) {
    const asset = await mediaRepo.findLiveByPublicId(avatarUrl);
    if (
      asset === null ||
      asset.ownerId.toString() !== userId ||
      asset.resourceType !== 'image'
    ) {
      throw ApiError.unprocessableEntity(
        'This photo could not be found in your library',
        ['Upload the photo again and choose it as your profile photo.'],
        { code: 'AVATAR_NOT_OWNED' },
      );
    }
  }

  await authRepo.setAvatarUrl(userId, avatarUrl);

  return getOwnProfile(userId);
}

// -----------------------------------------------------------------------------
// Profile read
// -----------------------------------------------------------------------------

/**
 * Return the authenticated user's own profile. Includes fields the
 * owner can see but other users can't (linked providers, last login,
 * whether they have a password).
 */
export async function getOwnProfile(userId: string): Promise<OwnProfile> {
  const user = await authRepo.findById(userId);
  if (!user) {
    throw ApiError.notFound('Account not found', {
      code: 'AUTH_USER_NOT_FOUND',
    });
  }
  return toOwnProfile(user);
}

// -----------------------------------------------------------------------------
// Internal helpers
// -----------------------------------------------------------------------------

/**
 * Issue a fresh token pair, hash the refresh token, store it, and
 * return the tokens.
 *
 * Every successful authentication path (register, login, google,
 * refresh) calls this. Centralizing the store-then-return step means
 * we can't forget to persist the hash, which would break reuse
 * detection on the next refresh.
 */
async function issueFreshSession(
  userId: string,
  role: UserRole,
  email: string,
): Promise<TokenPair> {
  const pair = signTokenPair({ userId, role, email });
  const refreshHash = hashOpaqueToken(pair.refreshToken);
  await authRepo.setRefreshTokenHash(userId, refreshHash);

  // Return only the shared TokenPair shape -- the `refreshJti` field is
  // internal and callers don't need it (the hash is what reuse
  // detection compares against, not the jti).
  return {
    accessToken: pair.accessToken,
    refreshToken: pair.refreshToken,
    accessTokenExpiresAt: pair.accessTokenExpiresAt,
    refreshTokenExpiresAt: pair.refreshTokenExpiresAt,
  };
}

/**
 * Map a User document to the public client shape. Removes every
 * server-only field, coerces Date to ISO string, and flattens the
 * ObjectId to a string.
 *
 * This is THE mapping function. Every public-facing user response
 * goes through it, so leaking a server-only field requires editing
 * this single function -- much easier to audit than fifty controllers
 * each doing `{ ...user, passwordHash: undefined }`.
 */
function toPublicUser(user: LeanUser): PublicUser {
  return {
    id: user._id.toString(),
    email: user.email,
    name: user.name,
    role: user.role,
    status: user.status,
    avatarUrl: user.avatarUrl ?? null,
    emailVerified: user.emailVerified,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
}

/**
 * Map to the superset shape returned by /auth/me. Includes the extra
 * fields an account owner is allowed to see.
 */
function toOwnProfile(user: LeanUser): OwnProfile {
  const providers = user.linkedProviders ?? [];
  return {
    ...toPublicUser(user),
    linkedProviders: providers,
    lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
    hasPassword: user.passwordHash !== null && user.passwordHash !== undefined,
    hasGoogleLinked: providers.includes('google'),
    phone: user.phone ?? null,
  };
}

/**
 * True if `err` is a MongoDB duplicate-key error (code 11000). Used to
 * translate the race-condition insert failure into a clean 409.
 *
 * Cast to `unknown`-aware shape because MongoDB errors are not
 * instances of `Error` in every driver version, and their `code` field
 * is not in the standard Error interface.
 */
function isDuplicateKeyError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) {
    return false;
  }
  const e = err as { code?: unknown; name?: unknown };
  return e.code === 11000 || e.name === 'MongoServerError';
}