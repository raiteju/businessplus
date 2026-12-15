import type { Category, HomepageConfig, ServiceCardData, ServiceWithMeta } from '@businessplus/shared-types';

import { apiRequest } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import { extractList } from '@/lib/lists';

/** Public catalog calls — the same endpoints the website uses. */

export async function fetchCategories(): Promise<Category[]> {
  const data = await apiRequest<unknown>('/api/v1/catalog/categories', { auth: false });
  return extractList<Category>(data, 'categories')
    .filter((c) => c.isActive !== false)
    .sort((a, b) => a.order - b.order);
}

export async function fetchServicesForCity(citySlug: string, categorySlug?: string): Promise<ServiceCardData[]> {
  const params = new URLSearchParams({ city: citySlug });
  if (categorySlug) params.set('category', categorySlug);
  const data = await apiRequest<unknown>(`/api/v1/catalog/services?${params.toString()}`, { auth: false });
  return extractList<ServiceCardData>(data, 'services');
}

/** Full service (description, form, …) with its category and city. 404 when not offered in that city. */
export function fetchService(slug: string, citySlug: string): Promise<ServiceWithMeta> {
  return apiRequest<ServiceWithMeta>(
    `/api/v1/catalog/services/${encodeURIComponent(slug)}?city=${encodeURIComponent(citySlug)}`,
    { auth: false },
  );
}

/** Same matching as the website's /catalog page: name, short description or category. */
export function matchesQuery(service: ServiceCardData, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [service.name, service.shortDescription, service.categoryName].some((text) =>
    text.toLowerCase().includes(q),
  );
}

/** "From AED 250.00 · 2 providers" */
export function serviceMeta(service: ServiceCardData): string {
  return [
    service.startingPrice ? `From ${formatMoney(service.startingPrice)}` : null,
    `${service.providerCount} ${service.providerCount === 1 ? 'provider' : 'providers'}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Admin → Homepage settings (headline, search placeholder, …). */
export function fetchHomepageConfig(): Promise<HomepageConfig> {
  return apiRequest<HomepageConfig>('/api/v1/homepage-config', { auth: false });
}
