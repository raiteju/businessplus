'use server';

/**
 * @businessplus/web -- admin pricing Server Actions
 *
 * Server Actions for the admin console's Pricing section write
 * path. Four actions:
 *
 *   enableAdminPricing(countryId)        POST   /admin/pricing/:id/enable
 *   updateAdminPricingCatalog(id, input) PATCH  /admin/pricing/:id
 *   activateAdminPricing(countryId)      POST   /admin/pricing/:id/activate
 *   deactivateAdminPricing(countryId)    POST   /admin/pricing/:id/deactivate
 *
 * ---------------------------------------------------------------------
 * WHY THESE LIVE IN A SEPARATE FILE FROM admin-pricing.ts
 * ---------------------------------------------------------------------
 *
 *   Same split as the sibling slices (`admin-cities.ts` reads vs
 *   `admin-cities.action.ts` writes; `admin-countries.ts` reads vs
 *   `admin-countries.action.ts` writes; `admin-users.ts` reads vs
 *   `admin-users.action.ts` writes; `admin-providers.ts` reads vs
 *   `admin-providers.action.ts` writes). Reads: `lib/admin-pricing.ts`.
 *   Writes: this file.
 *
 * ---------------------------------------------------------------------
 * THE FOUR ACTIONS ARE FOUR SEPARATE FUNCTIONS
 * ---------------------------------------------------------------------
 *
 *   Each maps 1:1 to a distinct HTTP endpoint. They are not
 *   collapsed into a generic `mutatePricingCatalog(...)` because:
 *
 *     - They hit different methods (POST, PATCH, POST, POST) on
 *       different URLs.
 *
 *     - They have DIFFERENT failure code sets. `enableAdminPricing`
 *       can return `PRICING_CATALOG_ALREADY_EXISTS` or
 *       `PRICING_COUNTRY_NOT_FOUND`. `updateAdminPricingCatalog`
 *       can return `PRICING_CATALOG_NOT_DRAFT` or
 *       `PRICING_VALIDATION_ERROR`. `activateAdminPricing` adds
 *       `PRICING_CATALOG_ALREADY_ACTIVE` and the additional
 *       "publishable" validation. `deactivateAdminPricing` adds
 *       `PRICING_CATALOG_NOT_ACTIVE`.
 *
 *     - They have DIFFERENT success semantics. `enable` and the two
 *       activate/deactivate actions move the state machine; the
 *       `update` action modifies content in place.
 *
 *   The four actions all return the same wire type
 *   (`AdminPricingCatalogView`), which is why a generic function
 *   would be tempting. But the failure-code divergence is real --
 *   a caller that sees `PRICING_CATALOG_NOT_DRAFT` needs to know
 *   "the user should deactivate first", whereas a caller that sees
 *   `PRICING_VALIDATION_ERROR` needs to know "the form has a
 *   content problem, not a state problem". A generic wrapper would
 *   erase that distinction at the type level.
 *
 * ---------------------------------------------------------------------
 * WHY THE STATE-TRANSITION ACTIONS RETURN THE FULL CATALOG
 * ---------------------------------------------------------------------
 *
 *   Enabling creates a fresh draft with placeholder defaults.
 *   Activating bumps the version and sets `activatedAt`. Deactivating
 *   clears `activatedAt` while preserving the version.
 *
 *   In all four cases, the returned `AdminPricingCatalogView` is the
 *   POST-WRITE state -- the caller gets the authoritative new
 *   document without a follow-up GET. This is the same shape the
 *   sibling mutation actions use (`createCity` returns the created
 *   city; `createCountry` returns the created country; etc.).
 *
 * ---------------------------------------------------------------------
 * WHY revalidatePath('/', 'layout') ON EVERY SUCCESS
 * ---------------------------------------------------------------------
 *
 *   Every mutation action calls `revalidatePath('/', 'layout')` on
 *   success. This is the codebase's standard Server Action
 *   convention -- see `admin-cities.action.ts` "WHY EVERY ACTION
 *   ALSO CALLS revalidatePath('/', 'layout')".
 *
 *   PRICING HAS AN EXTRA CONSUMER THE OTHER ACTIONS DO NOT:
 *
 *     Beyond the admin console's own `/admin/pricing` list and
 *     detail pages, the pricing catalog is read by the PUBLIC
 *     provider-facing pages:
 *
 *       /provider/credits        -- renders credit packs from
 *                                    `GET /payments/catalog`
 *       /provider/subscription   -- renders subscription tiers
 *                                    from `GET /payments/catalog`
 *
 *     When an admin activates a catalog for a country, providers in
 *     that country must see the new purchase options on their NEXT
 *     page load -- not after some cache TTL. `revalidatePath('/',
 *     'layout')` invalidates the whole RSC tree, which covers both
 *     the admin and the provider surfaces.
 *
 *   WHY NO `revalidateTag('geo')`:
 *
 *     The geo cache tag (`lib/geo.ts`) covers the PUBLIC geo picker
 *     -- cities, countries, the marketing header's Change City
 *     dropdown. Pricing changes do NOT affect any of those. Adding
 *     a geo invalidation on a pricing write would purge unrelated
 *     caches for no reason.
 *
 *     Contrast with `admin-cities.action.ts` and
 *     `admin-countries.action.ts`, which DO touch geo and therefore
 *     DO call `revalidateTag('geo', 'default')`. The distinction is
 *     deliberate: pricing is not geo.
 *
 * ---------------------------------------------------------------------
 * WHY NO `revalidateTag` FOR THE PUBLIC PRICING READ
 * ---------------------------------------------------------------------
 *
 *   The public pricing read (`GET /payments/catalog`) is NOT
 *   cached with a tag today -- it goes through the payment service
 *   directly. So there is no tag to invalidate. The
 *   `revalidatePath('/', 'layout')` on the Server Action side is
 *   what makes the provider pages pick up the new catalog on next
 *   navigation.
 *
 *   If a future slice caches the public pricing read with a
 *   `revalidateTag('pricing', ...)`, this file gains that tag call.
 *   Not built today because the read is not cached.
 *
 * ---------------------------------------------------------------------
 * THE FAILURE SHAPE (SERVER ACTION LAYER)
 * ---------------------------------------------------------------------
 *
 *   Every action returns a discriminated union:
 *
 *     { success: true, catalog: AdminPricingCatalogView }
 *     { success: false, error: string, code: string | null }
 *
 *   The failure field is 'error', NOT 'message'. The API envelope
 *   (one layer below) uses 'message'; the Server Action layer
 *   translates it into 'error' before returning to the caller.
 *
 *   'code' carries `ApiError.code` verbatim -- e.g.
 *   `PRICING_COUNTRY_NOT_FOUND`, `PRICING_CATALOG_ALREADY_EXISTS`,
 *   `PRICING_CATALOG_NOT_DRAFT`, `PRICING_CATALOG_ALREADY_ACTIVE`,
 *   `PRICING_CATALOG_NOT_ACTIVE`, `PRICING_VALIDATION_ERROR`,
 *   `VALIDATION_ERROR`. Callers branch on 'code' when they need
 *   behavior, never on the human-readable 'error' string.
 *
 *   Network failures, timeouts, and 5xx responses that do not
 *   produce an `ApiError` are RE-THROWN. The caller's try/catch --
 *   or, more commonly, Next.js's error boundary -- handles them.
 *
 * ---------------------------------------------------------------------
 * WHY THE UPDATE ACTION TAKES THE FULL INPUT TYPE
 * ---------------------------------------------------------------------
 *
 *   `updateAdminPricingCatalog(countryId, input)` takes
 *   `UpdatePricingCatalogInput` -- the wire type declared in
 *   `@businessplus/shared-types/admin-pricing.ts`. This is the
 *   same type the API's Zod schema validates against. The action
 *   forwards it as the request body verbatim.
 *
 *   The action does NOT do client-side validation of the input.
 *   That is the caller's job (the form) -- the form disables its
 *   submit button on invalid states and shows inline field errors.
 *   The action trusts its typed input and lets the API's Zod schema
 *   + the service's cross-field validation be the authoritative
 *   gate.
 *
 *   Same posture as `updateCity` / `updateCountry` in the sibling
 *   action files.
 *
 * ---------------------------------------------------------------------
 * 'USE SERVER' FILE CONSTRAINT -- ASYNC FUNCTIONS ONLY
 * ---------------------------------------------------------------------
 *
 *   Next.js enforces that a file marked 'use server' may ONLY
 *   export async functions. Every result type declared here is
 *   module-private. `UpdatePricingCatalogInput` and
 *   `AdminPricingCatalogView` come from
 *   `@businessplus/shared-types` and are imported with `import
 *   type` -- they erase at compile time and do not violate the
 *   constraint.
 */

