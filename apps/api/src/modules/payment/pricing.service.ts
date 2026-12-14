/**
 * @businessplus/api -- pricing service (business logic)
 *
 * The single source of truth for "what can this user buy, and in
 * what currency?". Composes three data sources:
 *
 *   - ProviderProfile   -- the caller's registered city
 *   - City + Country    -- resolves the city to its country
 *   - PricingCatalog    -- the country's active price book
 *
 * Two callers:
 *
 *   - `resolvePricingForUser(userId)`   -- the READ path, called by
 *     `GET /payments/catalog`. Always returns a response, never
 *     throws, and expresses "not available" as a discriminated
 *     union on the wire contract. The frontend renders whatever the
 *     union says.
 *
 *   - `getActiveCatalogForProviderOrThrow(providerId)` -- the WRITE
 *     path, called by `payment.service.ts`'s checkout functions.
 *     Throws `ApiError` when pricing is not available because a
 *     checkout that cannot charge the correct amount MUST fail
 *     loudly rather than silently fall back to a default currency.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY TWO ENTRY POINTS (READ VS WRITE)
 * ─────────────────────────────────────────────────────────────────
 *
 *   The two callers have different relationships with the "no
 *   active pricing" state:
 *
 *   - The READ path is called on every page load of
 *     `/provider/credits` and `/provider/subscription`. When a
 *     country has no active catalog (draft, missing, or disabled),
 *     that is a NORMAL state during market rollout. The page must
 *     render the "coming soon" UI, not error out.
 *
 *   - The WRITE path is called when a provider clicks "Purchase".
 *     By this point, the UI would not have rendered the purchase
 *     button if pricing was unavailable -- so reaching checkout
 *     without a catalog means either the client is calling the API
 *     directly (circumventing the UI) or the catalog was deactivated
 *     in the ~seconds between page render and click. Both cases
 *     must fail with a clear 400 `PRICING_NOT_CONFIGURED` rather
 *     than silently charging in a default currency.
 *
 *   Splitting the two shapes the error posture correctly: the read
 *   is forgiving, the write is strict.
 *
 * ─────────────────────────────────────────────────────────────────
 * SUBSCRIPTION CURRENCY GUARD (READ PATH)
 * ─────────────────────────────────────────────────────────────────
 *
 *   Subscriptions require PayPal BILLING PLANS -- one per
 *   (currency, tier, period) combination. Only AED plans are
 *   provisioned today; NPR and USD plans are a future slice.
 *
 *   The seed (`seed-pricing.ts`) reflects this by setting
 *   `subscriptionEnabled: false` for Nepal and USA. But if an admin
 *   accidentally flips the toggle for a non-AED country BEFORE the
 *   PayPal plans exist, the write path would reject the resulting
 *   checkout with `PAYPAL_PLAN_NOT_CONFIGURED` -- after the customer
 *   had already been shown a Subscribe button.
 *
 *   To keep the read path and the write path in agreement, the
 *   response builder below gates `subscription.enabled` on the
 *   catalog's currency being in `SUBSCRIPTION_SUPPORTED_CURRENCIES`
 *   (see the constant below). When the write path gains NPR/USD
 *   plans, adding the new currency to that constant is the single
 *   edit that unlocks the read path -- the two paths move together
 *   by construction.
 *
 *   In practice today this is defence-in-depth: the seed disables
 *   subscriptions for non-AED countries, so the gate never fires
 *   with the current data. But it closes the loop between the two
 *   paths without relying on the seed remaining correct.
 *
 * ─────────────────────────────────────────────────────────────────
 * THE RESOLUTION CHAIN (TODAY)
 * ─────────────────────────────────────────────────────────────────
 *
 *   userId
 *     → ProviderProfile.findOne({ userId })
 *     → profile.cityId
 *     → City.findById(cityId)
 *     → city.countryId
 *     → Country.findById(countryId)
 *     → country.code, country.name, country.currency
 *     → PricingCatalog.findOne({ countryId, isActive: true })
 *
 *   Every step can fail. Each failure maps to a specific
 *   `PricingUnavailableReason` OR, in the write path, to a specific
 *   `ApiError` code. The mapping is exhaustive and documented at
 *   each call site.
 *
 * ─────────────────────────────────────────────────────────────────
 * THE RESOLUTION CHAIN (FUTURE -- CROSS-BORDER PROVIDERS)
 * ─────────────────────────────────────────────────────────────────
 *
 *   When `ProviderProfile.billingCountryId` ships (see the wire
 *   contract's Nuance 1), the chain gains one branch at the top:
 *
 *     userId
 *       → ProviderProfile.findOne({ userId })
 *       → profile.billingCountryId   ← preferred when present
 *         OR
 *         profile.cityId → city.countryId   ← fallback (today's path)
 *       → Country.findById(countryId)
 *       → ...
 *
 *   The `resolutionSource` field on the response distinguishes the
 *   two branches. `resolveBillingCountry` below is factored so that
 *   adding the branch is a localized change to one function, not a
 *   refactor of the whole service.
 *
 *   NOT IMPLEMENTED TODAY. The function name and signature are
 *   chosen so that when `billingCountryId` lands on the model, the
 *   diff is a small addition inside this one helper.
 *
 * ─────────────────────────────────────────────────────────────────
 * CUSTOMERS (NON-PROVIDERS)
 * ─────────────────────────────────────────────────────────────────
 *
 *   `GET /payments/catalog` is authenticated for ANY role -- a
 *   future customer-facing purchases page will want to render
 *   credit pricing for job payments. Today no such page exists.
 *
 *   A customer (no ProviderProfile) currently resolves to
 *   `COUNTRY_NOT_CONFIGURED` with `resolutionSource: 'platform_default'`.
 *   A future slice will hook the customer path to the geo context
 *   attached by `geoContext` middleware (`req.city`) and populate
 *   `resolutionSource: 'user_city'`. That is a ~15-line addition to
 *   `resolveBillingCountry` below.
 *
 *   Shipping the stub today is deliberate: the type system already
 *   has a slot for it, so the addition will not change any wire
 *   contract. YAGNI on the implementation, YAGNI-NOT on the shape.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY NO CACHING (TODAY)
 * ─────────────────────────────────────────────────────────────────
 *
 *   Three DB reads per call. On a warm Mongo connection with
 *   indexed probes, that is roughly 3ms. The `/provider/credits`
 *   page load is not a hot path -- a provider visits it rarely and
 *   it renders server-side once per navigation.
 *
 *   When traffic justifies it (Postgres via Upstash Redis as the
 *   geo layer already uses), the cache key is `countryId` and the
 *   invalidation trigger is a bump of `PricingCatalog.version`. The
 *   cache sits behind this service, so no caller changes. Not built
 *   today because the load profile does not justify it and a bad
 *   cache is worse than no cache.
 */

