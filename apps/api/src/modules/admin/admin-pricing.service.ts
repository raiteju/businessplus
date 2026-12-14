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
 *     become a lie.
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
 *   WHEN (IF EVER) TO RELAX:
 *
 *     A future slice could allow live PATCH on catalogs whose
 *     country has zero live subscriptions and zero unsettled credit
 *     orders. Default: keep the restriction until a real workflow
 *     demands otherwise.
 *
 * ─────────────────────────────────────────────────────────────────
 * VERSION HISTORY -- WHAT ACTIVATE WRITES
 * ─────────────────────────────────────────────────────────────────
 *
 *   `PricingCatalog.versions[]` is an append-only log with one entry
 *   per version that has ever been LIVE.
 *
 *   WHO WRITES:
 *
 *     Only `activateCatalog` appends to it. It builds the snapshot
 *     from the freshly-validated draft state, TAGS it with the NEW
 *     version number, and passes it through `setActiveState` as
 *     `versionSnapshot`. `deactivateCatalog`, `enablePricingForCountry`,
 *     and `updateDraftCatalog` do NOT write. A draft is an uncommitted
 *     proposal; the history reflects only states that were actually LIVE.
 *
 *   THE ORDER-OFF-BY-ONE HAZARD:
 *
 *     The pushed snapshot MUST carry the version it is BECOMING, not
 *     the version it currently IS. A catalog at `version: 2` that we
 *     are about to promote to `v3` pushes a snapshot labeled `v3`.
 *     `setActiveState` carries a matching integrity guard that
 *     throws when `versionSnapshot.version !== state.version`.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY ENABLE CREATES A DRAFT (not a live catalog)
 * ─────────────────────────────────────────────────────────────────
 *
 *   The admin's "enable" click is a SETUP action, not a PUBLISH
 *   action. After the click, the admin still has to set tax config,
 *   add credit packs, optionally add subscription tiers, and
 *   activate. Creating the draft immediately gives them a place to
 *   START.
 *
 *   Creating a live empty catalog would briefly expose a broken
 *   purchase page to every provider in that country between the
 *   enable click and the first save -- providers would see "0 packs
 *   available" for a live country.
 *
 * ─────────────────────────────────────────────────────────────────
 * THE DEFAULT TAX PLACEHOLDER
 * ─────────────────────────────────────────────────────────────────
 *
 *   The initial draft ships with:
 *
 *     { mode: 'inclusive', rateBasisPoints: 0, label: 'Tax' }
 *
 *   Consumer-facing products default to tax-inclusive pricing per
 *   the wire contract. Zero is a legitimate rate, so the placeholder
 *   is not inherently wrong -- it is merely incomplete. The admin's
 *   first edit corrects it.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY PATCH AND ACTIVATE VALIDATE DIFFERENTLY
 * ─────────────────────────────────────────────────────────────────
 *
 *   DRAFT MODE checks shape coherence of the submitted state. ACTIVATE
 *   MODE adds ONE rule on top: at least one feature (credits or
 *   subscriptions) must be enabled.
 *
 *   A draft with both features disabled is a legitimate
 *   WORK-IN-PROGRESS state. PUBLISHING that state would expose a
 *   "coming soon" on both purchase surfaces of a country whose
 *   pricing state is 'active' -- meaningless and rejected.
 *
 * ─────────────────────────────────────────────────────────────────
 * VERSION SEMANTICS -- ACTIVATION BUMPS BY 1
 * ─────────────────────────────────────────────────────────────────
 *
 *   Every `activateCatalog` call writes `version = current + 1` AND
 *   appends a snapshot of the state being promoted into
 *   `versions[]` -- both in the same atomic write.
 *
 *   DEACTIVATION DOES NOT BUMP AND DOES NOT SNAPSHOT.
 *
 * ─────────────────────────────────────────────────────────────────
 * THE ERROR CLASS -- NOW AN ApiError SUBCLASS
 * ─────────────────────────────────────────────────────────────────
 *
 *   This file is the EIGHTH migrated service in the errorHandler
 *   migration tracked in `errorHandler.ts` "TRACKED FOLLOW-UP".
 *   The previous slices were admin-city, admin-country,
 *   admin-category, admin-service, admin-service-area,
 *   admin-user (already using ApiError factories), and
 *   admin-provider.
 *
 *   BEFORE: `AdminPricingError extends Error`, carrying a
 *   machine-readable `code` field but NO `statusCode`. The service
 *   threw these; the controller's errorHandler mapped the code to
 *   a status via the shared `DOMAIN_ERROR_STATUS` table. Adding a
 *   code without adding a status produced a runtime warn and a
 *   500 fallback.
 *
 *   AFTER: `AdminPricingError extends ApiError`. The status is
 *   baked into the instance at construction via the local
 *   `PRICING_ERROR_STATUS` map, typed
 *   `Record<AdminPricingErrorCode, number>` so an incomplete map
 *   is a COMPILE error rather than a runtime fallback. The
 *   errorHandler's first branch (`err instanceof ApiError`) catches
 *   these instances, so the central `DOMAIN_ERROR_STATUS` table no
 *   longer needs entries for any of the seven pricing codes.
 *
 *   THE CODE UNION IS UNCHANGED. Every throw site still says
 *   `new AdminPricingError('PRICING_NOT_FOUND', msg)` -- the
 *   constructor signature `(code, message)` is preserved. Only the
 *   class's parent and internals changed.
 *
 *   Codes this slice emits (statuses now local to this file):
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
 *   `AdminPricingCatalogRow`. The mappers convert ObjectIds to
 *   strings and Dates to ISO strings.
 *
 *   `versions[]` is deliberately NOT part of the wire view today.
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
 *      detail page. Not urgent.
 *
 *   3. Run `backfill-pricing-catalog-versions.ts` once, after this
 *      slice ships, BEFORE the admin console is used to edit any
 *      pre-existing catalog. Until it runs, an activate of an
 *      un-backfilled catalog would push a snapshot but the
 *      catalog's PRIOR version would remain absent from history.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHAT THIS FILE DOES NOT DO
 * ─────────────────────────────────────────────────────────────────
 *
 *   - NO DELETE. Catalogs are never deleted. Deactivation is the
 *     terminal operation.
 *
 *   - NO cross-country operations. Every function operates on ONE
 *     country.
 *
 *   - NO PayPal plan provisioning. Subscription plans must be
 *     created in PayPal BEFORE an admin flips subscriptionEnabled
 *     for a country whose currency has no plans.
 *
 *   - NO notification to providers. Flipping pricing on for a
 *     country is a visible change (new purchase buttons appear)
 *     but not announced. A future slice can add a "Premium is
 *     here" notification job; not this one.
 *
 *   - NO history read API. `versions[]` is written by this file
 *     and read by the backfill script and (future) admin history
 *     viewer, but is not surfaced on the wire today.
 */

