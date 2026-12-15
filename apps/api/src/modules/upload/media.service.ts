/**
 * @businessplus/api -- media service (registry + Cloudinary destroy)
 *
 * The stateful half of the upload module. `upload.service.ts` generates
 * signatures -- pure CPU, no DB, no network. This file handles the
 * three operations that DO touch state:
 *
 *   - `recordUpload`  -- after the browser has uploaded bytes directly
 *                        to Cloudinary, this registers the resulting
 *                        publicId against the caller's user id.
 *   - `listForOwner`  -- the user's own asset library (paginated,
 *                        filterable by resource type).
 *   - `deleteUpload`  -- destroys the bytes on Cloudinary, then
 *                        soft-deletes the registry row.
 *
 * WHY A SECOND SERVICE FILE (NOT ONE BIG `upload.service.ts`)
 *
 *   Mixing signature generation with DB + Cloudinary-destroy calls
 *   would put a synchronous, dependency-free function alongside async
 *   I/O in the same module. The signature helper has NO imports from
 *   the DB layer; the registry has NO knowledge of the SHA-1 algorithm.
 *   Keeping them separate means a change to one never risks the other,
 *   and the pure function stays trivially testable in isolation.
 *
 * WHY A DUPLICATED `computeSignature` HELPER
 *
 *   Cloudinary's signature algorithm is a fixed contract:
 *
 *     sha1(  sortedParamsString + apiSecret  )  ->  hex
 *
 *   It is NOT our business logic. The version in `upload.service.ts`
 *   was made private because "the algorithm should live in ONE place"
 *   -- correct for signature GENERATION, which is one operation. But
 *   this file needs the identical math for the destroy call's
 *   signature, and importing a private helper would require exporting
 *   it, which widens a module surface for a second consumer. The
 *   honest trade is a four-line duplicate with a comment pointing at
 *   the sibling. When a THIRD consumer appears, extract to a shared
 *   util then -- not before.
 *
 * WHY `destroyOnCloudinary` IS EXPORTED (the admin console consumer)
 *
 *   The admin `/admin/media` slice deletes assets platform-wide --
 *   the same destroy-then-soft-delete operation this file performs
 *   on the caller's own assets, just with a different ownership
 *   predicate (no `ownerId` filter instead of `ownerId: caller`).
 *
 *   Two choices were available: duplicate the helper, or export it.
 *   The `computeSignature` precedent above ("duplicate for a second
 *   consumer") was deliberately NOT followed here, because the two
 *   cases are not equivalent:
 *
 *     - `computeSignature` is 4 lines of pure math. Duplicating it
 *       costs a maintainer five seconds of reading, and the risk of
 *       divergence is bounded by the algorithm being frozen by
 *       Cloudinary.
 *
 *     - `destroyOnCloudinary` is 100+ lines of I/O with an error
 *       taxonomy (config missing / network unreachable / non-2xx /
 *       non-JSON body / unexpected result token) and a load-bearing
 *       semantic (`result: 'not found'` → success, per the file
 *       header below). A duplicate would drift the moment either
 *       consumer's error taxonomy changed, and the divergence would
 *       be silent until a production incident made it loud.
 *
 *   The export is the smaller surface change: one keyword, plus this
 *   note. The function's contract is now stable for two callers.
 *
 *   A future THIRD consumer would still be the extraction threshold
 *   -- into a `shared/cloudinary/` util module that both services
 *   import. Not yet: two consumers is the natural limit of a service
 *   export.
 *
 * WHY DELETE CALLS CLOUDINARY SYNCHRONOUSLY (NOT VIA A JOB)
 *
 *   The alternative -- soft-delete now, queue a background destroy --
 *   was rejected because:
 *
 *     - The user expects the delete to be immediate. If they reload
 *       the picker one second later and see the asset still there,
 *       they will click delete again. The queued approach makes the
 *       UI lie about state.
 *
 *     - Cloudinary's destroy endpoint responds in < 500ms in the
 *       common case. That is well under our function timeout. The
 *       job-queue indirection buys nothing for a fast upstream.
 *
 *     - The failure mode is recoverable: if Cloudinary is down, the
 *       user gets a 502, the row stays live, they retry. No orphaned
 *       state where the row is gone but the bytes are not.
 *
 * WHY SOFT-DELETE IS THE SECOND STEP (NOT THE FIRST)
 *
 *   Order matters. If we soft-deleted first and Cloudinary failed,
 *   the user would see a ghost asset -- gone from their library but
 *   present at the CDN. A delete is only "done" once BOTH halves
 *   succeed. Cloudinary first means a partial failure leaves the row
 *   in a state the user can see and retry against.
 *
 * WHY `result: 'not found'` FROM CLOUDINARY IS SUCCESS
 *
 *   If the bytes are already gone (a previous partial delete, a
 *   manual purge from the Cloudinary console), the desired end state
 *   -- "the asset no longer exists at the CDN" -- is already true.
 *   Returning 502 here would put the user in an unbreakable retry
 *   loop: every attempt fails the same way. Idempotent success is the
 *   correct semantic for a delete.
 *
 * OWNERSHIP -- ENFORCED BY FILTER, NOT BY POST-CHECK
 *
 *   Every repo call this file makes takes `ownerId` (the caller's
 *   user id, resolved from `req.user.id` at the route) as a required
 *   parameter. The repo puts it in the query. A foreign id returns
 *   `null`, which maps to 404 -- never 403. Same discipline the
 *   review module uses for customer-scoped reads.
 *
 * PAGINATED RESULT -- THE CANONICAL ENVELOPE, NOT AN AD-HOC SHAPE
 *
 *   `listForOwner` returns the canonical `Paginated<MediaAsset>` from
 *   `@businessplus/shared-types`. That type declares SEVEN fields,
 *   not four: `items`, `page`, `pageSize`, `totalItems`, AND the
 *   three derived fields `totalPages`, `hasNextPage`, `hasPrevPage`.
 *
 *   The derived fields are computed HERE, not in the controller or on
 *   the client, because:
 *
 *     - The math is trivial but easy to get wrong (integer ceiling on
 *       an empty result is the classic bug). One canonical
 *       implementation, consumed by `sendPaginated`, means the
 *       envelope shape is byte-identical across every list endpoint
 *       in the API -- reviews, quotations, notifications, media.
 *
 *     - The wire contract in shared-types PROMISES these fields. A
 *       client that renders "Page 2 of 7" reads `totalPages`. If the
 *       service omitted it, the client would have to recompute -- and
 *       every client would do it slightly differently.
 *
 *   Edge case, stated once: `totalItems === 0` yields `totalPages ===
 *   0`, `hasNextPage === false`, `hasPrevPage === false`. NOT
 *   `totalPages === 1`. A page number is 1-indexed, but "how many
 *   pages exist" for an empty result is genuinely zero -- there is no
 *   page to be on. `Math.ceil(0 / 24)` returns `0` naturally, so the
 *   formula handles it without a special case.
 *
 * WHAT THIS FILE DOES NOT DO
 *
 *   - No moderation of `originalName` or metadata. The wire is
 *     trusted only for shape (Zod, at the route layer); free-form
 *     text has nowhere to be misused -- it's display-only.
 *   - No cleanup of orphaned Cloudinary assets. A file that was
 *     uploaded but never recorded (the user closed the tab mid-flow)
 *     is invisible to us. A future sweep reads Cloudinary's Admin
 *     API and cross-references. Not needed today.
 *   - No queue integration. Deletes are synchronous. If Cloudinary
 *     latency ever becomes a problem, the destroy call moves to a
 *     BullMQ job and this file's `deleteUpload` becomes a
 *     soft-delete-then-enqueue. The interface (`Promise<{id}>`)
 *     stays identical.
 */

