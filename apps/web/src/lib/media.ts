/**
 * @businessplus/web - media read fetchers
 *
 * Server-Component-safe read fetchers for the upload registry. Parallel
 * to `lib/review.ts` and `lib/quotation.ts`: this file is the single
 * boundary between the Web app and the media reads. Components import
 * from here; they never call `authedApiFetch` for `/uploads/*` directly.
 *
 * ---------------------------------------------------------------------
 * SCOPE - READS ONLY
 * ---------------------------------------------------------------------
 *
 *   This file exposes ONE fetcher:
 *
 *     fetchMyUploads(query)   GET /uploads/mine
 *                             the caller's own asset library
 *                             (paginated, filterable by type)
 *
 *   The upload-registry mutations -- record a completed upload,
 *   delete an asset -- do NOT live here. They belong in
 *   `lib/actions/media.action.ts` as Server Actions, matching the
 *   established pattern (`lib/cart.ts` reads, `lib/actions/cart.action.ts`
 *   mutates). Signature generation is also not here: `POST /uploads/sign`
 *   is called from the browser-side uploader in `lib/cloudinary.ts`,
 *   not from a Server Component.
 *
 * ---------------------------------------------------------------------
 * ENDPOINT SHAPE
 * ---------------------------------------------------------------------
 *
 *   GET /uploads/mine
 *
 *     Handler:  `media.controller.ts` -> `listMyUploadsHandler`.
 *     Auth:     `authenticate` -- any signed-in role. There is no
 *               `authorize(...)` gate: the registry is user-scoped,
 *               not role-scoped. A customer, provider, and admin
 *               all see only their own assets.
 *     Service:  `mediaService.listForOwner(userId, query)` -- filters
 *               to live rows (`deletedAt: null`), newest first, and
 *               optionally narrows by `resourceTypes`.
 *
 *     Response: a `Paginated<MediaAsset>` envelope (via
 *               `sendPaginated`) -- seven fields including the
 *               derived `totalPages` / `hasNextPage` / `hasPrevPage`.
 *
 * ---------------------------------------------------------------------
 * WHY THIS FETCHER RETURNS NULL FOR 401
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as `lib/review.ts`:
 *
 *     401 -- visitor is signed out. The consuming pages
 *            (`/account/media`, and any `<MediaPicker>` mount) guard
 *            with `requireSession()`; a 401 at this layer means the
 *            session dropped mid-render. Render a signed-out shell
 *            rather than crash.
 *
 *     403 -- NOT collapsed to null. This endpoint has no
 *            `authorize(...)` gate, so a 403 here would indicate a
 *            middleware mismatch (e.g. a future role-gate added
 *            without the Web-side update). Throwing is the correct
 *            behavior -- silent swallowing would hide the mismatch
 *            until a user reports "my uploads don't load".
 *
 *     404 -- the endpoint returns a paginated empty list, not 404,
 *            for a user with no uploads. A 404 here would mean the
 *            route itself is misconfigured; throwing is correct.
 *
 *   Every other failure throws. Silent swallowing of a 500 would hide
 *   real bugs.
 *
 * ---------------------------------------------------------------------
 * QUERY SERIALIZATION -- `resourceTypes` IS COMMA-SEPARATED ON THE WIRE
 * ---------------------------------------------------------------------
 *
 *   The wire contract (`MediaAssetListQuery` in
 *   `@businessplus/shared-types`) documents `resourceTypes` as a
 *   comma-separated string:
 *
 *     GET /uploads/mine?resourceTypes=image,raw&page=1&pageSize=24
 *
 *   The Web-side query interface (`FetchMyUploadsQuery`) accepts it
 *   as a `readonly MediaResourceType[]` -- natural to the caller --
 *   and `buildListQuery` joins it. An empty or undefined array is
 *   DROPPED, not serialized as `?resourceTypes=`; the API treats an
 *   empty list and an omitted param identically, so omitting it makes
 *   the wire cleaner for the same end result.
 *
 * ---------------------------------------------------------------------
 * WHY THE ADAPTER EXISTS
 * ---------------------------------------------------------------------
 *
 *   `adaptPaginatedMediaAssets` mirrors `adaptPaginatedReviews` in
 *   `lib/review.ts`. The API is the source of truth for the envelope
 *   shape; this adapter is a defense-in-depth guard against a shape
 *   drift that would otherwise crash a list render with a `TypeError`
 *   several components deep. The fallback values preserve a stable
 *   shape for the caller; a malformed envelope degrades to "empty
 *   list on page 1" rather than a runtime crash.
 *
 *   The seven derived fields of `Paginated<T>` are read verbatim
 *   (they are computed by the API in `mediaService.listForOwner`),
 *   with the same safe fallbacks the review adapter uses.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FETCHER DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - Do NOT resolve Cloudinary public IDs into URLs. That is
 *     `lib/cloudinary-url.ts`'s job (`buildCloudinaryUrl`); the
 *     `MediaAsset` DTO carries `secureUrl` AND `publicId`, and the
 *     component chooses.
 *
 *   - Do NOT fetch a single asset by id. The API has no
 *     `GET /uploads/:id` endpoint -- the delete flow loads the row
 *     server-side from the DELETE route and never exposes a
 *     single-asset GET. There is nothing for a single-asset fetcher
 *     to talk to.
 *
 *   - Do NOT fetch the Cloudinary folder listing. Only registered
 *     assets are visible here. An asset uploaded directly to
 *     Cloudinary but never `POST /uploads/record`ed is invisible --
 *     that is the correct behavior, since the registry is the
 *     query surface and Cloudinary is the byte store.
 *
 * ---------------------------------------------------------------------
 * NO React.cache()
 * ---------------------------------------------------------------------
 *
 *   Media assets are user-scoped and mutate as the user uploads or
 *   deletes. Same discipline as `lib/review.ts` and `lib/cart.ts`.
 *   See handoff Lesson #199.
 */

