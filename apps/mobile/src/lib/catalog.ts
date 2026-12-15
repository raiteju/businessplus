import type { Category, HomepageConfig, ServiceCardData } from '@businessplus/shared-types';

import { apiRequest } from '@/lib/api';
import { extractList } from '@/lib/lists';

/** Public catalog calls — the same endpoints the website uses. */

export async function fetchCategories(): Promise<Category[]> {
  const data = await apiRequest<unknown>('/api/v1/catalog/categories', { auth: false });
  return extractList<Category>(data, 'categories')
    .filter((c) => c.isActive !== false)
    .sort((a, b) => a.order - b.order);
}

export async function fetchServicesForCity(citySlug: string): Promise<ServiceCardData[]> {
  const data = await apiRequest<unknown>(`/api/v1/catalog/services?city=${encodeURIComponent(citySlug)}`, {
    auth: false,
  });
  return extractList<ServiceCardData>(data, 'services');
}

/** Admin → Homepage settings (headline, search placeholder, …). */
export function fetchHomepageConfig(): Promise<HomepageConfig> {
  return apiRequest<HomepageConfig>('/api/v1/homepage-config', { auth: false });
}