import { createHash } from 'node:crypto';

import { env } from '../../config/env';
import { ApiError } from '../../shared/core/ApiError';

import * as mediaRepo from './media.repository';
import { ownerUploadFolder } from './upload.service';

import type { MediaAssetDoc } from '../../shared/models/MediaAsset.model';
import type {
  MediaAsset,
  MediaAssetListQuery,
  MediaResourceType,
  Paginated,
  RecordUploadBody,
} from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────

/**
 * The page size used when `MediaAssetListQuery.pageSize` is omitted.
 *
 * 24 is chosen to fit a 6-column grid on desktop (4 rows) and a
 * 2-column grid on mobile (12 rows). It is NOT a platform-wide
 * default -- every module with a list endpoint declares its own, and
 * the wire contract explicitly allows the client to override it.
 *
 * MUST MATCH `DEFAULT_PAGE_SIZE` in `media.controller.ts`. The
 * controller applies the same default before the value reaches this
 * function; the duplication here is defense-in-depth for any future
 * internal caller (a script, a worker) that bypasses the controller.
 */
const DEFAULT_PAGE_SIZE = 24;

/**
 * Hard ceiling on `pageSize`. Matches the "no unbounded reads" rule --
 * a caller requesting `pageSize=100000` is either a bug or an abuse
 * attempt, and either way we reject it at the service boundary so the
 * DB never sees the query.
 *
 * MUST MATCH `MAX_PAGE_SIZE` in `media.controller.ts`.
 */
