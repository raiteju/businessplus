import type { Address, AddressInput } from '@businessplus/shared-types';

import { apiRequest } from '@/lib/api';
import { extractList } from '@/lib/lists';

/** Saved job locations — the same /addresses endpoints the website uses. */

export async function fetchAddresses(): Promise<Address[]> {
  return extractList<Address>(await apiRequest<unknown>('/api/v1/addresses'), 'addresses');
}

export async function createAddress(input: AddressInput): Promise<Address> {
  const payload = await apiRequest<unknown>('/api/v1/addresses', { method: 'POST', json: input });
  if (payload && typeof payload === 'object' && 'address' in payload) {
    return (payload as { address: Address }).address;
  }
  return payload as Address;
}
