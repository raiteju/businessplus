/**
 * @businessplus/api -- admin-pricing.service
 *
 * Business logic for the /admin/pricing slice. Sits between the
 * controller (HTTP parsing) and the repository (data access). Owns
 * the state machine (not-enabled → draft → active → draft), the
 * cross-field validation rules, and the wire-shape mappers.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHAT LIVES HERE
 * ─────────────────────────────────────────────────────────────────
 *
 *   Read functions:
 *
 *     listCountriesWithPricingState()
 *       -- the list page. Every country, joined with its catalog.
 *
 *     getCatalogByCountryId(countryId)
 *       -- the detail/edit page. Full catalog or throws 404.
 *
 *   Write functions:
 *
 *     enablePricingForCountry(countryId, actorUserId)
 *       -- the "Enable pricing" action. Creates a DRAFT.
 *
 *     updateDraftCatalog(countryId, input, actorUserId)
 *       -- the draft-edit PATCH. Rejects live catalogs.
 *
 *     activateCatalog(countryId, actorUserId)
 *       -- draft → active. Bumps version, pushes a history snapshot.
 *
 *     deactivateCatalog(countryId, actorUserId)
 *       -- active → draft. Preserves version, does NOT touch history.
 *
 *   NO DELETE. Catalogs are NEVER deleted. See "WHAT THIS FILE
 *   DOES NOT DO" below.
 *
 * ─────────────────────────────────────────────────────────────────
 * THE STATE MACHINE (three states, four transitions)
 * ─────────────────────────────────────────────────────────────────
 *
 *        [not_enabled]
 *              │
 *              │ enablePricingForCountry()
 *              ▼
 *           [draft] ──────────────┐
 *              │                  │
 *              │ activateCatalog()│ updateDraftCatalog()
 *              │ (validate +      │ (edit content)
 *              │  bump version +  │
 *              │  push snapshot)  │
 *              ▼                  │
 *           [active] ─────────────┘
 *              │
 *              │ deactivateCatalog()
 *              │ (keep version)
 *              ▼
 *           [draft]
 *
 *   Every transition is guarded:
 *
 *     enablePricingForCountry:
 *       - country must exist           → PRICING_COUNTRY_NOT_FOUND
 *       - no catalog may exist         → PRICING_CATALOG_ALREADY_EXISTS
 *
 *     updateDraftCatalog:
 *       - catalog must exist           → PRICING_CATALOG_NOT_FOUND
 *       - catalog must be draft        → PRICING_CATALOG_NOT_DRAFT
 *       - resulting state must be      → PRICING_VALIDATION_ERROR
 *         shape-coherent (see below)
 *
 *     activateCatalog:
 *       - catalog must exist           → PRICING_CATALOG_NOT_FOUND
 *       - catalog must be draft        → PRICING_CATALOG_ALREADY_ACTIVE
 *       - resulting state must be      → PRICING_VALIDATION_ERROR
 *         PUBLISHABLE (stricter --
 *         see "WHY PATCH AND ACTIVATE
 *         VALIDATE DIFFERENTLY")
 *
 *     deactivateCatalog:
 *       - catalog must exist           → PRICING_CATALOG_NOT_FOUND
 *       - catalog must be active       → PRICING_CATALOG_NOT_ACTIVE
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY PATCH IS DRAFT-ONLY (the load-bearing policy)
 * ─────────────────────────────────────────────────────────────────
 *
 *   `updateDraftCatalog` refuses to write to a LIVE catalog. The
 *   admin must deactivate first, edit the resulting draft, and
 *   reactivate. The version bumps on reactivation.
 *
 *   WHY -- VERSION DISCIPLINE:
 *
 *     `Order.pricingCatalogVersion` records the catalog version that
 *     priced each order (see `payment.service.ts` "PRICING CATALOG
 *     VERSION" and `Order.model.ts` "PRICING SNAPSHOT"). For that
 *     reference to be meaningful, every ACTIVATION must produce
 *     exactly ONE new price book, and every live catalog must be
 *     immutable for the duration of its active period.
 *
 *     If live PATCH were allowed without a version bump, two Orders
 *     could carry the same `pricingCatalogVersion` while having
 *     different `items[].unitPrice` values. The version number would
 *     become a lie -- it claims to identify "the price book", but no
 *     single price book produces both orders. Support would lose the
 *     ability to say "this customer bought at v5" and have that mean
 *     anything.
 *
 *     If live PATCH were allowed WITH an auto-bump on every write,
 *     every typo fix and label tweak would consume a version number.
 *     The history would fill with noise, and "which version was this
 *     order priced at?" would stop being a useful signal.
 *
 *     Draft-edit-reactivate forces every price change to be a
 *     deliberate, versioned release. That is the intended shape.
 *
 *   WHY -- THE INDUSTRY PATTERN:
 *
 *     Stripe: you cannot edit a live Price. You archive it and
 *     create a new one.
 *
 *     Shopify Markets: you cannot edit a live Market's pricing
 *     rules. You deactivate and recreate.
 *
 *     The reason is universal: a live price is an AGREEMENT with
 *     every customer who has already accepted it. Editing it in
 *     place retroactively rewrites that agreement.
 *
 *   WHEN (IF EVER) TO RELAX:
 *
 *     A future slice could allow live PATCH on catalogs whose
 *     country has zero live subscriptions and zero unsettled credit
 *     orders. That would be a policy change, not a technical one --
 *     `versions[]` now makes the technical side safe, but the
 *     discipline is still preferable. Default: keep the restriction
 *     until a real workflow demands otherwise.
 *
 * ─────────────────────────────────────────────────────────────────
 * VERSION HISTORY -- WHAT ACTIVATE WRITES
 * ─────────────────────────────────────────────────────────────────
 *
 *   `PricingCatalog.versions[]` is an append-only log with one entry
 *   per version that has ever been LIVE. See
 *   `PricingCatalog.model.ts` "WHY VERSION HISTORY LIVES EMBEDDED"
 *   for the schema-side rationale.
 *
 *   WHO WRITES:
 *
 *     Only `activateCatalog` appends to it. It builds the snapshot
 *     from the freshly-validated draft state, TAGS it with the NEW
 *     version number (not the current one), and passes it through
 *     `setActiveState` as `versionSnapshot`. The repository performs
 *     the append in the same atomic document update that flips
 *     `isActive` -- so there is no window where the catalog is live
 *     but its current version is absent from the history.
 *
 *     `deactivateCatalog` does NOT write. Deactivation preserves the
 *     version; producing a new history entry would be a lie (nothing
 *     new went live).
 *
 *     `enablePricingForCountry` and `updateDraftCatalog` do NOT
 *     write. A draft is an uncommitted proposal; the history reflects
 *     only states that were actually LIVE.
 *
 *   WHO READS:
 *
 *     The repository's `findCatalogByCountryId` includes `versions[]`
 *     on the read row. Nothing in this file consumes it after the
 *     write -- the wire view (`AdminPricingCatalogView`) does not
 *     expose history yet. See "TRACKED FOLLOW-UPS".
 *
 *   THE ORDER-OFF-BY-ONE HAZARD:
 *
 *     The pushed snapshot MUST carry the version it is BECOMING, not
 *     the version it currently IS. A catalog at `version: 2` that we
 *     are about to promote to `v3` pushes a snapshot labeled `v3`.
 *     Getting this backwards would make every historical lookup off
 *     by one -- an Order at v3 would resolve to the v2 price book.
 *     `setActiveState` carries a matching integrity guard that
 *     throws when `versionSnapshot.version !== state.version`.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY ENABLE CREATES A DRAFT (not a live catalog)
 * ─────────────────────────────────────────────────────────────────
 *
 *   `enablePricingForCountry` creates a `PricingCatalog` document
 *   with `isActive: false`. It does NOT create a live catalog.
 *
 *   Reason: the admin's "enable" click is a SETUP action, not a
 *   PUBLISH action. After the click, the admin still has to:
 *
 *     1. Set the tax configuration.
 *     2. Add credit packs (sizes + prices).
 *     3. Optionally add subscription tiers.
 *     4. Review.
 *     5. Activate.
 *
 *   Creating the draft immediately gives the admin a place to
 *   START. The state machine's `draft` state is exactly what they
 *   need.
 *
 *   The alternative -- creating a live catalog with empty prices
 *   -- would briefly expose a broken purchase page to every
 *   provider in that country between the enable click and the
 *   first save. Providers would see "0 packs available" for a
 *   live country. Unacceptable.
 *
 * ─────────────────────────────────────────────────────────────────
 * THE DEFAULT TAX PLACEHOLDER
 * ─────────────────────────────────────────────────────────────────
 *
 *   The initial draft ships with a placeholder tax configuration:
 *
 *     { mode: 'inclusive', rateBasisPoints: 0, label: 'Tax' }
 *
 *   WHY A PLACEHOLDER AT ALL (vs requiring tax in the enable body):
 *
 *     The enable click is a single button with no form. Requiring
 *     the admin to fill in tax config BEFORE they can see the edit
 *     page is worse UX than letting them see the page and set it
 *     there. Same flow as Stripe: you create a Product first, set
 *     its Price later.
 *
 *   WHY 'inclusive' MODE:
 *
 *     Consumer-facing products default to tax-inclusive pricing
 *     per the wire contract (`shared-types/src/pricing.ts`). The
 *     placeholder matches that convention so a Nepal setup (13%
 *     inclusive VAT) starts one field away from correct.
 *
 *   WHY 0% AND "Tax":
 *
 *     Zero is a legitimate rate (Delaware, Oregon on digital
 *     goods), so the placeholder is not inherently wrong -- it is
 *     merely incomplete. The admin's first edit corrects it.
 *     Activating with 0% "Tax" is a data-quality problem, not a
 *     system-integrity problem; the frontend's activation
 *     confirmation surfaces this in the UI.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY PATCH AND ACTIVATE VALIDATE DIFFERENTLY
 * ─────────────────────────────────────────────────────────────────
 *
 *   The validation rules are the same function, called with a mode
 *   flag:
 *
 *     updateDraftCatalog:  validate(..., mode='draft')
 *     activateCatalog:     validate(..., mode='activate')
 *
 *   DRAFT MODE checks shape coherence of the submitted state:
 *
 *     - If credits are enabled, packs must be non-empty.
 *     - If subs are enabled, both tiers must be present.
 *     - Pack sizes must be distinct.
 *     - Subscription tiers must be distinct.
 *     - At most one pack may be marked 'popular'.
 *
 *   ACTIVATE MODE adds ONE rule on top:
 *
 *     - At least one feature (credits or subscriptions) must be
 *       enabled.
 *
 *   WHY THE EXTRA RULE ONLY ON ACTIVATE:
 *
 *     A draft with both features disabled is a legitimate
 *     WORK-IN-PROGRESS state -- the admin has created the catalog
 *     but is still deciding whether to enable credits, subs, or
 *     both. Rejecting that state on save would force them to flip a
 *     feature on before they have any prices, producing a broken
 *     intermediate state.
 *
 *     But PUBLISHING a catalog with both features off would expose
 *     a "coming soon" on both purchase surfaces of a country whose
 *     pricing state is 'active'. That combination is meaningless --
 *     the country shows "pricing enabled" in the admin but no
 *     purchasable feature to any provider. So it is rejected at
 *     activation time.
 *
 *   This is the same draft-loose / publish-strict posture the CMS
 *   `Page` model uses (draft can be empty, publish requires body).
 *
 * ─────────────────────────────────────────────────────────────────
 * VERSION SEMANTICS -- ACTIVATION BUMPS BY 1
 * ─────────────────────────────────────────────────────────────────
 *
 *   Every `activateCatalog` call writes `version = current + 1` AND
 *   appends a snapshot of the state being promoted into
 *   `versions[]` -- both in the same atomic write.
 *
 *   This produces the invariant: any two LIVE catalogs for the same
 *   country, at different points in time, have different version
 *   numbers, and each version number resolves to exactly one
 *   snapshot in the history.
 *
 *   CONSEQUENCE -- the first activation of a console-created draft
 *   lands at v2, not v1. The v1 slot is reserved for seed-created
 *   catalogs (see `seed-pricing.ts`, which inserts at v1 directly).
 *   The console uses v2+ for every activation it performs. This is
 *   an acceptable asymmetry -- the version's PURPOSE is
 *   distinguishing snapshots, not producing a specific number.
 *
 *   DEACTIVATION DOES NOT BUMP AND DOES NOT SNAPSHOT. The version
 *   reflects "the last published price book". A deactivated draft
 *   at v2 re-activates to v3 (with the new content the admin edited
 *   while it was a draft), and the v3 snapshot captures that new
 *   content.
 *
 *   See `PricingCatalog.model.ts` "WHY `version` IS A MONOTONIC
 *   INTEGER, AND WHY HISTORY IS EMBEDDED" for the storage-side
 *   rationale.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY THE UPDATE PATH USES upsertCatalog, NOT applyCatalogPatch
 * ─────────────────────────────────────────────────────────────────
 *
 *   The repository exposes two write primitives:
 *
 *     applyCatalogPatch(countryId, patch)  -- partial field update
 *     upsertCatalog(input)                 -- full replace
 *
 *   `updateDraftCatalog` uses `upsertCatalog` because it needs to
 *   write the `updatedBy` field, and `applyCatalogPatch` does not
 *   take an actor id.
 *
 *   This is a small design gap in the repository that a follow-up
 *   slice can close by adding an `actorUserId` parameter to
 *   `applyCatalogPatch`. See "TRACKED FOLLOW-UPS" below. In the
 *   meantime, the full-replace write is correct (the service has
 *   the complete after-state in hand -- it computed it to run the
 *   validation), just slightly wider than necessary.
 *
 * ─────────────────────────────────────────────────────────────────
 * THE ERROR CLASS
 * ─────────────────────────────────────────────────────────────────
 *
 *   `AdminPricingError extends Error` carrying a machine-readable
 *   `code` union. The controller inspects `code` (not the message)
 *   to choose the HTTP status. Mirrors `AdminCityError` and
 *   `AdminCountryError` exactly.
 *
 *   Codes this slice introduces and their intended HTTP mapping:
 *
 *     PRICING_COUNTRY_NOT_FOUND       → 404
 *     PRICING_CATALOG_NOT_FOUND       → 404
 *     PRICING_CATALOG_ALREADY_EXISTS  → 409
 *     PRICING_CATALOG_NOT_DRAFT       → 400
 *     PRICING_CATALOG_ALREADY_ACTIVE  → 400
 *     PRICING_CATALOG_NOT_ACTIVE      → 400
 *     PRICING_VALIDATION_ERROR        → 400
 *
 *   NOTE: `PRICING_COUNTRY_NOT_ACTIVE` is deliberately NOT a code.
 *   An admin may prepare a draft for an inactive country (a
 *   market they will launch later). The country's active state is
 *   orthogonal to whether a catalog exists.
 *
 * ─────────────────────────────────────────────────────────────────
 * WIRE SHAPE MAPPING
 * ─────────────────────────────────────────────────────────────────
 *
 *   The list view composes `AdminPricingCountrySummary` from a
 *   `AdminPricingCountryRow` (which carries catalog fields as
 *   nullable, since a country may have no catalog). The three-way
 *   `AdminPricingState` union is DERIVED here from the raw
 *   `catalogId` and `catalogIsActive` fields -- the repository
 *   reports facts, the service applies meaning.
 *
 *   The detail view composes `AdminPricingCatalogView` from a
 *   `AdminPricingCatalogRow` (which carries non-nullable catalog
 *   fields plus nullable joined `countryCode` / `countryName` for
 *   the deleted-parent edge case). The mappers convert ObjectIds to
 *   strings and Dates to ISO strings. This is the same boundary the
 *   sibling admin services own.
 *
 *   `versions[]` is deliberately NOT part of the wire view today.
 *   The admin reads history through the model, not through the API.
 *   See "TRACKED FOLLOW-UPS".
 *
 * ─────────────────────────────────────────────────────────────────
 * TRACKED FOLLOW-UPS
 * ─────────────────────────────────────────────────────────────────
 *
 *   1. `admin-pricing.repository.ts`'s `applyCatalogPatch` should
 *      take an `actorUserId` parameter and write `updatedBy`, so
 *      the update path can use it directly instead of the
 *      full-replace `upsertCatalog`. Mechanical.
 *
 *   2. The frontend has no view of `versions[]` yet. Once a
 *      support workflow needs "show me what vN priced", expose a
 *      read on `AdminPricingCatalogView` and render it on the
 *      detail page. Not urgent -- the history is stored and
 *      queryable today.
 *
 *   3. Run `backfill-pricing-catalog-versions.ts` once, after this
 *      slice ships, BEFORE the admin console is used to edit any
 *      pre-existing catalog. The script seeds each catalog's
 *      current state as a single entry at its current version.
 *      Until it runs, an activate of an un-backfilled catalog
 *      would push a snapshot but the catalog's PRIOR version
 *      would remain absent from history. The script is the bridge
 *      from "history starts today" to "history goes back to the
 *      last activation".
 *
 * ─────────────────────────────────────────────────────────────────
 * WHAT THIS FILE DOES NOT DO
 * ─────────────────────────────────────────────────────────────────
 *
 *   - NO DELETE. Catalogs are never deleted. Deleting would orphan
 *     every historical order that snapshotted a version. There is
 *     no delete path in this file, in the repository, or in the
 *     controller. Deactivation is the terminal operation.
 *
 *   - NO cross-country operations. Every function operates on ONE
 *     country. Bulk-activating all countries is not a workflow the
 *     admin console offers.
 *
 *   - NO PayPal plan provisioning. Subscription plans must be
 *     created in PayPal BEFORE an admin flips subscriptionEnabled
 *     for a country whose currency has no plans. The public read
 *     path (`payment/pricing.service.ts`) gates on
 *     `SUBSCRIPTION_SUPPORTED_CURRENCIES` -- if the admin enables
 *     subs for a currency not on that list, providers see the
 *     "finalizing" message. The two are independent gates.
 *
 *   - NO notification to providers. Flipping pricing on for a
 *     country is a visible change (new purchase buttons appear) but
 *     not announced. A future slice can add a "Premium is here"
 *     notification job; not this one.
 *
 *   - NO history read API. `versions[]` is written by this file and
 *     read by the backfill script and (future) admin history viewer,
 *     but is not surfaced on the wire today.
 */

