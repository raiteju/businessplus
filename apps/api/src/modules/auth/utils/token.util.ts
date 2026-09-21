/**
 * @businessplus/api — JWT signing and verification
 *
 * Two token types, two secrets, one module.
 *
 *   - Access tokens:  short-lived (15m), signed with JWT_ACCESS_SECRET.
 *   - Refresh tokens: long-lived (30d), signed with JWT_REFRESH_SECRET.
 *
 * Both token types carry the same JwtPayload shape (sub, role, email,
 * type, iat, exp). Refresh tokens additionally carry a `jti` (JWT ID)
 * used for reuse detection.
 *
 * Why refresh tokens also carry role/email, even though nothing reads
 * them:
 *   The runtime type guard (isBusinessPlusPayload) validates the JWT
 *   against the shared-types JwtPayload contract, which declares role
 *   and email as required fields. Embedding them on refresh tokens
 *   keeps a single guard for both types and avoids a type/contract
 *   split. The type claim ('access' vs 'refresh') is what prevents
 *   cross-use; the payload fields are informational.
 *
 *   The refresh service never reads role/email from the payload — it
 *   looks up the user by ID and uses the DB's current values when
 *   signing the next access token. A stale role on a refresh token is
 *   harmless because it never reaches an authorization decision.
 *
 * ESM note:
 *   This module is loaded as ESM. Node's built-in crypto.randomBytes
 *   must be imported at the top of the file, not require()-d inside a
 *   function — `require` is not defined under ESM.
 */

import { randomBytes } from 'node:crypto';

import jwt, { type JwtPayload as RawJwtPayload, type SignOptions } from 'jsonwebtoken';

import { env } from '../../../config/env';
import { ApiError } from '../../../shared/core/ApiError';

import type { JwtPayload, TokenPair, UserRole } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

const ACCESS_TOKEN_TYPE = 'access' as const;
const REFRESH_TOKEN_TYPE = 'refresh' as const;

const MAX_TTL_SECONDS = 400 * 24 * 60 * 60; // 400 days, jsonwebtoken ceiling

// ─────────────────────────────────────────────────────────────────────────────
// Signing
// ─────────────────────────────────────────────────────────────────────────────

export function signAccessToken(user: {
  readonly userId: string;
  readonly role: UserRole;
  readonly email: string;
}): string {
  return jwt.sign(
    {
      sub: user.userId,
      role: user.role,
      email: user.email,
      type: ACCESS_TOKEN_TYPE,
    },
    env.JWT_ACCESS_SECRET,
    {
      expiresIn: env.JWT_ACCESS_EXPIRES_IN as SignOptions['expiresIn'],
      issuer: 'businessplus',
      audience: 'businessplus:access',
    },
  );
}

/**
 * Sign a refresh token. Includes `role` and `email` alongside `jti` so
 * the payload satisfies the shared-types JwtPayload contract.
 *
 * The `jti` is a random identifier retained for future correlation; the
 * reuse-detection logic in auth.service.ts compares SHA-256 hashes of
 * the full token, not the jti.
 */
export function signRefreshToken(user: {
  readonly userId: string;
  readonly role: UserRole;
  readonly email: string;
}): {
  readonly token: string;
  readonly jti: string;
} {
  const jti = generateJti();
  const token = jwt.sign(
    {
      sub: user.userId,
      role: user.role,
      email: user.email,
      type: REFRESH_TOKEN_TYPE,
      jti,
    },
    env.JWT_REFRESH_SECRET,
    {
      expiresIn: env.JWT_REFRESH_EXPIRES_IN as SignOptions['expiresIn'],
      issuer: 'businessplus',
      audience: 'businessplus:refresh',
    },
  );
  return { token, jti };
}