const MAX_PAGE_SIZE = 100;

// ─────────────────────────────────────────────────────────────
// Public return types
// ─────────────────────────────────────────────────────────────

/**
 * What `listForOwner` returns: the canonical `Paginated<MediaAsset>`
 * envelope from `@businessplus/shared-types`.
 *
 * Aliased rather than redeclared so the controller's
 * `sendPaginated(res, page, ...)` call is type-safe by construction
 * -- if the shared contract ever gains a field, this alias inherits it
 * without a change here.
 */
export type MediaAssetPage = Paginated<MediaAsset>;

/**
 * What `deleteUpload` returns. Just the id -- the caller already
 * knows it, but returning the confirmed id lets the controller emit
 * a symmetric response shape for any future batch-delete variant
 * without a second endpoint.
 */
export interface DeleteUploadResult {
  readonly id: string;
}

// ─────────────────────────────────────────────────────────────
// Wire mapper
// ─────────────────────────────────────────────────────────────

/**
 * Translate a stored `MediaAssetDoc` into the wire `MediaAsset`
 * contract.
 *
 * Two fields are DROPPED, deliberately:
 *
 *   - `ownerId`   -- the caller already knows who they are; leaking
 *                    another user's id would be a design mistake.
 *   - `deletedAt` -- the read endpoints filter to live rows, so this
 *                    is always `null` here. Exposing it would invite
 *                    clients to build "deleted" UIs on a field that
 *                    is never populated on the wire.
 *
 * `_id` becomes `id` (string), and `createdAt` becomes an ISO-8601
 * string. Same shape-shifting the review service's mappers do. This
 * is the ONLY place in the module that touches `.toString()` on an
 * ObjectId -- enforced by keeping all other reads on `.lean()` and
 * passing raw docs to this function.
 */
function toWire(doc: MediaAssetDoc): MediaAsset {
  return {
    id: doc._id.toString(),
    publicId: doc.publicId,
    secureUrl: doc.secureUrl,
    resourceType: doc.resourceType,
    bytes: doc.bytes,
    format: doc.format,
    originalName: doc.originalName,
    createdAt: doc.createdAt.toISOString(),
  };
}

// ─────────────────────────────────────────────────────────────
// Cloudinary destroy -- shared with the admin console slice
// ─────────────────────────────────────────────────────────────

/**
 * Compute the Cloudinary SHA-1 signature.
 *
 * See the file header "WHY A DUPLICATED `computeSignature` HELPER"
 * for why this is not imported from `upload.service.ts`.
 *
 * The algorithm: sort the keys alphabetically, concatenate as
 * `key=value&key=value`, append the API secret, SHA-1 hash, hex
 * encode. Cloudinary's server performs the same calculation against
 * the params it received. A mismatch -- caused by missing the sort,
 * stringifying a number differently, or including an unsignable
 * field -- is the single most common cause of "Invalid Signature"
 * errors.
 */
function computeSignature(
  params: Readonly<Record<string, string | number>>,
  apiSecret: string,
): string {
  const sortedKeys = Object.keys(params).sort();
  const paramString = sortedKeys
    .map((key) => `${key}=${String(params[key])}`)
    .join('&');
  return createHash('sha1').update(paramString + apiSecret).digest('hex');
}

