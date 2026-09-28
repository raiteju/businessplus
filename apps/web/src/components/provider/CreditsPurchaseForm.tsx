'use client';

/**
 * @businessplus/web -- provider credits purchase form
 *
 * The interactive island on `/provider/credits`. Renders the credit
 * pack options passed in as props, holds the selected pack in local
 * state, and calls the `createCreditPurchaseCheckout` Server Action
 * on submit. On success, performs a full-page cross-origin redirect
 * to PayPal's hosted approval page.
 *
 * ─────────────────────────────────────────────────────────────
 * PRICES COME FROM PROPS, NOT FROM THIS FILE
 * ─────────────────────────────────────────────────────────────
 *
 *   Before the pricing slice, this file carried two hard-coded
 *   constants:
 *
 *     const CREDIT_PACKS: readonly PackOption[] = [
 *       { size: 10, amountMinor: 5000, popular: false },
 *       { size: 25, amountMinor: 11000, popular: true },
 *       { size: 50, amountMinor: 20000, popular: false },
 *     ];
 *     const PACK_CURRENCY = 'AED';
 *
 *   That model was a bug generator. A Nepal-registered provider
 *   would have seen AED prices and been charged AED. Adding India
 *   would have required a developer to edit this file, open a PR,
 *   and wait for a deploy.
 *
 *   The correct model: the SERVER is the source of truth for
 *   pricing (it holds the same table the API charges against), and
 *   this component is a dumb renderer of whatever the server sent.
 *   `packs` and `currency` arrive as props from
 *   `/provider/credits/page.tsx`, which fetched them via
 *   `fetchPricingCatalog()`. This file NEVER hard-codes a price, a
 *   pack size, a currency, or a "popular" flag.
 *
 *   Consequence: adding Nepal, India, or Belgium is a
 *   `PricingCatalog` row + an admin click. Zero code changes on the
 *   web side.
 *
 * ─────────────────────────────────────────────────────────────
 * WHY THIS IS A CLIENT COMPONENT
 * ─────────────────────────────────────────────────────────────
 *
 *   The form holds selection state (`useState`) and reads it on
 *   submit. That is the minimum threshold for `'use client'`. Every
 *   other element on `/provider/credits` (header, intro copy, notes)
 *   stays a Server Component -- only this file ships to the browser.
 *
 *   The alternative -- lifting `selectedSize` up to the page and
 *   turning the page itself into a Client Component -- would pull
 *   the entire chrome into the bundle for no benefit. Server
 *   Component default, Client island opt-in (Codebase Rule).
 *
 * ─────────────────────────────────────────────────────────────
 * EMPTY PACKS -- DEFENSIVE BRANCH (HOOKS-AWARE)
 * ─────────────────────────────────────────────────────────────
 *
 *   The parent page only renders this form when
 *   `catalog.creditPurchase.enabled === true`, and the API's
 *   service layer guarantees a country with credits enabled has at
 *   least one pack. So `packs.length === 0` should never occur.
 *
 *   But defence-in-depth is cheap, and the alternative (rendering
 *   an empty `<div>` where three cards should be) is worse than a
 *   clear message. The empty branch below renders a small card
 *   explaining the state.
 *
 *   IMPORTANT: the empty check runs AFTER all `useState` calls.
 *   React's rules-of-hooks forbid conditional hook calls -- an early
 *   return before `useState` would break on re-render when `packs`
 *   changes from empty to non-empty (a real scenario if the parent
 *   re-fetches the catalog). Keeping every hook unconditional, then
 *   branching on the data, is the correct pattern.
 *
 * ─────────────────────────────────────────────────────────────
 * WHY NATIVE RADIOS, NOT BUTTON TILES
 * ─────────────────────────────────────────────────────────────
 *
 *   The visible UI is one card per pack, with a "Most popular" badge
 *   on at most one of them. The underlying controls are native
 *   `<input type="radio">` inputs, hidden via CSS. Two reasons:
 *
 *     1. Keyboard navigation and arrow-key switching come free. A
 *        `role="radio"` + `tabIndex` reimplementation is a known
 *        source of bugs (roving tabindex, aria-checked sync).
 *
 *     2. Screen readers announce "radio button, checked, 2 of 3"
 *        natively. `aria-pressed` on a button announces
 *        "toggle button" -- a different semantic that reads wrong
 *        in a "choose one of three" context.
 *
 *   The `<label>` wrapping each input IS the visible card. Clicking
 *   anywhere on the tile toggles the radio (native label behaviour).
 *
 * ─────────────────────────────────────────────────────────────
 * REDIRECT -- `window.location.href`, NOT `router.push`
 * ─────────────────────────────────────────────────────────────
 *
 *   PayPal's approval page is a CROSS-ORIGIN URL. `next/navigation`'s
 *   `router.push` is designed for same-origin transitions and is the
 *   wrong primitive here. A raw `window.location.href` assignment is
 *   the correct call -- it is a full-page navigation, which is
 *   exactly what leaving our origin to PayPal should be.
 *
 *   See `lib/actions/payment.action.ts` "NO REDIRECT FROM THE
 *   ACTIONS" for why the Server Action does NOT redirect and returns
 *   the URL instead.
 *
 * ─────────────────────────────────────────────────────────────
 * `isPending` IS NOT RESET ON SUCCESS -- AND WHY
 * ─────────────────────────────────────────────────────────────
 *
 *   After a successful Server Action call we set
 *   `window.location.href` and DO NOT reset `isPending`. Two reasons:
 *
 *     1. Resetting would re-enable the form during the brief window
 *        between the assignment and the browser actually navigating.
 *        A fast double-click could fire a second checkout, creating
 *        a second Order and a second PayPal resource.
 *
 *     2. If the navigation is slow (uncommon but possible), the
 *        button correctly reads "Redirecting to PayPal..." and stays
 *        disabled until the destination loads.
 *
 *   If the navigation itself somehow fails (browser blocks it, or a
 *   proxy strips it), the user's escape hatch is a page reload --
 *   the form re-mounts fresh.
 *
 * ─────────────────────────────────────────────────────────────
 * THE "MOST POPULAR" BADGE IS A CONVERSION ANCHOR, NOT A CLAIM
 * ─────────────────────────────────────────────────────────────
 *
 *   The badge is set per-pack by the admin (per country) via the
 *   `popular: boolean` field on the catalog. It is a middle-anchor
 *   pattern -- one of the most studied effects in pricing psychology
 *   (Simonson & Tversky, 1992; Ariely, 2008).
 *
 *   The badge is data, not a hard-coded position. This component
 *   does NOT enforce "exactly one pack is popular" -- if the admin
 *   marks zero, no badge renders; if the admin marks two, both get
 *   badges. The admin console (future slice) will surface a warning
 *   if more than one is marked per country. Enforcement belongs
 *   there, not here.
 */