import type {
  AdminPricingCatalogView,
  AdminPricingCountrySummary,
  AdminPricingState,
  CreditPackOption,
  SubscriptionTierPricing,
  UpdatePricingCatalogInput,
} from '@businessplus/shared-types';

import {
  findCatalogByCountryId,
  findCountryById,
  listCountryRows,
  setActiveState,
  upsertCatalog,
  type AdminPricingCatalogRow,
  type AdminPricingCountryRow,
} from './admin-pricing.repository';

import type {
  CreditPackSubdoc,
  PricingCatalogVersionSubdoc,
  SubscriptionTierSubdoc,
} from '../../shared/models/PricingCatalog.model';

// -----------------------------------------------------------------------
// Error class and codes
// -----------------------------------------------------------------------

/**
 * The complete set of error codes this service can emit. Mapped to
 * HTTP status codes by the controller's `errorHandler`. See "THE
 * ERROR CLASS" in the file header.
 */
export type AdminPricingErrorCode =
  | 'PRICING_COUNTRY_NOT_FOUND'
  | 'PRICING_CATALOG_NOT_FOUND'
  | 'PRICING_CATALOG_ALREADY_EXISTS'
  | 'PRICING_CATALOG_NOT_DRAFT'
  | 'PRICING_CATALOG_ALREADY_ACTIVE'
  | 'PRICING_CATALOG_NOT_ACTIVE'
  | 'PRICING_VALIDATION_ERROR';

