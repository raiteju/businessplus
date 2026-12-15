import type { AddToCartInput, Cart } from '@businessplus/shared-types';

import { apiRequest } from '@/lib/api';

/**
 * Quote cart — the same /cart endpoints the website uses.
 * The cart belongs to one city; `city` is the slug the user is browsing.
 */

function unwrapCart(payload: unknown): Cart | null {
  if (payload && typeof payload === 'object' && 'cart' in payload) {
    return (payload as { cart: Cart | null }).cart;
  }
  return (payload as Cart | null) ?? null;
}

export async function fetchCart(city: string): Promise<Cart | null> {
  return unwrapCart(await apiRequest<unknown>('/api/v1/cart', { city }));
}

export async function addToCart(input: AddToCartInput, city: string): Promise<Cart | null> {
  return unwrapCart(await apiRequest<unknown>('/api/v1/cart/items', { method: 'POST', json: input, city }));
}

export async function removeCartItem(itemId: string, city: string): Promise<Cart | null> {
  return unwrapCart(
    await apiRequest<unknown>(`/api/v1/cart/items/${encodeURIComponent(itemId)}`, { method: 'DELETE', city }),
  );
}
