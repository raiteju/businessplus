/**
 * @businessplus/shared-types -- barrel export
 *
 * Re-exports every contract module so consumers import from the
 * package root rather than deep paths:
 *
 *   import type { LeadState, ProviderProfileView } from '@businessplus/shared-types';
 *
 * COLLISION RESOLUTION FOR `./admin-provider`
 *
 *   `./admin-provider` and `./provider` both export a type named
 *   `ProviderStatus`. Under `export *` from both, TypeScript reports
 *   an ambiguous re-export at the barrel. Resolved by switching the
 *   NEWER module (`./admin-provider`) to a selective
 *   `export type { ... }` that omits `ProviderStatus`; the SHIPPED
 *   module (`./provider`) keeps its `export *` and remains the
 *   canonical source of `ProviderStatus`.
 */

export * from './admin-banner';
export * from './admin-category';
export * from './admin-city';
export * from './admin-country';
export * from './admin-media';
export * from './admin-moderation';
export * from './admin-pricing';

// Selective re-export -- `ProviderStatus` is intentionally omitted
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
export * from './blog';
export * from './cart';
export * from './catalog';
export * from './city-catalog';
export * from './currency';
export * from './events';
export * from './geo';
export * from './homepage-config';
export * from './matching';
export * from './media';
export * from './moderation';
export * from './notification';
export * from './page';
export * from './payment';
export * from './platform-config';
export * from './phone';
export * from './pricing';
export * from './provider';
export * from './queues';
export * from './quotation';
export * from './quote-request';
export * from './review';
export * from './subscription';