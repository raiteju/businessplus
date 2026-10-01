/**
 * @businessplus/web -- CMS page catch-all renderer
 *
 * Renders any published Page document whose slug matches the URL.
 * This is the route that turns the ten CMS-seeded footer links from
 * 404s into live pages.
 *
 * EXAMPLES
 *
 *   URL                  -> params.slug       -> API call
 *   /about               -> ['about']         -> GET /pages/about
 *   /legal/terms         -> ['legal','terms'] -> GET /pages/legal%2Fterms
 *   /help/posting-policy -> ['help','posting-policy']
 *                                              -> GET /pages/help%2Fposting-policy
 *
 * ---------------------------------------------------------------------
 * WHY THIS ROUTE IS A REQUIRED CATCH-ALL (not [[...slug]])
 * ---------------------------------------------------------------------
 *
 *   Next.js offers two catch-all forms:
 *
 *     [...slug]   -- REQUIRED catch-all. Matches /a, /a/b, /a/b/c,
 *                    but NOT the bare root /. The `slug` param is
 *                    always present, and always an array of at
 *                    least one segment.
 *
 *     [[...slug]] -- OPTIONAL catch-all. Also matches the bare root
 *                    /. The `slug` param is `undefined` for the
 *                    root, or an array of segments otherwise.
 *
 *   We use the REQUIRED form because the root `/` is already served
 *   by `app/(marketing)/page.tsx` (the homepage). An optional
 *   catch-all would create an ambiguous match at the root: Next.js
 *   would need a tiebreaker rule to decide whether the homepage or
 *   this route handles `/`. The required form makes the routing
 *   unambiguous -- root goes to the homepage, everything else falls
 *   through here if no static route matched first.
 *
 * ---------------------------------------------------------------------
 * WHY THIS IS MOUNTED UNDER (standard), NOT (marketing)
 * ---------------------------------------------------------------------
 *
 *   The `(standard)` layout (see `./layout.tsx`) wraps every
 *   non-homepage marketing URL in the customer chrome:
 *
 *     <MarketingHeader />
 *     <main id="main-content">{children}</main>
 *     <SiteFooter />
 *
 *   That is exactly the chrome a footer-linked page needs --
 *   identical to /dashboard, /catalog, /faq-if-it-were-static.
 *   Mounting under `(standard)` means this page inherits that
 *   chrome for free; no layout duplication.
 *
 *   The alternative -- mounting at `(marketing)/[...slug]` -- would
 *   ALSO inherit the chrome, because `(marketing)/layout.tsx` exists
 *   too. But it would introduce the ROOT-AMBIGUITY problem described
 *   above: `(marketing)/page.tsx` and `(marketing)/[...slug]/page.tsx`
 *   both live at the root of the group. The required-catch-all
 *   form resolves it cleanly at the `(standard)` level. See "WHY
 *   THIS ROUTE IS A REQUIRED CATCH-ALL".
 *
 * ---------------------------------------------------------------------
 * ROUTE RESOLUTION -- WHY THIS DOES NOT HIJACK REAL ROUTES
 * ---------------------------------------------------------------------
 *
 *   Next.js resolves routes in this order:
 *
 *     1. Static routes  (e.g. `/dashboard`, `/catalog/cleaning`)
 *     2. Dynamic routes (e.g. `/providers/[id]`, `/orders/[id]`)
 *     3. Catch-all      (e.g. `/[...slug]`)  <-- THIS ROUTE
 *
 *   So a request to `/dashboard` matches the static page in
 *   `(standard)/dashboard/page.tsx` and never reaches this file.
 *   A request to `/advertise` (no static route exists) falls through
 *   to here, fetches the CMS page, and renders it.
 *
 *   The implication for the app: to add a NEW hard-coded route, put
 *   it under `(standard)/<path>/page.tsx` -- it will automatically
 *   take priority over this catch-all. No conflict, no override flag.
 *   The catch-all's behavior for a given URL is "render the CMS page,
 *   or 404" -- it only fires when no static/dynamic route matched.
 *
 * ---------------------------------------------------------------------
 * WHY React.cache WRAPS THE FETCHER
 * ---------------------------------------------------------------------
 *
 *   `generateMetadata` and the default-exported page component both
 *   need the same `PageView`. Without caching, Next.js would call
 *   `GET /pages/:slug` twice per request -- once for the metadata,
 *   once for the render.
 *
 *   `React.cache` memoizes the fetcher for the duration of a single
 *   request. Both call sites hit the same memoized result. This is
 *   the same pattern `getCurrentUser()` uses throughout the codebase
 *   (see the dashboard page for a worked example).
 *
 *   WHY NOT WRAP THE FETCHER IN `lib/pages.ts`:
 *     `React.cache` is a per-REQUEST memo. Wrapping it in the shared
 *     library would cache ACROSS requests -- which is wrong for
 *     anything user-scoped and defeats the purpose of `revalidate`.
 *     The correct pattern is to cache AT THE CONSUMER (this file),
 *     not in the shared fetcher. Future consumers of
 *     `fetchPublishedPageBySlug` will apply their own cache wrappers
 *     if they also need intra-request deduplication.
 *
 * ---------------------------------------------------------------------
 * WHY THE SLUG IS JOINED WITH "/" BEFORE THE FETCH
 * ---------------------------------------------------------------------
 *
 *   Next.js gives us `params.slug` as an ARRAY of segments:
 *
 *     /legal/terms  ->  ['legal', 'terms']
 *     /about        ->  ['about']
 *
 *   The wire contract stores slugs as a single string with `/`
 *   separators (`'legal/terms'`, `'about'`). So we join before
 *   fetching:
 *
 *     ['legal', 'terms'].join('/')  ===  'legal/terms'
 *
 *   The fetcher (`fetchPublishedPageBySlug`) then URL-encodes the
 *   `/` for the wire. Express decodes it back before the handler
 *   runs. See `lib/pages.ts` "WHY WE ENCODE THE SLASH" for the
 *   round-trip details.
 *
 *   Doing the join HERE (not passing the array to the fetcher) keeps
 *   `fetchPublishedPageBySlug`'s signature honest: it fetches a page
 *   BY SLUG, and a slug is a string. Array-shaped inputs are a
 *   Next.js routing concern, not a CMS concern.
 *
 * ---------------------------------------------------------------------
 * WHY MISSING AND DRAFT PAGES BOTH 404
 * ---------------------------------------------------------------------
 *
 *   The fetcher returns `null` when the API returns 404 -- which the
 *   API does for BOTH "no page at this slug" and "page exists but is
 *   a draft". The renderer treats both identically by calling
 *   `notFound()`, which triggers Next.js's 404 UI.
 *
 *   This is deliberate. The API's own header documents the rule:
 *   distinguishing the two would leak the existence of draft content
 *   (an attacker who guesses a draft slug could learn it exists by
 *   observing 403 vs 404). The frontend correctly preserves that
 *   property by collapsing both into a single 404 response.
 *
 * ---------------------------------------------------------------------
 * RENDERING -- react-markdown + remark-gfm, NO RAW HTML
 * ---------------------------------------------------------------------
 *
 *   `bodyMarkdown` is rendered through `react-markdown`, which
 *   produces a React element tree -- NOT an HTML string, NOT
 *   `dangerouslySetInnerHTML`. Any raw HTML embedded in the
 *   Markdown is displayed as literal text by default (react-markdown
 *   treats it as unrecognized content and does not execute it). This
 *   is the SANITIZATION story: we do not need `isomorphic-dompurify`
 *   or any other HTML sanitizer because we never convert to HTML in
 *   the first place.
 *
 *   `remark-gfm` adds GitHub-Flavored Markdown extensions --
 *   notably PIPE TABLES, which `/contact` and `/help` use, and
 *   strikethrough, autolinks, and task lists. The API's seeded
 *   content includes pipe tables; without this plugin they would
 *   render as literal `| Column | Column |` text.
 *
 *   Styling is applied via CSS descendant selectors on the
 *   `.body` wrapper (see `page.module.css`). react-markdown emits
 *   plain `<h2>`, `<p>`, `<ul>`, `<table>` elements with no
 *   classes; the module styles them by tag, scoped under `.body`.
 *
 * ---------------------------------------------------------------------
 * WHY NO `dynamic = 'force-dynamic'` HERE
 * ---------------------------------------------------------------------
 *
 *   The parent layout (`(standard)/layout.tsx`) declares
 *   `export const dynamic = 'force-dynamic'`. Next.js INHERITS this
 *   for every descendant page and layout. Redeclaring it here would
 *   be redundant and would obscure the source of truth.
 *
 *   This DOES NOT undermine caching: the fetch inside
 *   `fetchPublishedPageBySlug` keeps its own 60-second
 *   `next.revalidate`, which operates independently of the render
 *   mode. Every page load re-renders, but a warm fetch cache serves
 *   the API response from memory for up to 60 seconds. See
 *   `lib/pages.ts` "CACHING -- 60-SECOND REVALIDATE".
 */

