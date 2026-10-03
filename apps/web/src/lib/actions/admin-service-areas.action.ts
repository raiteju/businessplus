'use server';

/**
 * @businessplus/web -- admin service-areas Server Actions
 *
 * Server Actions for the per-city availability toggle on a service.
 * Two actions:
 *
 *   pauseServiceArea(areaId, serviceId)     POST  .../areas/:areaId/pause
 *   unpauseServiceArea(areaId, serviceId)   POST  .../areas/:areaId/unpause
 *
 * Both are scoped by BOTH ids -- the parent service id and the area
 * row's own id. See "WHY TWO IDS, NOT ONE" below.
 *
 * ---------------------------------------------------------------------
 * WHY TWO ACTIONS, NOT ONE
 * ---------------------------------------------------------------------
 *
 *   A single action -- `setServiceAreaPaused(areaId, serviceId,
 *   isPaused)` -- would save one export and one server round-trip's
 *   worth of code. It is the wrong shape for the same reason the
 *   API's endpoints are split (see the controller file header "WHY
 *   pause AND unpause ARE SEPARATE POSTs"):
 *
 *     1. THE UI HAS TWO AFFORDANCES. In the toggle grid, checking
 *        a box means "unpause this" and unchecking it means "pause
 *        this". Two distinct user intentions. A single action with
 *        a boolean argument would force the caller to compute
 *        "what should I send?" -- moving domain knowledge that
 *        belongs in the action layer into every UI call site.
 *
 *     2. IT MIRRORS THE PRICING SLICE. `activateSubscription` and
 *        `deactivateSubscription` are the same shape -- two
 *        idempotent verbs for two states, matching the API's
 *        `/activate` and `/deactivate` endpoints.
 *
 *     3. IDEMPOTENCE IS EXPLICIT. Calling `pauseServiceArea` on an
 *        already-paused row is a legal no-op (the API returns the
 *        row with a fresh `updatedAt`). Same for
 *        `unpauseServiceArea`. A single boolean-argument action
 *        cannot make that promise per call -- it would need to
 *        know the current state.
 *
 * ---------------------------------------------------------------------
 * WHY TWO IDS, NOT ONE
 * ---------------------------------------------------------------------
 *
 *   Both actions take `(areaId, serviceId)`, not just `areaId`.
 *
 *   The API scopes writes by BOTH ids -- `findOneAndUpdate({ _id:
 *   areaId, serviceId })`. An area id that belongs to a DIFFERENT
 *   service returns 404, not 403. This is the ownership-via-404
 *   discipline every scoped admin resource follows (see
 *   `admin-service-area.repository.ts` "OWNERSHIP VIA BOTH IDS").
 *
 *   The alternative -- taking only `areaId`, letting the API look up
 *   the area by its own id, then checking the service in the service
 *   layer -- would work, but it pushes a security invariant from the
 *   URL contract into the service layer's logic. Scoping at the URL
 *   is the honest shape: the URL expresses "this area, of this
 *   service", and a mismatch is a 404 on the resource the URL
 *   describes.
 *
 * ---------------------------------------------------------------------
 * REVALIDATION -- TWO LAYERS, NOT ONE
 * ---------------------------------------------------------------------
 *
 *   A service-area toggle changes WHICH SERVICES APPEAR in one
 *   city's public catalog listing. Two caches are affected:
 *
 *     1. THE RSC TREE under the root layout.
 *        `revalidatePath('/', 'layout')` invalidates the server-side
 *        render tree so any subsequent navigation re-renders.
 *
 *     2. THE TAG-TAGGED FETCH CACHE.
 *        `lib/catalog.ts`'s `fetchServicesForCity(citySlug)` opts
 *        into Next.js's fetch cache under the tag:
 *
 *          CATALOG_TAGS.services(citySlug)
 *
 *        `revalidatePath('/', 'layout')` does NOT purge tag-tagged
 *        fetch caches (lesson #472 in handoff v35). Without an
 *        explicit `revalidateTag(...)`, the public listing can
 *        serve a stale list for up to `REVALIDATE.services`
 *        (5 minutes in prod).
 *
 *   THE `profile` ARGUMENT:
 *
 *     This codebase's Next.js version declares
 *     `revalidateTag(tag: string, profile: string | CacheLifeConfig)`.
 *     The second argument is NOT optional -- omitting it fails
 *     typecheck against `next/dist/server/web/spec-extension/
 *     revalidate.d.ts`.
 *
 *     The value `'default'` selects the standard revalidation
 *     profile. It matches every other `revalidateTag` call site in
 *     the codebase -- the geo actions in
 *     `admin-countries.action.ts` and `admin-cities.action.ts` both
 *     call `revalidateTag('geo', 'default')`.
 *
 *     A future slice that wants a different profile (e.g. `'max'`
 *     for a stricter cache) is a per-call-site change, not a
 *     signature change.
 *
 *   THIS FILE PURGES BOTH:
 *
 *     The API response carries `AdminServiceAreaView` with
 *     `citySlug` denormalized (see handoff §7.18 -- the two-hop
 *     `$lookup` against `cities` and `countries`). The action reads
 *     `area.citySlug` from the response and calls:
 *
 *         revalidateTag(CATALOG_TAGS.services(area.citySlug), 'default');
 *
 *     The city slug is IN SCOPE on the success path. No extra
 *     round-trip, no threading through the caller's props.
 *
 *   The `CATALOG_TAGS.service(slug)` detail tag is NOT purged --
 *   a pause/unpause does not change a service's detail-page content
 *   (name, description, form schema, media). Only the CITY-SCOPED
 *   listing changes. Purging the detail tag would be over-
 *   invalidation: correct but wasteful.
 *
 *   `revalidateTag('geo', 'default')` is NOT called. The country
 *   and city action files call it because their mutations change
 *   the picker's geo hierarchy. A service being paused in Dubai
 *   does not change the set of cities the picker offers. Two
 *   different caches.
 *
 * ---------------------------------------------------------------------
 * THE API-SIDE REDIS CACHE -- STILL A TRACKED FOLLOW-UP
 * ---------------------------------------------------------------------
 *
 *   The tag invalidation above purges the WEB-side (Next.js) fetch
 *   cache. It does NOT purge the API-side Redis cache. The API's
 *   `catalog.service.ts` caches the (city → service ids) lookup in
 *   Upstash Redis under `bp:catalog:city:<cityId>:serviceIds` for
 *   `GEO_CACHE_TTL_SECONDS` (10 minutes in prod). A pause or
 *   unpause changes which service ids that city SHOULD list, but
 *   the Redis value does not invalidate automatically.
 *
 *   THE CONSEQUENCE: in production, a pause/unpause may take up to
 *   10 minutes to reflect on the public catalog for that city --
 *   even after the Web-side tag cache is purged, because the Web
 *   fetcher's backend call still hits the stale Redis value.
 *
 *   THE FIX (a follow-up slice, NOT this one): the API's
 *   `admin-service-area.controller.ts` should call
 *   `redis.del('bp:catalog:city:<cityId>:serviceIds')` after a
 *   successful toggle. The response carries `area.cityId` -- the
 *   controller has what it needs without a lookup. This is a small
 *   edit to the controller and one new import; it belongs in its
 *   own commit so the concern is greppable.
 *
 *   IN DEV: the Redis cache is disabled (`tryGetRedisClient()`
 *   returns null when `UPSTASH_REDIS_REST_URL` is unset, which is
 *   the local-dev default). The toggle is immediately visible on
 *   the public catalog. Development does not observe the staleness.
 *
 *   The Web-side `revalidateTag` is a strict improvement -- it
 *   closes half the lag today and remains correct once the API-side
 *   fix lands. The two halves are independent.
 *
 * ---------------------------------------------------------------------
 * FAILURE SHAPE
 * ---------------------------------------------------------------------
 *
 *   Every action returns a discriminated union:
 *
 *     { success: true, area: AdminServiceAreaView }
 *     { success: false, error: string, code: string | null }
 *
 *   The failure field is `error`, NOT `message`. The API envelope
 *   (one layer below) uses `message`; the Server Action layer
 *   translates it into `error` before returning to the caller.
 *
 *   `code` carries `ApiError.code` verbatim -- e.g.
 *   `SERVICE_NOT_FOUND`, `SERVICE_AREA_NOT_FOUND`,
 *   `VALIDATION_FAILED`. Callers branch on `code` when they need
 *   behavior, never on the human-readable `error` string.
 *
 *   Network failures, timeouts, and 5xx responses that do not
 *   produce an `ApiError` are RE-THROWN. The caller's try/catch --
 *   or, more commonly, Next.js's error boundary -- handles them.
 *   Masking them behind a generic "try again" string here would
 *   hide infrastructure failures and make bugs invisible in the
 *   console. Same posture as `admin-services.action.ts` and every
 *   sibling action file.
 *
 * ---------------------------------------------------------------------
 * 'USE SERVER' FILE CONSTRAINT
 * ---------------------------------------------------------------------
 *
 *   Next.js enforces that a file marked `'use server'` may ONLY
 *   export async functions. Every result type declared here is
 *   module-private. `AdminServiceAreaView` comes from
 *   `@businessplus/shared-types` and is imported with `import type`
 *   -- it erases at compile time and does not violate the
 *   constraint.
 *
 *   `CATALOG_TAGS` is a VALUE import from `../catalog`. It is a
 *   frozen `const` object literal. Importing it here does NOT pull
 *   any `'use server'` constraint into play because (a) `catalog.ts`
 *   is not itself a `'use server'` module and (b) the imported
 *   binding is a plain object, not a function. Same pattern as
 *   `admin-services.action.ts`.
 */

