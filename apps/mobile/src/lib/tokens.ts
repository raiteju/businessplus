import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import type { TokenPair } from '@businessplus/shared-types';

/**
 * Where the session tokens live on the device.
 *
 * - The refresh token is saved in the iOS Keychain / Android Keystore
 *   (expo-secure-store), so the user stays signed in between launches.
 *   In the desktop-browser preview (development only) SecureStore is not
 *   available, so localStorage is used instead.
 * - The access token is kept in memory only and is renewed from the
 *   refresh token when the app starts or when it expires.
 */
const REFRESH_TOKEN_KEY = 'bp.refreshToken';
const isWeb = Platform.OS === 'web';

let accessToken: string | null = null;

async function readStored(): Promise<string | null> {
  if (isWeb) {
    try {
      return globalThis.localStorage?.getItem(REFRESH_TOKEN_KEY) ?? null;
    } catch {
      return null;
    }
  }
  return SecureStore.getItemAsync(REFRESH_TOKEN_KEY);
}

async function writeStored(value: string | null): Promise<void> {
  if (isWeb) {
    try {
      if (value === null) globalThis.localStorage?.removeItem(REFRESH_TOKEN_KEY);
      else globalThis.localStorage?.setItem(REFRESH_TOKEN_KEY, value);
    } catch {
      // Storage blocked (private mode): the session lasts until the tab closes.
    }
    return;
  }
  if (value === null) await SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY);
  else await SecureStore.setItemAsync(REFRESH_TOKEN_KEY, value);
}

export function getAccessToken(): string | null {
  return accessToken;
}

export function getRefreshToken(): Promise<string | null> {
  return readStored();
}

export async function saveTokens(tokens: TokenPair): Promise<void> {
  accessToken = tokens.accessToken;
  await writeStored(tokens.refreshToken);
}

export async function clearTokens(): Promise<void> {
  accessToken = null;
  await writeStored(null);
}
