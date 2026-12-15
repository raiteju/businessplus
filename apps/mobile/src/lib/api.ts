import type { AuthResult } from '@businessplus/shared-types';

import { API_ORIGIN, isApiConfigured } from '@/lib/config';
import { clearTokens, getAccessToken, getRefreshToken, saveTokens } from '@/lib/tokens';

/** Default time to wait for the API before giving up. */
const REQUEST_TIMEOUT_MS = 15_000;

export type ApiErrorCode = 'NOT_CONFIGURED' | 'NETWORK' | 'TIMEOUT' | 'HTTP';

export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly details: readonly string[];

  constructor(message: string, status: number, code: ApiErrorCode, details: readonly string[] = []) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  /** True when the server could not be reached at all. */
  get isConnectionProblem(): boolean {
    return this.code === 'NETWORK' || this.code === 'TIMEOUT';
  }
}

type Envelope<T> = {
  success?: boolean;
  data?: T;
  message?: string;
  errors?: readonly string[];
};

export type RequestOptions = {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  /** Sent as a JSON body. */
  json?: unknown;
  /** Attach the signed-in user's token (default true). */
  auth?: boolean;
  /** City slug for city-scoped endpoints (cart, quote requests). Sent as ?city=. */
  city?: string;
};

// ─────────────────────────────────────────────────────────────────────────────
// Session-expired listeners (the session context subscribes to sign the user out)
// ─────────────────────────────────────────────────────────────────────────────

const expiredListeners = new Set<() => void>();

export function onSessionExpired(listener: () => void): () => void {
  expiredListeners.add(listener);
  return () => {
    expiredListeners.delete(listener);
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Low-level request
// ─────────────────────────────────────────────────────────────────────────────

async function send<T>(path: string, options: RequestOptions, token: string | null): Promise<T> {
  if (!isApiConfigured) {
    throw new ApiError('EXPO_PUBLIC_API_URL is not set in apps/mobile/.env.local', 0, 'NOT_CONFIGURED');
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
    // ngrok's free plan can show a warning page instead of the API; this header skips it.
    'ngrok-skip-browser-warning': 'true',
  };
  if (options.json !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  let response: Response;
  try {
    const url = options.city
      ? `${API_ORIGIN}${path}${path.includes('?') ? '&' : '?'}city=${encodeURIComponent(options.city)}`
      : `${API_ORIGIN}${path}`;
    response = await fetch(url, {
      method: options.method ?? 'GET',
      headers,
      body: options.json === undefined ? undefined : JSON.stringify(options.json),
      signal: controller.signal,
    });
  } catch (err) {
    const timedOut = err instanceof Error && err.name === 'AbortError';
    throw new ApiError(
      timedOut ? 'The server took too long to respond. Please try again.' : 'Could not reach the server. Check your connection.',
      0,
      timedOut ? 'TIMEOUT' : 'NETWORK',
    );
  } finally {
    clearTimeout(timer);
  }

  let body: Envelope<T> | null = null;
  try {
    body = (await response.json()) as Envelope<T>;
  } catch {
    body = null;
  }

  if (!response.ok || body?.success === false) {
    const message = body?.errors?.[0] ?? body?.message ?? `Request failed (${response.status})`;
    throw new ApiError(message, response.status, 'HTTP', body?.errors ?? []);
  }

  return (body?.data ?? body) as T;
}

// ─────────────────────────────────────────────────────────────────────────────
// Token refresh (one at a time, shared by every waiting request)
// ─────────────────────────────────────────────────────────────────────────────

let refreshing: Promise<AuthResult | null> | null = null;

/**
 * Exchanges the saved refresh token for new tokens.
 * Resolves null when there is no saved session or the server rejected it.
 * Throws ApiError when the server could not be reached.
 */
export function refreshSession(): Promise<AuthResult | null> {
  if (!refreshing) {
    refreshing = (async () => {
      const refreshToken = await getRefreshToken();
      if (!refreshToken) return null;
      try {
        const result = await send<AuthResult>(
          '/api/v1/auth/refresh',
          { method: 'POST', json: { refreshToken } },
          null,
        );
        await saveTokens(result.tokens);
        return result;
      } catch (err) {
        if (err instanceof ApiError && !err.isConnectionProblem) {
          await clearTokens();
          return null;
        }
        throw err;
      }
    })().finally(() => {
      refreshing = null;
    });
  }
  return refreshing;
}

// ─────────────────────────────────────────────────────────────────────────────
// Public request helper
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Calls the BusinessPlus API and returns the `data` part of its response.
 * `path` starts with a slash, e.g. `/api/v1/categories`.
 * When the access token has expired, it refreshes once and retries.
 */
export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const useAuth = options.auth ?? true;
  try {
    return await send<T>(path, options, useAuth ? getAccessToken() : null);
  } catch (err) {
    if (!(useAuth && err instanceof ApiError && err.status === 401)) throw err;
    const renewed = await refreshSession();
    if (!renewed) {
      expiredListeners.forEach((listener) => listener());
      throw err;
    }
    return send<T>(path, options, getAccessToken());
  }
}

export type HealthInfo = {
  status: string;
  env: string;
  version: string;
  uptimeSeconds: number;
  timestamp: string;
};

export function fetchHealth(): Promise<HealthInfo> {
  return apiRequest<HealthInfo>('/api/health', { auth: false });
}
