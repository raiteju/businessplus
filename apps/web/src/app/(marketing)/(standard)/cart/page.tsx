/**
 * @businessplus/web — quote cart page
 *
 * Renders `/cart` — the working set of services the customer has
 * queued for a quote request. Groups items by category, matches the
 * design mockup's compact row layout (name, formDisplay values,
 * Remove button), and provides the "Proceed" entry point to the
 * upcoming location-selection + submission flow.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHAT THIS PAGE OWNS — AND WHAT IT DELIBERATELY DOES NOT
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Owns:
 *     - Page title with blue accent bar
 *     - Empty state (signed out vs. signed in with no items)
 *     - Category group headers ("Category: Plumbing")
 *     - Item rows (name + formDisplay values + Remove button)
 *     - Proceed CTA (link to /cart/submit — see below)
 *     - "Other Services" carousel at the bottom
 *     - Two ad slot placeholders (top, above the carousel)
 *
 *   Does NOT own:
 *     - The 2-tier header and the `<SiteFooter>`. Those come from
 *       `(marketing)/(standard)/layout.tsx`, which is why this file
 *       returns a `<div className="container">` and NOT a `<main>` —
 *       nested landmarks are invalid HTML (§27 #163) and the skip-link
 *       target must be unique (§27 #164).
 *     - The removal mutation itself. `<CartItemRemoveButton />` is a
 *       Client Component that calls `removeCartItem` and then
 *       `router.refresh()`; the header badge updates because the
 *       layout re-renders.
 *     - The location-selection flow. `/cart/submit` is the next slice;
 *       the Proceed link is correct today and the file will exist
 *       soon.
 *
 * ═════════════════════════════════════════════════════════════════════
 * LEGACY ITEM ROWS — GRACEFUL DEGRADATION
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Items created before the `formDisplay` field existed have an
 *   empty `formDisplay` array on the wire (the API's read path
 *   defaults missing storage values to `[]` — see
 *   `cart.service.ts` "LEGACY ITEMS"). Those rows render with the
 *   service name and the Remove button, and no value badges.
 *
 *   This is the documented fallback. A customer who wants to see
 *   their answers in the row can remove the item and re-add it, which
 *   populates `formDisplay` via the add path.
 *
 * ═════════════════════════════════════════════════════════════════════
 * PROCEED CTA — LINK, NOT DISABLED BUTTON
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `/cart/submit` does not exist yet — it's the next slice. Two
 *   options were considered:
 *
 *     (a) Render a disabled button with a "coming soon" note.
 *     (b) Render a link to `/cart/submit` styled as a filled button.
 *
 *   (a) is a false affordance dressed up as honesty — the customer
 *   sees a checkout CTA and can't click it, which reads as a bug.
 *   (b) is honest about the destination: the customer clicks, the
 *   404 is a real 404, and the fix is one new file.
 *
 *   Chosen: (b). When `/cart/submit/page.tsx` ships, this file
 *   requires zero changes — the href already points there.
 *
 * ═════════════════════════════════════════════════════════════════════
 * DATA — FOUR READS, THREE IN PARALLEL
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Phase 1 (parallel):  cart + resolved city + homepage config.
 *   Phase 2 (conditional): other services — only when the cart has
 *                          items, since the empty state does not
 *                          render the carousel.
 *
 *   `fetchCart()` is `React.cache()`-FREE by design (see `lib/cart.ts`
 *   header "NO React.cache()") — cart data changes mid-session and
 *   must be re-read on every render.
 *
 *   `fetchServicesForCity()` is Next-fetch-cached with the
 *   `catalog:services:<city>` tag, so on warm caches this is free.
 *
 *   Both `fetchCart()` and `getResolvedCity()` are called by the
 *   layout already — the second call resolves from the same request
 *   scope.
 *
 *   `fetchHomepageConfigPublic()` feeds the `<PartnerCTA />` at the
 *   bottom of the page. See "WHY THE PARTNER CTA READS HOMEPAGE
 *   CONFIG" below for why this page reaches into the marketing-config
 *   singleton for three strings.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY THE PARTNER CTA READS HOMEPAGE CONFIG (PUBLIC VARIANT)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `PartnerCTA` was made config-driven in v36 — its three strings
 *   (heading, subtitle, ctaLabel) come from the `HomepageConfig`
 *   singleton rather than living as defaults inside the component.
 *   The homepage passed the strings; the three non-homepage consumers
 *   (this page, `/dashboard`, `/services/[slug]`) did not, and the
 *   typecheck failed when the props became required.
 *
 *   The fix matches the homepage's own pattern — one shared source of
 *   truth read at page level and passed down. The alternative —
 *   optional props with component-level defaults — was rejected: it
 *   reintroduces the exact divergence the v36 slice set out to
 *   eliminate, and produces a band that silently shows stale copy
 *   whenever marketing edits the singleton.
 *
 *   THE PUBLIC FETCHER IS REQUIRED HERE. The cart page renders for
 *   anonymous visitors (the empty-cart empty-state is the common
 *   anonymous experience). The admin fetcher — `fetchHomepageConfig`
 *   — hits `/admin/homepage-config`, which is behind
 *   `authenticate + authorize('admin')`, so it would return 401 for
 *   a signed-out visitor and 403 for a signed-in customer. This page
 *   calls `fetchHomepageConfigPublic()`, which hits the public
 *   `/homepage-config` endpoint the v37 fix added.
 *
 *   Same pattern as the homepage, `/dashboard`, and
 *   `/services/[slug]`. See `lib/homepage-config.ts` "WHY TWO
 *   FETCHERS" for the full reasoning.
 */

