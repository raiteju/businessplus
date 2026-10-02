/**
 * @businessplus/shared-types -- Admin Pricing wire contracts
 *
 * DTOs exchanged between the API's `/api/v1/admin/pricing/*` surface
 * and the admin Web console. Lives here rather than inline in the API
 * or the Web app because the codebase's locked rule is that NO local
 * interface may shape an API response. Every wire shape lives in this
 * package.
 *
 * ---------------------------------------------------------------------
 * THE PUBLIC PricingCatalogResponse IS NOT REUSED
 * ---------------------------------------------------------------------
 *
 *   `./pricing.ts` already declares `PricingCatalogResponse` -- the
 *   public catalog shape served to providers and customers via
 *   `GET /payments/catalog`. It is a fundamentally different type
 *   from the admin view and is NOT extended here.
 *
 *   WHY THEY ARE DIFFERENT:
 *
 *     - The public response is CALLER-SCOPED. The resolver figures
 *       out the caller's country from their identity (provider
 *       profile → home city → country). The caller never names a
 *       country -- they ask "what can I buy?" and the server
 *       answers based on who they are.
 *
 *     - The admin response is ADMIN-SCOPED. The admin names a
 *       country explicitly and sees ITS catalog -- draft or live.
 *       There is no resolution chain, no `resolutionSource`, no
 *       "platform_default" fallback.
 *
 *     - The public response is NULL-HEAVY. Every field is nullable
 *       because the resolution chain can fail at any step
 *       (countryCode, countryName, currency, tax, version, and
 *       activatedAt are all `| null`). The consumer uses the
 *       `isCatalogResolved` type guard to safely access them.
 *
 *     - The admin response is FULLY POPULATED. Every field is
 *       non-null by construction -- the admin view loads a specific
 *       catalog document, which either exists (and has all fields)
 *       or returns 404. No null-safe navigation needed.
 *
 *     - The public response expresses AVAILABILITY via discriminated
 *       unions (`CreditPurchaseAvailability`, `SubscriptionAvailability`)
 *       so the frontend renders "coming soon" states cleanly. The
 *       admin response carries the raw booleans
 *       (`creditPurchaseEnabled`, `subscriptionEnabled`) because the
 *       admin edits them directly.
 *
 *   Forcing them into one type would poison both -- the public side
 *   would gain unused admin fields, the admin side would gain unused
 *   null-handling machinery. Two types, two purposes, one model.
 *
 * ---------------------------------------------------------------------
 * THE THREE PRICING STATES
 * ---------------------------------------------------------------------
 *
 *   Every country is in exactly one of three states from the admin
 *   console's perspective. The `AdminPricingState` union names them
 *   explicitly so the list page can render a badge without
 *   reconstructing the state from booleans.
 *
 *     'not_enabled'  No PricingCatalog document exists for the
 *                    country. This is the state for every country
 *                    during free launch. The admin list shows
 *                    "Not enabled" and a "Enable pricing" button.
 *
 *     'draft'        A PricingCatalog exists but `isActive: false`.
 *                    Admin is preparing prices. Providers see
 *                    "Pricing coming soon" via the public resolver
 *                    (which filters `isActive: true` and returns null
 *                    for drafts). The admin list shows "Draft" and a
 *                    "Continue editing" button.
 *
 *     'active'       A PricingCatalog exists and `isActive: true`.
 *                    Providers in the country can purchase. The
 *                    admin list shows "Active v{n}" and an "Edit"
 *                    button (which loads the draft-edit flow, since
 *                    live edits are restricted -- see "WHY PATCH IS
 *                    DRAFT-ONLY" below).
 *
 *   This three-state model is deliberate and matches the model
 *   header's documented workflow (see
 *   `apps/api/src/shared/models/PricingCatalog.model.ts` "WHY
 *   `isActive` AND `activatedAt` (DRAFT VS LIVE)").
 *
 * ---------------------------------------------------------------------
 * WHY PATCH IS DRAFT-ONLY (the edit-restriction decision)
 * ---------------------------------------------------------------------
 *
 *   The admin editor restricts price edits to DRAFT catalogs only.
 *   A LIVE catalog cannot be edited in place; the admin must
 *   deactivate it first, edit the resulting draft, and reactivate.
 *
 *   REASON -- VERSION SNAPSHOTS ARE NOT WIRED YET:
 *
 *     The pricing model documents a version-snapshot pattern where
 *     each `Order` records `pricingCatalogVersion` at CHECKOUT time,
 *     and the fulfillment webhook reads prices from that snapshot --
 *     not from the current live catalog. This is the correct design
 *     for protecting existing subscribers from a mid-cycle price
 *     change.
 *
 *     But `Order.pricingCatalogVersion` is documented as "a future
 *     field" in the model header -- it is NOT shipped. Without it,
 *     editing a live subscription price WOULD affect every existing
 *     subscriber on their next renewal. For credit packs this is
 *     harmless (one-time purchases), but for subscriptions it is a
 *     trust violation and probably a legal exposure.
 *
 *   REASON -- THE PATTERN MATCHES EVERY MATURE BILLING SYSTEM:
 *
 *     Stripe: you cannot edit a live Price. You archive it and
 *     create a new one. Subscriptions remain pinned to the archived
 *     Price.
 *
 *     Shopify: you cannot edit a live Market's pricing rules. You
 *     deactivate and recreate.
 *
 *     The reason is universal: a live price is an AGREEMENT with
 *     every customer who has already accepted it. Editing it in
 *     place retroactively rewrites that agreement.
 *
 *   WHAT THE ADMIN DOES TODAY:
 *
 *     1. `POST /admin/pricing/:countryId/deactivate` -- flip the
 *        live catalog to a draft. Existing subscribers keep their
 *        current plan; new purchases are blocked until reactivation.
 *
 *     2. `PATCH /admin/pricing/:countryId` -- edit the draft.
 *
 *     3. `POST /admin/pricing/:countryId/activate` -- publish.
 *        Bumps `version` from N to N+1. New purchases see the new
 *        prices.
 *
 *   WHEN ORDER SNAPSHOTS SHIP:
 *
 *     Once `Order.pricingCatalogVersion` lands and the webhook
 *     fulfillment reads from snapshots, this restriction can be
 *     relaxed -- editing a live catalog would be safe because
 *     existing orders would still bill against their original
 *     version. That is a follow-up slice, not this one.
 *
 * ---------------------------------------------------------------------
 * WHY THE RESPONSE CARRIES countryCode AND countryName
 * ---------------------------------------------------------------------
 *
 *   Neither field is stored on the PricingCatalog document. Both
 *   come from a join against the parent Country during the read.
 *
 *   They are on the wire because:
 *
 *     1. The admin detail page header reads "Pricing for Nepal
 *        (NP)" without needing a second fetch for the country.
 *
 *     2. The list page's rows show the country name next to the
 *        pricing state badge -- again, one fetch instead of two.
 *
 *   This is the same denormalize-for-display pattern the admin
 *   provider and user views use (`AdminProviderSummary.cityName`,
 *   `AdminUserView.email`). Reads happen at the read layer, not at
 *   write time.
 *
 * ---------------------------------------------------------------------
 * WHY UPDATE INPUT IS PARTIAL (PER-FIELD, WITH WHOLE-ARRAY REPLACEMENT)
 * ---------------------------------------------------------------------
 *
 *   Every field on `UpdatePricingCatalogInput` is optional. Omitted
 *   fields are not touched.
 *
 *   The two arrays (`creditPacks`, `subscriptions`) follow whole-
 *   array replacement semantics: sending the array REPLACES the
 *   entire current array, sending nothing leaves it alone. This is
 *   the standard REST PATCH shape and matches the codebase's other
 *   admin PATCH endpoints.
 *
 *   CONSEQUENCE: to remove ONE credit pack, the admin sends the full
 *   array WITHOUT that pack. The form builds the full array from its
 *   current state on every save. There is no `removePack: { size }`
 *   command and there should not be -- array mutations modeled as
 *   commands explode the endpoint surface for zero gain.
 *
 *   The alternative -- PUT semantics where every field is required
 *   -- forces the client to send the full catalog on every save,
 *   including fields it did not touch. That is a silent
 *   overwrite-the-unknown risk: a client running an older version
 *   of the admin UI would clobber newer fields it does not know
 *   about. Partial PATCH is safer by construction.
 *
 * ---------------------------------------------------------------------
 * WHY tax IS A SEPARATE PATCHABLE OBJECT
 * ---------------------------------------------------------------------
 *
 *   Tax configuration lives in three fields (`mode`,
 *   `rateBasisPoints`, `label`) that are meaningful together. A
 *   partial PATCH that changed `rateBasisPoints` without updating
 *   `label` would leave the catalog in an incoherent state (a 13%
 *   rate with the label "VAT" is fine for Nepal; the same rate with
 *   the label "Sales tax" is not).
 *
 *   So `tax` is a NESTED OBJECT on the update input, and the whole
 *   object is replaced when present. Sending `tax: { mode: '...',
 *   rateBasisPoints: N, label: '...' }` sets all three fields; the
 *   admin form always sends the complete tax object. Sending nothing
 *   leaves it alone.
 *
 *   Same pattern as the model's embedded sub-schema -- value objects
 *   move as a unit.
 */