/**
 * Service-layer error. Carries a machine-readable `code` alongside
 * a human-readable `message`. The controller inspects `code` (not
 * the message) to choose the HTTP status.
 */
export class AdminPricingError extends Error {
  public readonly code: AdminPricingErrorCode;

  constructor(code: AdminPricingErrorCode, message: string) {
    super(message);
    this.name = 'AdminPricingError';
    this.code = code;
  }
}

// -----------------------------------------------------------------------
// Defaults
// -----------------------------------------------------------------------

/**
 * The tax configuration a fresh draft ships with. See "THE DEFAULT
 * TAX PLACEHOLDER" in the file header for the reasoning.
 */
const DEFAULT_NEW_CATALOG_TAX = Object.freeze({
  mode: 'inclusive' as const,
  rateBasisPoints: 0,
  label: 'Tax',
});

/**
 * The version a fresh draft is created with. See "VERSION SEMANTICS
 * -- ACTIVATION BUMPS BY 1" in the file header for why drafts start
 * at 1 and why the first activation lands at 2.
 */
const INITIAL_DRAFT_VERSION = 1;

// -----------------------------------------------------------------------
// Wire-shape mappers
// -----------------------------------------------------------------------

/**
 * Map a repository country row to the `AdminPricingCountrySummary`
 * wire shape. Derives the three-way `AdminPricingState` from the
 * raw `catalogId` / `catalogIsActive` fields -- the repository
 * reports facts, this mapper applies meaning.
 *
 * Nullable catalog fields on the row collapse to their "no catalog"
 * defaults: `false` for the two feature flags, `null` for the
 * version / activatedAt / updatedAt triple. The wire type is
 * designed so this collapse is unambiguous.
 */