export function signTokenPair(user: {
  readonly userId: string;
  readonly role: UserRole;
  readonly email: string;
}): TokenPair & { readonly refreshJti: string } {
  const accessToken = signAccessToken(user);
  const { token: refreshToken, jti: refreshJti } = signRefreshToken({
    userId: user.userId,
    role: user.role,
    email: user.email,
  });

  const nowSeconds = Math.floor(Date.now() / 1000);

  return {
    accessToken,
    refreshToken,
    accessTokenExpiresAt: (nowSeconds + parseTtl(env.JWT_ACCESS_EXPIRES_IN)) * 1000,
    refreshTokenExpiresAt: (nowSeconds + parseTtl(env.JWT_REFRESH_EXPIRES_IN)) * 1000,
    refreshJti,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Verification
// ─────────────────────────────────────────────────────────────────────────────

export function verifyAccessToken(token: string): JwtPayload | null {
  return verifyAndValidate(token, env.JWT_ACCESS_SECRET, ACCESS_TOKEN_TYPE);
}

export function verifyRefreshToken(token: string): JwtPayload | null {
  return verifyAndValidate(token, env.JWT_REFRESH_SECRET, REFRESH_TOKEN_TYPE);
}

export function decodeTokenUnsafe(token: string): JwtPayload | null {
  const decoded = jwt.decode(token, { complete: false });
  if (!decoded || typeof decoded === 'string') {
    return null;
  }
  return isBusinessPlusPayload(decoded) ? (decoded as JwtPayload) : null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Internal
// ─────────────────────────────────────────────────────────────────────────────

function verifyAndValidate(
  token: string,
  secret: string,
  expectedType: 'access' | 'refresh',
): JwtPayload | null {
  if (typeof token !== 'string' || token.length === 0) {
    return null;
  }
  try {
    const decoded = jwt.verify(token, secret, {
      issuer: 'businessplus',
      audience: `businessplus:${expectedType}`,
    });
    if (!isBusinessPlusPayload(decoded)) {
      return null;
    }
    if (decoded.type !== expectedType) {
      return null;
    }
    return decoded as JwtPayload;
  } catch {
    return null;
  }
}

/**
 * Runtime shape check matching the shared-types JwtPayload contract.
 * Both access and refresh tokens are signed with the full shape, so a
 * single guard is sufficient.
 */
function isBusinessPlusPayload(value: unknown): value is RawJwtPayload & JwtPayload {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const p = value as Record<string, unknown>;
  return (
    typeof p.sub === 'string' &&
    typeof p.email === 'string' &&
    typeof p.role === 'string' &&
    typeof p.type === 'string' &&
    (p.type === 'access' || p.type === 'refresh') &&
    typeof p.iat === 'number' &&
    typeof p.exp === 'number'
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// TTL parsing
// ─────────────────────────────────────────────────────────────────────────────

function parseTtl(ttl: string): number {
  const match = /^(\d+)\s*(s|m|h|d)?$/i.exec(ttl.trim());
  if (!match || match[1] === undefined) {
    throw ApiError.internal(`Invalid TTL string: "${ttl}"`, {
      code: 'JWT_TTL_INVALID',
      metadata: { ttl },
    });
  }
  const value = Number.parseInt(match[1], 10);
  const unit = (match[2] ?? 's').toLowerCase();

  const unitSeconds: Record<string, number> = {
    s: 1,
    m: 60,
    h: 60 * 60,
    d: 24 * 60 * 60,
  };

  const multiplier = unitSeconds[unit];
  if (multiplier === undefined) {
    throw ApiError.internal(`Invalid TTL unit: "${unit}"`, {
      code: 'JWT_TTL_INVALID',
      metadata: { ttl, unit },
    });
  }

  const seconds = value * multiplier;
  if (seconds <= 0 || seconds > MAX_TTL_SECONDS) {
    throw ApiError.internal(`TTL out of range: "${ttl}"`, {
      code: 'JWT_TTL_INVALID',
      metadata: { ttl, seconds },
    });
  }

  return seconds;
}

// ─────────────────────────────────────────────────────────────────────────────
// Utilities
// ─────────────────────────────────────────────────────────────────────────────

function generateJti(): string {
  return randomBytes(16).toString('hex');
}