/**
 * @businessplus/api -- Cloudinary URL builder
 *
 * Produces a delivery URL from a Cloudinary public ID. Read-only;
 * no I/O, no env mutation, no side effects.
 *
 * MIRRORS THE WEB APP'S HELPER
 *
 *   `apps/web/src/lib/cloudinary-url.ts` has the same responsibility
 *   on the browser side. The two produce IDENTICAL URLs for the same
 *   public ID given the same transform -- the format is defined by
 *   Cloudinary, not by either app.
 *
 *   They are TWO files rather than one shared package because:
 *
 *     - The API imports `env` from `./env`; the web app receives the
 *       cloud name via its own server-side plumbing. Two different
 *       env-access paths.
 *
 *     - The API version can safely read the env synchronously; the
 *       web version runs in both Server and Client Components and
 *       can't assume `process.env` is available.
 *
 *     - The transform sets may diverge -- an API-side list thumbnail
 *       optimizes for a specific pixel budget while a client render
 *       might want a different crop. Sharing a single file would
 *       force both sides to agree on a transform that fits neither.
 *
 *   If a third consumer appears and the divergence is trivial,
 *   promote to `@businessplus/shared-config`. Today, two call sites
 *   with different needs -- do not.
 *
 * ---------------------------------------------------------------------
 * WHY THIS LIVES IN `config/` (NOT `shared/` OR A MODULE)
 * ---------------------------------------------------------------------
 *
 *   The file header of `catalog.service.ts` predicted this file's
 *   path verbatim:
 *
 *     "That builder needs `CLOUDINARY_CLOUD_NAME` from env ...
 *      adding it is a Phase 4 follow-up that ships alongside
 *      `config/cloudinary.ts` and the upload endpoints."
 *
 *   The prediction held. A function that reads ONE env value and
 *   produces a URL is config-adjacent -- matching the sibling
 *   `config/env.ts`, `config/redis.ts`, and `config/database.ts`. It
 *   has no knowledge of services, media assets, or any domain model;
 *   a banner, a provider avatar, and a page image would all consume
 *   it the same way.
 *
 * ---------------------------------------------------------------------
 * THE URL FORMAT (CLOUDINARY'S, NOT OURS)
 * ---------------------------------------------------------------------
 *
 *   https://res.cloudinary.com/{cloud_name}/image/upload/
 *     {transformations}/{public_id}
 *
 *   The `public_id` segment INCLUDES the folder prefix -- see
 *   `packages/shared-types/src/media.ts`'s header: with
 *   `CLOUDINARY_UPLOAD_FOLDER=businessplus`, the stored value looks
 *   like `businessplus/xyz`, not bare `xyz`. The builder does NOT
 *   prepend the folder (handoff v24 Lesson #328).
 *
 *   The `transformations` segment is what makes this builder useful
 *   versus `MediaAsset.secureUrl` -- see "WHY NOT <secure_url>"
 *   below.
 *
 * ---------------------------------------------------------------------
 * WHY NOT `<secure_url>` FROM THE UPLOAD RESPONSE
 * ---------------------------------------------------------------------
 *
 *   `<secure_url>` (stored as `MediaAsset.secureUrl`) is the
 *   ORIGINAL asset at full resolution. Loading an 8.6 MB original
 *   for a 260-pixel-wide card costs bandwidth on every list render.
 *
 *   This builder's default transform (`f_auto,q_auto,w_600`) delivers
 *   a modern-format, quality-tuned, reasonably-sized image that
 *   Cloudinary serves from its edge:
 *
 *     f_auto -- Cloudinary picks the best format the browser accepts
 *               (AVIF where supported, WebP, fallback JPEG/PNG).
 *     q_auto -- Cloudinary's perceptual-quality algorithm picks the
 *               smallest file that looks indistinguishable to the eye.
 *     w_600  -- 2x the typical card slot (260px CSS) for retina
 *               displays. Height scales proportionally; the card's
 *               CSS `background-size: cover` handles the crop.
 *
 * ---------------------------------------------------------------------
 * IMAGE-ONLY ASSUMPTION
 * ---------------------------------------------------------------------
 *
 *   The URL format `/image/upload/` is IMAGE-specific. A raw asset
 *   (PDF) or a video would need a different path segment
 *   (`/raw/upload/`, `/video/upload/`). This builder assumes the
 *   public ID refers to an image.
 *
 *   The invariant holds today: the admin service media manager
 *   enforces it at upload time (the file input's `accept="image/*"`)
 *   and at library-pick time (`resourceTypes: ['image']`). Callers
 *   from a future feature that attaches non-image assets MUST build
 *   a variant of this helper or extend it with a resource-type
 *   parameter -- do not silently pass a raw ID through.
 *
 * ---------------------------------------------------------------------
 * GRACEFUL DEGRADATION WHEN THE ENV IS MISSING
 * ---------------------------------------------------------------------
 *
 *   `env.CLOUDINARY_CLOUD_NAME` is OPTIONAL by design -- the API
 *   boots without Cloudinary configured (matching `config/env.ts`'s
 *   documented behaviour). When the value is undefined, this builder
 *   returns `null`. Callers MUST handle that case, which is why the
 *   wire contract types the corresponding field as
 *   `string | null`.
 *
 *   This mirrors the "fail at the feature boundary, not at boot"
 *   posture `upload.service.ts` uses for the same env value. An
 *   absent cloud name should degrade a feature, not brick the API.
 *
 *   NOTE ON THE DIFFERENT FAILURE POSTURES: `upload.service.ts`
 *   THROWS when the env is missing, because a signature request with
 *   no cloud name CANNOT be fulfilled -- there is no valid answer
 *   other than an error. This builder RETURNS NULL, because a
 *   thumbnail request with no cloud name has a valid "no image"
 *   answer. Two different write/read postures; both documented where
 *   they live.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No signature generation. That is `upload.service.ts`.
 *   - No Cloudinary Admin API calls (list, rename, destroy). Those
 *     are `media.service.ts`'s domain, and they use raw HTTP with
 *     the secret -- not a URL builder.
 *   - No transform validation. A caller that passes a malformed
 *     transform string produces a URL Cloudinary will reject; the
 *     rejection is visible in the browser as a broken image, which
 *     is the correct feedback. Silent validation would hide the
 *     mistake.
 *   - No format normalization. The `publicId` is passed verbatim
 *     after the transform segment -- no encoding, no extension
 *     stripping. Cloudinary's parser handles both.
 */

