/**
 * @businessplus/web -- homepage-config fetchers
 *
 * Server-side read helpers for the singleton homepage-config
 * document. TWO functions, TWO surfaces:
 *
 *   fetchHomepageConfig()       -- GET /admin/homepage-config
 *                                  (admin, authed, used by the admin
 *                                   form at /admin/homepage-config)
 *
 *   fetchHomepageConfigPublic() -- GET /homepage-config
 *                                  (public, unauthenticated, used by
 *                                   the marketing homepage at /)
 *
 * Both hit the same underlying document. Both return the same
 * `HomepageConfig` wire shape. The ONLY difference is the URL and the
 * presence of an Authorization header.
 *
 * ---------------------------------------------------------------------
 * WHY TWO FETCHERS -- THE 401 BUG
 * ---------------------------------------------------------------------
 *
 *   The v36 slice shipped the homepage-config singleton with a
 *   single admin-only endpoint (`/admin/homepage-config`, behind
 *   `authenticate + authorize('admin')`) and a single fetcher
 *   (`fetchHomepageConfig`, using `authedApiFetch`). The marketing
 *   homepage called that fetcher -- and broke for every anonymous
 *   visitor: 401 for signed-out visitors, 403 for signed-in
 *   customers. The bug shipped silently because verification was
 *   done from a signed-in admin tab.
 *
 *   The fix is a PUBLIC read endpoint at `/homepage-config` -- same
 *   service, exposed without a token -- plus this file's second
 *   fetcher. Same split the Content CMS uses: `pageRouter` public at
 *   `/pages`, `adminPageRouter` admin at `/admin/pages`.
 *
 *   FOUR CALL SITES USE THE PUBLIC FETCHER, ONE USES THE ADMIN:
 *
 *     Public (fetchHomepageConfigPublic):
 *       - /                               (the homepage itself)
 *       - /cart                           (PartnerCTA at the bottom)
 *       - /dashboard                      (PartnerCTA at the bottom)
 *       - /services/[slug]                (PartnerCTA at the bottom)
 *
 *     Admin (fetchHomepageConfig):
 *       - /admin/homepage-config          (the editor form)
 *
 *   The four public call sites cannot use the admin fetcher -- their
 *   visitors may be anonymous, and their visitors may be signed-in
 *   customers whose role is `customer`, not `admin`. Both cases
 *   would fail against an admin-gated endpoint.
 *
 * ---------------------------------------------------------------------
 * WHY NO `null` RETURN -- ON EITHER FETCHER
 * ---------------------------------------------------------------------
 *
 *   Sibling fetchers (`fetchAdminModerationLog`, `fetchAdminBannerById`)
 *   translate a 404 into `null`. That pattern exists because a detail
 *   endpoint is addressed by a CALLER-SUPPLIED id: a stale link or a
 *   deleted resource is a legitimate "not found" state the page should
 *   render as 404.
 *
 *   Both homepage-config fetchers address a SINGLETON. There is no id
 *   to be stale -- the URL is the resource. And the backend maps the
 *   missing-singleton case to `HOMEPAGE_CONFIG_NOT_FOUND` (500, NOT
 *   404), because the singleton's absence is a boot-time invariant
 *   violation: the seed script did not run. It is not "the caller
 *   asked for something that isn't there" -- it is "the platform is
 *   in a state that should be impossible".
 *
 *   A `null` return would force every caller to disambiguate between
 *   "the config was never seeded" and "the config was seeded and then
 *   someone deleted it" -- two states with the same fix, and no
 *   operationally meaningful difference in the UI. Letting the
 *   `ApiError` propagate gives the caller ONE error path (catch,
 *   render the message) and preserves the seed-missing diagnosis the
 *   backend was careful to produce.
 *
 *   Same shape as `lib/platform-config.ts`'s read function, the
 *   sibling singleton fetcher.
 *
 * ---------------------------------------------------------------------
 * WHY NO React.cache -- ON EITHER FETCHER
 * ---------------------------------------------------------------------
 *
 *   The homepage render path calls `fetchHomepageConfigPublic()` once
 *   (in `page.tsx`) and passes the result down to the four sections
 *   that need it. One read per request; `React.cache` would wrap a
 *   call that never hits.
 *
 *   The three non-homepage consumers (`/cart`, `/dashboard`,
 *   `/services/[slug]`) each call it once for their own `PartnerCTA`.
 *   A different request, a different render, no cross-request sharing
 *   to exploit.
 *
 *   The admin page at `/admin/homepage-config` calls the admin
 *   fetcher once -- same reasoning.
 *
 *   `apiFetch` and `authedApiFetch` both default to
 *   `cache: 'no-store'`. For every one of these reads, that default
 *   is exactly correct -- the config changes on every admin write,
 *   and both the admin page and the public homepage must reflect the
 *   current values on every render. A marketing operator who edits
 *   the hero headline expects to see the change on the next page
 *   load, not five minutes later.
 *
 * ---------------------------------------------------------------------
 * THE WIRE SHAPE
 * ---------------------------------------------------------------------
 *
 *   `HomepageConfig` comes from
 *   `@businessplus/shared-types/homepage-config.ts`. Every field is a
 *   plain string or an array of `{ title, body }` objects. No
 *   denormalization, no joins, no cross-collection reads -- the
 *   document is self-contained.
 *
 *   The singleton carries one timestamp (`updatedAt`, ISO 8601) and
 *   deliberately no audit fields (`lastUpdatedByUserId` etc.) -- see
 *   the shared-types file header "WHY EVERY FIELD IS A STRING" and the
 *   service file's "NOTE ON ACTOR" for the reasoning.
 *
 *   THE `{city}` PLACEHOLDER ON `heroHeadlineTemplate` IS A RAW
 *   STRING. Neither fetcher parses, validates, or substitutes the
 *   placeholder. Substitution is the Web component's job (see
 *   `HeroBanner.tsx`); storage and transport treat the field as an
 *   opaque string. Same discipline as a URL or a slug -- the meaning
 *   lives at a different layer than the read.
 */

