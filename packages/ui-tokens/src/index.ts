/**
 * @businessplus/ui-tokens — barrel export
 *
 * Root entry point for `@businessplus/ui-tokens`. Consumers in shared code
 * (workspace-agnostic utilities, theme providers, storybook decorators)
 * import from here. Platform-specific consumers SHOULD import from the
 * subpath instead to avoid pulling the opposite platform's projector:
 *
 *   Next.js web:  '@businessplus/ui-tokens/tokens'
 *                 '@businessplus/ui-tokens/web.css'
 *   React Native: '@businessplus/ui-tokens/tokens'
 *                 '@businessplus/ui-tokens/native'
 *
 * Contract:
 *  - The root barrel re-exports ONLY `./tokens` — the platform-agnostic
 *    layer. It intentionally does NOT re-export `./web.css` or `./native`,
 *    which would force every consumer to pull both projections.
 *  - No renaming, no aliasing, no cross-module merging. If two token
 *    modules ever collide on an identifier, resolve it at the source.
 *  - Zero runtime code beyond re-exports. No side effects.
 */

export * from './tokens';