/**
 * The shape Cloudinary returns from the destroy endpoint. Only the
 * `result` token is inspected -- anything else Cloudinary adds
 * (timestamps, error detail) is for their dashboard, not for our
 * program flow.
 */
interface CloudinaryDestroyResponse {
  readonly result?: string;
}

/**
 * Destroy the bytes at Cloudinary for a given publicId + resourceType.
 *
 * EXPORTED for the admin `/admin/media` slice, which performs the
 * same destroy-then-soft-delete operation platform-wide. See the
 * file header "WHY `destroyOnCloudinary` IS EXPORTED" for why this
 * is a shared export and not a duplication. The function's contract
 * is stable across both callers: a resolved promise means the bytes
 * are gone (or were already gone); a thrown `ApiError` means they
 * might still exist.
 *
 * Throws `ApiError.internal` if Cloudinary credentials are missing
 * (same boundary rule as `upload.service.ts:signUpload`), and
 * `ApiError.badGateway` if Cloudinary's response is anything other
 * than a successful destroy or an explicit "not found".
 *
 * `result: 'not found'` is treated as SUCCESS -- see the file header
 * "WHY `result: 'not found'` ... IS SUCCESS". The only case that
 * throws is an actual rejection (permission, quota, malformed
 * publicId), because those are the cases where retrying later might
 * succeed and the caller needs to know the bytes are still there.
 *
 * The signature covers exactly two params: `public_id` and
 * `timestamp`. Same rule as the upload endpoint: `api_key` and the
 * signature itself are excluded by Cloudinary's contract. Sending
 * any additional param in the body would require signing it, and we
 * send none.
 */
export async function destroyOnCloudinary(
  publicId: string,
  resourceType: MediaResourceType,
): Promise<void> {
  const cloudName = env.CLOUDINARY_CLOUD_NAME;
  const apiKey = env.CLOUDINARY_API_KEY;
  const apiSecret = env.CLOUDINARY_API_SECRET;

  if (
    cloudName === undefined ||
    apiKey === undefined ||
    apiSecret === undefined
  ) {
    throw ApiError.internal('Cloudinary is not configured', {
      code: 'CLOUDINARY_NOT_CONFIGURED',
      metadata: {
        hint:
          'Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and ' +
          'CLOUDINARY_API_SECRET in the API environment.',
      },
    });
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const signature = computeSignature(
    { public_id: publicId, timestamp },
    apiSecret,
  );

  // Cloudinary's destroy endpoint reads form-encoded fields, not JSON.
  // URLSearchParams produces the exact wire format with correct
  // escaping on any character in `publicId` (folder prefixes can
  // contain `/`, which must be escaped in a form body).
  const formBody = new URLSearchParams({
    public_id: publicId,
    timestamp: String(timestamp),
    api_key: apiKey,
    signature,
  });

  const url = `https://api.cloudinary.com/v1_1/${cloudName}/${resourceType}/destroy`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formBody.toString(),
    });
  } catch (cause) {
    // Network failure -- DNS, TLS, timeout. The bytes MIGHT still
    // exist; the caller must not soft-delete based on this.
    throw ApiError.badGateway('Could not reach Cloudinary', {
      code: 'CLOUDINARY_UNREACHABLE',
      cause,
      metadata: { publicId, resourceType },
    });
  }

  if (!response.ok) {
    throw ApiError.badGateway('Cloudinary refused the destroy request', {
      code: 'CLOUDINARY_DESTROY_FAILED',
      metadata: {
        status: response.status,
        publicId,
        resourceType,
      },
    });
  }

  let payload: CloudinaryDestroyResponse;
  try {
    payload = (await response.json()) as CloudinaryDestroyResponse;
  } catch (cause) {
    // A 200 with a non-JSON body is a Cloudinary-side anomaly, not a
    // client error. We cannot confirm the destroy; treat as failure.
    throw ApiError.badGateway('Cloudinary returned a non-JSON response', {
      code: 'CLOUDINARY_DESTROY_INVALID_RESPONSE',
      cause,
      metadata: { publicId, resourceType },
    });
  }

  // 'ok'        -- bytes destroyed.
  // 'not found' -- bytes were already gone. The end state matches
  //                the intent; treat as success (idempotent delete).
  if (payload.result === 'ok' || payload.result === 'not found') {
    return;
  }

  throw ApiError.badGateway('Cloudinary rejected the destroy request', {
    code: 'CLOUDINARY_DESTROY_REJECTED',
    metadata: {
      result: payload.result,
      publicId,
      resourceType,
    },
  });
}

