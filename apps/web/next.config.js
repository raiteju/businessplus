/**
 * @businessplus/web — Next.js configuration
 *
 * Minimal. Only what the current slice actually needs.
 *
 * ═════════════════════════════════════════════════════════════════════
 * `typedRoutes` — DEFERRED
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `typedRoutes` makes `Link href` a compile-time check against the
 *   actual route tree. It is a genuine win — a typo'd href becomes a
 *   build error instead of a 404 in production.
 *
 *   But it can only type-check what EXISTS. The marketing header
 *   (File 14.7) links to `/login`, `/register`, `/cart`, `/catalog`,
 *   `/blog`, and `/faq` — none of which exist yet. Enabling typed
 *   routes today would make every one of those links fail typecheck.
 *
 *   The pragmatic posture: disable now, re-enable once the target
 *   pages ship. One line to flip back on. In the interim, the header
 *   uses plain `<a href>` tags (see `MarketingHeader.tsx` header
 *   comment) — they render identically to `<Link>` for the current
 *   static-markup case; the client-side navigation optimization lands
 *   when typed routes are re-enabled and the destinations exist.
 *
 * ═════════════════════════════════════════════════════════════════════
 * `transpilePackages` — WHY IT IS CRITICAL
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The three `@businessplus/*` workspaces ship RAW TypeScript SOURCE.
 *   Their `package.json` files declare `"main": "./src/index.ts"`.
 *   Without this entry, the first `import { ... } from
 *   '@businessplus/ui-tokens/...'` fails at bundle time with
 *   "unexpected token" — SWC sees raw TS and has not been told to
 *   transform it.
 *
 * ═════════════════════════════════════════════════════════════════════
 * `reactStrictMode` — EXPLICIT, NOT DEFAULT
 * ═════════════════════════════════════════════════════════════════════
 *
 *   React 19's strict mode double-invokes effects in development to
 *   surface missing cleanup functions and stale closures before they
 *   become production bugs. No production effect — the double-invoke
 *   only happens in `next dev`.
 */

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,

  transpilePackages: [
    '@businessplus/shared-types',
    '@businessplus/shared-config',
    '@businessplus/ui-tokens',
  ],

  // `experimental.typedRoutes` — deferred until the marketing header's
  // link destinations all exist. See the file header for the full
  // reasoning. Re-enable by adding:
  //
  //   experimental: { typedRoutes: true },

  // Next.js 16.2+ prints every Server Function call WITH its arguments in
  // the dev terminal -- e.g. signIn(email, password). Passwords must never
  // reach a log, so this is off. Request lines (GET / POST) still log.
  logging: {
    serverFunctions: false,
  },
};

export default nextConfig;