import { Types } from 'mongoose';

import { ApiError } from '../../shared/core/ApiError';
import { City } from '../../shared/models/City.model';
import { Country } from '../../shared/models/Country.model';
import { ProviderProfile } from '../../shared/models/ProviderProfile.model';

import * as pricingRepo from './pricing.repository';

import type {
  CreditPackOption,
  CurrencyCode,
  PricingCatalogResponse,
  PricingResolutionSource,
  SubscriptionTierPricing,
} from '@businessplus/shared-types';
import type { LeanPricingCatalog } from './pricing.repository';

// ─────────────────────────────────────────────────────────────────
// Constants -- subscription currency allow-list
//
// The set of currencies for which PayPal BILLING PLANS have been
// provisioned. Mirrors `SUBSCRIPTION_SUPPORTED_CURRENCY` in
// `payment.service.ts` -- but as an array, because when NPR/USD
// plans land, the write path and this read path both need to
// broaden together.
//
// WHY A CONSTANT ARRAY (NOT A SINGLE STRING):
//   The write path today guards on `currency !== 'AED'` because
//   there is exactly one supported currency. When a second is added,
//   that guard becomes `!SUPPORTED.includes(currency)` anyway. Using
//   the array shape from the start means the read-path gate below
//   needs no refactor when the second currency activates.
//
// WHY THIS IS NOT IN `shared-types`:
//   The list of currencies with live PayPal plans is an OPERATIONAL
//   fact about this deployment, not a wire contract. A country
//   pricing in NPR is a valid business state; the PayPal plans
//   simply haven't been created yet. Putting the list on the wire
//   contract would conflate "what currencies exist" with "what
//   currencies are billing-enabled today".
// USD since 2026-12: PayPal rejects AED, so UAE is billed in USD
// (see billing-currency.ts). PayPal plans must be created in USD.
const SUBSCRIPTION_SUPPORTED_CURRENCIES: readonly CurrencyCode[] = [
  'USD',
];

