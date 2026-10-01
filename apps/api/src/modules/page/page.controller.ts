/**
 * @businessplus/api -- page controller (HTTP layer, PUBLIC read)
 *
 * Thin HTTP adapter over `page.service.ts` for the ONE public
 * endpoint this module exposes:
 *
 *   GET /api/v1/pages/:slug    (PUBLIC -- no authenticate middleware)
 *
 * The admin CRUD surface (list, detail, create, update, publish,
 * unpublish, rename, delete) lives in `admin-page.controller.ts` --
 * a sibling file, not this one. Splitting them mirrors the split
 * the codebase already uses for the matching admin surface
 * (`matching.admin.controller.ts`), and it makes the security
 * boundary greppable: every handler in THIS file is public by
 * definition; every handler in the admin file is behind
 * `authenticate + authorize('admin')`.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY ONLY ONE ENDPOINT HERE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The public CMS surface is deliberately minimal. The frontend's
 *   catch-all route (`app/(marketing)/[...slug]/page.tsx`) renders
 *   any published page by fetching exactly one thing: the page
 *   whose slug matches the URL. There is no public "list all pages"
 *   endpoint, no public "search pages", no public "recently
 *   published" feed.
 *
 *   Those endpoints do not exist because no caller needs them. The
 *   footer (`SiteFooter.tsx`) already knows its 10 link slugs
 *   statically -- it renders `<Link href="/legal/terms">` because
 *   it was written with those hrefs, not because it fetched a list.
 *   A future sitemap.xml generator would be the first caller that
 *   needs a public "list of published slugs" endpoint; add it then,
 *   not now. Adding it speculatively would expose a public
 *   enumeration surface that has no consumer and no rate-limit
 *   policy.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY THE READ IS UNGATED (NO `authenticate` MIDDLEWARE)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   These are the platform's legal and informational pages: Terms
 *   of Use, Privacy Policy, About, FAQ, Help. They must be readable
 *   by anonymous visitors, search engine crawlers, and social
 *   preview fetchers. Auth-gating them would:
 *
 *     - Break SEO entirely (crawlers do not authenticate)
 *     - Break social share previews (WhatsApp, Slack, Twitter all
 *       fetch the URL anonymously to build the card)
 *     - Break the "sign up" flow (a prospective user must be able
 *       to read the Terms before creating an account)
 *
 *   The endpoint is public by design. The service returns only
 *   pages with `status: 'published'` -- draft content never crosses
 *   this boundary, by construction.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY A MISSING OR DRAFT PAGE BOTH RETURN 404
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The service distinguishes the two cases internally (a missing
 *   page has no document; a draft page has a document with
 *   `status: 'draft'`), but the CONTROLLER collapses both into a
 *   single 404 response.
 *
 *   Why: distinguishing them leaks the existence of draft content.
 *   An attacker who guesses a draft slug ("/legal/new-policy-2027")
 *   could learn that a page is being prepared for that URL by
 *   observing a 403 vs a 404. That is a low-severity but real
 *   information disclosure, and it has no upside -- a legitimate
 *   anonymous reader has no use for the distinction.
 *
 *   Same reasoning the codebase applies to foreign Orders and
 *   Quotations: ownership/visibility violations look identical to
 *   "does not exist" from the outside.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY THE SLUG IS URL-ENCODED IN THE WIRE PATH
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The wire contract permits nested slugs: `legal/terms`,
 *   `help/posting-policy`. A naive Express route
 *   `GET /pages/:slug` would only match the FIRST segment
 *   (`/pages/legal` matches, `/pages/legal/terms` does not,
 *   because Express stops the param at the next `/`).
 *
 *   Two solutions exist:
 *
 *     1. A wildcard route `GET /pages/*` that captures the rest of
 *        the path as a raw string. Works, but the wildcard syntax
 *        changed between Express 4 and 5 and the captured value
 *        arrives un-decoded (`legal%2Fterms`), forcing an explicit
 *        `decodeURIComponent` call.
 *
 *     2. A single `:slug` param with the slash URL-encoded on the
 *        wire: `/pages/legal%2Fterms`. Express decodes `%2F` back
 *        to `/` in the param value. `req.params.slug` reads
 *        `'legal/terms'` unchanged.
 *
 *   Solution 2 is used here. It matches the codebase's existing
 *   convention of "one param, one value" (see how payment's
 *   `:orderId` works) and it keeps the route declarative. The
 *   frontend fetch helper (`lib/pages.ts`) is responsible for the
 *   encode step; every caller goes through that helper.
 *
 *   The route is therefore written as `'/pages/:slug'` (Express
 *   handles the decode transparently), and this file's param reader
 *   does no manual decoding -- it reads the already-decoded value.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY NO CACHING (TODAY)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   See the service's file header. The service does no caching; the
 *   controller does not either. When a cache is added, it belongs
 *   in the service (where it can be invalidated on write). A
 *   controller-level HTTP cache (Cache-Control header) is a
 *   separate, orthogonal concern -- it will be added when the
 *   frontend catch-all route's `revalidate` policy is tuned.
 *
 *   Today the frontend uses React/Next's own server-side caching
 *   on the fetch, which is sufficient for the launch traffic
 *   profile.
 *
 * ═════════════════════════════════════════════════════════════════════
 * RESPONSE ENVELOPE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Uses `sendSuccess` like every other read endpoint in the
 *   codebase. The response body is `{ success: true, data: PageView,
 *   message: 'Page fetched' }` -- the standard envelope, no
 *   variations. The frontend's fetch helper unwraps `.data` and
 *   returns the `PageView` directly to the Server Component.
 */