import type {
  MediaAsset,
  MediaResourceType,
  Paginated,
} from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from './api';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Default page size for the media library. Matches the API's
 * `DEFAULT_PAGE_SIZE` in `media.service.ts` (24) so a caller that
 * omits the field and a caller that sends the default observe the
 * same page boundary.
 *
 * 24 fills a 6-column grid on desktop (4 rows) and a 2-column grid
 * on mobile (12 rows) without a partial row in either layout.
 */
const DEFAULT_PAGE_SIZE = 24;

// -----------------------------------------------------------------------------
// Query type
// -----------------------------------------------------------------------------

/**
 * Query options for `fetchMyUploads`. Mirrors `MediaAssetListQuery`
 * from `@businessplus/shared-types` but narrowed to the fields the
 * Web surface actually sends.
 *
 * `resourceTypes` is accepted as an array and serialized
 * comma-separated by `buildListQuery`. See the file header "QUERY
 * SERIALIZATION".
 */
export interface FetchMyUploadsQuery {
  /** 1-based page number. Defaults to 1. */
  readonly page?: number;

  /** Rows per page. Defaults to `DEFAULT_PAGE_SIZE`. */
  readonly pageSize?: number;

  /**
   * Narrow to these Cloudinary resource classes. An empty array is
   * treated the same as omitting the field -- no filter is sent, and
   * the API returns every live asset.
   */
  readonly resourceTypes?: readonly MediaResourceType[];
}

// -----------------------------------------------------------------------------
// Query builder
// -----------------------------------------------------------------------------

/**
 * Build the query object for `GET /uploads/mine`.
 *
 * `undefined` fields are dropped rather than serialized as
 * `?page=undefined`. `resourceTypes` is joined with `,` only when
 * the caller supplied a non-empty array.
 *
 * The returned record's value type is `string | number` -- the same
 * shape `ApiFetchOptions.query` accepts, so it flows through
 * `authedApiFetch` without a cast.
 */
function buildListQuery(
  query: FetchMyUploadsQuery,
): Record<string, string | number> {
  const params: Record<string, string | number> = {
    page: query.page ?? 1,
    pageSize: query.pageSize ?? DEFAULT_PAGE_SIZE,
  };
  if (query.resourceTypes !== undefined && query.resourceTypes.length > 0) {
    params.resourceTypes = query.resourceTypes.join(',');
  }
  return params;
}

// -----------------------------------------------------------------------------
// Envelope adapter
// -----------------------------------------------------------------------------

/**
 * Adapt an unknown payload into a `Paginated<MediaAsset>`.
 *
 * Same defense-in-depth discipline as `adaptPaginatedReviews` in
 * `lib/review.ts`. The API is the source of truth; this adapter
 * exists so a shape drift degrades to a safe empty page rather than
 * a `TypeError` during list render.
 *
 * Returns `null` when the payload is not an object or does not carry
 * an `items` array. Both cases indicate a contract violation serious
 * enough that the caller should render an empty state rather than
 * attempt to salvage a partial shape.
 */
function adaptPaginatedMediaAssets(
  payload: unknown,
): Paginated<MediaAsset> | null {
  if (payload === null || typeof payload !== 'object') {
    return null;
  }

  if (
    'items' in payload &&
    Array.isArray((payload as { items: unknown }).items)
  ) {
    const asRecord = payload as Record<string, unknown>;
    const items = asRecord.items as readonly MediaAsset[];
    return {
      items,
      page: typeof asRecord.page === 'number' ? asRecord.page : 1,
      pageSize:
        typeof asRecord.pageSize === 'number'
          ? asRecord.pageSize
          : DEFAULT_PAGE_SIZE,
      totalItems:
        typeof asRecord.totalItems === 'number'
          ? asRecord.totalItems
          : items.length,
      totalPages:
        typeof asRecord.totalPages === 'number' ? asRecord.totalPages : 1,
      hasNextPage:
        typeof asRecord.hasNextPage === 'boolean'
          ? asRecord.hasNextPage
          : false,
      hasPrevPage:
        typeof asRecord.hasPrevPage === 'boolean'
          ? asRecord.hasPrevPage
          : false,
    };
  }

  return null;
}

// -----------------------------------------------------------------------------
// Reads
// -----------------------------------------------------------------------------

/**
 * Fetch a page of the caller's own media assets, newest first.
 *
 * Returns `null` when the visitor is signed out (401) or the payload
 * shape is unrecognizable. Callers treat `null` as "render an empty
 * state" -- same contract as `fetchMyReviews`.
 *
 * NOT wrapped in `React.cache()` -- see the file header.
 *
 * @example
 *   // Unfiltered library page.
 *   const page = await fetchMyUploads({ pageSize: 48 });
 *
 * @example
 *   // Image-only picker (avatar, review photos).
 *   const page = await fetchMyUploads({ resourceTypes: ['image'] });
 *
 * @example
 *   // Quotation attachment picker -- images and documents.
 *   const page = await fetchMyUploads({ resourceTypes: ['image', 'raw'] });
 */
export async function fetchMyUploads(
  query: FetchMyUploadsQuery = {},
): Promise<Paginated<MediaAsset> | null> {
  try {
    const payload = await authedApiFetch<unknown>('/uploads/mine', {
      query: buildListQuery(query),
    });
    return adaptPaginatedMediaAssets(payload);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      return null;
    }
    throw err;
  }
}