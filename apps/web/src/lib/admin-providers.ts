/**
 * @businessplus/web -- admin providers fetcher
 *
 * Server-side read helpers for the admin console's Providers
 * section. Two functions:
 *
 *   fetchAdminProviders(params)  -- GET /admin/providers (list, paginated)
 *   fetchAdminProviderById(id)   -- GET /admin/providers/:id (detail)
 *
 * Both are thin wrappers over `authedApiFetch`. They add nothing
 * structurally -- the auth token, envelope unwrap, timeout, and
 * error class all live in `api.ts`. What they add is:
 *
 *   1. A TYPED CALL SITE. `authedApiFetch<AdminProvidersListResult>(
 *      ...)` gives the caller a resolved type; the raw string route
 *      is confined to this file.
 *
 *   2. ONE PLACE TO CHANGE IF THE ROUTE MOVES. Every admin provider
 *      list call goes through `fetchAdminProviders`. If the mount
 *      prefix ever changes from `/admin/providers` to something
 *      else, one file is updated.
 *
 *   3. 404 -> null ON THE DETAIL FETCH. "This provider id does not
 *      exist" is a normal detail-page outcome (a stale link, a
 *      deleted profile, a hand-edited URL). Translating it to
 *      `null` lets the caller render `notFound()` cleanly instead
 *      of wrapping every call site in a try/catch that only cares
 *      about one status code. Same discipline as `admin-users.ts`'s
 *      `fetchAdminUserById` and `admin-pages.ts`'s
 *      `fetchAdminPageById`.
 *
 * ---------------------------------------------------------------------
 * WHY THESE FETCHERS ARE NOT React.cache-WRAPPED
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as `admin-users.ts` -- see that file's header
 *   for the full argument. Each fetcher has exactly ONE consumer
 *   (the list page and the detail page respectively). Wrapping
 *   them in `React.cache` would add a layer that never hits.
 *
 *   If a future page needs the same data twice on one render (a
 *   `generateMetadata` export plus the page body, say), the cache
 *   wrapper goes at the CONSUMER level.
 *
 * ---------------------------------------------------------------------
 * WHY NO CACHING DIRECTIVE
 * ---------------------------------------------------------------------
 *
 *   `authedApiFetch` defaults to `cache: 'no-store'`. For admin
 *   reads that default is exactly correct:
 *
 *     - The list changes when any admin verifies or rejects a
 *       provider, when a provider pauses themselves, or when a new
 *       provider profile is created. A cached list would show a
 *       stale verification badge for up to N seconds after a
 *       mutation, which is exactly the kind of "I just verified
 *       them, why does the row still say pending?" bug that erodes
 *       trust in an admin tool.
 *
 *     - The detail view MUST reflect the current state of the row
 *       -- including any change that happened between the admin
 *       opening the row and another admin acting on the same row
 *       in a different tab. This is especially important for the
 *       verification badge and the audit trio (verifiedAt,
 *       verifiedByUserId), which the detail page renders as the
 *       primary signal.
 *
 *   So we deliberately do NOT pass `next: { revalidate: ... }`.
 *   Same rule `admin-users.ts` and `admin-pages.ts` document for
 *   their own reads.
 *
 * ---------------------------------------------------------------------
 * THE TWO-AXIS FILTER
 * ---------------------------------------------------------------------
 *
 *   The list accepts two INDEPENDENT filter axes:
 *
 *     ?verificationStatus=pending|verified|rejected
 *     ?status=active|paused|suspended
 *
 *   These are the two tab strips the admin console renders as
 *   separate rows (see handoff v29 lesson 398). They combine with
 *   AND. This file passes each axis through unchanged -- no
 *   cross-axis validation, because every combination is valid
 *   including "neither" (which returns the full list).
 *
 *   The naming mirrors the model's two orthogonal state fields. See
 *   `ProviderProfile.model.ts` "VERIFICATION VS AVAILABILITY" for
 *   why they are not collapsed into one field.
 *
 * ---------------------------------------------------------------------
 * THE WIRE SHAPE OF THE LIST RESPONSE
 * ---------------------------------------------------------------------
 *
 *   The API returns the standard envelope:
 *
 *     {
 *       "success": true,
 *       "data": {
 *         "providers": [
 *           { id, userId, name, email, avatarUrl, cityId, cityName,
 *             verificationStatus, status, tier, rating, ratingCount,
 *             completedJobs, servicesCount, lastLeadAt, createdAt },
 *           ...
 *         ],
 *         "total": 8,
 *         "page": 1,
 *         "pageSize": 20
 *       },
 *       "message": "Providers fetched"
 *     }
 *
 *   `authedApiFetch` unwraps `.data` for us, so this file sees:
 *
 *     { providers, total, page, pageSize }
 *
 *   `page` and `pageSize` echo the EFFECTIVE values (after the
 *   server's clamping). The admin list UI renders its pagination
 *   footer from these values rather than re-clamping in the
 *   frontend -- the server is the single source of truth for "what
 *   page size did you actually get?".
 *
 *   `AdminProvidersListResult` is declared LOCAL to this file, not
 *   in `@businessplus/shared-types`. Reason: it is a shape that
 *   only the admin console consumes. Same rule `admin-users.ts`
 *   follows for its `AdminUsersListResult`, and `admin-pages.ts`
 *   for its `AdminPagesListResult`.
 *
 * ---------------------------------------------------------------------
 * WHY THE DETAIL FETCH RETURNS AdminProviderView, NOT A NARROWER TYPE
 * ---------------------------------------------------------------------
 *
 *   The detail page renders the full verification surface: status
 *   badges, the audit trio (verifiedAt, verifiedByUserId,
 *   verifiedByName), the rejection reason when present, and the
 *   service chips. Every field on `AdminProviderView` has a
 *   consumer on that page. Narrowing the return type here would
 *   just mean spreading the projection across both layers.
 *
 *   The LIST fetch, by contrast, returns `AdminProviderSummary`
 *   (which omits the audit fields and carries `servicesCount`
 *   instead of the services array). The server projects the
 *   narrow shape for list rows -- see
 *   `admin-provider.repository.ts` "LEAN DOCS, FLATTENED AT THE
 *   PROJECTION LAYER" for why.
 */