import { z } from 'zod';

import { asyncHandler } from '../../shared/core/asyncHandler';
import { sendSuccess } from '../../shared/core/ApiResponse';
import { ApiError } from '../../shared/core/ApiError';

import * as pageService from './page.service';

import type { RequestHandler } from 'express';

// ---------------------------------------------------------------------
// Schemas -- exported for the routes file to wire into validation
// middleware
// ---------------------------------------------------------------------

/**
 * `:slug` path param for `GET /pages/:slug`.
 *
 * The regex is deliberately permissive: it accepts any non-empty
 * string up to 200 characters, INCLUDING characters that would be
 * invalid in a slug. The service validates the format at WRITE time
 * (see `page.service.ts`'s `assertValidSlug`); at READ time, an
 * invalid slug simply matches no document and produces a natural
 * 404. The controller's validation exists ONLY to reject obviously
 * malformed inputs before they reach the DB layer.
 *
 * Why 200: matches the schema's `maxlength: [200, ...]` on the
 * `slug` field. A slug longer than 200 characters cannot possibly
 * match a real document, but a caller sending a 10 MB string as a
 * slug would waste DB query-planning cycles. The 200 cap is a cheap
 * upstream guard, not a business rule.
 *
 * Why not a strict slug regex here: the format is POLICY (see the
 * service's header on this), and the read path should not enforce
 * policy that the write path already guarantees. If a future
 * migration introduces a document with a slug that predates the
 * current format rules, the read path must still be able to fetch
 * it -- enforcing the format at read time would silently 404 a
 * legitimately-existing page.
 */
export const pageSlugParamSchema = z.object({
  slug: z.string().trim().min(1).max(200),
});

type PageSlugParam = z.infer<typeof pageSlugParamSchema>;

// ---------------------------------------------------------------------
// Param readers
// ---------------------------------------------------------------------

/**
 * Read and unwrap the `:slug` path param.
 *
 * Express decodes `%2F` back to `/` before this runs, so a request
 * to `/pages/legal%2Fterms` arrives here as `{ slug: 'legal/terms' }`.
 * See the file header "WHY THE SLUG IS URL-ENCODED IN THE WIRE PATH"
 * for the full rationale on that design.
 *
 * The cast mirrors the pattern in `payment.controller.ts`
 * (`req.params as PaymentOrderIdParam`). The Zod schema above is the
 * runtime validation; the cast is the compile-time shape. Both come
 * from the same source of truth.
 */
function readSlugParam(req: { params: unknown }): PageSlugParam {
  return req.params as PageSlugParam;
}

// ---------------------------------------------------------------------
// Handlers -- public read
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/pages/:slug`
 *
 * Fetch a PUBLISHED page by its slug. PUBLIC -- no auth middleware.
 * See the file header "WHY THE READ IS UNGATED".
 *
 * Returns 200 with the `PageView` on success. Returns 404 with code
 * `PAGE_NOT_FOUND` when:
 *
 *   - No page exists at the given slug, OR
 *   - A page exists but is a draft.
 *
 * The two cases are indistinguishable to the caller by design --
 * see the file header "WHY A MISSING OR DRAFT PAGE BOTH RETURN 404".
 *
 * The response's `updatedBy` field is REDACTED to `null`. The
 * service does the redaction (see `page.service.ts`'s
 * `getPublishedPageBySlug` passing `{ redactUpdatedBy: true }`); this
 * controller does not touch the response body beyond forwarding it
 * to `sendSuccess`.
 *
 * No query params. No body. The slug is the entire input.
 */
export const getPageBySlug: RequestHandler = asyncHandler(
  async (req, res) => {
    const { slug } = readSlugParam(req);

    const page = await pageService.getPublishedPageBySlug(slug);

    if (page === null) {
      throw ApiError.notFound('Page not found.', {
        code: 'PAGE_NOT_FOUND',
      });
    }

    sendSuccess(res, page, 'Page fetched');
  },
);