import type { CurrencyCode } from './currency';
import type {
  CreditPackOption,
  SubscriptionTierPricing,
  TaxConfiguration,
} from './pricing';

// -----------------------------------------------------------------------
// Pricing state -- the three-way enum for the list view
// -----------------------------------------------------------------------

/**
 * The three states a country can be in from the admin pricing
 * console's perspective. See the file header "THE THREE PRICING
 * STATES" for the workflow.
 *
 * Declared as a string-literal union (not an enum) per codebase
 * convention.
 */
export type AdminPricingState = 'not_enabled' | 'draft' | 'active';

// -----------------------------------------------------------------------
// Read views
// -----------------------------------------------------------------------

/**
 * One row on the `/admin/pricing` list page. Summarizes a country's
 * pricing state at a glance, without loading the full catalog.
 *
 * Populated for EVERY country in the platform, including countries
 * with no PricingCatalog (state 'not_enabled'). This is the key
 * design choice: the list is COUNTRY-driven, not CATALOG-driven.
 * Every country the platform operates in gets a row, and its pricing
 * state is displayed as a column.
 *
 * WHY COUNTRY-DRIVEN: the operator's workflow is "which markets have
 * pricing enabled, and which are still free?". A catalog-driven list
 * would silently omit countries with no catalog, forcing the
 * operator to cross-reference two screens.
 *
 * `currency` is the parent Country's currency, not the catalog's.
 * The catalog denormalizes it for consistency, but the list view's
 * job is to show the country's economic context -- and every country
 * has a currency even before it has a catalog.
 */