// ─────────────────────────────────────────────────────────────
// Duplicate-key detection -- module-private
// ─────────────────────────────────────────────────────────────

/**
 * Detect MongoDB's E11000 duplicate-key error.
 *
 * The Mongoose driver surfaces the raw error -- `err.code === 11000`
 * -- wrapped in a driver-specific object that also carries `keyPattern`
 * and `keyValue`. We only need the code.
 *
 * Typed as a predicate over `unknown` because the caller's `catch`
 * binds an `unknown` under `useUnknownInCatchVariables: true`. This
 * is the ONE place that narrows that `unknown`; the rest of the
 * service never sees a raw driver error.
 */
function isDuplicateKeyError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) {
    return false;
  }
  return (err as { code?: unknown }).code === 11000;
}

// ─────────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────────

/**
 * Ensures every attachment id belongs to the caller: each must be a
 * live asset in the caller's own media library, with no duplicates.
 *
 * SECURITY: without this, a caller could attach any publicId string
 * -- another user's private photo, or an arbitrary path -- to a
 * quotation or quote request, and our pages would render it.
 *
 * `undefined` or an empty list is allowed (attachments are optional).
 *
 * @throws {ApiError} 422 `ATTACHMENT_DUPLICATE` if an id repeats.
 * @throws {ApiError} 422 `ATTACHMENT_NOT_OWNED` if any id is not a
 *   live asset owned by `ownerId`.
 */
export async function assertOwnsMedia(
  ownerId: string,
  publicIds: readonly string[] | undefined,
): Promise<void> {
  if (publicIds === undefined || publicIds.length === 0) {
    return;
  }
  const unique = new Set(publicIds);
  if (unique.size !== publicIds.length) {
    throw ApiError.unprocessableEntity(
      'The same file was attached more than once',
      ['Remove the duplicate attachment and try again.'],
      { code: 'ATTACHMENT_DUPLICATE' },
    );
  }
  const owned = await mediaRepo.countLiveOwnedByPublicIds(ownerId, [
    ...unique,
  ]);
  if (owned !== unique.size) {
    throw ApiError.unprocessableEntity(
      'One or more attachments could not be found in your library',
      ['Remove the missing attachment and upload it again.'],
      { code: 'ATTACHMENT_NOT_OWNED' },
    );
  }
}

/**
 * Rejects a `POST /uploads/record` body unless it describes an asset
 * the caller really uploaded through a signature we issued:
 *
 *   - `publicId` must sit inside `ownerUploadFolder(ownerId)` -- the
 *     only folder `signUpload` signs for this caller.
 *   - `secureUrl` must be `https://res.cloudinary.com/<our cloud>/
 *     <resourceType>/upload/[v<digits>/]<publicId>[.<ext>]` -- no
 *     other host, cloud, query string or asset.
 *
 * Closes two holes: registering (then deleting via
 * `DELETE /uploads/:id`) someone else's Cloudinary file, and storing
 * an arbitrary external link as an "upload".
 *
 * @throws {ApiError} 422 `UPLOAD_NOT_OWNED` on any mismatch.
 * @throws {ApiError} 500 `CLOUDINARY_NOT_CONFIGURED` without a cloud name.
 */
