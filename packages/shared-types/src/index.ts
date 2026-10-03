/**
 * @businessplus/shared-types -- barrel export
 *
 * Re-exports every contract module so consumers import from the
 * package root rather than deep paths:
 *
 *   import type { LeadState, ProviderProfileView } from '@businessplus/shared-types';
 *
 * Why a barrel:
 *
 *   1. Consumers stay decoupled from the internal file layout. A
 *      contract can be split, merged, or renamed without touching a
 *      single import statement outside this package.
 *
 *   2. The package's public surface is defined in exactly one place.
 *      Auditing "what does @businessplus/shared-types export?" is a
 *      single file read.
 *
 *   3. `export *` keeps the barrel in lockstep with the folder -- a
 *      missing re-export is a visible gap in this list, not a silent
 *      one buried in a 500-line import block elsewhere.
 *
 * Rules for adding a file:
 *
 *   - Add ONE re-export line here (see COLLISION RESOLUTION below
 *     for when a full `export *` is not possible).
 *   - Keep the list alphabetical -- makes collisions easy to spot and
 *     diffs clean.
 *   - If two modules export the same name (a real collision),
 *     switch the offender to selective re-exports and document why
 *     the name was shadowed. See the COLLISION RESOLUTION block.
 *
 * `index.ts` is NOT in this list -- a barrel never re-exports itself.
 *
 * COLLISION RESOLUTION FOR `./admin-provider`
 *
 *   `./admin-provider` and `./provider` both export a type named
 *   `ProviderStatus`. Under `export *` from both, TypeScript reports
 *   an ambiguous re-export at the barrel and refuses to pick a
 *   winner. Resolved by switching the NEWER module (`./admin-provider`)
 *   to a selective `export type { ... }` that omits `ProviderStatus`;
 *   the SHIPPED module (`./provider`) keeps its `export *` and
 *   remains the canonical source of `ProviderStatus`.
 *
 *   Rationale for shadowing the newer name rather than the older one:
 *   `./provider` is shipped and has external consumers; `./admin-
 *   provider` shipped later and has none yet. Breaking the non-
 *   consumer is free; breaking the consumer is not.
 *
 *   TRACKED DEBT: the two `ProviderStatus` unions in this package
 *   are not structurally compared at compile time. If they ever
 *   diverge, the DTOs in `./admin-provider` (which use a LOCAL
 *   `ProviderStatus`) will silently disagree with the barrel-exported
 *   `ProviderStatus` from `./provider`. The unification -- make
 *   `admin-provider.ts` import from `./provider` instead of defining
 *   its own -- requires confirming the existing union shape in
 *   `provider.ts` and is owed as a follow-up. It is NOT done here.
 *
 * RE-EXPORT NOTE FOR `./admin-moderation`
 *
 *   `./admin-moderation` re-exports `ReviewModerationLogInput` from
 *   `./moderation` so a consumer wiring the admin surface can import
 *   the review request body AND the admin shapes from one module.
 *   That re-export is SOURCE-IDENTICAL to the symbol `export * from
 *   './moderation'` already exposes -- the barrel resolves both to
 *   the same declaration.
 *
 *   TypeScript accepts same-symbol re-exports through `export *`
 *   without error. The two `ReviewModerationLogInput` re-exports do
 *   NOT produce the ambiguous-re-export error that `./admin-provider`
 *   and `./provider` produce for `ProviderStatus` -- because those
 *   two are DIFFERENT declarations, whereas here it is one.
 *
 *   This is deliberately NOT flagged as "NO COLLISION" like the other
 *   admin modules below: the collision class is different (same
 *   symbol, not disjoint names). Named so a future maintainer who
 *   sees two `ReviewModerationLogInput` exports knows why.
 *
 * NO COLLISION FOR `./admin-banner`
 *
 *   `./admin-banner` exports three names -- `AdminBannerView`,
 *   `CreateBannerInput`, `UpdateBannerInput`. None of them collide
 *   with any other module in this barrel:
 *
 *     - `AdminBannerView`    -- distinct from every other
 *                               `Admin*View` by the "Banner" infix.
 *                               Names its exact resource.
 *
 *     - `CreateBannerInput`  -- distinct from `CreateCategoryInput`,
 *                               `CreateCityInput`, `CreateCountryInput`,
 *                               `CreateServiceInput`. Same
 *                               `Create<Resource>Input` naming rule.
 *
 *     - `UpdateBannerInput`  -- distinct from `UpdateCategoryInput`,
 *                               `UpdateCityInput`, `UpdateCountryInput`,
 *                               `UpdateServiceInput`,
 *                               `UpdatePricingCatalogInput`. Same
 *                               `Update<Resource>Input` naming rule.
 *
 *   NOTE: `./admin-banner` IMPORTS `BannerSlot` from `./catalog`.
 *   That is a regular `import type`, not a re-export -- it does NOT
 *   double-export through the barrel. `./catalog` remains the
 *   canonical source of `BannerSlot`.
 *
 *   `./catalog` also exports a public `Banner` type -- distinct from
 *   the admin shapes because the admin view names the same entity
 *   with the `Admin` prefix, following the pattern
 *   `AdminCityView` vs `City` and `AdminServiceView` vs `Service`.
 *
 *   Therefore `./admin-banner` ships as a plain `export *`, matching
 *   the discipline of every module that has no collision.
 *
 * NO COLLISION FOR `./admin-media`
 *
 *   `./admin-media` exports exactly five names -- `AdminMediaStatusFilter`,
 *   `AdminMediaAssetSummary`, `AdminMediaAssetView`,
 *   `AdminMediaListQuery`, `AdminMediaDeleteResult`. None of them
 *   collide with any other module in this barrel:
 *
 *     - `AdminMediaStatusFilter`     -- unique three-state union
 *                                       ('live' | 'deleted' | 'all').
 *                                       No other module declares a
 *                                       status filter of this shape.
 *
 *     - `AdminMediaAssetSummary`     -- distinct from
 *                                       `AdminProviderSummary`,
 *                                       `AdminUserSummary`, and
 *                                       `AdminPricingCountrySummary`.
 *                                       The "Media" prefix names the
 *                                       entity type.
 *
 *     - `AdminMediaAssetView`        -- distinct from `AdminCityView`,
 *                                       `AdminCountryView`,
 *                                       `AdminProviderView`,
 *                                       `AdminUserView`, and
 *                                       `AdminPricingCatalogView`.
 *
 *     - `AdminMediaListQuery`        -- distinct from
 *                                       `MediaAssetListQuery` (which
 *                                       lives in `./media` for the
 *                                       user-scoped list). The
 *                                       `Admin` prefix disambiguates
 *                                       the two query shapes.
 *
 *     - `AdminMediaDeleteResult`     -- unique. The user-scoped
 *                                       delete in `./media` does not
 *                                       have a named result type
 *                                       (it inlines `{ id }`), so no
 *                                       collision is possible.
 *
 *   NOTE: `./admin-media` IMPORTS `MediaResourceType` from
 *   `./media`. That is a regular `import type`, not a re-export --
 *   so it does NOT double-export through the barrel. `./media`
 *   remains the canonical source of `MediaResourceType`.
 *
 *   Therefore `./admin-media` ships as a plain `export *`, matching
 *   the discipline of every module that has no collision.
 *
 * NO COLLISION FOR `./admin-city`
 *
 *   `./admin-city` exports exactly three names -- `AdminCityView`,
 *   `CreateCityInput`, `UpdateCityInput`. None of them collide with
 *   any other module in this barrel:
 *
 *     - `AdminCityView`  -- distinct from `AdminCountryView`,
 *                           `AdminProviderView`, `AdminUserView`,
 *                           `AdminPricingCountrySummary`, and
 *                           `AdminPricingCatalogView`. The `City` /
 *                           `Country` / `Pricing` distinctions are
 *                           all in the names themselves.
 *
 *     - `CreateCityInput` -- distinct from `CreateCountryInput`.
 *
 *     - `UpdateCityInput` -- distinct from `UpdateCountryInput` and
 *                            `UpdatePricingCatalogInput`.
 *
 *   `./geo` DOES export a public `City` type, but that name is not
 *   re-exported here under an alias -- it lives on its own and the
 *   admin view is the intersection `City & { ... }`. The two names
 *   (`City`, `AdminCityView`) are distinct symbols in distinct
 *   modules, so no barrel-level collision arises.
 *
 * NO COLLISION FOR `./admin-country`
 *
 *   `./admin-country` exports five names -- `AdminCountryView`,
 *   `CreateCountryInput`, `UpdateCountryInput`,
 *   `AdminCountryPickerEntry`, `EnableCountryInput`. None of them
 *   collide with any other module in this barrel.
 *
 * NO COLLISION FOR `./admin-category`
 *
 *   `./admin-category` exports exactly three names --
 *   `AdminCategoryView`, `CreateCategoryInput`,
 *   `UpdateCategoryInput`. None of them collide with any other
 *   module in this barrel:
 *
 *     - `AdminCategoryView`   -- distinct from `AdminCityView`,
 *                                `AdminCountryView`,
 *                                `AdminMediaAssetView`,
 *                                `AdminModerationView`,
 *                                `AdminPricingCatalogView`,
 *                                `AdminProviderView`, and
 *                                `AdminUserView`. The "Category"
 *                                infix names the exact resource.
 *
 *     - `CreateCategoryInput` -- distinct from `CreateCityInput`,
 *                                `CreateCountryInput`, and every
 *                                other `Create*Input` in the
 *                                package.
 *
 *     - `UpdateCategoryInput` -- distinct from `UpdateCityInput`,
 *                                `UpdateCountryInput`,
 *                                `UpdatePricingCatalogInput`, and
 *                                every other `Update*Input` in the
 *                                package.
 *
 *   NOTE: `./admin-category` IMPORTS `Category` from `./catalog`
 *   for the `extends Category` clause on `AdminCategoryView`. That
 *   is a regular `import type`, not a re-export.
 *
 *   Therefore `./admin-category` ships as a plain `export *`,
 *   matching the discipline of every module that has no collision.
 *
 * NO COLLISION FOR `./admin-pricing`
 *
 *   `./admin-pricing` exports exactly four names --
 *   `AdminPricingState`, `AdminPricingCountrySummary`,
 *   `AdminPricingCatalogView`, `UpdatePricingCatalogInput`. None of
 *   them collide with any other module in this barrel:
 *
 *     - `AdminPricingState`          -- unique identifier across the
 *                                       whole package.
 *
 *     - `AdminPricingCountrySummary` -- distinct from
 *                                       `AdminProviderSummary` and
 *                                       `AdminUserSummary`.
 *
 *     - `AdminPricingCatalogView`    -- distinct from
 *                                       `AdminCityView`,
 *                                       `AdminCountryView`,
 *                                       `AdminProviderView`, and
 *                                       `AdminUserView`.
 *
 *     - `UpdatePricingCatalogInput`  -- distinct from
 *                                       `UpdateCountryInput`,
 *                                       `UpdateCityInput`, and
 *                                       `UpdateUserInput`.
 *
 *   NOTE: `./admin-pricing` IMPORTS `CreditPackOption`,
 *   `SubscriptionTierPricing`, and `TaxConfiguration` from
 *   `./pricing`. Those are regular `import type` statements, not
 *   re-exports -- so they do NOT double-export through the barrel.
 *
 *   Therefore `./admin-pricing` ships as a plain `export *`,
 *   matching the discipline of every module that has no collision.
 *
 * NO COLLISION FOR `./admin-moderation`
 *
 *   `./admin-moderation` exports six names --
 *   `ModerationReviewDecision`, `AdminModerationStatusFilter`,
 *   `AdminModerationSummary`, `AdminModerationView`,
 *   `AdminModerationListQuery`, and a re-exported
 *   `ReviewModerationLogInput`. The five native names do not collide
 *   with any other module in this barrel:
 *
 *     - `ModerationReviewDecision`      -- derived union.
 *
 *     - `AdminModerationStatusFilter`   -- distinct from
 *                                          `AdminMediaStatusFilter`.
 *
 *     - `AdminModerationSummary`        -- distinct from
 *                                          `AdminMediaAssetSummary`,
 *                                          `AdminProviderSummary`,
 *                                          `AdminUserSummary`, and
 *                                          `AdminPricingCountrySummary`.
 *
 *     - `AdminModerationView`           -- distinct from
 *                                          `AdminMediaAssetView`,
 *                                          `AdminCityView`,
 *                                          `AdminCountryView`,
 *                                          `AdminProviderView`,
 *                                          `AdminUserView`, and
 *                                          `AdminPricingCatalogView`.
 *
 *     - `AdminModerationListQuery`      -- distinct from
 *                                          `AdminMediaListQuery`.
 *
 *   NOTE: `./admin-moderation` IMPORTS `ModerationAction`,
 *   `ModerationFinding`, `ModerationSeverity`, and
 *   `ModerationSurface` from `./moderation`. Those are regular
 *   `import type` statements, not re-exports.
 *
 *   Therefore `./admin-moderation` ships as a plain `export *`.
 *
 * NO COLLISION FOR `./admin-service`
 *
 *   `./admin-service` exports four names -- `AdminServiceSummary`,
 *   `AdminServiceView`, `CreateServiceInput`, `UpdateServiceInput`.
 *   None of them collide with any other module in this barrel:
 *
 *     - `AdminServiceSummary` -- distinct from every `Admin*View`,
 *                                `Admin*Summary`, and
 *                                `Admin*CountrySummary` by the
 *                                "Service" infix.
 *
 *     - `AdminServiceView`    -- extends `AdminServiceSummary`.
 *
 *     - `CreateServiceInput`  -- distinct from `CreateCategoryInput`,
 *                                `CreateCityInput`,
 *                                `CreateCountryInput`.
 *
 *     - `UpdateServiceInput`  -- distinct from `UpdateCategoryInput`,
 *                                `UpdateCityInput`,
 *                                `UpdateCountryInput`,
 *                                `UpdatePricingCatalogInput`.
 *
 *   NOTE: `./admin-service` IMPORTS `FormSchema` from `./catalog`
 *   and `Money` from `./currency`. Both are regular `import type`
 *   statements, not re-exports.
 *
 *   `./catalog` also exports a public `Service` type -- distinct
 *   from the admin shapes because the admin summary intentionally
 *   OMITS the heavy body fields the public `Service` carries in
 *   full.
 *
 *   Therefore `./admin-service` ships as a plain `export *`.
 *
 * NO COLLISION FOR `./admin-service-area`
 *
 *   `./admin-service-area` exports exactly ONE name --
 *   `AdminServiceAreaView`. It does not collide with any other
 *   module in this barrel:
 *
 *     - `AdminServiceAreaView` -- distinct from `AdminServiceView`
 *                                 (the parent service's detail
 *                                 shape) and from the public
 *                                 `ServiceArea` type in
 *                                 `./catalog`. The "ServiceArea"
 *                                 compound infix names the exact
 *                                 resource -- the (service, city)
 *                                 join row.
 *
 *                                 NOTE ON THE PUBLIC vs ADMIN
 *                                 `ServiceArea`: they share a root
 *                                 name but are DIFFERENT symbols
 *                                 in DIFFERENT modules with
 *                                 DIFFERENT shapes. The public
 *                                 `ServiceArea` (in `./catalog`)
 *                                 carries only the customer-
 *                                 facing fields; the admin
 *                                 `AdminServiceAreaView` carries
 *                                 the denormalized city name,
 *                                 slug, country, and city active
 *                                 state the toggle panel needs.
 *                                 Same discipline as
 *                                 `AdminCityView` vs `City` and
 *                                 `AdminServiceSummary` vs
 *                                 `Service`.
 *
 *   NOTE: `./admin-service-area` has NO IMPORTS. It is a pure
 *   interface file -- no cross-module type dependencies. The
 *   absence of even a single `import type` is deliberate: the
 *   denormalized city fields (`cityName`, `citySlug`,
 *   `cityCountryName`, `cityCountryCode`, `cityIsActive`) are
 *   rendered as plain strings and booleans on the wire, NOT as a
 *   nested `City` or `Country` object. That keeps the payload flat,
 *   avoids a second join on the frontend, and matches the pattern
 *   `AdminCityView` uses for its own `countryName` / `countryCode`
 *   denormalization.
 *
 *   Therefore `./admin-service-area` ships as a plain `export *`,
 *   matching the discipline of every module that has no collision.
 *
 * ALPHABETICAL NOTE FOR `./admin-banner`
 *
 *   `./admin-banner` sorts BEFORE `./admin-category`:
 *
 *     "admin-banner" vs "admin-category" -- shared "admin-" prefix
 *     (6 chars), then position 6 differs: 'b' (98) < 'c' (99) ->
 *     "admin-banner" < "admin-category".
 *
 *   It therefore sorts before EVERY other `./admin-*` entry in this
 *   barrel, and before `./api` for the same reason every `./admin-*`
 *   entry does ('d' (100) < 'p' (112) after the shared leading 'a').
 *   The line is placed FIRST in the export block to keep the
 *   alphabetical discipline this header promises.
 *
 * ALPHABETICAL NOTE FOR `./admin-category`
 *
 *   `./admin-category` sorts AFTER `./admin-banner` (see the note
 *   above) and BEFORE `./admin-city`:
 *
 *     "admin-banner" vs "admin-category" -- position 6: 'b' (98) <
 *     'c' (99) -> "admin-banner" < "admin-category".
 *
 *     "admin-category" vs "admin-city" -- shared "admin-c" prefix,
 *     then position 7 differs: 'a' (97) < 'i' (105) ->
 *     "admin-category" < "admin-city".
 *
 *   The line is placed after `./admin-banner` and before
 *   `./admin-city`.
 *
 * ALPHABETICAL NOTE FOR `./admin-city`
 *
 *   `./admin-city` sorts AFTER `./admin-category` and BEFORE
 *   `./admin-country` ("admin-city" < "admin-country" -- compare
 *   character by character after the shared "admin-c" prefix: 'i'
 *   (105) < 'o' (111)). The line is placed after
 *   `./admin-category` and before `./admin-country` to keep the
 *   alphabetical discipline this header promises.
 *
 * ALPHABETICAL NOTE FOR `./admin-country`
 *
 *   `./admin-country` sorts AFTER `./admin-city` and BEFORE
 *   `./admin-media`:
 *
 *     "admin-city" vs "admin-country" -- position 7: 'i' (105) <
 *     'o' (111) -> "admin-city" < "admin-country".
 *
 *     "admin-country" vs "admin-media" -- position 7: 'c' (99) <
 *     'm' (109) -> "admin-country" < "admin-media".
 *
 *   The line is placed after `./admin-city` and before
 *   `./admin-media`.
 *
 * ALPHABETICAL NOTE FOR `./admin-media`
 *
 *   `./admin-media` sorts AFTER `./admin-country` and BEFORE
 *   `./admin-moderation`:
 *
 *     "admin-country" vs "admin-media" -- position 7: 'c' (99) <
 *     'm' (109) -> "admin-country" < "admin-media".
 *
 *     "admin-media" vs "admin-moderation" -- shared "admin-m"
 *     prefix (7 chars), then position 7 differs: 'e' (101) < 'o'
 *     (111) -> "admin-media" < "admin-moderation".
 *
 *   The line is placed after `./admin-country` and before
 *   `./admin-moderation`.
 *
 * ALPHABETICAL NOTE FOR `./admin-moderation`
 *
 *   `./admin-moderation` sorts AFTER `./admin-media` and BEFORE
 *   `./admin-pricing`:
 *
 *     "admin-media" vs "admin-moderation" -- position 7: 'e' (101)
 *     < 'o' (111) -> "admin-media" < "admin-moderation".
 *
 *     "admin-moderation" vs "admin-pricing" -- position 7: 'm'
 *     (109) < 'p' (112) -> "admin-moderation" < "admin-pricing".
 *
 *   The line is placed after `./admin-media` and before
 *   `./admin-pricing`.
 *
 * ALPHABETICAL NOTE FOR `./admin-pricing`
 *
 *   `./admin-pricing` sorts AFTER `./admin-moderation` and BEFORE
 *   `./admin-provider`:
 *
 *     "admin-moderation" vs "admin-pricing" -- position 7: 'm'
 *     (109) < 'p' (112) -> "admin-moderation" < "admin-pricing".
 *
 *     "admin-pricing" vs "admin-provider" -- shared "admin-pr"
 *     prefix, then position 9 differs: 'i' (105) in "pricing" < 'o'
 *     (111) in "provider".
 *
 *   The line is placed after `./admin-moderation` and before the
 *   selective re-export of `./admin-provider`.
 *
 * ALPHABETICAL NOTE FOR `./admin-provider`
 *
 *   `./admin-provider` sorts BEFORE `./admin-service` and
 *   `./admin-user`:
 *
 *     "admin-provider" vs "admin-service" -- position 7: 'p' (112)
 *     < 's' (115) -> "admin-provider" < "admin-service".
 *
 *     "admin-provider" vs "admin-user" -- position 7: 'p' (112) <
 *     'u' (117) -> "admin-provider" < "admin-user".
 *
 *   The line is placed after `./admin-pricing` and before
 *   `./admin-service`.
 *
 * ALPHABETICAL NOTE FOR `./admin-service`
 *
 *   `./admin-service` sorts AFTER `./admin-provider` and BEFORE
 *   `./admin-service-area`:
 *
 *     "admin-provider" vs "admin-service" -- position 7: 'p' (112)
 *     < 's' (115) -> "admin-provider" < "admin-service".
 *
 *     "admin-service" vs "admin-service-area" -- "admin-service"
 *     is a STRICT PREFIX of "admin-service-area". In standard string
 *     comparison, a shorter prefix sorts BEFORE the longer string
 *     that extends it. So "admin-service" < "admin-service-area".
 *
 *   The line is placed after the selective re-export of
 *   `./admin-provider` and before `./admin-service-area`.
 *
 * ALPHABETICAL NOTE FOR `./admin-service-area`
 *
 *   `./admin-service-area` sorts AFTER `./admin-service` (the
 *   shorter prefix, see the note above) and BEFORE `./admin-user`:
 *
 *     "admin-service-area" vs "admin-user" -- position 7: 's' (115)
 *     < 'u' (117) -> "admin-service-area" < "admin-user".
 *
 *   The line is placed after `./admin-service` and before
 *   `./admin-user`.
 *
 * ALPHABETICAL NOTE FOR `./admin-user`
 *
 *   `./admin-user` sorts BEFORE `./api` ("ad" < "ap" -- compare
 *   character by character: 'd' (100) < 'p' (112) after the shared
 *   'a'). The line is placed after `./admin-service-area` and
 *   before `./api` to keep the alphabetical discipline this header
 *   promises.
 *
 * ALPHABETICAL NOTE FOR `./city-catalog`
 *
 *   `./city-catalog` sorts AFTER `./catalog` and BEFORE `./currency`:
 *
 *     "catalog" vs "city-catalog" -- position 2 differs: 'a' (97)
 *     < 'i' (105) -> "catalog" < "city-catalog".
 *
 *     "city-catalog" vs "currency" -- position 2 differs: 'i' (105)
 *     < 'u' (117) -> "city-catalog" < "currency".
 *
 *   The line is placed after `./catalog` and before `./currency`.
 *
 * ALPHABETICAL NOTE FOR `./pricing`
 *
 *   `./pricing` sorts between `./platform-config` and `./provider`
 *   ("platform" < "pricing" < "provider").
 *
 * ALPHABETICAL NOTE FOR `./page`
 *
 *   `./page` sorts between `./notification` and `./payment`
 *   ("notification" < "page" < "payment").
 */

export * from './admin-banner';
export * from './admin-category';
export * from './admin-city';
export * from './admin-country';
export * from './admin-media';
export * from './admin-moderation';
export * from './admin-pricing';

// Selective re-export -- see "COLLISION RESOLUTION FOR
// ./admin-provider" above. `ProviderStatus` is intentionally omitted
// here and continues to resolve to the union exported by
// `./provider`. Every other symbol from `./admin-provider` is
// re-exported unchanged.
export type {
  ProviderVerificationStatus,
  ProviderLocation,
  AdminProviderSummary,
  AdminProviderView,
  RejectVerificationInput,
} from './admin-provider';

export * from './admin-service';
export * from './admin-service-area';
export * from './admin-user';
export * from './api';
export * from './auth';
export * from './cart';
export * from './catalog';
export * from './city-catalog';
export * from './currency';
export * from './events';
export * from './geo';
export * from './matching';
export * from './media';
export * from './moderation';
export * from './notification';
export * from './page';
export * from './payment';
export * from './platform-config';
export * from './pricing';
export * from './provider';
export * from './queues';
export * from './quotation';
export * from './quote-request';
export * from './review';
export * from './subscription';