export interface AdminPricingCountrySummary {
  /** Mongo ObjectId of the parent Country, as a string. */
  readonly countryId: string;

  /** ISO 3166-1 alpha-2 code ('NP', 'AE', 'US'). */
  readonly countryCode: string;

  /** Display name ('Nepal', 'United Arab Emirates'). */
  readonly countryName: string;

  /**
   * ISO 4217 currency code from the parent Country. Present for
   * every country regardless of pricing state.
   */
  readonly currency: CurrencyCode;

  /**
   * Whether the parent Country is currently active (visible to end
   * users). Independent of pricing state -- a country can be
   * active with pricing off, or (rarely) inactive with pricing on
   * if the country was deactivated after monetization.
   *
   * Surfaced here so the list can render a warning chip on rows
   * where pricing is enabled but the country itself is retired --
   * the operator should not be able to sell in a market nobody can
   * reach.
   */
  readonly countryIsActive: boolean;

  /** The three-way pricing state. See `AdminPricingState`. */
  readonly pricingState: AdminPricingState;

  /**
   * Whether credit purchases are enabled in the catalog.
   * `false` when `pricingState === 'not_enabled'` (no catalog to
   * read the flag from).
   */
  readonly creditPurchaseEnabled: boolean;

  /**
   * Whether subscriptions are enabled in the catalog.
   * `false` when `pricingState === 'not_enabled'`.
   */
  readonly subscriptionEnabled: boolean;

  /**
   * The catalog's current version. `null` when `pricingState ===
   * 'not_enabled'`.
   */
  readonly version: number | null;

  /**
   * ISO 8601. When the current version went live. `null` when the
   * catalog is in draft OR when no catalog exists.
   */
  readonly activatedAt: string | null;

  /**
   * ISO 8601. When the catalog was last modified. `null` when no
   * catalog exists. Useful for the list to show "Updated 3d ago".
   */
  readonly updatedAt: string | null;
}

/**
 * The full catalog for one country, as rendered on the detail /
 * edit page.
 *
 * Unlike `PricingCatalogResponse` (the public response), every field
 * here is non-null by construction: the read either resolves a
 * catalog document (and everything is populated) or 404s.
 *
 * `countryId`, `countryCode`, and `countryName` come from the parent
 * Country join. The remaining fields come from the catalog document
 * itself.
 */
export interface AdminPricingCatalogView {
  /** Mongo ObjectId of the catalog document, as a string. */
  readonly id: string;

  /** Mongo ObjectId of the parent Country, as a string. */
  readonly countryId: string;

  /** ISO 3166-1 alpha-2 code ('NP', 'AE', 'US'). */
  readonly countryCode: string;

  /** Display name ('Nepal', 'United Arab Emirates'). */
  readonly countryName: string;

  /**
   * The currency this catalog prices in. Denormalized from the
   * parent Country at catalog creation time; sourced from the
   * catalog document on read.
   */
  readonly currency: CurrencyCode;

  /**
   * Whether credit-pack purchases are enabled. When `false`, the
   * provider credits page shows "coming soon" for this country.
   */
  readonly creditPurchaseEnabled: boolean;

  /**
   * Whether subscriptions are enabled. Independent of
   * `creditPurchaseEnabled`.
   */
  readonly subscriptionEnabled: boolean;

  /**
   * The credit packs available in this country, in display order.
   * Empty when `creditPurchaseEnabled` is false.
   */
  readonly creditPacks: readonly CreditPackOption[];

