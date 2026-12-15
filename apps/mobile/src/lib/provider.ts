import type {
  Paginated,
  ProviderLeadView,
  ProviderProfileView,
  QuotationProviderRow,
  QuotationStatus,
} from '@businessplus/shared-types';

import { apiRequest } from '@/lib/api';

/**
 * Provider endpoints — the same /provider/* calls the website's provider
 * pages make, so leads and quotations are shared between web and app.
 */

const enc = encodeURIComponent;

function toPage<T>(payload: unknown, key: string, page: number, pageSize: number): Paginated<T> {
  const asPage = (items: T[]): Paginated<T> => ({
    items,
    page,
    pageSize,
    totalItems: items.length,
    totalPages: items.length ? 1 : 0,
    hasNextPage: false,
    hasPrevPage: page > 1,
  });
  if (Array.isArray(payload)) return asPage(payload as T[]);
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    const inner = obj[key];
    if (inner !== undefined && inner !== null) return toPage<T>(inner, key, page, pageSize);
    if (Array.isArray(obj.items)) {
      const items = obj.items as T[];
      return {
        items,
        page: typeof obj.page === 'number' ? obj.page : page,
        pageSize: typeof obj.pageSize === 'number' ? obj.pageSize : pageSize,
        totalItems: typeof obj.totalItems === 'number' ? obj.totalItems : items.length,
        totalPages: typeof obj.totalPages === 'number' ? obj.totalPages : 1,
        hasNextPage: obj.hasNextPage === true,
        hasPrevPage: obj.hasPrevPage === true,
      };
    }
  }
  return asPage([]);
}

function unwrap<T>(payload: unknown, key: string): T {
  if (payload && typeof payload === 'object' && key in payload) {
    return (payload as Record<string, T>)[key] as T;
  }
  return payload as T;
}

export async function fetchProviderProfile(): Promise<ProviderProfileView> {
  return unwrap<ProviderProfileView>(await apiRequest<unknown>('/api/v1/provider/profile'), 'profile');
}

export async function fetchProviderLeads(
  opts: { state?: ProviderLeadView['state']; page?: number; pageSize?: number } = {},
): Promise<Paginated<ProviderLeadView>> {
  const page = opts.page ?? 1;
  const pageSize = opts.pageSize ?? 20;
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (opts.state) params.set('state', opts.state);
  const payload = await apiRequest<unknown>(`/api/v1/provider/leads?${params.toString()}`);
  return toPage<ProviderLeadView>(payload, 'leads', page, pageSize);
}

export async function fetchProviderLead(id: string): Promise<ProviderLeadView> {
  return unwrap<ProviderLeadView>(await apiRequest<unknown>(`/api/v1/provider/leads/${enc(id)}`), 'lead');
}

export async function fetchProviderQuotations(
  opts: { status?: QuotationStatus; page?: number; pageSize?: number } = {},
): Promise<Paginated<QuotationProviderRow>> {
  const page = opts.page ?? 1;
  const pageSize = opts.pageSize ?? 20;
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (opts.status) params.set('status', opts.status);
  const payload = await apiRequest<unknown>(`/api/v1/provider/quotations?${params.toString()}`);
  return toPage<QuotationProviderRow>(payload, 'quotations', page, pageSize);
}

/**
 * "Al Barsha · 2.4 km". Under 1 km shows "under 1 km": exact metres say
 * nothing useful to the provider and reveal more about the customer's spot.
 */
export function leadLocation(lead: ProviderLeadView): string {
  const place = lead.address.area ?? lead.address.cityName;
  const m = lead.address.distanceMeters;
  const distance = m < 1000 ? 'under 1 km' : `${(m / 1000).toFixed(1)} km`;
  return `${place} · ${distance}`;
}
