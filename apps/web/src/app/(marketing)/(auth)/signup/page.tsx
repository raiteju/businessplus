/**
 * @businessplus/web -- /signup redirect
 *
 * Redirects `/signup` to `/register`. Two URLs, one destination --
 * catches both spelling conventions a user might type from memory.
 *
 * ---------------------------------------------------------------------
 * WHY A REDIRECT, NOT A SECOND PAGE
 * ---------------------------------------------------------------------
 *
 *   `/signup` and `/register` would render identical content if we
 *   built both. Duplicating the page means:
 *
 *     - Two files to keep in sync when the register subview changes.
 *     - Two URLs competing in search results for the same query.
 *     - Ambiguity about which is the "canonical" register URL.
 *
 *   A 307 redirect from `/signup` to `/register` gives users the
 *   URL they expect without the maintenance burden. Search engines
 *   treat the redirect as an alias and consolidate ranking signals
 *   on the target URL.
 *
 * ---------------------------------------------------------------------
 * WHY 307 (PERMANENT), NOT 302 (TEMPORARY)
 * ---------------------------------------------------------------------
 *
 *   Next.js's `redirect()` throws a special error that the framework
 *   converts into a 307 response by default. `permanentRedirect()`
 *   would send a 308 (the permanent-redirect variant of 307).
 *
 *   Why `redirect()` / 307 rather than `permanentRedirect()` / 308:
 *
 *     - 307 preserves the HTTP method across the redirect. 308 also
 *       does, but 307 is more universally supported by older clients
 *       and crawlers. Both are safe for GET-only URLs like this one.
 *
 *     - We are not 100% certain `/signup` will always be an alias.
 *       If a future product decision says "/signup is the canonical
 *       URL and /register is the alias", reversing the redirect is a
 *       two-file change. A 307 does not get baked into browsers and
 *       CDNs the way a 308 can, so reversing is cheap.
 *
 *   The practical difference between 307 and 308 for a GET-only
 *   redirect is negligible. `redirect()` is the codebase-standard
 *   import; sticking with it keeps consistency.
 *
 * ---------------------------------------------------------------------
 * WHY THE `(auth)` ROUTE GROUP
 * ---------------------------------------------------------------------
 *
 *   Placing this file inside `(marketing)/(auth)/signup/` means the
 *   redirect inherits the deep-blue shell from the `(auth)` layout.
 *   The user sees a brief branded-blue frame before the browser
 *   follows the redirect -- a fraction of a second on a fast
 *   connection, but the alternative (a white flash) would be
 *   jarring.
 *
 *   It also keeps the file next to its sibling `/login` and
 *   `/register` pages, so the whole auth URL surface lives in one
 *   directory.
 *
 * ---------------------------------------------------------------------
 * SERVER COMPONENT
 * ---------------------------------------------------------------------
 *
 *   `redirect()` is a Server Component-only API. The function
 *   throws, so no JSX is returned. This file is unreachable by the
 *   client bundle -- the redirect happens during RSC rendering, on
 *   the server.
 *
 * ---------------------------------------------------------------------
 * NO METADATA
 * ---------------------------------------------------------------------
 *
 *   A redirect page never renders. Adding `export const metadata`
 *   would be dead code -- the target page's metadata is what ends
 *   up in the browser tab.
 */

import { redirect } from 'next/navigation';

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default function SignupPage() {
  redirect('/register');
}