// ─────────────────────────────────────────────────────────────────
// Constants -- unavailable messages
//
// Every message here is rendered verbatim by the frontend when the
// corresponding availability union is `enabled: false`. They are
// maintained as constants (not inline literals) so:
//
//   1. Copy changes are a single edit.
//   2. A future i18n pass replaces these with a message-key map
//      without touching the branching logic.
//   3. The reasoning for each message ("why this copy for this
//      reason?") is documented next to the message, not buried in a
//      response-builder.
// ─────────────────────────────────────────────────────────────────

/**
 * Rendered when the caller's Country could not be resolved. This is
 * a data-integrity state -- it should not happen in production.
 * Kept user-friendly in case it slips through in staging.
 */
const MESSAGE_COUNTRY_NOT_CONFIGURED =
  'Pricing is not yet available in your region. Please check back soon.';

/**
 * Rendered when the Country exists but has no active PricingCatalog.
 * Admin has not yet finished preparing the country's prices.
 */
const MESSAGE_CATALOG_MISSING =
  'Pricing for your region is being prepared. Please check back soon.';

/**
 * Rendered when a catalog exists but the admin has explicitly
 * disabled THIS feature (credits or subscriptions) for the country.
 * Staged market rollout: Nepal launches with credits but not
 * subscriptions, so a Nepali provider sees this on the subscription
 * page.
 */
const MESSAGE_FEATURE_DISABLED =
  'This feature is coming soon to your region. Please check back later.';

/**
 * Rendered when subscriptions are enabled in the catalog but the
 * catalog's currency does not yet have PayPal billing plans
 * provisioned. Distinct from `MESSAGE_FEATURE_DISABLED` because the
 * cause is different: the admin WANTS to enable it, PayPal
 * infrastructure is the blocker.
 */
const MESSAGE_SUBSCRIPTION_CURRENCY_NOT_READY =
  'Subscriptions are being finalized for your region. Please check back soon.';

// ─────────────────────────────────────────────────────────────────
// Public reads
// ─────────────────────────────────────────────────────────────────

/**
 * Build the complete `PricingCatalogResponse` for the calling user.
 *
 * NEVER throws. Every failure path maps to a well-typed response
 * with `enabled: false` on the affected features and a
 * machine-readable `reason`. The frontend switches on `enabled` and
 * renders either the purchase UI or the "coming soon" state.
 *
 * See the file header for why the read path is forgiving and the
 * write path (`getActiveCatalogForProviderOrThrow` below) is strict.
 *
 * @param userId - the authenticated User's `_id` as a string.
 *                 Extracted by the controller via `requireAuth(req)`.
 */
export async function resolvePricingForUser(
  userId: string,
): Promise<PricingCatalogResponse> {
  // ── Step 1: resolve the user to a Country ──
  const resolution = await resolveBillingCountry(userId);

  if (resolution === null) {
    return buildUnresolvedResponse(
      'COUNTRY_NOT_CONFIGURED',
      MESSAGE_COUNTRY_NOT_CONFIGURED,
    );
  }

  const { country, source } = resolution;

  // ── Step 2: load the active PricingCatalog for that country ──
  const catalog = await pricingRepo.findActiveByCountryId(
    country._id.toString(),
  );

  if (catalog === null) {
    // Country exists but no live catalog. Still report country /
    // currency (Country carries them) so the frontend can display
    // "Pricing coming soon to {CountryName}" without a second call.
    return buildUnavailableResponse(country, source);
  }

  // ── Step 3: build the available response ──
  return buildAvailableResponse(country, source, catalog);
}

// ─────────────────────────────────────────────────────────────────
// Public writes
// ─────────────────────────────────────────────────────────────────

/**
 * Resolve the active PricingCatalog for a provider, throwing when
 * it is missing. Called by `payment.service.ts` from the two
 * checkout functions.
 *
 * Throws `ApiError.badRequest` with code `PRICING_NOT_CONFIGURED`
 * when:
 *
 *   - The provider has no ProviderProfile (data-integrity failure)
 *   - The profile's city is missing or has no country
 *   - The country has no active PricingCatalog
 *
 * The caller (checkout) does NOT need to distinguish these cases --
 * every one of them means "cannot charge the correct amount", which
 * is the same actionable outcome for the user: try again later.
 *
 * Returns the FULL lean catalog plus the currency, so the caller
 * can look up prices without a second read.
 *
 * @param providerId - the authenticated provider's User `_id` as a
 *                     string. Note: this is the USER id, not the
 *                     ProviderProfile id. The lookup inside this
 *                     function translates it.
 */
