import type { TokenPair } from '@businessplus/shared-types';

import { getItem, removeItem, setItem } from '@/lib/storage';

/**
 * Where the session tokens live on the device.
 *
 * - The refresh token is saved in secure storage, so the user stays
 *   signed in between launches.
 * - The access token is kept in memory only and is renewed from the
 *   refresh token when the app starts or when it expires.
 */
const REFRESH_TOKEN_KEY = 'bp.refreshToken';

let accessToken: string | null = null;

export function getAccessToken(): string | null {
  return accessToken;
}

export function getRefreshToken(): Promise<string | null> {
  return getItem(REFRESH_TOKEN_KEY);
}

export async function saveTokens(tokens: TokenPair): Promise<void> {
  accessToken = tokens.accessToken;
  await setItem(REFRESH_TOKEN_KEY, tokens.refreshToken);
}

export async function clearTokens(): Promise<void> {
  accessToken = null;
  await removeItem(REFRESH_TOKEN_KEY);
}
