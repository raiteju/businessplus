import type { City, Country } from '@businessplus/shared-types';

import { apiRequest } from '@/lib/api';
import { extractList } from '@/lib/lists';

export async function fetchCountries(): Promise<Country[]> {
  const data = await apiRequest<unknown>('/api/v1/geo/countries', { auth: false });
  return extractList<Country>(data, 'countries').sort((a, b) => a.name.localeCompare(b.name));
}

export async function fetchCities(countryCode: string): Promise<City[]> {
  const data = await apiRequest<unknown>(`/api/v1/geo/cities?countryCode=${encodeURIComponent(countryCode)}`, {
    auth: false,
  });
  return extractList<City>(data, 'cities').sort((a, b) => a.name.localeCompare(b.name));
}
