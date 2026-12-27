import type { ProviderPublicView } from '@businessplus/shared-types';

import { ApiError, apiRequest } from '@/lib/api';

/**
 * A provider's public profile — the same GET /providers/:id the website's
 * /providers/[id] page uses. `id` is the provider's user id
 * (`quotation.provider.providerId`). Returns null when the provider is not
 * found (deleted, suspended or a stale link).
 */
export async function fetchPublicProvider(id: string): Promise<ProviderPublicView | null> {
  try {
    const payload = await apiRequest<unknown>(`/api/v1/providers/${encodeURIComponent(id)}`, { auth: false });
    if (payload && typeof payload === 'object' && 'provider' in payload) {
      return (payload as { provider: ProviderPublicView }).provider;
    }
    return payload as ProviderPublicView;
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  }
}
