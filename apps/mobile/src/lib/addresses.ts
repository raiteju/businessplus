import type { Address, AddressInput } from '@businessplus/shared-types';

import { apiRequest } from '@/lib/api';
import { extractList } from '@/lib/lists';

/** Saved job locations — the same /addresses endpoints the website uses. */

/** The API also sends the city's name with each address. */
export type SavedAddress = Address & { readonly cityName?: string };

/** Fields sent when editing. `null` clears an optional field. */
export type AddressPatch = {
  label?: string | null;
  streetAddress?: string;
  buildingName?: string | null;
  aptNo?: string | null;
  cityId?: string;
  isDefault?: true;
};

const enc = encodeURIComponent;

function unwrap(payload: unknown): SavedAddress {
  if (payload && typeof payload === 'object' && 'address' in payload) {
    return (payload as { address: SavedAddress }).address;
  }
  return payload as SavedAddress;
}

export async function fetchAddresses(): Promise<SavedAddress[]> {
  return extractList<SavedAddress>(await apiRequest<unknown>('/api/v1/addresses'), 'addresses');
}

export async function fetchAddress(id: string): Promise<SavedAddress> {
  return unwrap(await apiRequest<unknown>(`/api/v1/addresses/${enc(id)}`));
}

export async function createAddress(input: AddressInput): Promise<SavedAddress> {
  return unwrap(await apiRequest<unknown>('/api/v1/addresses', { method: 'POST', json: input }));
}

export async function updateAddress(id: string, patch: AddressPatch): Promise<SavedAddress> {
  return unwrap(await apiRequest<unknown>(`/api/v1/addresses/${enc(id)}`, { method: 'PATCH', json: patch }));
}

export function setDefaultAddress(id: string): Promise<SavedAddress> {
  return updateAddress(id, { isDefault: true });
}

export async function deleteAddress(id: string): Promise<void> {
  await apiRequest<unknown>(`/api/v1/addresses/${enc(id)}`, { method: 'DELETE' });
}
