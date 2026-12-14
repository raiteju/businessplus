/**
 * @businessplus/web -- payment read fetchers
 *
 * Server-Component-safe read fetchers for the payment module.
 * Parallel to `lib/quote-request.ts` and `lib/cart.ts`: this file is
 * the single boundary between the Web app and the `/payments`
 * endpoints. Components import from here; they never call
 * `authedApiFetch` for payment URLs directly.
 *
 * ─────────────────────────────────────────────────────────────
 * SCOPE -- READS ONLY
 * ─────────────────────────────────────────────────────────────
 *
 *   In:
 *     - `fetchPricingCatalog()`  GET /payments/catalog
 *     - `fetchOrders({ ... })`   GET /payments/orders
 *     - `fetchOrder(id)`         GET /payments/orders/:id
 *
 *   Out (deliberate, lives in `lib/actions/payment.action.ts`):
 *     - `POST /payments/credits/purchase`
 *     - `POST /payments/subscriptions/checkout`
 *
 *   Reads are fetchers, writes are Server Actions. Same posture as
 *   `lib/quote-request.ts`.
 *
 * ─────────────────────────────────────────────────────────────
 * THE PRICING CATALOG -- WHY IT IS A FETCHER, NOT A CONSTANT
 * ─────────────────────────────────────────────────────────────
 *
 *   Before this slice, `CreditsPurchaseForm.tsx` and
 *   `SubscriptionTiers.tsx` each carried a hard-coded table of AED
 *   prices. That model broke the moment we wanted to price Nepal
 *   in NPR and the US in USD -- the frontend would have needed a
 *   developer edit + redeploy for every new country.
 *
 *   Prices now live in the `pricing_catalogs` MongoDB collection
 *   (one document per country, admin-editable). This fetcher is how
 *   the frontend reads them. It asks the API "what can I buy?" and
 *   the API answers based on the CALLER'S identity -- never on a
 *   query parameter -- so a Nepal-registered provider sees NPR
 *   prices on every device, in every browser, regardless of IP.
 *
 *   The response is a discriminated union on two feature flags
 *   (`creditPurchase.enabled`, `subscription.enabled`). The
 *   frontend switches on `enabled` and renders either the purchase
 *   UI or a "coming soon" state. See `shared-types/src/pricing.ts`
 *   for the full contract.
 *
 * ─────────────────────────────────────────────────────────────
 * WHY THE CATALOG FETCHER NEVER RETURNS NULL FOR "NO PRICING"
 * ─────────────────────────────────────────────────────────────
 *
 *   `fetchOrders` returns `null` on 401 (signed out). The caller
 *   renders an empty list.
 *
 *   `fetchPricingCatalog` follows the same 401-to-null convention,
 *   but "no active pricing for your country" is NOT a null case.
 *   It is a valid response with `enabled: false` on the availability
 *   unions. The API returns 200 for it, and the frontend renders the
 *   coming-soon UI from the response body.
 *
 *   Rationale: the two states require DIFFERENT UI. "Signed out"
 *   means redirect to login. "Coming soon" means show a message and
 *   an alternate action. Collapsing them to the same `null` would
 *   force the caller to re-fetch or guess.
 *
 * ─────────────────────────────────────────────────────────────
 * WHY THE CATALOG IS NOT CACHED IN `React.cache()`
 * ─────────────────────────────────────────────────────────────
 *
 *   The catalog mutates when an admin edits prices or toggles a
 *   feature for a country. A pricing page a provider lands on after
 *   an admin flips the credit-purchase toggle should reflect the
 *   new state on the NEXT page load -- not be pinned to whatever the
 *   value was when the session started.
 *
 *   Same rationale as `fetchOrders` (see the file's sibling
 *   `lib/quote-request.ts` for the full "NO React.cache()" note).
 *
 * ─────────────────────────────────────────────────────────────
 * NO React.cache() -- continued
 * ─────────────────────────────────────────────────────────────
 *
 *   The 3 DB reads inside `pricing.service.resolvePricingForUser`
 *   are cheap (indexed probes on a warm connection). If traffic ever
 *   justifies a cache, the cache lives on the API side keyed by
 *   `countryId` and invalidated by a bump of `PricingCatalog.version`.
 *   The web fetcher never sees the cache.
 */

import type {
  CurrentSubscriptionResponse,
  CurrentSubscriptionView,
  Order,
  Paginated,
  PricingCatalogResponse,
} from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from './api';

// ─────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────

/**
 * API path for the payments collection. The catalog, orders, and
 * order detail subpaths all build on this prefix.
 */
const PAYMENTS_PATH = '/payments';

/**
 * Full path for the pricing catalog. Returns the caller's country's
 * price book, or a `enabled: false` union when the country is not
 * yet priced.
 */
const CATALOG_PATH = `${PAYMENTS_PATH}/catalog`;

/**
 * Full path for the orders collection.
 */
const ORDERS_PATH = `${PAYMENTS_PATH}/orders`;

/**
 * Default page size for the order history list. Twenty rows keeps
 * the initial payload small (each row carries a full `Order` with
 * line items) while showing enough history that most providers
 * never need the pager. The API caps `pageSize` at 100.
 */
const DEFAULT_PAGE_SIZE = 20;

// ─────────────────────────────────────────────────────────────
// Query type -- orders
// ─────────────────────────────────────────────────────────────

/**
 * Filter and pagination options accepted by `fetchOrders`.
 *
 * Both fields are optional. Defaults: page 1, pageSize 20. The
 * controller clamps `pageSize` to 100; passing a larger value is
 * safe but the extra rows are silently dropped.
 */
export interface FetchOrdersQuery {
  /** 1-based page number. Defaults to 1. */
  readonly page?: number;