function assertUploadBelongsToOwner(
  ownerId: string,
  data: RecordUploadBody,
): void {
  const reject = (): never => {
    throw ApiError.unprocessableEntity(
      'This upload could not be verified',
      ['The file must be uploaded through your own signed upload.'],
      { code: 'UPLOAD_NOT_OWNED' },
    );
  };

  const cloudName = env.CLOUDINARY_CLOUD_NAME;
  if (cloudName === undefined || cloudName.length === 0) {
    throw ApiError.internal('Cloudinary is not configured', {
      code: 'CLOUDINARY_NOT_CONFIGURED',
    });
  }

  const { publicId } = data;
  const prefix = `${ownerUploadFolder(ownerId)}/`;
  if (
    !publicId.startsWith(prefix) ||
    publicId.length === prefix.length ||
    publicId.includes('..') ||
    publicId.includes('\\') ||
    publicId.includes('//')
  ) {
    reject();
  }

  let url: URL;
  try {
    url = new URL(data.secureUrl);
  } catch {
    return reject();
  }
  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'res.cloudinary.com' ||
    url.port !== '' ||
    url.username !== '' ||
    url.password !== '' ||
    url.search !== '' ||
    url.hash !== ''
  ) {
    reject();
  }

  const base = `/${cloudName}/${data.resourceType}/upload/`;
  if (!url.pathname.startsWith(base)) {
    reject();
  }

  let rest: string;
  try {
    rest = decodeURIComponent(url.pathname.slice(base.length));
  } catch {
    return reject();
  }
  rest = rest.replace(/^v\d+\//, '');

  const exact = rest === publicId;
  const withExtension =
    rest.startsWith(`${publicId}.`) &&
    /^[A-Za-z0-9]{1,16}$/.test(rest.slice(publicId.length + 1));
  if (!exact && !withExtension) {
    reject();
  }
}

/**
 * Register a freshly-uploaded Cloudinary asset against the caller's
 * user id.
 *
 * Called by the browser AFTER a direct-to-Cloudinary upload succeeds.
 * The client POSTs the asset metadata; this function persists it.
 *
 * TWO-LAYER DUPLICATE PROTECTION:
 *
 *   1. A soft pre-check via `findLiveByPublicId` -- gives a clean 409
 *      with a useful message in the common "user double-clicked the
 *      record button" case.
 *   2. The partial unique index on `{ publicId, deletedAt: null }` --
 *      catches the race where two requests pass the pre-check
 *      simultaneously. Mapped to the SAME 409 so the caller cannot
 *      tell which layer caught it.
 *
 * WHY PRE-CHECK AT ALL IF THE INDEX CATCHES IT: the index throws a
 * driver error, which needs mapping. The pre-check turns the common
 * case into a first-class 409 without ever touching the error path.
 * Both layers exist; they are not redundant.
 *
 * @throws {ApiError} `MEDIA_PUBLIC_ID_TAKEN` (409) if the publicId is
 *   already registered to a live asset -- regardless of owner. See
 *   the model header for why publicId uniqueness is global.
 */
export async function recordUpload(
  ownerId: string,
  data: RecordUploadBody,
): Promise<MediaAsset> {
  // ── Layer 0: ownership -- the asset must live in the caller's
  // signed folder, and the URL must be that exact Cloudinary asset ──
  assertUploadBelongsToOwner(ownerId, data);

  // ── Layer 1: soft pre-check ──
  const existing = await mediaRepo.findLiveByPublicId(data.publicId);
  if (existing !== null) {
    throw ApiError.conflict(
      'This upload has already been registered',
      { code: 'MEDIA_PUBLIC_ID_TAKEN' },
    );
  }

  // ── Layer 2: insert (the unique index is the race-safe guard) ──
  try {
    const doc = await mediaRepo.insertMediaAsset({
      ownerId,
      publicId: data.publicId,
      secureUrl: data.secureUrl,
      resourceType: data.resourceType,
      bytes: data.bytes,
      format: data.format,
      originalName: data.originalName,
    });
    return toWire(doc);
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      // A concurrent request beat us between the pre-check and the
      // insert. Same user-visible outcome as the pre-check path.
      throw ApiError.conflict(
        'This upload has already been registered',
        { code: 'MEDIA_PUBLIC_ID_TAKEN' },
      );
    }
    throw err;
  }
}

/**
 * The caller's own asset library -- live rows only, newest first,
 * optionally filtered by resource type.
 *
 * `page` and `pageSize` come straight from the wire query. Defaults
 * are applied here, not at the route layer, so any future internal
 * caller (a script, a worker) gets the same protection against an
 * unbounded read.
 *
 * Returns the canonical `Paginated<MediaAsset>` from shared-types --
 * seven fields, including the derived `totalPages` / `hasNextPage` /
 * `hasPrevPage`. See file header "PAGINATED RESULT" for why the
 * derived fields are computed here.
 *
 * @throws {ApiError} `INVALID_PAGE_SIZE` (422) if `pageSize` exceeds
 *   `MAX_PAGE_SIZE`, or `INVALID_PAGE` (422) if `page < 1`. Both are
 *   defense-in-depth against a hand-crafted request that skipped the
 *   route-level Zod schema.
 */