import { ApiError, authedApiFetch } from './api';

import type {
  AdminProviderSummary,
  AdminProviderView,
  ProviderStatus,
  ProviderVerificationStatus,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// List
// -----------------------------------------------------------------------------

/**
 * Parameters for `fetchAdminProviders`. Every field is optional;
 * calling with no arguments returns the first page of the default
 * page size with no verification or availability filter -- which is
 * exactly what the admin console's default view wants.
 *
 * All four params map 1:1 to the query string the API accepts
 * (`?page=`, `?pageSize=`, `?verificationStatus=`, `?status=`). The
 * API clamps `pageSize` to a maximum of 100 and falls back to 20
 * when the value is absent or unparsable; see
 * `admin-provider.controller.ts`'s `listAdminProviders` for the
 * exact rules.
 */
export interface AdminProvidersListParams {
  /**
   * 1-indexed page number. Omit for page 1. Values below 1 are
   * clamped to 1 by the API.
   */
  readonly page?: number;

  /**
   * Items per page. Omit for the server default (20). Values above
   * 100 are clamped to 100 by the API.
   */
  readonly pageSize?: number;

  /**
   * Filter by verification lifecycle. Omit to list providers in
   * every verification state. This is what the admin console's
   * "All / Pending / Verified / Rejected" tab strip toggles.
   *
   * NOTE: legacy provider_profiles documents created before the
   * v30 migration do NOT carry a `verificationStatus` field. They
   * will not appear under any of the three specific tabs until the
   * backfill `updateMany` runs (see the handoff's Known Gaps
   * Inventory). They DO appear under "All", where no filter is
   * applied.
   */
  readonly verificationStatus?: ProviderVerificationStatus;

  /**
   * Filter by availability state. Omit to list providers in every
   * availability state. This is what the admin console's
   * "All / Active / Paused / Suspended" tab strip toggles.
   *
   * Orthogonal to `verificationStatus`. A provider can be
   * `verified + active`, `pending + active`, `verified + suspended`,
   * etc. See `ProviderProfile.model.ts` "VERIFICATION VS
   * AVAILABILITY" for the full reasoning.
   */
  readonly status?: ProviderStatus;
}

/**
 * The unwrapped shape of a successful `GET /admin/providers`
 * response. See "THE WIRE SHAPE OF THE LIST RESPONSE" in the file
 * header.
 */
export interface AdminProvidersListResult {
  readonly providers: readonly AdminProviderSummary[];

  /**
   * Total number of documents matching the FILTER, regardless of
   * page size. The pagination footer uses
   * `Math.ceil(total / pageSize)` to compute the page count.
   */
  readonly total: number;

  /**
   * The EFFECTIVE page number the server served. Echoed back so the
   * UI never has to re-derive it from the requested value (which
   * the server may have clamped).
   */
  readonly page: number;

  /**
   * The EFFECTIVE page size the server used. Echoed back for the
   * same reason as `page`.
   */
  readonly pageSize: number;
}

/**
 * Fetch a page of the admin providers list, filtered and sorted by
 * the server (newest-registered first). Ownership is not a concept
 * here -- the admin sees every provider. See the file header for
 * the caching and shape rationale.
 */
export async function fetchAdminProviders(
  params: AdminProvidersListParams = {},
): Promise<AdminProvidersListResult> {
  // Build the query object conditionally so we never send
  // `?status=undefined` or `?page=NaN`. `undefined` entries are
  // dropped by `apiFetch`'s `buildUrl` helper, but being explicit
  // here makes the wire call easy to read in the debugger. Same
  // pattern as `fetchAdminUsers`.
  const query: Record<string, string | number | undefined> = {};

  if (params.page !== undefined) {
    query['page'] = params.page;
  }
  if (params.pageSize !== undefined) {
    query['pageSize'] = params.pageSize;
  }
  if (params.verificationStatus !== undefined) {
    query['verificationStatus'] = params.verificationStatus;
  }
  if (params.status !== undefined) {
    query['status'] = params.status;
  }

  return authedApiFetch<AdminProvidersListResult>('/admin/providers', {
    query,
  });
}

// -----------------------------------------------------------------------------
// Detail
// -----------------------------------------------------------------------------

/**
 * Fetch a single provider by id. Returns `null` when the id does not
 * resolve to a document (the API responds 404 with code
 * `PROVIDER_NOT_FOUND`). Every other failure -- network, timeout,
 * 5xx, malformed response -- propagates as an `ApiError` for the
 * caller to handle.
 *
 * The returned `AdminProviderView` carries the audit trio
 * (`verifiedAt`, `verifiedByUserId`, `verifiedByName`), the
 * rejection reason, the full services array, the geo location, and
 * `updatedAt` -- fields not present on the list-row summary. See
 * `admin-provider.ts` in shared-types for the field-level
 * documentation.
 *
 * @param id - the ProviderProfile's MongoDB `_id` as a 24-character
 *             hex string. This is NOT the userId -- the userId is a
 *             separate field on the profile document and is exposed
 *             on the wire shape as `userId`. A malformed id is not
 *             validated here -- the API's
 *             `adminProviderIdParamSchema` rejects it with a 400,
 *             which propagates as an `ApiError`. Callers that want
 *             a friendly "this link is broken" UI should let that
 *             error bubble to Next.js's error boundary.
 */
export async function fetchAdminProviderById(
  id: string,
): Promise<AdminProviderView | null> {
  try {
    return await authedApiFetch<AdminProviderView>(
      `/admin/providers/${id}`,
    );
  } catch (err) {
    // 404 -> null. The caller (`admin/providers/[id]/page.tsx`)
    // maps this to `notFound()`, which renders Next.js's 404 UI.
    // See "404 -> null ON THE DETAIL FETCH" in the file header.
    if (err instanceof ApiError && err.status === 404) {
      return null;
    }
    throw err;
  }
}