import { ApiError } from '../../shared/core/ApiError';
import { billingCurrencyFor } from '../payment/billing-currency';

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
 * The complete set of error codes this service can emit. Every code
 * must have an entry in `PRICING_ERROR_STATUS` below -- the map is
 * a total `Record<AdminPricingErrorCode, number>`, so an incomplete
 * map is a compile error.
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
 * Code -> HTTP status. Exhaustive by type: adding a code to the
 * union without adding a status here fails to compile. This is the
 * local replacement for the central `DOMAIN_ERROR_STATUS` table
 * previously consulted by `errorHandler.ts` for these seven codes.
 */
const PRICING_ERROR_STATUS: Readonly<
  Record<AdminPricingErrorCode, number>
> = {
  PRICING_COUNTRY_NOT_FOUND: 404,
  PRICING_CATALOG_NOT_FOUND: 404,
  PRICING_CATALOG_ALREADY_EXISTS: 409,
  PRICING_CATALOG_NOT_DRAFT: 400,
  PRICING_CATALOG_ALREADY_ACTIVE: 400,
  PRICING_CATALOG_NOT_ACTIVE: 400,
  PRICING_VALIDATION_ERROR: 400,
};

/**
 * Service-layer error. Extends `ApiError` so it carries its own
 * `statusCode` at construction -- `errorHandler`'s
 * `err instanceof ApiError` branch catches it, and the central
 * `DOMAIN_ERROR_STATUS` table no longer needs entries for these
 * codes.
 *
 * The constructor signature is deliberately preserved from the
 * pre-migration shape: `(code, message)`. Every throw site in this
 * file is byte-identical to before the migration. Only the class's
 * parent and internals changed -- see "THE ERROR CLASS" in the
 * file header.
 */
export class AdminPricingError extends ApiError {
  constructor(code: AdminPricingErrorCode, message: string) {
    super(message, {
      statusCode: PRICING_ERROR_STATUS[code],
      code,
      // Domain errors are business-rule violations, always raised
      // deliberately. Same posture as the `DOMAIN_ERROR_STATUS`
      // branch's `isOperational: true` in the pre-migration
      // errorHandler.
      isOperational: true,
    });
    this.name = 'AdminPricingError';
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
 * rendered with a visible marker rather than crashing).
 *
 * Deliberately does NOT surface `versions[]` on the wire -- see
 * "TRACKED FOLLOW-UPS" in the file header.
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
 * landscape in one view.
 *
 * Unpaginated -- bounded by the number of countries in the platform
 * (six today, 249 max).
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
 *   - versions:        [] (a draft has no history)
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
    // Charged currency, not the display currency: PayPal cannot take
    // AED/NPR, so those markets are priced in USD. See billing-currency.ts.
    currency: billingCurrencyFor(country.currency),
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
 * REPLACEMENT.
 *
 * Tax semantics: whole-object replacement.
 *
 * Does NOT touch `versions[]`. See "VERSION HISTORY -- WHAT ACTIVATE
 * WRITES".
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
  // upsertCatalog" in the file header.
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
 * SNAPSHOT ORDERING -- THE OFF-BY-ONE HAZARD:
 *
 *   The snapshot is tagged with the version it is BECOMING
 *   (`newVersion`), not the version the catalog currently holds.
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
  // The snapshot is tagged with `newVersion`, not `existing.version`.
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
    // a catalog (there is no delete path).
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