import type { Metadata } from 'next';

import type { CartGroup, CartItem } from '@businessplus/shared-types';

import { CartItemRemoveButton } from '../../../../components/cart/CartItemRemoveButton';
import { PartnerCTA } from '../../../../components/marketing/PartnerCTA';
import { ServiceCard } from '../../../../components/ServiceCard';
import { fetchCart } from '../../../../lib/cart';
import { fetchServicesForCity } from '../../../../lib/catalog';
import { getResolvedCity } from '../../../../lib/city';
import { fetchHomepageConfigPublic } from '../../../../lib/homepage-config';

import styles from './page.module.css';

// ─────────────────────────────────────────────────────────────────────────────
// Metadata
// ─────────────────────────────────────────────────────────────────────────────

export const metadata: Metadata = {
  title: 'Quote Cart',
  description:
    'Review the services you want quotes for, then proceed to submit a ' +
    'quote request.',
};

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

/**
 * How many services the "Other Services" carousel renders. Five fits
 * one row at the widest breakpoint and matches the mockup.
 */
const OTHER_SERVICES_LIMIT = 5;

// ─────────────────────────────────────────────────────────────────────────────
// Page
// ─────────────────────────────────────────────────────────────────────────────

export default async function CartPage() {
  // Phase 1 — parallel reads. `fetchHomepageConfigPublic()` is city-
  // and cart-independent, so it joins the same round as the cart and
  // city reads. The round's latency is the slowest of the three, not
  // the sum.
  const [cart, city, config] = await Promise.all([
    fetchCart(),
    getResolvedCity(),
    fetchHomepageConfigPublic(),
  ]);

  const isEmpty = cart === null || cart.totalItemCount === 0;

  // Phase 2 — the carousel only matters when the cart has content.
  // Skipping the fetch on empty saves a round trip and keeps the
  // empty state lean.
  const otherServices = isEmpty
    ? []
    : (await fetchServicesForCity(city.slug)).slice(0, OTHER_SERVICES_LIMIT);

  return (
    <div className="container">
      {/* ── Top ad slot ── */}
      <div className={styles.adSlot}>Advertisement</div>

      {/* ── Page title ── */}
      <h1 className={styles.title}>Quote Cart</h1>

      {/* ── Cart body or empty state ── */}
      {isEmpty ? (
        <EmptyCart isSignedOut={cart === null} />
      ) : (
        <>
          {cart.groups.map((group) => (
            <CategoryGroup key={group.categoryId} group={group} />
          ))}

          {/* ── Proceed CTA ── */}
          <div className={styles.proceedWrap}>
            <a href="/cart/submit" className={styles.proceedBtn}>
              Proceed
            </a>
          </div>
        </>
      )}

      {/* ── Bottom ad slot ── */}
      <div className={styles.adSlot}>Advertisement</div>

      {/* ── Other services carousel ── */}
      {otherServices.length > 0 && (
        <section className={styles.otherSection}>
          <header className={styles.otherHeader}>
            <h2 className={styles.sectionTitle}>Other Services</h2>
            <a
              href={`/catalog?city=${encodeURIComponent(city.slug)}`}
              className={styles.browseLink}
            >
              Browse all Services in {city.name}
            </a>
          </header>
          <ul className={styles.otherGrid}>
            {otherServices.map((service) => (
              <li key={service.id} className={styles.otherItem}>
                <ServiceCard service={service} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* ── Partner CTA — config-driven strings from the singleton ── */}
      <PartnerCTA
        heading={config.partnerCtaHeading}
        subtitle={config.partnerCtaSubtitle}
        ctaLabel={config.partnerCtaCtaLabel}
      />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Empty state
//
// Two variants distinguished by whether the visitor is signed out
// (`cart === null`) or signed in with nothing added (`cart` exists but
// has zero items). Both render the same shell; only the CTA differs.
// ─────────────────────────────────────────────────────────────────────────────

function EmptyCart({ isSignedOut }: { readonly isSignedOut: boolean }) {
  return (
    <div className={styles.emptyState}>
      <p className={styles.emptyTitle}>
        {isSignedOut
          ? 'Sign in to view your quote cart'
          : 'Your quote cart is empty'}
      </p>
      <p className={styles.emptyBody}>
        {isSignedOut
          ? 'Your cart is tied to your account. Sign in to pick up where you left off, or browse services to start fresh.'
          : 'Add a service to your cart to request quotes from verified providers.'}
      </p>
      <a href={isSignedOut ? '/' : '/catalog'} className={styles.emptyCta}>
        {isSignedOut ? 'Browse services' : 'Browse services'}
      </a>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Category group
//
// One per distinct category in the cart. Header is a single line:
// "Category: Plumbing" — "Category:" muted, name accented blue. Matches
// the mockup and keeps the visual weight below the page's H1.
// ─────────────────────────────────────────────────────────────────────────────

function CategoryGroup({ group }: { readonly group: CartGroup }) {
  return (
    <section className={styles.group} aria-label={group.categoryName}>
      <h2 className={styles.groupHeader}>
        <span className={styles.groupHeaderLabel}>Category: </span>
        <span className={styles.groupHeaderName}>{group.categoryName}</span>
      </h2>
      <ul className={styles.itemList}>
        {group.items.map((item) => (
          <li key={item.id} className={styles.itemRow}>
            <ItemRow item={item} />
          </li>
        ))}
      </ul>
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Item row
//
// Three-column layout matching the mockup:
//   [ name          ] [ formDisplay value chips ] [ Remove button ]
//
// Legacy items (empty `formDisplay`) render as name + Remove only.
// ─────────────────────────────────────────────────────────────────────────────

function ItemRow({ item }: { readonly item: CartItem }) {
  return (
    <>
      <div className={styles.itemName}>
        <a
          href={`/services/${item.service.serviceSlug}`}
          className={styles.itemNameLink}
        >
          {item.service.serviceName}
        </a>
      </div>

      {item.formDisplay.length > 0 && (
        <div className={styles.itemFields}>
          {item.formDisplay.map((entry) => (
            <span key={entry.fieldId} className={styles.itemField}>
              {entry.valueLabel}
            </span>
          ))}
        </div>
      )}

      <div className={styles.itemRemove}>
        <CartItemRemoveButton itemId={item.id} />
      </div>
    </>
  );
}