import { apiFetch, authedApiFetch } from './api';

import type { HomepageConfig } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Admin read
// -----------------------------------------------------------------------------

/**
 * Fetch the singleton homepage-config document via the ADMIN surface.
 *
 * Returns the full `HomepageConfig` on success. Throws `ApiError` on
 * every failure:
 *
 *   - 401 UNAUTHENTICATED      -- no valid admin session.
 *
 *   - 403 FORBIDDEN            -- signed in but not an admin.
 *
 *   - 500 HOMEPAGE_CONFIG_NOT_FOUND -- the seed script did not run.
 *                                       The `errorHandler` maps this
 *                                       code to a 500 (not a 404)
 *                                       because the missing singleton
 *                                       is a boot-time invariant
 *                                       violation, not a runtime
 *                                       "resource not found". The
 *                                       error message names the fix
 *                                       ("Run the homepage-config
 *                                       seed...").
 *
 *   - Network / timeout / 5xx -- propagated as `ApiError`. The caller's
 *                                error boundary renders the failure.
 *
 * USE THIS ONLY FROM THE ADMIN CONSOLE. Public pages must call
 * `fetchHomepageConfigPublic()` -- the admin endpoint rejects
 * anonymous visitors and non-admin roles. See "WHY TWO FETCHERS" in
 * the file header.
 *
 * No `null` return -- see the file header.
 */
export async function fetchHomepageConfig(): Promise<HomepageConfig> {
  return await authedApiFetch<HomepageConfig>('/admin/homepage-config');
}

// -----------------------------------------------------------------------------
// Public read
// -----------------------------------------------------------------------------

/**
 * Fetch the singleton homepage-config document via the PUBLIC
 * surface.
 *
 * Returns the full `HomepageConfig` on success. Throws `ApiError` on
 * every failure:
 *
 *   - 500 HOMEPAGE_CONFIG_NOT_FOUND -- the seed script did not run.
 *                                       Same code and status as the
 *                                       admin fetcher -- the missing
 *                                       singleton is a boot-time
 *                                       invariant violation on BOTH
 *                                       surfaces.
 *
 *   - Network / timeout / 5xx -- propagated as `ApiError`. The caller's
 *                                error boundary renders the failure.
 *
 * NO 401 / 403 ARE POSSIBLE. The endpoint is unauthenticated by
 * design. A 401 arriving here would mean the API's public route has
 * been mistakenly gated -- a regression worth failing loudly on, not
 * silently working around.
 *
 * USE THIS FROM EVERY PUBLIC PAGE. `fetchHomepageConfig()` (the admin
 * variant above) requires an admin token; calling it from a
 * customer-facing page is the bug this fetcher exists to fix.
 *
 * No `null` return -- see the file header.
 *
 * No caching -- see "WHY NO React.cache" in the file header. The
 * `apiFetch` default of `cache: 'no-store'` matches the admin
 * fetcher's behavior and keeps both surfaces in lockstep on
 * freshness.
 */
export async function fetchHomepageConfigPublic(): Promise<HomepageConfig> {
  return await apiFetch<HomepageConfig>('/homepage-config');
}