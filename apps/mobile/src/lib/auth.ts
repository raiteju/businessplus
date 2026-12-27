import type { AuthResult, LoginInput, OwnProfile, RegisterInput } from '@businessplus/shared-types';

import { apiRequest } from '@/lib/api';

/** Calls to /api/v1/auth — the same endpoints the website uses. */

export function login(input: LoginInput): Promise<AuthResult> {
  return apiRequest<AuthResult>('/api/v1/auth/login', { method: 'POST', json: input, auth: false });
}

export function register(input: RegisterInput): Promise<AuthResult> {
  return apiRequest<AuthResult>('/api/v1/auth/register', { method: 'POST', json: input, auth: false });
}

export function requestPasswordReset(email: string): Promise<void> {
  return apiRequest<void>('/api/v1/auth/forgot-password', { method: 'POST', json: { email }, auth: false });
}

export function logout(): Promise<void> {
  return apiRequest<void>('/api/v1/auth/logout', { method: 'POST' });
}

/** Requires the current password. The server then signs this account out on every device. */
export function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  return apiRequest<void>('/api/v1/auth/change-password', {
    method: 'POST',
    json: { currentPassword, newPassword },
  });
}

/**
 * Sets the profile photo to an image from the user's own media library
 * (its publicId), or removes it with `null`. Same endpoint as the website.
 */
export function updateAvatar(publicId: string | null): Promise<OwnProfile> {
  return apiRequest<OwnProfile>('/api/v1/auth/me/avatar', { method: 'PATCH', json: { avatarUrl: publicId } });
}

/** The signed-in user's own profile, including private fields such as the phone number. */
export function fetchOwnProfile(): Promise<OwnProfile> {
  return apiRequest<OwnProfile>('/api/v1/auth/me');
}

/**
 * Sets the phone number, or removes it with an empty string. The server strips
 * spaces/dashes, stores international format and rejects a number without a
 * country code. Same endpoint as the website.
 */
export function updatePhone(phone: string): Promise<OwnProfile> {
  return apiRequest<OwnProfile>('/api/v1/auth/me', { method: 'PATCH', json: { phone } });
}

/** Changes the display name (1–120 characters). Same endpoint as the website. */
export function updateName(name: string): Promise<OwnProfile> {
  return apiRequest<OwnProfile>('/api/v1/auth/me', { method: 'PATCH', json: { name } });
}