export async function listForOwner(
  ownerId: string,
  query: MediaAssetListQuery,
): Promise<MediaAssetPage> {
  const page = query.page ?? 1;
  const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;

  if (!Number.isInteger(page) || page < 1) {
    throw ApiError.unprocessableEntity(
      'Invalid page',
      ['page must be a positive integer'],
      { code: 'INVALID_PAGE' },
    );
  }
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
    throw ApiError.unprocessableEntity(
      'Invalid page size',
      [`pageSize must be an integer between 1 and ${MAX_PAGE_SIZE}`],
      { code: 'INVALID_PAGE_SIZE' },
    );
  }

  const skip = (page - 1) * pageSize;
  const filters = { resourceTypes: query.resourceTypes };
  const pagination = { skip, limit: pageSize };

  // The list + count run in parallel. Both hit the same
  // `media_owner_recent` or `media_owner_type_recent` index depending
  // on whether a resource-type filter was provided; at any realistic
  // page size both queries are a single index range scan.
  const [docs, totalItems] = await Promise.all([
    mediaRepo.listLiveForOwner(ownerId, filters, pagination),
    mediaRepo.countLiveForOwner(ownerId, filters),
  ]);

  // Derived pagination fields. See file header "PAGINATED RESULT" for
  // the empty-result edge case (`totalPages === 0`, not `1`).
  const totalPages = Math.ceil(totalItems / pageSize);
  const hasNextPage = page < totalPages;
  const hasPrevPage = page > 1;

  return {
    items: docs.map(toWire),
    page,
    pageSize,
    totalItems,
    totalPages,
    hasNextPage,
    hasPrevPage,
  };
}

/**
 * Delete an asset: destroy the bytes on Cloudinary, then soft-delete
 * the registry row.
 *
 * ORDER AND FAILURE MODES (see file header for the full reasoning):
 *
 *   1. Read the asset by id + ownerId. `null` -> 404. The 404 collapses
 *      "doesn't exist", "belongs to another user", and "already
 *      deleted" into one response -- correct, because from the
 *      caller's perspective all three mean "there is no asset here
 *      for you to delete".
 *
 *   2. Destroy on Cloudinary. Any failure here throws BEFORE the row
 *      is touched, so the asset remains live and visible. A retry of
 *      the whole request re-runs both steps cleanly.
 *
 *   3. Soft-delete the row. `null` here means a concurrent delete
 *      beat us to it -- the row is already soft-deleted, which is
 *      the desired end state, so we report success rather than 404.
 *
 * @throws {ApiError} `MEDIA_NOT_FOUND` (404) if the asset is not a
 *   live row owned by `ownerId`. `CLOUDINARY_*` (502) if the destroy
 *   call fails.
 */
export async function deleteUpload(
  ownerId: string,
  id: string,
): Promise<DeleteUploadResult> {
  // ── Step 1: ownership-scoped read ──
  const asset = await mediaRepo.findLiveByOwnerAndId(id, ownerId);
  if (asset === null) {
    throw ApiError.notFound('Media asset not found', {
      code: 'MEDIA_NOT_FOUND',
    });
  }

  // ── Step 2: destroy the bytes ──
  //
  // Any throw here propagates. The row is NOT touched -- that is the
  // point. A Cloudinary failure means the user still sees the asset
  // and can retry.
  await destroyOnCloudinary(asset.publicId, asset.resourceType);

  // ── Step 3: soft-delete the row ──
  //
  // `null` here means a concurrent DELETE for the same asset won the
  // race. The other caller already soft-deleted the row AND already
  // ran its own destroy on Cloudinary (which returned 'not found'
  // because we destroyed first). The desired end state holds. Report
  // success -- 404 here would tell the user "nothing happened" when
  // in fact their delete succeeded.
  await mediaRepo.softDeleteForOwner(id, ownerId);

  return { id };
}