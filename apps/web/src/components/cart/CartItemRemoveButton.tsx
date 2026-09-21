/**
 * @businessplus/web — cart item remove button
 *
 * The only interactive element on the cart page. Wraps a click on
 * "Remove" into a call to the `removeCartItem` Server Action, then
 * forces the layout tree to re-render so the header cart badge
 * (rendered by `(standard)/layout.tsx`) reflects the new count.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY A CLIENT COMPONENT (NOT `<form action={...}>`)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   React 19 supports `<form action={serverAction}>` for mutations
 *   without a Client Component boundary — the browser posts the form,
 *   React runs the action, the route revalidates. That pattern works
 *   cleanly when the action takes `FormData` and returns `void`.
 *
 *   `removeCartItem` does neither:
 *
 *     - Its signature is `removeCartItem(itemId: string)`. Using it in
 *       a form would require `.bind(null, itemId)` at every call site —
 *       doable, but it hides the argument in a bound reference rather
 *       than showing it at the JSX.
 *
 *     - Its return type is `CartActionResult` — a discriminated union
 *       `{ success: true; cart } | { success: false; code; message;
 *       errors? }`. A form action discards the return value; errors
 *       would surface as an unhandled rejection at the framework
 *       boundary, losing the ability to render them inline next to the
 *       button that failed.
 *
 *   The Client Component gives us both: the itemId is a named prop,
 *   and the action's discriminated result is inspectable so we can
 *   show a per-row error without tearing down the page.
 *
 * ═════════════════════════════════════════════════════════════════════
 * PENDING STATE — `useState`, NOT `useTransition`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `useTransition` was the natural choice for this pattern in
 *   Next.js 15. In Next.js 16, its pending state is tied to the
 *   concurrent re-render that `revalidatePath('/', 'layout')` schedules,
 *   and empirically the flag does not always settle — the button
 *   sticks on "Removing…" indefinitely. This is the same failure mode
 *   `ServiceQuoteForm` hit on the "Add to Quote" button; the fix there
 *   was the same: a plain `useState<boolean>` toggled in a `finally`
 *   block, decoupled from React's concurrent rendering.
 *
 *   The cost is that we lose React's automatic handling of "don't
 *   flash a Suspense fallback during a transition." There is no
 *   Suspense boundary above the cart page today, so that benefit was
 *   theoretical. In exchange, the button reliably un-sticks.
 *
 * ═════════════════════════════════════════════════════════════════════
 * `router.refresh()` — WHY IT'S HERE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The `removeCartItem` Server Action calls
 *   `revalidatePath('/', 'layout')` on success, which invalidates the
 *   server cache for every route under the root layout. Invalidation
 *   alone does not push new data to the client — something has to
 *   re-fetch the freshly-invalidated RSC payload.
 *
 *   `router.refresh()` does that: it re-requests the current route's
 *   server-rendered content. The layout re-runs, `getCartItemCount()`
 *   returns the new count, the header badge updates.
 *
 *   Same pattern as `ServiceQuoteForm.tsx` — the two are now the
 *   canonical cart-mutation entry points, and both use the identical
 *   "action → router.refresh()" sequence.
 *
 * ═════════════════════════════════════════════════════════════════════
 * SERVER / CLIENT BOUNDARY — PROPS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The only prop is `itemId: string` — a primitive, so it crosses
 *   the Server → Client boundary without conversion. The component
 *   does not receive the cart, the item, or any callback. It knows
 *   exactly one thing: which item to remove.
 *
 *   The parent (the Server-rendered cart page) never learns about
 *   the removal directly. The re-render triggered by
 *   `revalidatePath` + `router.refresh()` is what delivers the
 *   updated state.
 */

'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { removeCartItem } from '../../lib/actions/cart.action';

import styles from './CartItemRemoveButton.module.css';

// ─────────────────────────────────────────────────────────────────────────────
// Props
// ─────────────────────────────────────────────────────────────────────────────

export interface CartItemRemoveButtonProps {
  /**
   * The cart item's stable `id` — the target of the DELETE
   * (`DELETE /cart/items/:itemId`). Distinct from the item's
   * `service.serviceId`: a customer can have two items for the same
   * service, and this address disambiguates.
   */
  readonly itemId: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────────────────

export function CartItemRemoveButton({
  itemId,
}: CartItemRemoveButtonProps) {
  const router = useRouter();
  const [isRemoving, setIsRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleClick(): Promise<void> {
    // Guard against double-submit. The button is also `disabled` while
    // `isRemoving`, but React batches state updates — two rapid clicks
    // in the same tick both see the old `false`. The check here is
    // synchronous and runs before any await, so it catches that case.
    if (isRemoving) {
      return;
    }

    // Clear stale feedback before every attempt.
    setIsRemoving(true);
    setError(null);

    try {
      const result = await removeCartItem(itemId);

      if (!result.success) {
        // Discriminated-union failure branch. `result.message` is the
        // human-readable string from the API or the Server Action's
        // fallback. Rendered inline; the row stays on screen so the
        // customer can retry without a full page reload.
        setError(result.message);
        return;
      }

      // Success. Force the layout tree to re-render so the header cart
      // badge updates. See "`router.refresh()` — WHY IT'S HERE" in the
      // file header.
      router.refresh();
    } finally {
      // Always un-stick the button, on every path — success, API
      // error, or unexpected throw. See "PENDING STATE" in the file
      // header for why this matters.
      setIsRemoving(false);
    }
  }

  return (
    <div className={styles.root}>
      <button
        type="button"
        onClick={handleClick}
        disabled={isRemoving}
        className={styles.btn}
      >
        {isRemoving ? 'Removing…' : 'Remove'}
      </button>
      {error !== null && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
    </div>
  );
}