function toAdminPricingCountrySummary(
  row: AdminPricingCountryRow,
): AdminPricingCountrySummary {
  const pricingState: AdminPricingState =
    row.catalogId === null
      ? 'not_enabled'
      : row.catalogIsActive === true
        ? 'active'
        : 'draft';

  return {
    countryId: row._id.toString(),
    countryCode: row.code,
    countryName: row.name,
    currency: row.currency,
    countryIsActive: row.isActive,
    pricingState,
    creditPurchaseEnabled: row.catalogCreditPurchaseEnabled ?? false,
    subscriptionEnabled: row.catalogSubscriptionEnabled ?? false,
    version: row.catalogVersion,
    activatedAt: row.catalogActivatedAt?.toISOString() ?? null,
    updatedAt: row.catalogUpdatedAt?.toISOString() ?? null,
  };
}

/**
 * Map a repository catalog row to the `AdminPricingCatalogView`
 * wire shape.
 *
 * The `countryCode` / `countryName` fields on the row are nullable
 * to account for a deleted parent Country (which cannot happen
 * through the API, but the union exists so a corrupt row is
 * rendered with a visible marker rather than crashing). The
 * fallback here mirrors `admin-city.repository.ts`'s
 * `enrichWithCountry`: `''` for the code, `'(unknown)'` for the
 * name.
 *
 * Deliberately does NOT surface `versions[]` on the wire -- see
 * "TRACKED FOLLOW-UPS" in the file header. The row carries it
 * because the write paths need it in-hand after a mutation; the
 * wire view drops it.
 */
