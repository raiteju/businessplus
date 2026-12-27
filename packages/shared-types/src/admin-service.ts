/**
 * Admin service contracts -- the wire shape for the admin CRUD surface
 * over the `services` collection, plus the create / update request
 * bodies.
 *
 * WHY THIS FILE EXISTS SEPARATELY FROM `catalog.ts`
 *
 *   `catalog.ts` defines the PUBLIC read shape (`Service`) that the
 *   customer-facing catalog consumes, plus a seed-time `ServiceInput`.
 *   The admin surface returns a different shape -- it augments the
 *   public shape with denormalized fields (`categoryName`,
 *   `categorySlug`, `cityCount`, `pausedCityCount`) that the customer
 *   read does not need -- and its inputs are DIFFERENT from the
 *   seed-time input.
 *
 *   Same discipline as `admin-country.ts` vs `geo.ts`,
 *   `admin-city.ts` vs `geo.ts`, and `admin-category.ts` vs
 *   `catalog.ts`.
 *
 * ---------------------------------------------------------------------
 * WHY THE SUMMARY / VIEW SPLIT
 * ---------------------------------------------------------------------
 *
 *   Categories did NOT split -- the row is tiny. Services are heavy:
 *
 *     - `formSchema` -- a potentially large discriminated-union JSON
 *       blob.
 *     - `description` -- markdown body up to 20,000 characters.
 *     - `mediaPublicIds` -- unbounded array of Cloudinary ids.
 *
 *   The split mirrors `AdminProviderSummary` / `AdminProviderView`
 *   and `AdminMediaAssetSummary` / `AdminMediaAssetView`.
 *
 * ---------------------------------------------------------------------
 * THE DENORMALIZED FIELDS -- WHY THEY ARE ON THE WIRE, NOT COMPUTED
 * ---------------------------------------------------------------------
 *
 *   `categoryName` / `categorySlug` -- the list row shows the
 *   category the service belongs to.
 *
 *   `cityCount` / `pausedCityCount` -- the list row shows "10 cities"
 *   or "10 cities (2 paused)". Both come from an aggregation over
 *   `service_areas` at read time.
 *
 *   Neither is denormalized onto the Service document -- a
 *   write-time consistency burden for values that are cheap to
 *   compute read-time.
 *
 * ---------------------------------------------------------------------
 * mediaPublicIds -- NOW ACCEPTED ON CREATE (REVISED FROM v34.0)
 * ---------------------------------------------------------------------
 *
 *   A previous revision of this file OMITTED `mediaPublicIds` from
 *   `CreateServiceInput`, on the scope decision that media would be
 *   attached AFTER a service was created (via the detail page's
 *   ServiceMediaManager). That decision produced a visible UX
 *   problem: an operator creating a new service had to save, land
 *   on the detail page, and then attach media in a second step.
 *   Two-step flows for what is fundamentally one authoring action
 *   are friction for no reason.
 *
 *   The field is now ACCEPTED on create, and the API forwards it to
 *   the repository. `mediaPublicIds: []` (the default) means "no
 *   media yet"; a non-empty array means "attach these ids".
 *
 *   THE UPLOAD FLOW: the ServiceMediaManager component uploads each
 *   file to Cloudinary + registers it in `media_assets` IMMEDIATELY
 *   when the operator picks it. By the time the operator clicks
 *   Create, the assets already exist in the registry -- the create
 *   request only carries their public IDs.
 *
 *   If the operator abandons the form after uploading (clicks
 *   Cancel, navigates away), the assets remain in the registry as
 *   ORPHANS. They can be cleaned up from `/admin/media`. The
 *   alternative -- deferring the upload until submit -- is worse UX
 *   (no thumbnail preview, no immediate error feedback) and is not
 *   worth it for a scenario that occurs rarely.
 *
 * ---------------------------------------------------------------------
 * ERROR CODES (thrown by the API service, mapped in errorHandler.ts)
 * ---------------------------------------------------------------------
 *
 *   - `SERVICE_NOT_FOUND`           -> 404
 *   - `SERVICE_SLUG_CONFLICT`       -> 409
 *   - `SERVICE_CATEGORY_NOT_FOUND`  -> 404
 *   - `SERVICE_CATEGORY_INACTIVE`   -> 400 (CREATE only)
 *
 *   The wire shape does not carry the codes -- the frontend matches
 *   on the literal `code` string returned in the API envelope.
 */

import type { FormSchema } from './catalog';
import type { Money } from './currency';

// -----------------------------------------------------------------------------
// Read shapes
// -----------------------------------------------------------------------------

