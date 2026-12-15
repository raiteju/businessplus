import type { CurrentSubscriptionView } from '@businessplus/shared-types';

import { apiRequest } from '@/lib/api';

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
