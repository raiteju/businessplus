/**
 * @businessplus/web -- homepage-config fetcher
 *
 * Server-side read helper for the singleton homepage-config document.
 * One function:
 *
 *   fetchHomepageConfig()  -- GET /admin/homepage-config
 *
 * A thin wrapper over `authedApiFetch`. It adds nothing structurally --
 * the auth token, envelope unwrap, timeout, and error class all live in
 * `api.ts`. What it adds is:
 *
 *   1. A TYPED CALL SITE. `authedApiFetch<HomepageConfig>(...)` gives
 *      the caller a resolved type; the raw string route is confined to
 *      this file.
 *
 *   2. ONE PLACE TO CHANGE IF THE ROUTE MOVES. Every consumer (the
 *      admin form page and the homepage itself) reads through this
 *      file.
 *
 * ---------------------------------------------------------------------
 * WHY NO `null` RETURN -- UNLIKE THE SIBLING ADMIN FETCHERS
 * ---------------------------------------------------------------------
 *
 *   Sibling fetchers (`fetchAdminModerationLog`, `fetchAdminBannerById`)
 *   translate a 404 into `null`. That pattern exists because a detail
 *   endpoint is addressed by a CALLER-SUPPLIED id: a stale link or a
 *   deleted resource is a legitimate "not found" state the page should
 *   render as 404.
 *
 *   This fetcher addresses a SINGLETON. There is no id to be stale --
 *   the URL is the resource. And the backend maps the missing-singleton
 *   case to `HOMEPAGE_CONFIG_NOT_FOUND` (500, NOT 404), because the
 *   singleton's absence is a boot-time invariant violation: the seed
 *   script did not run. It is not "the caller asked for something that
 *   isn't there" -- it is "the platform is in a state that should be
 *   impossible".
 *
 *   A `null` return would force every caller to disambiguate between
 *   "the config was never seeded" and "the config was seeded and then
 *   someone deleted it" -- two states with the same fix, and no
 *   operationally meaningful difference in the admin UI. Letting the
 *   `ApiError` propagate gives the caller ONE error path (catch, render
 *   the message) and preserves the seed-missing diagnosis the backend
 *   was careful to produce.
 *
 *   Same shape as `lib/platform-config.ts`'s read function, the sibling
 *   singleton fetcher.
 *
 * ---------------------------------------------------------------------
 * WHY NO React.cache
 * ---------------------------------------------------------------------
 *
 *   The homepage render path calls `fetchHomepageConfig()` once (in
 *   `page.tsx`) and passes the result down to the four sections that
 *   need it. One read per request; `React.cache` would wrap a call
 *   that never hits.
 *
 *   The admin page at `/admin/homepage-config` also calls it once --
 *   a different request, a different render, no cross-request sharing
 *   to exploit.
 *
 *   `authedApiFetch` defaults to `cache: 'no-store'`. For an admin
 *   read that default is exactly correct -- the config changes on
 *   every admin write, and the admin page must reflect the current
 *   `updatedAt` on every render.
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
 *   STRING. This fetcher does NOT parse, validate, or substitute the
 *   placeholder. Substitution is the Web component's job (see
 *   `HeroBanner.tsx`); storage and transport treat the field as an
 *   opaque string. Same discipline as a URL or a slug -- the meaning
 *   lives at a different layer than the read.
 */

import { authedApiFetch } from './api';

import type { HomepageConfig } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Read
// -----------------------------------------------------------------------------

/**
 * Fetch the singleton homepage-config document.
 *
 * Returns the full `HomepageConfig` on success. Throws `ApiError` on
 * every failure:
 *
 *   - 401 UNAUTHENTICATED      -- no valid admin session (the read is
 *                                 admin-only; the public homepage
 *                                 consumes the same data through a
 *                                 different path -- see
 *                                 "WHY NO `null` RETURN" in the file
 *                                 header for the singleton-fetch
 *                                 reasoning).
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
 * No `null` return -- see the file header.
 */
export async function fetchHomepageConfig(): Promise<HomepageConfig> {
  return await authedApiFetch<HomepageConfig>('/admin/homepage-config');
}