import type { Metadata } from 'next';

import { cache } from 'react';
import { notFound } from 'next/navigation';

import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

import { fetchPublishedPageBySlug } from '../../../../lib/pages';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Request-scoped cache
//
// See "WHY React.cache WRAPS THE FETCHER" in the file header. Wrapping
// the imported fetcher keeps the fetcher itself request-agnostic (so
// other consumers can cache it differently if they need to).
// -----------------------------------------------------------------------------

const getPage = cache(fetchPublishedPageBySlug);

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

/**
 * Next.js 15+ types `params` as a Promise. Both `generateMetadata`
 * and the default export receive the same `params` object, so the
 * shape is declared once and reused.
 *
 * `slug` is `readonly string[]` -- at least one element, because this
 * is a REQUIRED catch-all. See "WHY THIS ROUTE IS A REQUIRED
 * CATCH-ALL" in the file header.
 */
interface CatchAllPageProps {
  readonly params: Promise<{
    readonly slug: readonly string[];
  }>;
}

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

/**
 * Build the `<head>` for a CMS page from its SEO sub-object.
 *
 * The wire contract's `seo` field carries three values that map
 * cleanly to Next.js's metadata:
 *
 *   seo.title       -> metadata.title (and openGraph.title)
 *   seo.description -> metadata.description (and openGraph.description)
 *   seo.ogImageUrl  -> metadata.openGraph.images (when non-null)
 *
 * When the page cannot be resolved (draft or missing), the metadata
 * is a static "Page not found" so the 404 UI still has a sensible
 * `<title>` -- rather than inheriting the default site title, which
 * would be misleading (the browser tab would claim the page exists).
 */
