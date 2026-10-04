/**
 * @businessplus/api -- public homepage-config controller
 *
 * The PUBLIC read surface for the homepage-config singleton. One
 * handler:
 *
 *   getPublicHomepageConfigHandler  GET  /homepage-config   public
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE EXISTS -- THE 401 BUG
 * ---------------------------------------------------------------------
 *
 *   The admin router (`admin-homepage-config.routes.ts`) applies
 *   `authenticate + authorize('admin')` at the router level via
 *   `router.use()`. That means EVERY route on that router -- including
 *   the GET -- requires an admin token.
 *
 *   The public homepage (`apps/web/src/app/(marketing)/(homepage)/
 *   page.tsx`) calls `fetchHomepageConfig()`, which hits
 *   `GET /admin/homepage-config`. Anonymous visitors get a 401;
 *   signed-in customers get a 403. The homepage has been broken for
 *   everyone except an admin since the v36 slice landed, because the
 *   verification was done from a signed-in admin tab.
 *
 *   The fix is the same split the Content CMS uses:
 *
 *     pageRouter      at /pages              -- PUBLIC read
 *     adminPageRouter at /admin/pages        -- ADMIN CRUD
 *
 *   Applied here:
 *
 *     homepageConfigRouter  at /homepage-config        -- PUBLIC read
 *     adminHomepageConfig.. at /admin/homepage-config  -- ADMIN CRUD
 *
 *   The public read is a bare GET on the same resource path minus the
 *   `/admin` prefix. The admin router's security gate stays intact --
 *   no path-level exception is carved into `/admin/*`.
 *
 * ---------------------------------------------------------------------
 * WHY THIS CONTROLLER DELEGATES TO THE ADMIN SERVICE
 * ---------------------------------------------------------------------
 *
 *   The read logic is IDENTICAL for both surfaces:
 *
 *     - find the singleton by `_id: 'singleton'`
 *     - map the row to the wire shape
 *     - throw `HOMEPAGE_CONFIG_NOT_FOUND` if the row is missing
 *
 *   Duplicating that into a parallel `homepage-config.service.ts`
 *   would create two files that must stay byte-identical forever.
 *   The first divergence (a wire field added to one but not the
 *   other) would produce a silent inconsistency between what admins
 *   see in the console and what the public homepage renders.
 *
 *   THE SERVICE LAYER IS AUTH-AGNOSTIC. It knows nothing about
 *   tokens, roles, or Express. It is a pure input/output module over
 *   the repository. Delegating to it from a second controller is the
 *   correct shape: ONE service, TWO exposure surfaces.
 *
 *   The admin controller keeps its own handler because the PATCH
 *   (write) path is admin-only and must not be reachable from the
 *   public router. Only the GET is shared, and it is shared by
 *   calling the same service function.
 *
 * ---------------------------------------------------------------------
 * WHY THE MISSING-SINGLETON CASE IS STILL A 500 (NOT A 404)
 * ---------------------------------------------------------------------
 *
 *   The admin controller's header documents this at length. The
 *   short version: the singleton's absence is a boot-time invariant
 *   violation -- the seed script did not run. It is not a runtime
 *   "resource was deleted" state. 500 is correct on both surfaces.
 *
 *   The public homepage throws the same `ApiError` it always did;
 *   only the status code differs from the 401 the bug was producing.
 *
 * ---------------------------------------------------------------------
 * NO CACHING AT THE CONTROLLER LAYER
 * ---------------------------------------------------------------------
 *
 *   The HTTP response is not tagged for CDN caching. The config
 *   changes rarely, but a stale hero headline on the marketing
 *   homepage is a high-visibility failure -- an operator's edit
 *   should be visible on the next page load, not five minutes later.
 *
 *   The Web-side fetcher currently uses `cache: 'no-store'` (the
 *   same default as `authedApiFetch`). If a caching layer is ever
 *   warranted, it lands on the Web side -- where an admin write can
 *   purge it via `revalidateTag` -- not here, where the API has no
 *   way to notify the CDN that a write happened.
 *
 * ---------------------------------------------------------------------
 * NO MAINTENANCE-MODE GUARD
 * ---------------------------------------------------------------------
 *
 *   Same posture as the admin console and the other public read
 *   surfaces (`/pages/:slug`, `/catalog/*`). Reads are never gated
 *   by `requireWritablePlatform` -- the platform being in
 *   maintenance mode means writes stop, not that the site goes
 *   dark.
 */

import type { Request, Response } from 'express';

import { sendSuccess } from '../../shared/core/ApiResponse';
import { asyncHandler } from '../../shared/core/asyncHandler';

// The service layer is shared with the admin surface -- see "WHY THIS
// CONTROLLER DELEGATES TO THE ADMIN SERVICE" in the file header.
import * as service from '../admin/admin-homepage-config.service';

// ---------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------

/**
 * GET /api/v1/homepage-config
 *
 * Return the singleton homepage-config document.
 *
 * Auth: NONE. This is the public read surface -- the same data the
 *       admin console edits, exposed without a token so the marketing
 *       homepage renders for anonymous visitors.
 *
 * Response: `HomepageConfig` in the success envelope (identical shape
 *           to the admin GET -- same service, same wire mapper).
 *
 * Errors:
 *   500 HOMEPAGE_CONFIG_NOT_FOUND -- the seed script did not run.
 *                                    See "WHY THE MISSING-SINGLETON
 *                                    CASE IS STILL A 500" above.
 */
export const getPublicHomepageConfigHandler = asyncHandler(
  async (_req: Request, res: Response): Promise<void> => {
    const config = await service.getHomepageConfig();

    sendSuccess(res, config, 'Homepage config retrieved');
  },
);