import { revalidatePath } from 'next/cache';

import type {
  AdminPricingCatalogView,
  UpdatePricingCatalogInput,
} from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from '../api';

// -----------------------------------------------------------------------------
// Result types (module-private)
// -----------------------------------------------------------------------------

/**
 * Result of enableAdminPricing. Success returns the newly-created
 * draft catalog so the caller can navigate to the edit page without
 * a follow-up GET.
 */
type EnableAdminPricingResult =
  | { readonly success: true; readonly catalog: AdminPricingCatalogView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

/**
 * Result of updateAdminPricingCatalog. Distinct type from
 * `EnableAdminPricingResult` because the two failure-code sets are
 * different -- `update` can return `PRICING_CATALOG_NOT_DRAFT` and
 * `PRICING_VALIDATION_ERROR`; `enable` cannot.
 */
type UpdateAdminPricingResult =
  | { readonly success: true; readonly catalog: AdminPricingCatalogView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

/**
 * Result of activateAdminPricing. Distinct type again -- activation
 * adds the "publishable" validation on top of the shape-coherence
 * rules, so it can fail with `PRICING_VALIDATION_ERROR` in cases
 * that a draft-save would accept.
 */
type ActivateAdminPricingResult =
  | { readonly success: true; readonly catalog: AdminPricingCatalogView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

/**
 * Result of deactivateAdminPricing. Distinct type -- deactivation
 * has its own failure code (`PRICING_CATALOG_NOT_ACTIVE`) that the
 * others cannot produce.
 */
type DeactivateAdminPricingResult =
  | { readonly success: true; readonly catalog: AdminPricingCatalogView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

// -----------------------------------------------------------------------------
// enableAdminPricing
// -----------------------------------------------------------------------------

/**
 * Create the initial DRAFT pricing catalog for a country.
 *
 * The created draft ships with both feature flags off, empty packs
 * and tiers, and a placeholder tax config (`inclusive`, 0%, "Tax").
 * The admin then fills in the details via `updateAdminPricingCatalog`
 * before activating.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED                       -- no valid admin session
 *   - 403 AUTH_FORBIDDEN                      -- signed in, not admin
 *   - 404 PRICING_COUNTRY_NOT_FOUND           -- countryId does not resolve
 *   - 409 PRICING_CATALOG_ALREADY_EXISTS      -- catalog already exists
 *
 * On success, purges the RSC tree so both the admin pricing list
 * and the provider-facing credits page pick up the change on next
 * navigation. See "WHY revalidatePath('/', 'layout')" in the file
 * header.
 *
 * @param countryId - the Country's Mongo ObjectId as a string.
 */
export async function enableAdminPricing(
  countryId: string,
): Promise<EnableAdminPricingResult> {
  try {
    const catalog = await authedApiFetch<AdminPricingCatalogView>(
      `/admin/pricing/${countryId}/enable`,
      { method: 'POST' },
    );

    revalidatePath('/', 'layout');

    return { success: true, catalog };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// updateAdminPricingCatalog
// -----------------------------------------------------------------------------

/**
 * Apply a partial patch to a country's DRAFT pricing catalog.
 *
 * Rejects LIVE catalogs with `PRICING_CATALOG_NOT_DRAFT` (400). The
 * admin must call `deactivateAdminPricing` first. See
 * `admin-pricing.service.ts` "WHY PATCH IS DRAFT-ONLY" for the
 * reasoning.
 *
 * Body is `UpdatePricingCatalogInput` -- every field optional; an
 * empty object is a legal no-op. Array fields follow whole-array
 * replacement semantics; the `tax` object is written whole.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED                       -- no valid admin session
 *   - 403 AUTH_FORBIDDEN                      -- signed in, not admin
 *   - 404 PRICING_CATALOG_NOT_FOUND           -- no catalog for country
 *   - 400 PRICING_CATALOG_NOT_DRAFT           -- catalog is live
 *   - 400 PRICING_VALIDATION_ERROR            -- cross-field rule
 *                                                 violated (see below)
 *   - 422 VALIDATION_ERROR                    -- malformed body
 *
 * Cross-field validation failures (`PRICING_VALIDATION_ERROR`) name
 * the specific rule in the message -- e.g. "Credit purchases are
 * enabled but the catalog has no credit packs." The form renders
 * the message verbatim in its error banner.
 *
 * @param countryId - the Country's Mongo ObjectId as a string.
 * @param input     - the partial patch.
 */
export async function updateAdminPricingCatalog(
  countryId: string,
  input: UpdatePricingCatalogInput,
): Promise<UpdateAdminPricingResult> {
  try {
    const catalog = await authedApiFetch<AdminPricingCatalogView>(
      `/admin/pricing/${countryId}`,
      {
        method: 'PATCH',
        body: input,
      },
    );

    revalidatePath('/', 'layout');

    return { success: true, catalog };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// activateAdminPricing
// -----------------------------------------------------------------------------

/**
 * Transition a DRAFT catalog to ACTIVE.
 *
 * Bumps the version (`version = current + 1`) and sets `activatedAt`
 * to now. Existing subscribers (once subscription support is live)
 * keep paying their original price until next renewal -- the version
 * bump is what makes the new prices apply only to new purchases.
 *
 * Publishability is STRICTER than draft-save coherence: activation
 * additionally requires that at least one feature (credits or
 * subscriptions) be enabled. A draft with both off is a legitimate
 * work-in-progress; a LIVE catalog with both off is meaningless and
 * rejected. See `admin-pricing.service.ts` "WHY PATCH AND ACTIVATE
 * VALIDATE DIFFERENTLY".
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED                       -- no valid admin session
 *   - 403 AUTH_FORBIDDEN                      -- signed in, not admin
 *   - 404 PRICING_CATALOG_NOT_FOUND           -- no catalog for country
 *   - 400 PRICING_CATALOG_ALREADY_ACTIVE      -- catalog is already live
 *   - 400 PRICING_VALIDATION_ERROR            -- not publishable (see
 *                                                 above)
 *
 * @param countryId - the Country's Mongo ObjectId as a string.
 */
export async function activateAdminPricing(
  countryId: string,
): Promise<ActivateAdminPricingResult> {
  try {
    const catalog = await authedApiFetch<AdminPricingCatalogView>(
      `/admin/pricing/${countryId}/activate`,
      { method: 'POST' },
    );

    revalidatePath('/', 'layout');

    return { success: true, catalog };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// deactivateAdminPricing
// -----------------------------------------------------------------------------

/**
 * Transition an ACTIVE catalog back to DRAFT.
 *
 * Preserves the version and clears `activatedAt`. This is the first
 * step of the "change prices on a live market" workflow:
 *
 *   1. deactivate  -- live goes to draft; existing purchases keep
 *                     their historical prices.
 *   2. update      -- edit the draft freely.
 *   3. activate    -- publish; version bumps from N to N+1.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED                    -- no valid admin session
 *   - 403 AUTH_FORBIDDEN                   -- signed in, not admin
 *   - 404 PRICING_CATALOG_NOT_FOUND        -- no catalog for country
 *   - 400 PRICING_CATALOG_NOT_ACTIVE       -- catalog is already a
 *                                              draft
 *
 * @param countryId - the Country's Mongo ObjectId as a string.
 */
export async function deactivateAdminPricing(
  countryId: string,
): Promise<DeactivateAdminPricingResult> {
  try {
    const catalog = await authedApiFetch<AdminPricingCatalogView>(
      `/admin/pricing/${countryId}/deactivate`,
      { method: 'POST' },
    );

    revalidatePath('/', 'layout');

    return { success: true, catalog };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}