  /** Rows per page. Defaults to `DEFAULT_PAGE_SIZE`. Max 100. */
  readonly pageSize?: number;
}

// ─────────────────────────────────────────────────────────────
// Unwrap helper -- orders list
// ─────────────────────────────────────────────────────────────

/**
 * Normalise a list response into a `Paginated<Order>`. Handles both
 * the flat contract shape (`{ items, page, pageSize, ... }`) and an
 * optional `{ orders: Paginated<Order> }` wrapper, mirroring
 * `unwrapQuoteRequestList` in `lib/quote-request.ts`.
 *
 * Returns `null` when the payload is unrecognisable so the caller
 * can render an empty list rather than crash. The shape is logged
 * once for diagnosability -- `apiFetch` already guarantees the
 * OUTER envelope is well-formed, so a miss here means the API
 * controller changed its response shape unexpectedly.
 */
function unwrapOrderList(payload: unknown): Paginated<Order> | null {
  if (payload === null || typeof payload !== 'object') {
    return null;
  }

  // Shape A -- `{ orders: Paginated<Order> }`.
  if (
    'orders' in payload &&
    (payload as { orders: unknown }).orders !== null &&
    typeof (payload as { orders: unknown }).orders === 'object'
  ) {
    return (payload as { orders: Paginated<Order> }).orders;
  }

  // Shape B -- the flat `Paginated<Order>` shape. Detected by
  // `items`, which is present on every paginated envelope and on
  // nothing else the API returns at this endpoint.
  if ('items' in payload) {
    return payload as Paginated<Order>;
  }

  // Shape C -- unrecognised. Log and treat as empty.
  // eslint-disable-next-line no-console
  console.warn(
    '[payments] Unexpected GET /payments/orders payload shape. ' +
      `First 300 chars: ${JSON.stringify(payload).slice(0, 300)}`,
  );
  return null;
}

// ─────────────────────────────────────────────────────────────
// Reads -- pricing catalog
// ─────────────────────────────────────────────────────────────

/**
 * Fetch the pricing catalog for the SIGNED-IN user's country.
 *
 * Returns the full `PricingCatalogResponse` -- including the
 * `enabled: false` states for countries where a feature is not yet
 * available. NEVER returns null for "no pricing"; see the file
 * header for why.
 *
 * Returns `null` ONLY when the caller is signed out (401). The
 * pages that consume this are behind `requireSession()`, so a 401
 * at this layer means the session dropped between the guard and the
 * fetch -- the page renders a signed-out shell rather than crashing.
 *
 * Always the caller's OWN country. There is no `countryId`
 * parameter -- a caller cannot ask "what does Nepal cost?" from a
 * UAE account. This is deliberate: billing currency is a property
 * of the account, not of the query.
 *
 * NOT wrapped in `React.cache()` -- see the file header.
 */
export async function fetchPricingCatalog(): Promise<
  PricingCatalogResponse | null
> {
  try {
    const payload = await authedApiFetch<PricingCatalogResponse>(
      CATALOG_PATH,
    );
    return payload;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      return null;
    }
    throw err;
  }
}

// ─────────────────────────────────────────────────────────────
// Reads -- orders
// ─────────────────────────────────────────────────────────────

/**
 * Fetch a page of the current user's orders, newest first.
 *
 * Returns the paginated envelope on success, or `null` when the
 * visitor is signed out (401). The page is responsible for guarding
 * with `requireSession()` before calling this -- a `null` return
 * means the session dropped between guard and fetch.
 *
 * `page` and `pageSize` are serialised into the query string.
 * `undefined` values are dropped by `apiFetch`'s URL builder, so a
 * default call sends only the defaults.
 *
 * NOT wrapped in `React.cache()` -- see the file header.
 */
export async function fetchOrders(
  query: FetchOrdersQuery = {},
): Promise<Paginated<Order> | null> {
  try {
    const payload = await authedApiFetch<unknown>(ORDERS_PATH, {
      query: {
        page: query.page ?? 1,
        pageSize: query.pageSize ?? DEFAULT_PAGE_SIZE,
      },
    });
    return unwrapOrderList(payload);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      return null;
    }
    throw err;
  }
}

/**
 * Fetch a single order by id, ownership-scoped.
 *
 * Returns `null` for 401 (signed out) and 404 (missing OR not owned
 * by the caller -- ownership violations yield 404 by API contract).
 * Every other failure throws.
 *
 * Used by:
 *   - `/account/orders/[id]` (order detail -- future slice)
 *   - `/checkout/return` (poll the order after PayPal redirects
 *     back; the page re-fetches until `status` is no longer
 *     `pending`, since fulfillment is webhook-driven and does not
 *     synchronize with the browser redirect)
 *   - `/checkout/cancel` (confirm the order is still `pending`,
 *     then offer a "try again" CTA)
 */
export async function fetchOrder(id: string): Promise<Order | null> {
  try {
    const payload = await authedApiFetch<Order>(
      `${ORDERS_PATH}/${encodeURIComponent(id)}`,
    );
    return payload;
  } catch (err) {
    if (
      err instanceof ApiError &&
      (err.status === 401 || err.status === 404)
    ) {
      return null;
    }
    throw err;
  }
}

/**
 * The provider's live subscription, or null when they have none (or
 * are signed out). Server-side only (uses the session cookie).
 */
export async function fetchCurrentSubscription(): Promise<CurrentSubscriptionView | null> {
  try {
    const payload = await authedApiFetch<CurrentSubscriptionResponse>(
      `${PAYMENTS_PATH}/subscriptions/current`,
    );
    return payload.subscription;
  } catch (err) {
    if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
      return null;
    }
    throw err;
  }
}