function toAdminPricingCatalogView(
  row: AdminPricingCatalogRow,
): AdminPricingCatalogView {
  return {
    id: row._id.toString(),
    countryId: row.countryId.toString(),
    countryCode: row.countryCode ?? '',
    countryName: row.countryName ?? '(unknown)',
    currency: row.currency,
    creditPurchaseEnabled: row.creditPurchaseEnabled,
    subscriptionEnabled: row.subscriptionEnabled,
    creditPacks: row.creditPacks.map(
      (p): CreditPackOption => ({
        size: p.size,
        amountMinor: p.amountMinor,
        popular: p.popular,
      }),
    ),
    subscriptions: row.subscriptions.map(
      (s): SubscriptionTierPricing => ({
        tier: s.tier,
        monthly: s.monthly,
        quarterly: s.quarterly,
        yearly: s.yearly,
      }),
    ),
    tax: {
      mode: row.tax.mode,
      rateBasisPoints: row.tax.rateBasisPoints,
      label: row.tax.label,
    },
    isActive: row.isActive,
    version: row.version,
    activatedAt: row.activatedAt?.toISOString() ?? null,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

// -----------------------------------------------------------------------
// Read operations
// -----------------------------------------------------------------------

/**
 * Return every country the platform knows about, each annotated with
 * its pricing state. Sorted alphabetically by country name.
 *
 * Drives the `/admin/pricing` list page. Includes countries with no
 * catalog (state: 'not_enabled') so the operator sees the full
 * landscape in one view. See `admin-pricing.repository.ts` "THE LIST
 * READ IS COUNTRY-DRIVEN" for the rationale.
 *
 * Unpaginated -- bounded by the number of countries in the platform
 * (six today, 249 max). See the same repository header.
 */
export async function listCountriesWithPricingState(): Promise<
  readonly AdminPricingCountrySummary[]
> {
  const rows = await listCountryRows();
  return rows.map(toAdminPricingCountrySummary);
}

/**
 * Load a country's catalog (any state -- draft or active), enriched
 * with the parent Country's display fields.
 *
 * Throws `PRICING_CATALOG_NOT_FOUND` when no catalog exists. The
 * controller maps this to a 404, which the Web app's `notFound()`
 * renders.
 *
 * @param countryId - the Country's Mongo ObjectId as a string.
 */
export async function getCatalogByCountryId(
  countryId: string,
): Promise<AdminPricingCatalogView> {
  const row = await findCatalogByCountryId(countryId);
  if (row === null) {
    throw new AdminPricingError(
      'PRICING_CATALOG_NOT_FOUND',
      `No pricing catalog found for country '${countryId}'.`,
    );
  }
  return toAdminPricingCatalogView(row);
}

// -----------------------------------------------------------------------
// Write operations
// -----------------------------------------------------------------------

/**
 * Enable pricing for a country by creating its initial DRAFT catalog.
 *
 * GUARDS:
 *   1. Country must exist          → PRICING_COUNTRY_NOT_FOUND
 *   2. No catalog may exist yet    → PRICING_CATALOG_ALREADY_EXISTS
 *
 * The created draft has:
 *   - currency:        from the parent Country
 *   - feature flags:   both false (admin enables them after adding prices)
 *   - arrays:          empty
 *   - tax:             DEFAULT_NEW_CATALOG_TAX (see file header)
 *   - isActive:        false
 *   - version:         INITIAL_DRAFT_VERSION (1)
 *   - versions:        [] (a draft has no history -- see "VERSION
 *                       HISTORY -- WHAT ACTIVATE WRITES")
 *   - activatedAt:     null
 *   - updatedBy:       the acting admin's User id
 *
 * See "WHY ENABLE CREATES A DRAFT" in the file header for the
 * reasoning.
 *
 * @param countryId    - the Country's Mongo ObjectId as a string.
 * @param actorUserId  - the acting admin User's _id as a string.
 */
export async function enablePricingForCountry(
  countryId: string,
  actorUserId: string,
): Promise<AdminPricingCatalogView> {
  // Guard 1: country exists.
  const country = await findCountryById(countryId);
  if (country === null) {
    throw new AdminPricingError(
      'PRICING_COUNTRY_NOT_FOUND',
      `No country found with id '${countryId}'.`,
    );
  }

  // Guard 2: no catalog exists yet.
  const existing = await findCatalogByCountryId(countryId);
  if (existing !== null) {
    throw new AdminPricingError(
      'PRICING_CATALOG_ALREADY_EXISTS',
      `A pricing catalog already exists for country '${country.code}' ` +
        `(${country.name}). Use the update endpoint to edit it, or ` +
        `activate/deactivate to change its state.`,
    );
  }

  const written = await upsertCatalog({
    countryId: country._id.toString(),
    currency: country.currency,
    creditPurchaseEnabled: false,
    subscriptionEnabled: false,
    creditPacks: [],
    subscriptions: [],
    tax: DEFAULT_NEW_CATALOG_TAX,
    isActive: false,
    version: INITIAL_DRAFT_VERSION,
    activatedAt: null,
    updatedBy: actorUserId,
  });

  // Compose the wire view directly from the written doc + the
  // Country we already have in hand. No second fetch needed.
  //
  // `versions` is supplied to satisfy the row type; the wire mapper
  // drops it (see the mapper JSDoc).
  return toAdminPricingCatalogView({
    _id: written._id,
    countryId: written.countryId,
    countryCode: country.code,
    countryName: country.name,
    currency: written.currency,
    creditPurchaseEnabled: written.creditPurchaseEnabled,
    subscriptionEnabled: written.subscriptionEnabled,
    creditPacks: written.creditPacks,
    subscriptions: written.subscriptions,
    tax: written.tax,
    isActive: written.isActive,
    version: written.version,
    versions: written.versions,
    activatedAt: written.activatedAt,
    updatedBy: written.updatedBy,
    createdAt: written.createdAt,
    updatedAt: written.updatedAt,
  });
}

/**
 * Apply a partial patch to a country's DRAFT catalog.
 *
 * GUARDS:
 *   1. Catalog must exist       → PRICING_CATALOG_NOT_FOUND
 *   2. Catalog must be a draft  → PRICING_CATALOG_NOT_DRAFT
 *   3. Resulting state must be
 *      shape-coherent           → PRICING_VALIDATION_ERROR
 *
 * Rejects LIVE catalogs. The admin must call `deactivateCatalog`
 * first. See "WHY PATCH IS DRAFT-ONLY" in the file header.
 *
 * Array semantics (creditPacks, subscriptions): WHOLE-ARRAY
 * REPLACEMENT. Sending an array replaces the entire current array;
 * sending nothing leaves it unchanged.
 *
 * Tax semantics: whole-object replacement. Sending `tax` writes all
 * three sub-fields together; sending nothing leaves it unchanged.
 *
 * Does NOT touch `versions[]` -- the repository's write paths are
 * blind to it by construction, and a draft edit is not a live
 * event. See "VERSION HISTORY -- WHAT ACTIVATE WRITES".
 *
 * @param countryId    - the Country's Mongo ObjectId as a string.
 * @param input        - the partial patch. Empty `{}` is a legal no-op.
 * @param actorUserId  - the acting admin User's _id as a string.
 */
export async function updateDraftCatalog(
  countryId: string,
  input: UpdatePricingCatalogInput,
  actorUserId: string,
): Promise<AdminPricingCatalogView> {
  // Guard 1: catalog exists.
  const existing = await findCatalogByCountryId(countryId);
  if (existing === null) {
    throw new AdminPricingError(
      'PRICING_CATALOG_NOT_FOUND',
      `No pricing catalog found for country '${countryId}'. ` +
        `Enable pricing first via the enable endpoint.`,
    );
  }

  // Guard 2: catalog is a draft.
  if (existing.isActive) {
    throw new AdminPricingError(
      'PRICING_CATALOG_NOT_DRAFT',
      `Pricing catalog for '${existing.countryName ?? countryId}' is ` +
        `currently ACTIVE. Deactivate it before editing -- live catalogs ` +
        `are protected so existing subscribers are not affected by a ` +
        `mid-cycle price change.`,
    );
  }

  // Compute the after-state. This is what the validation runs
  // against -- NOT the patch itself, because the validation rules
  // are cross-field and depend on what remains after the patch.
  const afterCreditPurchaseEnabled =
    input.creditPurchaseEnabled ?? existing.creditPurchaseEnabled;
  const afterSubscriptionEnabled =
    input.subscriptionEnabled ?? existing.subscriptionEnabled;
  const afterCreditPacks = input.creditPacks ?? existing.creditPacks;
  const afterSubscriptions = input.subscriptions ?? existing.subscriptions;

  // Guard 3: shape coherence of the resulting state.
  validateCatalogState(
    {
      creditPurchaseEnabled: afterCreditPurchaseEnabled,
      subscriptionEnabled: afterSubscriptionEnabled,
      creditPacks: afterCreditPacks,
      subscriptions: afterSubscriptions,
    },
    'draft',
  );

  // Write the full after-state. See "WHY THE UPDATE PATH USES
  // upsertCatalog" in the file header for why this is a full write
  // rather than a field-level patch.
  //
  // The empty-`{}` no-op case: if nothing changed AND the actor is
  // the same as the last writer, we still write -- updating
  // `updatedBy` to the current actor is correct because "the last
  // touch was by this admin" is the honest answer.
  //
  // `versions` is not part of the write input -- the repository's
  // `$set` clause ignores it, so any existing history survives
  // untouched.
  const written = await upsertCatalog({
    countryId: existing.countryId.toString(),
    currency: existing.currency,
    creditPurchaseEnabled: afterCreditPurchaseEnabled,
    subscriptionEnabled: afterSubscriptionEnabled,
    creditPacks: afterCreditPacks,
    subscriptions: afterSubscriptions,
    tax: input.tax ?? existing.tax,
    isActive: existing.isActive,       // unchanged -- draft
    version: existing.version,          // unchanged
    activatedAt: existing.activatedAt,  // unchanged -- null for a draft
    updatedBy: actorUserId,
  });

  return toAdminPricingCatalogView({
    _id: written._id,
    countryId: written.countryId,
    countryCode: existing.countryCode,
    countryName: existing.countryName,
    currency: written.currency,
    creditPurchaseEnabled: written.creditPurchaseEnabled,
    subscriptionEnabled: written.subscriptionEnabled,
    creditPacks: written.creditPacks,
    subscriptions: written.subscriptions,
    tax: written.tax,
    isActive: written.isActive,
    version: written.version,
    versions: written.versions,
    activatedAt: written.activatedAt,
    updatedBy: written.updatedBy,
    createdAt: written.createdAt,
    updatedAt: written.updatedAt,
  });
}

/**
 * Transition a DRAFT catalog to ACTIVE. Bumps the version, sets
 * `activatedAt` to now, and appends a snapshot of the promoted state
 * into `versions[]` -- all in a single atomic document write.
 *
 * GUARDS:
 *   1. Catalog must exist         → PRICING_CATALOG_NOT_FOUND
 *   2. Catalog must be a draft    → PRICING_CATALOG_ALREADY_ACTIVE
 *   3. Resulting state must be
 *      PUBLISHABLE                → PRICING_VALIDATION_ERROR
 *
 * "Publishable" is stricter than "shape-coherent" (the draft-edit
 * rule). In addition to every draft-mode rule, activation requires
 * that AT LEAST ONE feature (credits or subscriptions) be enabled.
 * See "WHY PATCH AND ACTIVATE VALIDATE DIFFERENTLY" in the file
 * header.
 *
 * SNAPSHOT ORDERING -- THE OFF-BY-ONE HAZARD:
 *
 *   The snapshot is tagged with the version it is BECOMING
 *   (`newVersion`), not the version the catalog currently holds.
 *   See "VERSION HISTORY -- WHAT ACTIVATE WRITES" in the file
 *   header for the full rationale. The repository carries a
 *   matching integrity guard that throws on mismatch.
 *
 * @param countryId    - the Country's Mongo ObjectId as a string.
 * @param actorUserId  - the acting admin User's _id as a string.
 */
export async function activateCatalog(
  countryId: string,
  actorUserId: string,
): Promise<AdminPricingCatalogView> {
  // Guard 1: catalog exists.
  const existing = await findCatalogByCountryId(countryId);
  if (existing === null) {
    throw new AdminPricingError(
      'PRICING_CATALOG_NOT_FOUND',
      `No pricing catalog found for country '${countryId}'.`,
    );
  }

  // Guard 2: catalog is a draft.
  if (existing.isActive) {
    throw new AdminPricingError(
      'PRICING_CATALOG_ALREADY_ACTIVE',
      `Pricing catalog for '${existing.countryName ?? countryId}' is ` +
        `already active.`,
    );
  }

  // Guard 3: publishability.
  validateCatalogState(
    {
      creditPurchaseEnabled: existing.creditPurchaseEnabled,
      subscriptionEnabled: existing.subscriptionEnabled,
      creditPacks: existing.creditPacks,
      subscriptions: existing.subscriptions,
    },
    'activate',
  );

  // Bump version. See "VERSION SEMANTICS" in the file header.
  const newVersion = existing.version + 1;
  const now = new Date();

  // Build the snapshot of the state being promoted to live.
  //
  // Ordering note: the snapshot is tagged with `newVersion`, not
  // `existing.version`. See the file header's "VERSION HISTORY --
  // WHAT ACTIVATE WRITES" section for the off-by-one hazard.
  //
  // The spread operators on `creditPacks` and `subscriptions` are
  // required, not cosmetic: the row type carries them as `readonly
  // T[]` (see Lesson 420) and the subdoc type requires `T[]`. A
  // shallow copy also decouples the snapshot from any future
  // mutation of the array reference -- we are not mutating them, but
  // the pattern is defensive.
  const snapshot: PricingCatalogVersionSubdoc = {
    version: newVersion,
    activatedAt: now,
    creditPurchaseEnabled: existing.creditPurchaseEnabled,
    subscriptionEnabled: existing.subscriptionEnabled,
    creditPacks: [...existing.creditPacks],
    subscriptions: [...existing.subscriptions],
    tax: existing.tax,
  };

  const written = await setActiveState(countryId, {
    isActive: true,
    activatedAt: now,
    version: newVersion,
    updatedBy: actorUserId,
    versionSnapshot: snapshot,
  });

  if (written === null) {
    // Unreachable: we just read the doc above; the update targets
    // the same countryId; nothing between the two calls can delete
    // a catalog (there is no delete path). Kept as an explicit
    // throw so a future refactor that introduces a race surfaces
    // loudly.
    throw new AdminPricingError(
      'PRICING_CATALOG_NOT_FOUND',
      `Catalog for country '${countryId}' disappeared between read and activate.`,
    );
  }

  return toAdminPricingCatalogView({
    _id: written._id,
    countryId: written.countryId,
    countryCode: existing.countryCode,
    countryName: existing.countryName,
    currency: written.currency,
    creditPurchaseEnabled: written.creditPurchaseEnabled,
    subscriptionEnabled: written.subscriptionEnabled,
    creditPacks: written.creditPacks,
    subscriptions: written.subscriptions,
    tax: written.tax,
    isActive: written.isActive,
    version: written.version,
    versions: written.versions,
    activatedAt: written.activatedAt,
    updatedBy: written.updatedBy,
    createdAt: written.createdAt,
    updatedAt: written.updatedAt,
  });
}

/**
 * Transition an ACTIVE catalog back to DRAFT. Preserves the version.
 * Clears `activatedAt`. Does NOT append to `versions[]`.
 *
 * GUARDS:
 *   1. Catalog must exist        → PRICING_CATALOG_NOT_FOUND
 *   2. Catalog must be active    → PRICING_CATALOG_NOT_ACTIVE
 *
 * Deactivation is the "I need to change these prices" first step.
 * The admin follows with edits and a reactivation, which bumps the
 * version AND snapshots the new content.
 *
 * The version is PRESERVED (not reset, not bumped) and the history
 * is UNTOUCHED -- nothing new went live. See "VERSION SEMANTICS --
 * ACTIVATION BUMPS BY 1" and "VERSION HISTORY -- WHAT ACTIVATE
 * WRITES" in the file header.
 *
 * @param countryId    - the Country's Mongo ObjectId as a string.
 * @param actorUserId  - the acting admin User's _id as a string.
 */
export async function deactivateCatalog(
  countryId: string,
  actorUserId: string,
): Promise<AdminPricingCatalogView> {
  // Guard 1: catalog exists.
  const existing = await findCatalogByCountryId(countryId);
  if (existing === null) {
    throw new AdminPricingError(
      'PRICING_CATALOG_NOT_FOUND',
      `No pricing catalog found for country '${countryId}'.`,
    );
  }

  // Guard 2: catalog is active.
  if (!existing.isActive) {
    throw new AdminPricingError(
      'PRICING_CATALOG_NOT_ACTIVE',
      `Pricing catalog for '${existing.countryName ?? countryId}' is ` +
        `already in draft state.`,
    );
  }

  const written = await setActiveState(countryId, {
    isActive: false,
    activatedAt: null,
    version: existing.version,   // preserved
    updatedBy: actorUserId,
    // No `versionSnapshot` on the deactivate path -- see the file
    // header "VERSION HISTORY -- WHAT ACTIVATE WRITES".
  });

  if (written === null) {
    // Same unreachable-data-race guard as activateCatalog.
    throw new AdminPricingError(
      'PRICING_CATALOG_NOT_FOUND',
      `Catalog for country '${countryId}' disappeared between read and deactivate.`,
    );
  }

  return toAdminPricingCatalogView({
    _id: written._id,
    countryId: written.countryId,
    countryCode: existing.countryCode,
    countryName: existing.countryName,
    currency: written.currency,
    creditPurchaseEnabled: written.creditPurchaseEnabled,
    subscriptionEnabled: written.subscriptionEnabled,
    creditPacks: written.creditPacks,
    subscriptions: written.subscriptions,
    tax: written.tax,
    isActive: written.isActive,
    version: written.version,
    versions: written.versions,
    activatedAt: written.activatedAt,
    updatedBy: written.updatedBy,
    createdAt: written.createdAt,
    updatedAt: written.updatedAt,
  });
}

// -----------------------------------------------------------------------
// Validation helper (private)
// -----------------------------------------------------------------------

/**
 * Validate the shape coherence of a catalog state.
 *
 * Two modes:
 *
 *   'draft'    -- checks per-array coherence only. Called by
 *                 updateDraftCatalog. Allows a state with both
 *                 feature flags false (in-progress draft).
 *
 *   'activate' -- checks every rule 'draft' checks, PLUS that at
 *                 least one feature is enabled. Called by
 *                 activateCatalog.
 *
 * See "WHY PATCH AND ACTIVATE VALIDATE DIFFERENTLY" in the file
 * header for the reasoning behind the split.
 *
 * Throws `AdminPricingError('PRICING_VALIDATION_ERROR', message)`
 * on the first violation. The message names the specific rule that
 * failed -- the frontend renders it verbatim.
 */
function validateCatalogState(
  state: {
    readonly creditPurchaseEnabled: boolean;
    readonly subscriptionEnabled: boolean;
    readonly creditPacks: readonly CreditPackSubdoc[];
    readonly subscriptions: readonly SubscriptionTierSubdoc[];
  },
  mode: 'draft' | 'activate',
): void {
  // Rule 1: credits enabled requires at least one pack.
  if (state.creditPurchaseEnabled && state.creditPacks.length === 0) {
    throw new AdminPricingError(
      'PRICING_VALIDATION_ERROR',
      'Credit purchases are enabled but the catalog has no credit packs. ' +
        'Add at least one pack, or disable credit purchases.',
    );
  }

  // Rule 2: subscriptions enabled requires both tiers.
  if (state.subscriptionEnabled) {
    const tiers = new Set(state.subscriptions.map((s) => s.tier));
    if (!tiers.has('limited') || !tiers.has('full')) {
      throw new AdminPricingError(
        'PRICING_VALIDATION_ERROR',
        'Subscriptions are enabled but the catalog does not offer both ' +
          '"limited" and "full" tiers. Add the missing tier(s), or ' +
          'disable subscriptions.',
      );
    }
  }

  // Rule 3: pack sizes must be distinct.
  const packSizes = state.creditPacks.map((p) => p.size);
  if (new Set(packSizes).size !== packSizes.length) {
    throw new AdminPricingError(
      'PRICING_VALIDATION_ERROR',
      'Credit packs must have distinct sizes. Two or more packs share the ' +
        'same size.',
    );
  }

  // Rule 4: subscription tiers must be distinct.
  const tierValues = state.subscriptions.map((s) => s.tier);
  if (new Set(tierValues).size !== tierValues.length) {
    throw new AdminPricingError(
      'PRICING_VALIDATION_ERROR',
      'Subscription tiers must be distinct. Two or more entries share the ' +
        'same tier.',
    );
  }

  // Rule 5: at most one pack may be marked popular.
  const popularCount = state.creditPacks.filter((p) => p.popular).length;
  if (popularCount > 1) {
    throw new AdminPricingError(
      'PRICING_VALIDATION_ERROR',
      `At most one credit pack can be marked as "Most popular". ` +
        `${popularCount} packs are currently marked.`,
    );
  }

  // Rule 6 (activate mode only): at least one feature enabled.
  if (
    mode === 'activate' &&
    !state.creditPurchaseEnabled &&
    !state.subscriptionEnabled
  ) {
    throw new AdminPricingError(
      'PRICING_VALIDATION_ERROR',
      'At least one feature (credits or subscriptions) must be enabled ' +
        'before activating the catalog. A catalog with neither enabled ' +
        'shows no purchasable option to providers.',
    );
  }
}