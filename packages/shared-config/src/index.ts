/**
 * @businessplus/shared-config — barrel export
 *
 * Single entry point for all runtime configuration constants shared across
 * the BusinessPlus monorepo (API, worker, web, mobile).
 *
 * Contract:
 *  - This package is runtime code. Consumers `import { X } from
 *    '@businessplus/shared-config'` — never reach into `src/` paths.
 *  - Types live in `@businessplus/shared-types`. This package depends on
 *    shared-types, never the reverse.
 *  - Every export here is a `const` value, `as const` literal, or a pure
 *    function. No I/O, no side effects, no environment reads.
 *  - Sub-barrels are flat — no nested re-exports, no renaming, no aliasing.
 *    If two modules ever collide on an identifier, resolve the collision at
 *    the source module, not here.
 */

export * from './constants';
export * from './currency-config';
export * from './matching-weights';
export * from './tier-limits';
export * from './platform-modes';
export * from './pagination';
export * from './moderation-patterns';