export async function generateMetadata(
  { params }: CatchAllPageProps,
): Promise<Metadata> {
  const { slug } = await params;
  const slugPath = slug.join('/');
  const page = await getPage(slugPath);

  if (page === null) {
    return { title: 'Page not found' };
  }

  return {
    title: page.seo.title,
    description: page.seo.description,
    openGraph: {
      title: page.seo.title,
      description: page.seo.description,
      ...(page.seo.ogImageUrl !== null
        ? { images: [page.seo.ogImageUrl] }
        : {}),
    },
  };
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

/**
 * Render a published CMS page. Calls `notFound()` for a draft or
 * missing page -- see "WHY MISSING AND DRAFT PAGES BOTH 404" in the
 * file header.
 *
 * The `container` class on the outer div is a global utility (see
 * other marketing pages such as the dashboard for the same pattern).
 * The `styles.*` classes come from the companion CSS module.
 */
export default async function CatchAllPage({ params }: CatchAllPageProps) {
  const { slug } = await params;
  const slugPath = slug.join('/');
  const page = await getPage(slugPath);

  if (page === null) {
    notFound();
  }

  return (
    <div className="container">
      <article className={styles.page}>
        <header className={styles.header}>
          <h1 className={styles.title}>{page.title}</h1>
          {page.subtitle !== null && (
            <p className={styles.subtitle}>{page.subtitle}</p>
          )}
        </header>

        <div className={styles.body}>
          <ReactMarkdown remarkPlugins={[remarkGfm]}>
            {page.bodyMarkdown}
          </ReactMarkdown>
        </div>
      </article>
    </div>
  );
}