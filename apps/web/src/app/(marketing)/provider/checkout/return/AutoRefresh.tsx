'use client';

/**
 * AutoRefresh -- re-runs the server component on an interval.
 *
 * The checkout return page renders while a subscription order is
 * still `pending`: PayPal activates subscriptions on its side and
 * notifies us via webhook a few seconds after redirecting the user.
 * Instead of asking the user to click "Check again", this calls
 * `router.refresh()` every INTERVAL_MS, up to MAX_ATTEMPTS times.
 * Once the order settles, the page stops rendering this component,
 * which unmounts and clears the timer. The "Check again" link stays
 * as a manual fallback after the attempts run out.
 */

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

const INTERVAL_MS = 3000;
const MAX_ATTEMPTS = 10;

export function AutoRefresh() {
  const router = useRouter();

  useEffect(() => {
    let attempts = 0;
    const timer = setInterval(() => {
      attempts += 1;
      router.refresh();
      if (attempts >= MAX_ATTEMPTS) clearInterval(timer);
    }, INTERVAL_MS);
    return () => clearInterval(timer);
  }, [router]);

  return null;
}
