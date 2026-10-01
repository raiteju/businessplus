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
 * NO COLLISION FOR `./admin-country`
 *
 *   `./admin-country` exports exactly four names -- `AdminCountryView`,
 *   `CreateCountryInput`, `UpdateCountryInput`, and (transitively,
 *   via `export type` on the `import` in the source file, none).
 *   None of them collide with any other module in this barrel.
 *
 *   Therefore `./admin-country` ships as a plain `export *`,
 *   matching the discipline of every module that has no collision.
 *   If a future module introduces a name that collides -- say a
 *   hypothetical `CountryView` in `./geo` -- this line gets the
 *   same selective-export treatment as `./admin-provider`, and the
 *   collision resolution goes in a new header note here.
 *
 * ALPHABETICAL NOTE FOR `./admin-country`
 *
 *   `./admin-country` sorts BEFORE `./admin-provider` ("admin-country"
 *   < "admin-provider" -- compare character by character after the
 *   shared "admin-" prefix: 'c' (99) < 'p' (112)). It also sorts
 *   before `./api` for the same reason both `./admin-*` entries do
 *   ('d' (100) < 'p' (112) after the shared leading 'a'). The line
 *   is placed first to keep the alphabetical discipline this header
 *   promises.
 *
 * ALPHABETICAL NOTE FOR `./admin-provider`
 *
 *   `./admin-provider` sorts BEFORE `./admin-user` ("admin-provider"
 *   < "admin-user" -- compare character by character after the shared
 *   "admin-" prefix: 'p' (112) < 'u' (117)). It also sorts before
 *   `./api` for the same reason `./admin-user` does. The line is
 *   placed after `./admin-country` and before `./admin-user` to keep
 *   the alphabetical discipline this header promises.
 *
 * ALPHABETICAL NOTE FOR `./admin-user`
 *
 *   `./admin-user` sorts BEFORE `./api` ("ad" < "ap" -- compare
 *   character by character: 'd' (100) < 'p' (112) after the shared
 *   'a'). The line is placed after `./admin-provider` and before
 *   `./api` to keep the alphabetical discipline this header promises.
 *
 * ALPHABETICAL NOTE FOR `./pricing`
 *
 *   `./pricing` sorts between `./platform-config` and `./provider`
 *   ("platform" < "pricing" < "provider" -- compare character by
 *   character: pla < pri < pro). The line is placed there to keep
 *   the alphabetical discipline the file header promises.
 *
 * ALPHABETICAL NOTE FOR `./page`
 *
 *   `./page` sorts between `./notification` and `./payment`
 *   ("notification" < "page" < "payment" -- compare character by
 *   character: n < p, then within the p-prefix pair, ga < ya
 *   because 'g' (103) < 'y' (121)). The line is placed there to
 *   keep the alphabetical discipline the file header promises.
 */

export * from './admin-country';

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

export * from './admin-user';
export * from './api';
export * from './auth';
export * from './cart';
export * from './catalog';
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