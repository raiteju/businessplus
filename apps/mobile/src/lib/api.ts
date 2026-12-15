import { API_ORIGIN, isApiConfigured } from '@/lib/config';

/** Default time to wait for the API before giving up. */
const REQUEST_TIMEOUT_MS = 15_000;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

type ApiEnvelope<T> = {
  success?: boolean;
  message?: string;
  data?: T;
  error?: { code?: string; message?: string };
};

/**
 * Calls the BusinessPlus API and returns the `data` part of its response.
 * `path` starts with a slash, e.g. `/api/v1/categories`.
 */
export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!isApiConfigured) {
    throw new ApiError('EXPO_PUBLIC_API_URL is not set in apps/mobile/.env.local', 0, 'NOT_CONFIGURED');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  // ngrok's free plan can show a warning page instead of the API; this header skips it.
  headers.set('ngrok-skip-browser-warning', 'true');
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(`${API_ORIGIN}${path}`, { ...init, headers, signal: controller.signal });
  } catch (err) {
    const timedOut = err instanceof Error && err.name === 'AbortError';
    throw new ApiError(
      timedOut ? 'The server took too long to respond.' : 'Could not reach the server. Check your connection.',
      0,
      timedOut ? 'TIMEOUT' : 'NETWORK',
    );
  } finally {
    clearTimeout(timer);
  }

  let body: ApiEnvelope<T> | null = null;
  try {
    body = (await response.json()) as ApiEnvelope<T>;
  } catch {
    body = null;
  }

  if (!response.ok) {
    const message = body?.error?.message ?? body?.message ?? `Request failed (${response.status})`;
    throw new ApiError(message, response.status, body?.error?.code);
  }

  return (body?.data ?? body) as T;
}

export type HealthInfo = {
  status: string;
  env: string;
  version: string;
  uptimeSeconds: number;
  timestamp: string;
};

export function fetchHealth(): Promise<HealthInfo> {
  return apiRequest<HealthInfo>('/api/health');
}