  /**
   * The subscription tiers available in this country, in display
   * order. Empty when `subscriptionEnabled` is false; otherwise
   * contains BOTH 'limited' and 'full'.
   */
  readonly subscriptions: readonly SubscriptionTierPricing[];

  /** The country's tax configuration. */
  readonly tax: TaxConfiguration;

  /**
   * Whether this catalog is LIVE. `false` = draft state, editable
   * via PATCH. `true` = active, must be deactivated before edits
   * (see the file header "WHY PATCH IS DRAFT-ONLY").
   */
  readonly isActive: boolean;

  /**
   * Monotonically increasing version. Starts at 1 for the initial
   * activation; bumped on every activate call. Orders snapshot this
   * value at checkout time (once `Order.pricingCatalogVersion`
   * ships) so a mid-cycle price change never rewrites an existing
   * agreement.
   */
  readonly version: number;

  /**
   * ISO 8601. When the current version went live. `null` while the
   * catalog is in draft.
   */
  readonly activatedAt: string | null;

  /**
   * Mongo ObjectId string of the admin User who last edited the
   * catalog, or `null` if the catalog was created by a seed script.
   * Audit-only -- the frontend renders this as "Last edited by
   * {name}" when it can resolve the id, or omits the line.
   */
  readonly updatedBy: string | null;

  /** ISO 8601. When the catalog was created. */
  readonly createdAt: string;

  /** ISO 8601. When the catalog was last modified. */
  readonly updatedAt: string;
}

// -----------------------------------------------------------------------
// Mutation inputs
// -----------------------------------------------------------------------

/**
 * Body for `PATCH /admin/pricing/:countryId`.
 *
 * Every field is optional. Omitted fields are unchanged.
 *
 * RESTRICTION: this endpoint ONLY accepts PATCH requests on DRAFT
 * catalogs (`isActive: false`). A PATCH against a live catalog
 * returns `PRICING_CATALOG_NOT_DRAFT` (400). See the file header
 * "WHY PATCH IS DRAFT-ONLY" for the reasoning.
 *
 * ARRAY SEMANTICS: `creditPacks` and `subscriptions` follow
 * whole-array replacement. Sending the array replaces the entire
 * current array; sending nothing leaves it unchanged. To remove one
 * pack, send the full array without that pack.
 *
 * TAX SEMANTICS: `tax` is a nested object. When present, all three
 * sub-fields (`mode`, `rateBasisPoints`, `label`) are written
 * together. Partial tax updates are not supported -- the three
 * fields are meaningful as a unit.
 *
 * CROSS-FIELD VALIDATION (enforced by the service layer, not by
 * this wire shape):
 *
 *   - `creditPurchaseEnabled: true` requires `creditPacks.length > 0`
 *     AFTER the update is applied.
 *   - `subscriptionEnabled: true` requires `subscriptions` to
 *     contain BOTH 'limited' and 'full' AFTER the update is applied.
 *   - `subscriptions` entries must have distinct `tier` values.
 *   - `creditPacks` entries must have distinct `size` values.
 *
 * These are cross-field business rules that a per-field Zod schema
 * cannot express. The controller's Zod schema validates shape and
 * range; the service validates the combinations. A violation returns
 * `PRICING_VALIDATION_ERROR` (400) with a specific message naming
 * the offending field.
 */
export interface UpdatePricingCatalogInput {
  /**
   * Whether to enable credit purchases for this country.
   *
   * Setting `true` requires the resulting catalog to have at least
   * one credit pack -- either already present or included in this
   * same PATCH. Setting `false` leaves the packs array untouched
   * (they are preserved for a future re-enable).
   */
  readonly creditPurchaseEnabled?: boolean;

  /**
   * Whether to enable subscriptions.
   *
   * Setting `true` requires the resulting catalog to contain both
   * 'limited' and 'full' tiers -- either already present or
   * included in this same PATCH.
   */
  readonly subscriptionEnabled?: boolean;

  /**
   * The credit packs, in display order. Whole-array replacement.
   *
   * Must contain at least one entry when the resulting catalog has
   * `creditPurchaseEnabled: true`. May be empty when the flag is
   * false (the packs are preserved for a future re-enable).
   */
  readonly creditPacks?: readonly CreditPackOption[];

  /**
   * The subscription tiers, in display order. Whole-array
   * replacement.
   *
   * Must contain both 'limited' and 'full' when the resulting
   * catalog has `subscriptionEnabled: true`. May be empty when
   * the flag is false.
   */
  readonly subscriptions?: readonly SubscriptionTierPricing[];

  /**
   * The tax configuration. Whole-object replacement (all three
   * sub-fields written together).
   */
  readonly tax?: TaxConfiguration;
}