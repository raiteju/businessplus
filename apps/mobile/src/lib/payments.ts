import type { CurrentSubscriptionView, Order, OrderKind, OrderStatus, Paginated } from '@businessplus/shared-types';

import { ApiError, apiRequest } from '@/lib/api';

/**
 * Provider plan — the same /payments/subscriptions endpoints as the
 * website's Subscription page. Buying and changing plans in the app
 * comes with in-app purchase (M4/M5); viewing and cancelling work now.
 */

export async function fetchCurrentSubscription(): Promise<CurrentSubscriptionView | null> {
  const payload = await apiRequest<unknown>('/api/v1/payments/subscriptions/current');
  if (payload && typeof payload === 'object' && 'subscription' in payload) {
    return (payload as { subscription: CurrentSubscriptionView | null }).subscription;
  }
  return null;
}

/** Stops billing now; access continues to the end of the paid period. */
export async function cancelSubscription(): Promise<void> {
  await apiRequest<unknown>('/api/v1/payments/subscriptions/cancel', { method: 'POST' });
}

// ─────────────────────────────────────────────────────────────────────────────
// Payment history — the website's /account/orders (GET /payments/orders)
// ─────────────────────────────────────────────────────────────────────────────

/** Same page size as the website's order history. */
export const ORDERS_PAGE_SIZE = 20;

/** The signed-in user's orders, newest first. */
export async function fetchOrders(page = 1): Promise<Paginated<Order>> {
  const payload = await apiRequest<unknown>(`/api/v1/payments/orders?page=${page}&pageSize=${ORDERS_PAGE_SIZE}`);
  if (payload && typeof payload === 'object' && 'orders' in payload) {
    return (payload as { orders: Paginated<Order> }).orders;
  }
  return payload as Paginated<Order>;
}

/** One order (the API only returns the user's own; others are 404). */
export async function fetchOrder(id: string): Promise<Order | null> {
  try {
    const payload = await apiRequest<unknown>(`/api/v1/payments/orders/${encodeURIComponent(id)}`);
    if (payload && typeof payload === 'object' && 'order' in payload) return (payload as { order: Order }).order;
    return payload as Order;
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  }
}

/** Same labels as the website's OrderRow. */
export const ORDER_KIND: Record<OrderKind, string> = {
  subscription: 'Subscription',
  credit_purchase: 'Credit pack',
  job_payment: 'Job payment',
};

export const ORDER_STATUS: Record<OrderStatus, { label: string; color: string; background: string }> = {
  pending: { label: 'Pending', color: '#92400e', background: '#fef3c7' },
  paid: { label: 'Paid', color: '#1d5dff', background: '#eef4ff' },
  fulfilled: { label: 'Fulfilled', color: '#15803d', background: '#dcfce7' },
  failed: { label: 'Failed', color: '#b91c1c', background: '#fee2e2' },
  cancelled: { label: 'Cancelled', color: '#6b7280', background: '#f1f5f9' },
  refunded: { label: 'Refunded', color: '#7c3aed', background: '#f3e8ff' },
};

/** "#A1B2C3D4" — the last 8 characters of the id, like the website. */
export function orderRef(id: string): string {
  return `#${id.slice(-8).toUpperCase()}`;
}