/**
 * The admin LIST row shape for a service. Fields the customer-facing
 * `Service` type does not carry -- `categoryName`, `categorySlug`,
 * `cityCount`, `pausedCityCount` -- are denormalized here so the row
 * renders from one payload.
 *
 * NOT an extension of the public `Service` type. Unlike
 * `AdminCategoryView` (which DOES extend `Category`), the admin
 * service view differs from the public service view by omission as
 * well as addition: the summary intentionally drops the heavy body
 * fields. A standalone interface is simpler and equally type-safe.
 */
export interface AdminServiceSummary {
  readonly id: string;
  readonly categoryId: string;
  readonly categoryName: string;
  readonly categorySlug: string;
  readonly name: string;
  readonly slug: string;
  readonly shortDescription: string;
  readonly startingPrice: Money | null;
  readonly isActive: boolean;
  readonly order: number;
  readonly cityCount: number;
  readonly pausedCityCount: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/**
 * The admin DETAIL view for a service. Extends the summary with the
 * heavy body fields that only the detail page renders.
 */
export interface AdminServiceView extends AdminServiceSummary {
  readonly description: string;
  /**
   * Starting prices in other currencies, one per currency. Each city
   * shows the price in its own country's currency.
   */
  readonly extraStartingPrices: readonly Money[];
  readonly formSchema: FormSchema;
  readonly mediaPublicIds: readonly string[];
  readonly metaTitle: string | null;
  readonly metaDescription: string | null;
}

// -----------------------------------------------------------------------------
// Write shapes
// -----------------------------------------------------------------------------

/**
 * Request body for `POST /admin/services`.
 *
 * NO `cityIds` FIELD, DELIBERATELY. The admin create auto-fans-out a
 * ServiceArea row for every ACTIVE city -- matching what
 * `seed-catalog.ts` does -- and the operator later pauses specific
 * cities on the detail page.
 *
 * `mediaPublicIds` IS ACCEPTED. See "mediaPublicIds -- NOW ACCEPTED
 * ON CREATE" in the file header for the reasoning. Default (absent
 * or `[]`) means "no media yet". The service layer forwards the
 * array to the repository as-is; the model stores it unchanged.
 *
 * NO `isActive` FIELD, following `CreateCityInput` and
 * `CreateCountryInput`. A new service defaults to `isActive: true`;
 * an operator who wants a draft creates it then flips via PATCH.
 *
 * `startingPrice` is OPTIONAL. Omitting it stores `null` (no badge
 * on the customer-facing card). Providing it sets the "starting
 * from" hint.
 *
 * `formSchema` is REQUIRED -- a service without a form schema cannot
 * collect customer input.
 */
export interface CreateServiceInput {
  readonly categoryId: string;
  readonly name: string;
  readonly slug: string;
  readonly shortDescription: string;
  readonly description: string;
  readonly startingPrice?: Money;
  /** Optional prices in other currencies, one per currency. */
  readonly extraStartingPrices?: readonly Money[];
  readonly formSchema: FormSchema;
  readonly mediaPublicIds?: readonly string[];
  readonly metaTitle?: string | null;
  readonly metaDescription?: string | null;
  readonly order: number;
}

/**
 * Request body for `PATCH /admin/services/:id`.
 *
 * Every field optional -- PATCH semantics, not PUT. Absent keys are
 * untouched; `null` on `startingPrice` / `metaTitle` /
 * `metaDescription` explicitly CLEARS the value.
 *
 * `categoryId` IS MUTABLE, unlike Country `code` and City
 * `countryId`. A service can legitimately move between categories;
 * the URL identity is `/services/<slug>`, not
 * `/categories/<c>/services/<slug>`, so a move does not break
 * inbound links.
 *
 * `slug` IS MUTABLE. Uniqueness is re-checked at the service layer.
 *
 * `formSchema` -- if absent, the field is untouched. If present, it
 * REPLACES the existing schema.
 *
 * `mediaPublicIds` -- THREE-STATE SEMANTICS:
 *
 *   - absent (undefined)    -- leave the existing array untouched
 *   - `[]` (empty array)    -- clear the array
 *   - `["id1", "id2"]`      -- replace the array with this one
 */
export interface UpdateServiceInput {
  readonly categoryId?: string;
  readonly name?: string;
  readonly slug?: string;
  readonly shortDescription?: string;
  readonly description?: string;
  readonly startingPrice?: Money | null;
  /** Replaces the whole list when present; `[]` clears it. */
  readonly extraStartingPrices?: readonly Money[];
  readonly formSchema?: FormSchema;
  readonly mediaPublicIds?: readonly string[];
  readonly metaTitle?: string | null;
  readonly metaDescription?: string | null;
  readonly isActive?: boolean;
  readonly order?: number;
}