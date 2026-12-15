import type { AuthResult, LoginInput, RegisterInput } from '@businessplus/shared-types';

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