export async function getActiveCatalogForProviderOrThrow(
  providerId: string,
): Promise<{ catalog: LeanPricingCatalog; currency: CurrencyCode }> {
  if (!Types.ObjectId.isValid(providerId)) {
    throw ApiError.badRequest('Invalid provider identity.', {
      code: 'PRICING_NOT_CONFIGURED',
    });
  }

  const profile = await ProviderProfile.findOne({
    userId: new Types.ObjectId(providerId),
  })
    .select('cityId')
    .lean<{ cityId: Types.ObjectId }>()
    .exec();

  if (profile === null) {
    throw ApiError.badRequest(
      'Pricing is not configured for your account. Please contact support.',
      { code: 'PRICING_NOT_CONFIGURED' },
    );
  }

  const city = await City.findById(profile.cityId)
    .select('countryId')
    .lean<{ countryId: Types.ObjectId }>()
    .exec();

  if (city === null) {
    throw ApiError.badRequest(
      'Pricing is not configured for your region. Please contact support.',
      { code: 'PRICING_NOT_CONFIGURED' },
    );
  }

  const catalog = await pricingRepo.findActiveByCountryId(
    city.countryId.toString(),
  );

  if (catalog === null) {
    throw ApiError.badRequest(
      'Purchases are not yet available in your region. Please check back soon.',
      { code: 'PRICING_NOT_CONFIGURED' },
    );
  }

  return {
    catalog,
    currency: catalog.currency,
  };
}

// ─────────────────────────────────────────────────────────────────
// Private helpers -- country resolution
// ─────────────────────────────────────────────────────────────────

/**
 * Resolve a userId to the Country that determines their billing.
 *
 * TODAY: reads `ProviderProfile.cityId` → `City.countryId`. This is
 * the "home city is the billing city" model, correct for every
 * provider on the platform.
 *
 * FUTURE (documented in the file header): a
 * `ProviderProfile.billingCountryId` field, when present, wins over
 * the city chain. That change is localized to this function -- every
 * caller reads the same `{ country, source }` shape.
 *
 * Returns `null` when the user is not a provider or when any link in
 * the chain is missing. Callers translate `null` into the
 * appropriate unavailable state.
 */
async function resolveBillingCountry(userId: string): Promise<{
  readonly country: CountryDoc;
  readonly source: PricingResolutionSource;
} | null> {
  if (!Types.ObjectId.isValid(userId)) {
    return null;
  }

  const profile = await ProviderProfile.findOne({
    userId: new Types.ObjectId(userId),
  })
    .select('cityId')
    .lean<{ cityId: Types.ObjectId }>()
    .exec();

  if (profile === null) {
    // Not a provider (customer), or a provider whose profile was
    // never created. Both map to unresolved today; the future
    // customer path via geoContext will branch here.
    return null;
  }

  const city = await City.findById(profile.cityId)
    .select('countryId')
    .lean<{ countryId: Types.ObjectId }>()
    .exec();

  if (city === null) {
    return null;
  }

  const country = await Country.findById(city.countryId)
    .select('code name currency')
    .lean<CountryDoc>()
    .exec();

  if (country === null) {
    return null;
  }

  return {
    country,
    source: 'provider_home_city',
  };
}

// ─────────────────────────────────────────────────────────────────
// Private helpers -- response builders
// ─────────────────────────────────────────────────────────────────

/**
 * The minimal projection of a Country we need for a pricing
 * response. Declared locally (not imported from the model) so this
 * service is not coupled to the full Country schema -- only to the
 * three fields it reads.
 */
interface CountryDoc {
  readonly _id: Types.ObjectId;
  readonly code: string;
  readonly name: string;
  readonly currency: CurrencyCode;
}

/**
 * Response for the "could not resolve anything" state. Both
 * availability unions are disabled with the same reason, and every
 * country/currency field is `null`.
 *
 * Used when the userId cannot be mapped to a Country at all.
 */
function buildUnresolvedResponse(
  reason: 'COUNTRY_NOT_CONFIGURED',
  message: string,
): PricingCatalogResponse {
  return {
    countryCode: null,
    countryName: null,
    currency: null,
    resolutionSource: 'platform_default',
    tax: null,
    version: null,
    activatedAt: null,
    creditPurchase: {
      enabled: false,
      reason,
      message,
    },
    subscription: {
      enabled: false,
      reason,
      message,
    },
  };
}

