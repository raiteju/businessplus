/**
 * @businessplus/shared-types — barrel export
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
 *   3. `export *` keeps the barrel in lockstep with the folder — a
 *      missing re-export is a visible gap in this list, not a silent
 *      one buried in a 500-line import block elsewhere.
 *
 * Rules for adding a file:
 *
 *   - Add ONE `export * from './<basename>';` line here.
 *   - Keep the list alphabetical — makes collisions easy to spot and
 *     diffs clean.
 *   - If two modules export the same name (a real collision),
 *     switch the offender to selective re-exports:
 *       `export { TypeA, TypeB } from './offender';`
 *     and document why the name was shadowed.
 *
 * `index.ts` is NOT in this list — a barrel never re-exports itself.
 *
 * ALPHABETICAL NOTE FOR `./pricing`
 *
 *   `./pricing` sorts between `./platform-config` and `./provider`
 *   ("platform" < "pricing" < "provider" — compare character by
 *   character: pla < pri < pro). The line is placed there to keep
 *   the alphabetical discipline the file header promises.
 */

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
export * from './payment';
export * from './platform-config';
export * from './pricing';
export * from './provider';
export * from './queues';
export * from './quotation';
export * from './quote-request';
export * from './review';
export * from './subscription';