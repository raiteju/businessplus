/**
 * @businessplus/web -- server-side page fetcher (public Content CMS)
 *
 * Thin wrapper over `apiFetch` for the ONE public CMS endpoint:
 *
 *   GET /api/v1/pages/:slug
 *
 * Adds exactly two things that `apiFetch` deliberately does not:
 *
 *   1. URL-encodes the slug so nested paths (`legal/terms`) reach
 *      the API as a single path segment. See "WHY WE ENCODE THE
 *      SLASH" below.
 *
 *   2. Translates an HTTP 404 into `null` -- a legitimate "no page
 *      here" outcome, not an exception. Every other error (network
 *      failure, timeout, 5xx, malformed response) propagates so the
 *      caller can render an error boundary or bubble up to
 *      Next.js's default error UI.
 *
 * ---------------------------------------------------------------------
 * WHY WE ENCODE THE SLASH
 * ---------------------------------------------------------------------
 *
 *   The wire contract permits nested slugs (`legal/terms`,
 *   `help/posting-policy`) because they read like URL paths. But
 *   the API's route is `GET /pages/:slug`, and Express's `:slug`
 *   param matches exactly one path segment -- a raw `/` in the URL
 *   would be interpreted as a segment boundary, not part of the
 *   slug.
 *
 *   The convention (documented in `page.controller.ts`'s header)
 *   is that the frontend URL-encodes the `/` as `%2F` on the wire.
 *   Express decodes `%2F` back to `/` before invoking the handler,
 *   so `req.params.slug` reads `'legal/terms'` -- the correct
 *   value.
 *
 *   `encodeURIComponent('legal/terms')` produces `'legal%2Fterms'`,
 *   which is exactly what we send. Note that `encodeURIComponent`
 *   also encodes spaces, `#`, `?`, and other path-significant
 *   characters -- so a slug like `faq v2` (which the API would
 *   reject at write time anyway, since slugs cannot contain spaces)
 *   would still arrive as a valid URL rather than a malformed one.
 *
 * ---------------------------------------------------------------------
 * WHY 404 BECOMES null, NOT A THROW
 * ---------------------------------------------------------------------
 *
 *   Every page URL a visitor types could be wrong. A typo, an
 *   inbound link from an old marketing email, a search-engine
 *   guess. "This URL does not resolve to a published page" is the
 *   NORMAL case for a public read, not an exception.
 *
 *   Returning `null` lets the caller (`app/(marketing)/[...slug]/
 *   page.tsx`) decide what to do:
 *
 *     if (page === null) notFound();   // Next.js 404 UI
 *
 *   If this function threw on 404, every caller would need a
 *   `try/catch` whose only job was to distinguish 404 from a real
 *   error -- which is exactly the branching this helper exists to
 *   avoid.
 *
 *   The API also returns 404 for DRAFT pages (the visibility rule
 *   from `page.controller.ts` -- draft existence is not disclosed
 *   to anonymous readers). This helper does not distinguish the
 *   two cases, because the CALLER should not either: both mean "no
 *   published page here."
 *
 * ---------------------------------------------------------------------
 * CACHING -- 60-SECOND REVALIDATE
 * ---------------------------------------------------------------------
 *
 *   CMS pages change rarely (a legal revision, a copy tweak) and
 *   are read often (every footer link click). A short cache window
 *   is the right default: it takes load off the API on the
 *   hot path, and an operator's edit shows up within a minute.
 *
 *   `revalidate: 60` (seconds) is the cache directive. Next.js's
 *   own Server Component cache handles the rest -- no custom cache
 *   layer, no Redis, no tag-based invalidation.
 *
 *   FUTURE IMPROVEMENT: when the admin console ships, publishing a
 *   page should call Next.js's `revalidateTag` on a per-page tag
 *   (`page:<slug>`) so edits go live instantly. That is a
 *   backend-to-frontend callback, which does not exist yet. For
 *   now, 60 seconds is the correct tradeoff for the launch.
 *
 *   WHY NOT `no-store`: `api.ts` defaults to `no-store` for
 *   per-user data (cart, orders, reviews/me), where caching across
 *   users would be a security bug. Pages are the OPPOSITE case --
 *   entirely public, identical for every visitor. Caching them is
 *   the whole point.
 *
 * ---------------------------------------------------------------------
 * CONSUMERS
 * ---------------------------------------------------------------------
 *
 *   `app/(marketing)/[...slug]/page.tsx` -- the catch-all route
 *   that renders any published page. This is the ONLY consumer
 *   today.
 *
 *   The footer (`SiteFooter.tsx`) currently hardcodes its 10 link
 *   titles and does NOT use this module. When the footer is
 *   upgraded to fetch titles dynamically (a post-launch polish),
 *   it will either import this helper or a batch variant. Not
 *   built speculatively -- add the batch variant when the caller
 *   appears.
 */

import { ApiError, apiFetch } from './api';

import type { PageView } from '@businessplus/shared-types';

/**
 * Fetch a published CMS page by slug. Returns `null` when no
 * PUBLISHED page exists at the given slug (including the case of a
 * DRAFT page, which the API treats as 404 for anonymous readers).
 *
 * THROWS `ApiError` for every other failure -- network drop,
 * timeout, 5xx, malformed response. Callers who want to render an
 * error boundary around the fetch should not catch here; the
 * exception is the correct signal.
 *
 * @param slug - the URL path relative to the frontend route. May
 *               contain `/` (nested slugs like `legal/terms`).
 *               Will be URL-encoded for the wire -- see "WHY WE
 *               ENCODE THE SLASH" in the file header.
 */
export async function fetchPublishedPageBySlug(
  slug: string,
): Promise<PageView | null> {
  try {
    const page = await apiFetch<PageView>(
      `/pages/${encodeURIComponent(slug)}`,
      {
        cache: 'force-cache',
        next: { revalidate: 60 },
      },
    );
    return page;
  } catch (err) {
    // A 404 is a valid state ("no page at this URL"). Every other
    // failure is a genuine error and must propagate.
    if (err instanceof ApiError && err.status === 404) {
      return null;
    }
    throw err;
  }
}