/**
 * Response for the "Country resolved but no active catalog" state.
 * Country / currency / source ARE populated (they come from Country,
 * not from the catalog), so the frontend can display "Coming soon
 * to {CountryName}" without a second API call. Version, tax, and
 * activatedAt are null (they live on the catalog).
 */
function buildUnavailableResponse(
  country: CountryDoc,
  source: PricingResolutionSource,
): PricingCatalogResponse {
  return {
    countryCode: country.code,
    countryName: country.name,
    currency: country.currency,
    resolutionSource: source,
    tax: null,
    version: null,
    activatedAt: null,
    creditPurchase: {
      enabled: false,
      reason: 'CATALOG_MISSING',
      message: MESSAGE_CATALOG_MISSING,
    },
    subscription: {
      enabled: false,
      reason: 'CATALOG_MISSING',
      message: MESSAGE_CATALOG_MISSING,
    },
  };
}

/**
 * Response for the fully-resolved state. Every field is populated.
 * Each availability union is built independently from the catalog's
 * per-country feature toggles -- a country can have credits enabled
 * and subscriptions disabled, or vice versa.
 *
 * SUBSCRIPTION CURRENCY GATE
 *   The `subscription` union is enabled only when BOTH the catalog's
 *   `subscriptionEnabled` flag is true AND the catalog's currency is
 *   in `SUBSCRIPTION_SUPPORTED_CURRENCIES`. See the file header
 *   "SUBSCRIPTION CURRENCY GUARD (READ PATH)" for the rationale.
 *
 *   When the admin has enabled subscriptions for a country whose
 *   currency is not yet billing-capable, the union is `enabled:
 *   false` with reason `FEATURE_DISABLED` and a distinct message
 *   (`MESSAGE_SUBSCRIPTION_CURRENCY_NOT_READY`) that names the
 *   cause honestly.
 *
 *   The reason remains `FEATURE_DISABLED` (rather than a new reason)
 *   because from the caller's perspective the feature is not usable
 *   today; the message conveys the additional nuance. Adding a new
 *   `PricingUnavailableReason` member would require every frontend
 *   switch to handle it -- not worth the churn for a case that
 *   should not occur once the seed is correct.
 */
function buildAvailableResponse(
  country: CountryDoc,
  source: PricingResolutionSource,
  catalog: LeanPricingCatalog,
): PricingCatalogResponse {
  const creditPurchase = catalog.creditPurchaseEnabled
    ? {
        enabled: true as const,
        packs: catalog.creditPacks.map(
          (p): CreditPackOption => ({
            size: p.size,
            amountMinor: p.amountMinor,
            popular: p.popular,
          }),
        ),
      }
    : {
        enabled: false as const,
        reason: 'FEATURE_DISABLED' as const,
        message: MESSAGE_FEATURE_DISABLED,
      };

  const subscriptionCurrencySupported =
    SUBSCRIPTION_SUPPORTED_CURRENCIES.includes(catalog.currency);

  const subscription =
    catalog.subscriptionEnabled && subscriptionCurrencySupported
      ? {
          enabled: true as const,
          tiers: catalog.subscriptions.map(
            (t): SubscriptionTierPricing => ({
              tier: t.tier,
              monthly: t.monthly,
              quarterly: t.quarterly,
              yearly: t.yearly,
            }),
          ),
        }
      : {
          enabled: false as const,
          reason: 'FEATURE_DISABLED' as const,
          message: catalog.subscriptionEnabled
            ? // Admin enabled it, but the currency has no PayPal
              // plans. Distinct message names the cause.
              MESSAGE_SUBSCRIPTION_CURRENCY_NOT_READY
            : // Admin has not (yet) enabled subscriptions for this
              // country. Generic rollout message.
              MESSAGE_FEATURE_DISABLED,
        };

  return {
    countryCode: country.code,
    countryName: country.name,
    currency: catalog.currency,
    resolutionSource: source,
    tax: {
      mode: catalog.tax.mode,
      rateBasisPoints: catalog.tax.rateBasisPoints,
      label: catalog.tax.label,
    },
    version: catalog.version,
    activatedAt:
      catalog.activatedAt !== null
        ? catalog.activatedAt.toISOString()
        : null,
    creditPurchase,
    subscription,
  };
}