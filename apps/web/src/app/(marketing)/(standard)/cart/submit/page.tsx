/**
 * @businessplus/web — submit quote request page
 *
 * Renders `/cart/submit` — the final confirmation step of the
 * browse → add-to-cart → submit flow. Shows a compact review of what
 * the customer is about to post, then the address picker and submit
 * form.
 *
 * ═════════════════════════════════════════════════════════════════════
 * PAGE GUARDS — TWO REDIRECTS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The page redirects to `/cart` in two situations, both of which
 *   mean "this page has nothing valid to do":
 *
 *     1. The visitor is signed out. `fetchCart()` returns `null`
 *        (401 → null per `lib/cart.ts`). There is no cart to submit.
 *        `/cart` shows a sign-in prompt, which is the correct next
 *        step.
 *
 *     2. The cart is empty. The customer has navigated here directly
 *        (bookmark, browser back after a previous successful submit,
 *        or a stale link). There is nothing to submit. `/cart`
 *        renders its own empty state.
 *
 *   Both redirects target `/cart`, not a 404. The URL is valid — it's
 *   just that the page's preconditions are not met. Redirecting to
 *   the place the customer can fix the problem (add items, sign in)
 *   is the honest response.
 *
 *   `redirect()` from a Server Component (as opposed to a Server
 *   Action called by a Client Component) does not need the
 *   `NEXT_REDIRECT` re-throw dance we documented in `CityPickerModal`.
 *   The redirect signal is intercepted at the RSC boundary before any
 *   caller can catch it. This pattern is safe here.
 *
 * ═════════════════════════════════════════════════════════════════════
 * REVIEW SECTION — COMPACT, NOT FULL CART
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The customer already reviewed their cart in detail on `/cart`.
 *   That page shows the full row with formDisplay chips and Remove
 *   buttons. Repeating that here would be redundant, and it would
 *   invite mid-submit navigation ("wait, I want to change that
 *   answer") that resets the note textarea.
 *
 *   The review section here is deliberately minimal:
 *
 *     - Category groups (matching the cart page's grouping)
 *     - Service names as plain text — NOT links, so a click can't
 *       navigate away and lose form state
 *     - One "Edit cart" link at the top that goes back to `/cart`
 *
 *   That single link is the only exit point. The customer either
 *   commits from here or explicitly goes back to edit. No accidental
 *   navigation.
 *
 * ═════════════════════════════════════════════════════════════════════
 * THE FORM — DELEGATED TO A CLIENT COMPONENT
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `<SubmitQuoteRequest />` owns:
 *     - Address radio list (filtered to the cart's city)
 *     - Optional note textarea
 *     - Submit button + pending state
 *     - Error rendering
 *     - Success view (inline, replaces the form on completion)
 *
 *   The props it receives from this Server Component are the two
 *   pieces of data it needs but cannot fetch itself:
 *
 *     addresses   — fetched here via `fetchAddresses()`
 *     cartCityId  — read from `cart.cityId`
 *
 *   See `components/cart/SubmitQuoteRequest.tsx` for the full
 *   rationale on why the Client Component cannot fetch addresses on
 *   its own (Client Components cannot read `next/headers`, and the
 *   address endpoint is authenticated).
 *
 * ═════════════════════════════════════════════════════════════════════
 * DATA — THREE READS, PARALLEL
 * ═════════════════════════════════════════════════════════════════════
 *
 *   All three are independent and fire in one `Promise.all`:
 *
 *     fetchCart()        → cart with groups + items + cityId
 *     fetchAddresses()   → customer's saved addresses
 *     getResolvedCity()  → visitor's city for the fallback tagline
 *
 *   `fetchCart()` is `React.cache()`-free by design (see `lib/cart.ts`
 *   header "NO React.cache()"). `fetchAddresses()` follows the same
 *   rule (`lib/address.ts` header). `getResolvedCity()` reads request
 *   headers, no network hop.
 *
 *   Total cost on a warm API: one round-trip for the cart, one for
 *   addresses. Both are indexed single-document lookups.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHAT THIS PAGE DELIBERATELY OMITS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   No ad slots. No "Other Services" carousel. No PartnerCTA.
 *
 *   `/cart` has all three because the customer might be browsing or
 *   reconsidering — ads and cross-sell are appropriate there. This
 *   page is a commitment screen. Diluting it with unrelated links
 *   moves the customer's attention away from the one decision they
 *   came here to make.
 *
 *   Transactional pages are quiet. That's the pattern.
 *
 * ═════════════════════════════════════════════════════════════════════
 * RENDERING MODE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `force-dynamic` is declared explicitly even though the parent
 *   `(standard)/layout.tsx` already carries it. Redundant but
 *   harmless, and it documents the intent locally: this page reads
 *   per-user state that changes mid-session and must never be served
 *   from a shared cache.
 *
 *   The double declaration is a defensive measure following the two
 *   caching surprises we hit in this session (`lib/cart.ts` memo
 *   staleness, layout RSC cache survival across `router.refresh()`).
 *   When we're confident the framework behaviour is stable, the
 *   redundant line can be removed.
 */

