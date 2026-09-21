/**
 * @businessplus/web — resolved-city helper (Server Components)
 *
 * Reads the three headers the edge middleware attaches to every
 * request and returns the visitor's resolved city as a typed object.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY THIS HELPER EXISTS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `middleware.ts` runs on every request and resolves the visitor's
 *   city — see its file header for the five-step chain. It attaches
 *   the result to the request as three headers:
 *
 *     x-resolved-city-slug       'dubai' | 'abu-dhabi' | ... | '' (unsupported)
 *     x-resolved-city-name       display name, always non-empty
 *     x-resolved-city-supported  'true' | 'false'
 *
 *   Every Server Component that needs the city — the marketing header,
 *   the hero banner, the footer, meta tags for SEO — would otherwise
 *   repeat the same four lines:
 *
 *     const h = await headers();
 *     const slug = h.get('x-resolved-city-slug') ?? '';
 *     const name = h.get('x-resolved-city-name') ?? 'Dubai';
 *     const supported = h.get('x-resolved-city-supported') === 'true';
 *
 *   That repetition has three problems:
 *
 *     1. The magic string 'true' has to be remembered correctly every
 *        time. A typo silently flips the semantic.
 *
 *     2. The fallback name is arbitrary. If two call sites fall back
 *        to different cities, the page renders inconsistently.
 *
 *     3. When the shape changes (a new header, a new field), every
 *        call site is a search-and-replace.
 *
 *   This helper is the ONE place those four lines live.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ASYNC — WHY `await headers()`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   In Next.js 15+, `headers()` from `next/headers` returns a Promise.
 *   The change is part of the framework's shift toward async dynamic
 *   APIs so that Server Components can stream before the full request
 *   is available.
 *
 *   The consequence for callers: `getResolvedCity()` is async. That is
 *   fine in Server Components — `const city = await getResolvedCity();`
 *   at the top of a component body, and the await is transparent.
 *
 * ═════════════════════════════════════════════════════════════════════
 * HEADER NAMES — DUPLICATED, WITH A NOTE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The three header name constants below MUST match the ones in
 *   `apps/web/src/middleware.ts`. A typo in either file would make
 *   the read return `undefined`, which the fallback would then mask —
 *   the visitor would see the default city instead of their own,
 *   silently.
 *
 *   The codebase's existing pattern for this class of shared string is
 *   a documented redeclare: `FALLBACK_DEPS` appears in three services,
 *   `TERMINAL_LEAD_STATES` in two files. Same trade-off here.
 *
 *   The promotion candidate is a `lib/city-headers.ts` module that
 *   both files import from. When a third consumer of these header
 *   names appears, extract — two is a coincidental duplicate, three
 *   is a pattern.
 *
 * ═════════════════════════════════════════════════════════════════════
 * FALLBACK — THE MIDDLEWARE MIGHT NOT HAVE RUN
 * ═════════════════════════════════════════════════════════════════════
 *
 *   In a normal request, the middleware always runs and the three
 *   headers are always present. But three scenarios leave them absent:
 *
 *     1. STATIC EXPORT — `next export` skips middleware entirely
 *        because there is no request to intercept. The pre-rendered
 *        HTML would have no headers to read at build time.
 *
 *     2. EXCLUDED PATHS — the middleware's matcher excludes any path
 *        with a file extension. Those requests never see the headers.
 *        No Server Component renders on those paths today, but the
 *        contract should not crash if one ever does.
 *
 *     3. FUTURE REWRITES — a `rewrites()` entry in `next.config.mjs`
 *        can bypass middleware for specific paths if a later slice
 *        needs that for a proxy pattern.
 *
 *   The helper falls back to `getDefaultCity()` (Dubai) in every one
 *   of these cases. That is the same answer the middleware's step-5
 *   fallback gives for a request with no IP resolution — consistent
 *   behavior whether the middleware ran or not.
 *
 * ═════════════════════════════════════════════════════════════════════
 * CACHING — NO `React.cache()` YET
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `React.cache()` would memoize this function per request, so two
 *   Server Components on the same page do not each hit the headers
 *   API. Today only one component needs the city (the header, and
 *   soon the hero), and the underlying `headers()` call is a
 *   synchronous read of an already-parsed object — not a network
 *   hop.
 *
 *   When the same page calls this from two or more components, wrap
 *   the body in `cache()`:
 *
 *     import { cache } from 'react';
 *     export const getResolvedCity = cache(async (): Promise<ResolvedCity> => {
 *       // ... existing body
 *     });
 *
 *   One line. No call-site change. Documented here so the eventual
 *   optimization is obvious.
 */

import { headers } from 'next/headers';

import { getDefaultCity } from './cities';

// ─────────────────────────────────────────────────────────────────────────────
// Header names — MUST match `apps/web/src/middleware.ts`
// ─────────────────────────────────────────────────────────────────────────────

const HEADER_SLUG = 'x-resolved-city-slug';
const HEADER_NAME = 'x-resolved-city-name';
const HEADER_SUPPORTED = 'x-resolved-city-supported';

// ─────────────────────────────────────────────────────────────────────────────
// Public types
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The resolved city as Server Components consume it.
 *
 * Shape rationale:
 *
 *   - `slug` is empty string when the visitor's location is known but
 *     not a supported launch market (e.g. Saskatoon). Consumers check
 *     `supported` rather than `slug.length > 0` — the flag is the
 *     explicit signal; the empty slug is a consequence.
 *
 *   - `name` is always non-empty. For an unsupported city, it is the
 *     visitor's actual city name (title-cased) — "Saskatoon", not
 *     "Dubai". The design calls for showing users where they are,
 *     even when the platform is not operating there yet.
 *
 *   - `supported` is the explicit boolean. Use it directly for
 *     conditional UI ("coming soon" badge, disabled CTA).
 */
export interface ResolvedCity {
  /** Launch-market slug, or empty string when unsupported. */
  readonly slug: string;

  /** Display name for the current city. Always non-empty. */
  readonly name: string;

  /** True when `slug` identifies a supported launch market. */
  readonly supported: boolean;
}

// ─────────────────────────────────────────────────────────────────────────────
// Helper
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Read the visitor's resolved city from the request headers.
 *
 * Call from any Server Component:
 *
 *     const city = await getResolvedCity();
 *     // city.slug === 'dubai' | 'abu-dhabi' | 'kathmandu' | 'nyc' | ''
 *     // city.name === 'Dubai' | 'Saskatoon' | ...
 *     // city.supported === true | false
 *
 * See the file header for the fallback contract when the middleware
 * did not run, and for the `React.cache()` promotion note.
 */
export async function getResolvedCity(): Promise<ResolvedCity> {
  const requestHeaders = await headers();

  const slug = requestHeaders.get(HEADER_SLUG);
  const name = requestHeaders.get(HEADER_NAME);
  const supportedRaw = requestHeaders.get(HEADER_SUPPORTED);

  // Absent headers → the middleware did not run for this request. See
  // the file header "FALLBACK" for the three scenarios. Return the
  // platform default so the render pipeline never sees `undefined`.
  if (slug === null || name === null || supportedRaw === null) {
    const fallback = getDefaultCity();
    return {
      slug: fallback.slug,
      name: fallback.name,
      supported: true,
    };
  }

  // Coerce the stringly-typed supported flag exactly once, here.
  // `=== 'true'` is the only correct reading of the middleware's
  // output; a consumer using `Boolean(str)` would treat the literal
  // string `'false'` as truthy.
  const supported = supportedRaw === 'true';

  return { slug, name, supported };
}