import { useState } from 'react';
import type { FormEvent } from 'react';

import type {
  CreditPackOption,
  CurrencyCode,
  Money,
} from '@businessplus/shared-types';

import { createCreditPurchaseCheckout } from '../../lib/actions/payment.action';
import { formatMoney } from '../../lib/currency';

import styles from './CreditsPurchaseForm.module.css';

// ─────────────────────────────────────────────────────────────
// Public props
// ─────────────────────────────────────────────────────────────

export interface CreditsPurchaseFormProps {
  /**
   * The credit pack options available for the signed-in provider's
   * country, as fetched server-side from `GET /payments/catalog`.
   *
   * Order matters: the form renders packs in the order received.
   * The admin console (future slice) will let an admin reorder.
   * Until then, the API returns them in the order stored on the
   * PricingCatalog document, which the seed writes in ascending
   * size order.
   */
  readonly packs: readonly CreditPackOption[];

  /**
   * The currency every `amountMinor` in `packs` is expressed in.
   * Comes from the same catalog response. Used to construct `Money`
   * values for `formatMoney` and to render the per-credit rate line.
   */
  readonly currency: CurrencyCode;
}

// ─────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────

export function CreditsPurchaseForm({
  packs,
  currency,
}: CreditsPurchaseFormProps) {
  // ALL hooks must be called unconditionally, before any early
  // return. See "EMPTY PACKS -- DEFENSIVE BRANCH (HOOKS-AWARE)" in
  // the file header.
  const [selectedSize, setSelectedSize] = useState<number>(() =>
    pickDefaultPackSize(packs),
  );
  const [isPending, setIsPending] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // ── Defensive: no packs ──
  //
  // Should be unreachable -- the parent page gates on
  // `creditPurchase.enabled === true`, and the API guarantees that
  // a country with credits enabled has at least one pack. If this
  // renders, it means the API's invariant broke.
  if (packs.length === 0) {
    return <EmptyCatalogState />;
  }

  async function handleSubmit(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();

    // Defensive -- the disabled fieldset should already prevent this,
    // but a scripted submit bypasses it.
    if (isPending) {
      return;
    }

    setErrorMessage(null);
    setIsPending(true);

    // The Server Action wraps its own errors and always resolves to
    // a result union. The outer try/catch guards against
    // transport-level failures (RSC serialization, network drop)
    // that would bypass the action's internal catch.
    let result: Awaited<ReturnType<typeof createCreditPurchaseCheckout>>;
    try {
      result = await createCreditPurchaseCheckout(selectedSize);
    } catch {
      setErrorMessage(
        'Could not reach the server. Please check your connection and try again.',
      );
      setIsPending(false);
      return;
    }

    if (!result.success) {
      setErrorMessage(result.message);
      setIsPending(false);
      return;
    }

    // Success. Full-page cross-origin navigation to PayPal. Do NOT
    // reset `isPending` -- see the file header for why.
    window.location.href = result.approvalUrl;
  }

  return (
    <form onSubmit={handleSubmit} className={styles.form} noValidate>
      <fieldset disabled={isPending} className={styles.fieldset}>
        <legend className={styles.legend}>Choose a pack</legend>

        <div className={styles.packGrid}>
          {packs.map((pack) => {
            const isSelected = selectedSize === pack.size;

            const priceMoney: Money = {
              amountMinor: pack.amountMinor,
              currency,
            };

            // Per-credit rate. Current packs all divide evenly, but
            // `Math.round` keeps the display sane if a future pack
            // does not (e.g. a 3-pack at 14.99).
            const perCreditMinor = Math.round(
              pack.amountMinor / pack.size,
            );
            const perCreditMoney: Money = {
              amountMinor: perCreditMinor,
              currency,
            };

            const cardClass = isSelected
              ? `${styles.packCard} ${styles.packCardSelected}`
              : styles.packCard;

            return (
              <label key={pack.size} className={cardClass}>
                <input
                  type="radio"
                  name="creditPack"
                  value={pack.size}
                  checked={isSelected}
                  onChange={() => {
                    setSelectedSize(pack.size);
                  }}
                  className={styles.packInput}
                />

                {pack.popular && (
                  <span className={styles.popularBadge}>
                    Most popular
                  </span>
                )}

                <span className={styles.packSize}>
                  {pack.size} credits
                </span>

                <span className={styles.packPrice}>
                  {formatMoney(priceMoney)}
                </span>

                <span className={styles.packPerCredit}>
                  {formatMoney(perCreditMoney)} per credit
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      {errorMessage !== null && (
        <div className={styles.errorBanner} role="alert">
          {errorMessage}
        </div>
      )}

      <button
        type="submit"
        className={styles.submitButton}
        disabled={isPending}
        aria-busy={isPending}
      >
        {isPending ? 'Redirecting to PayPal...' : 'Continue to PayPal'}
      </button>

      <p className={styles.termsNote}>
        You will be redirected to PayPal to complete payment. Credits
        are added to your balance as soon as the payment is confirmed.
      </p>
    </form>
  );
}

// ─────────────────────────────────────────────────────────────
// Empty catalog state
//
// Defensive branch -- see "EMPTY PACKS -- DEFENSIVE BRANCH
// (HOOKS-AWARE)" in the file header for why this exists despite
// being unreachable in practice.
// ─────────────────────────────────────────────────────────────

function EmptyCatalogState() {
  return (
    <div className={styles.errorBanner} role="alert">
      Credit pricing is temporarily unavailable for your account.
      Please refresh the page in a moment, or contact support if the
      problem continues.
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// Private helpers
// ─────────────────────────────────────────────────────────────

/**
 * Pick the initially-selected pack size.
 *
 * Preference order:
 *   1. The pack marked `popular: true` (if any). This is the middle
 *      anchor the admin chose -- a first-time visitor sees the
 *      recommended tier preselected.
 *   2. The first pack in display order.
 *   3. `0` as a last-resort value for the empty case. The component
 *      returns early when `packs.length === 0`, so this branch
 *      never actually reaches JSX -- but the function must have a
 *      total return type for the lazy `useState` initializer.
 *
 * Called as a lazy `useState` initializer so it runs ONCE on mount,
 * not on every render. If the parent re-fetches the catalog and
 * `packs` changes, the user's selection is preserved -- resetting it
 * would be a hostile surprise.
 */
function pickDefaultPackSize(
  packs: readonly CreditPackOption[],
): number {
  return (
    packs.find((pack) => pack.popular)?.size ??
    packs[0]?.size ??
    0
  );
}