import { revalidatePath, revalidateTag } from 'next/cache';

import type { AdminServiceAreaView } from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from '../api';
import { CATALOG_TAGS } from '../catalog';

// -----------------------------------------------------------------------------
// Result type (module-private)
// -----------------------------------------------------------------------------

/**
 * Result of both `pauseServiceArea` and `unpauseServiceArea`.
 *
 * The two actions share this type deliberately -- their success and
 * failure shapes are IDENTICAL. Splitting into
 * `PauseServiceAreaResult` and `UnpauseServiceAreaResult` would
 * duplicate six lines for zero future divergence value (neither
 * operation is likely to gain a unique payload -- both operate on
 * the same row and return the same view).
 *
 * Contrast `admin-categories.action.ts`, which DID split
 * Create/Update/Delete into three result types -- because their
 * success payloads differ (`{ category }` on create/update,
 * nothing on delete). Here the payload is identical, so the type
 * is shared.
 *
 * The rule: split when the shapes differ; share when they do not.
 * Speculative splitting is the same anti-pattern as speculative
 * widening.
 */
type ServiceAreaActionResult =
  | { readonly success: true; readonly area: AdminServiceAreaView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

// -----------------------------------------------------------------------------
// pauseServiceArea
// -----------------------------------------------------------------------------

/**
 * Pause a service in one city. The service stops appearing in that
 * city's public catalog listing, but the ServiceArea row remains --
 * `activeSince` and any historical references survive.
 *
 * IDEMPOTENT: pausing an already-paused row is a legal no-op that
 * refreshes `updatedAt`. See `admin-service-area.service.ts` "WHY
 * SAME-VALUE TOGGLING PASSES THROUGH".
 *
 * TAG-CACHE: on success this action purges the affected city's
 * service-listing fetch via
 * `revalidateTag(CATALOG_TAGS.services(area.citySlug), 'default')`.
 * The response carries the denormalized `citySlug`; see file header
 * "REVALIDATION -- TWO LAYERS, NOT ONE".
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED           -- no valid admin session
 *   - 403 AUTH_FORBIDDEN          -- signed in but not an admin
 *   - 404 SERVICE_NOT_FOUND       -- the parent service does not exist
 *   - 404 SERVICE_AREA_NOT_FOUND  -- no such row under that service
 *   - 422 VALIDATION_FAILED       -- one of the ids is malformed
 *
 * On success, revalidates the root layout, purges the city-listing
 * tag, and returns the updated area view.
 */
export async function pauseServiceArea(
  areaId: string,
  serviceId: string,
): Promise<ServiceAreaActionResult> {
  try {
    const area = await authedApiFetch<AdminServiceAreaView>(
      `/admin/services/${serviceId}/areas/${areaId}/pause`,
      { method: 'POST' },
    );

    revalidatePath('/', 'layout');
    revalidateTag(CATALOG_TAGS.services(area.citySlug), 'default');

    return { success: true, area };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// unpauseServiceArea
// -----------------------------------------------------------------------------

/**
 * Unpause a service in one city. The service becomes available in
 * that city's public catalog listing again.
 *
 * IDEMPOTENT: unpausing an already-available row is a legal no-op
 * that refreshes `updatedAt`.
 *
 * TAG-CACHE: on success this action purges the affected city's
 * service-listing fetch via
 * `revalidateTag(CATALOG_TAGS.services(area.citySlug), 'default')`
 * -- same treatment as `pauseServiceArea`. See file header
 * "REVALIDATION -- TWO LAYERS, NOT ONE".
 *
 * Failure modes: identical to `pauseServiceArea` -- see that
 * function's JSDoc.
 *
 * On success, revalidates the root layout, purges the city-listing
 * tag, and returns the updated area view.
 */
export async function unpauseServiceArea(
  areaId: string,
  serviceId: string,
): Promise<ServiceAreaActionResult> {
  try {
    const area = await authedApiFetch<AdminServiceAreaView>(
      `/admin/services/${serviceId}/areas/${areaId}/unpause`,
      { method: 'POST' },
    );

    revalidatePath('/', 'layout');
    revalidateTag(CATALOG_TAGS.services(area.citySlug), 'default');

    return { success: true, area };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}