import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import type { CartGroup } from '@businessplus/shared-types';

import { SubmitQuoteRequest } from '../../../../../components/cart/SubmitQuoteRequest';
import { fetchAddresses } from '../../../../../lib/address';
import { fetchCart } from '../../../../../lib/cart';
import { getResolvedCity } from '../../../../../lib/city';

import styles from './page.module.css';

// ─────────────────────────────────────────────────────────────────────────────
// Rendering mode
// ─────────────────────────────────────────────────────────────────────────────

export const dynamic = 'force-dynamic';

// ─────────────────────────────────────────────────────────────────────────────
// Metadata
// ─────────────────────────────────────────────────────────────────────────────

export const metadata: Metadata = {
  title: 'Submit Quote Request',
  description:
    'Review your request, choose a job location, and post it to providers ' +
    'in your city.',
};

// ─────────────────────────────────────────────────────────────────────────────
// Page
// ─────────────────────────────────────────────────────────────────────────────

export default async function SubmitQuoteRequestPage() {
  // Phase 1 — parallel reads. See the file header "DATA" section.
  const [cart, addresses, city] = await Promise.all([
    fetchCart(),
    fetchAddresses(),
    getResolvedCity(),
  ]);

  // Guard 1 — signed out. `fetchCart()` returns null on 401.
  if (cart === null) {
    redirect('/cart');
  }

  // Guard 2 — empty cart. Nothing to submit. The `null` check above
  // already narrowed `cart` to a non-null Cart, so this is the second
  // precondition.
  if (cart.totalItemCount === 0) {
    redirect('/cart');
  }

  return (
    <div className="container">
      {/* ── Page title ── */}
      <h1 className={styles.title}>Submit Quote Request</h1>

      <p className={styles.subtitle}>
        Providers in {city.name} will see your request and send their
        quotes. You choose which one to hire — no obligation.
      </p>

      {/* ── Review section ── */}
      <section className={styles.review} aria-label="Request summary">
        <header className={styles.reviewHeader}>
          <h2 className={styles.reviewTitle}>
            {cart.totalItemCount}{' '}
            {cart.totalItemCount === 1 ? 'service' : 'services'} in this
            request
          </h2>
          <a href="/cart" className={styles.editLink}>
            Edit cart
          </a>
        </header>

        <div className={styles.reviewGroups}>
          {cart.groups.map((group) => (
            <ReviewGroup key={group.categoryId} group={group} />
          ))}
        </div>
      </section>

      {/* ── Submit form (Client Component) ── */}
      <section className={styles.formSection} aria-label="Job details">
        <SubmitQuoteRequest
          addresses={addresses}
          cartCityId={cart.cityId}
        />
      </section>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Review group — one category's services, as a compact list
// ─────────────────────────────────────────────────────────────────────────────

function ReviewGroup({ group }: { readonly group: CartGroup }) {
  return (
    <div className={styles.reviewGroup}>
      <p className={styles.reviewGroupLabel}>
        Category: <span className={styles.reviewGroupName}>{group.categoryName}</span>
      </p>
      <ul className={styles.reviewList}>
        {group.items.map((item) => (
          <li key={item.id} className={styles.reviewItem}>
            {item.service.serviceName}
          </li>
        ))}
      </ul>
    </div>
  );
}