import { env } from './env';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Default transformation preset for card thumbnails and small
 * previews. See "WHY NOT <secure_url>" in the file header for the
 * rationale on each transform.
 *
 * Deliberately a string constant (not an object) -- Cloudinary's
 * transform segment is a comma-joined token string, and keeping it
 * as one lets a caller pass its own preset trivially.
 */
const DEFAULT_THUMBNAIL_TRANSFORMS = 'f_auto,q_auto,w_600';

// -----------------------------------------------------------------------------
// Public API
// -----------------------------------------------------------------------------

/**
 * Build a Cloudinary delivery URL from a public ID.
 *
 * @param publicId - The Cloudinary identifier INCLUDING the folder
 *   prefix (e.g. `businessplus/xyz`). NOT a bare id, NOT a URL.
 *
 * @param transforms - Optional transformation segment override. When
 *   omitted, `DEFAULT_THUMBNAIL_TRANSFORMS` is used. Pass an empty
 *   string for the original (untransformed) asset -- the delivery URL
 *   for the bytes exactly as uploaded.
 *
 * @returns The delivery URL, or `null` when
 *   `env.CLOUDINARY_CLOUD_NAME` is unset (Cloudinary not configured)
 *   or `publicId` is empty.
 *
 * @example
 *   buildCloudinaryUrl('businessplus/abc123');
 *   // -> 'https://res.cloudinary.com/mybucket/image/upload/f_auto,q_auto,w_600/businessplus/abc123'
 *
 *   buildCloudinaryUrl('businessplus/abc123', 'w_1600');
 *   // -> 'https://res.cloudinary.com/mybucket/image/upload/w_1600/businessplus/abc123'
 *
 *   buildCloudinaryUrl('businessplus/abc123', '');
 *   // -> 'https://res.cloudinary.com/mybucket/image/upload/businessplus/abc123'
 *   //    (no transform segment -- original bytes)
 */
export function buildCloudinaryUrl(
  publicId: string,
  transforms: string = DEFAULT_THUMBNAIL_TRANSFORMS,
): string | null {
  const cloudName = env.CLOUDINARY_CLOUD_NAME;
  if (cloudName === undefined || cloudName.length === 0) {
    return null;
  }

  if (publicId.length === 0) {
    return null;
  }

  // A trailing slash after `upload/` is required even when the
  // transform segment is empty -- Cloudinary's parser treats
  // `/upload/` as "no transforms, original asset" and `/upload//`
  // (double slash) as malformed. The conditional below produces the
  // correct single-slash form for both cases.
  const transformSegment = transforms.length > 0 ? `${transforms}/` : '';

  return `https://res.cloudinary.com/${cloudName}/image/upload/${transformSegment}${publicId}`;
}