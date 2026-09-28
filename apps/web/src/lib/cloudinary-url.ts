/**
 * @businessplus/web -- Cloudinary read-side URL builder
 *
 * Turns a Cloudinary public_id into a delivery CDN URL, optionally
 * with transformation parameters baked into the path. The inverse of
 * `./cloudinary.ts` (which handles writes): that module takes a File
 * and returns a public_id; this module takes a public_id and returns
 * the URL to render it.
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE EXISTS
 * ---------------------------------------------------------------------
 *
 *   Three surfaces currently render avatars, review photos, and
 *   quotation attachments. All three were blocked on a URL builder
 *   (handoff Section 25, "Known Issue C" and "Known Issue K"): the
 *   models store Cloudinary public_ids (or, for User.avatarUrl, a
 *   full URL) and there was no canonical way to turn them into a
 *   `src` attribute. Every renderer was rendering initials or
 *   placeholder boxes because the URL-building step had no home.
 *
 *   This file is that home. One function, one place to change the
 *   URL format, one place to add a new transformation.
 *
 * ---------------------------------------------------------------------
 * WHY TRANSFORMATIONS ARE BUILT HERE, NOT STORED IN THE DB
 * ---------------------------------------------------------------------
 *
 *   The database stores ONE public_id per asset. It does NOT store
 *   pre-transformed URLs. Rationale:
 *
 *     - A stored URL embeds the transform parameters at write time.
 *       Changing the avatar size six months later means either a
 *       migration to rewrite every URL, or two code paths (old URLs
 *       frozen at the old size, new URLs at the new size) that
 *       diverge forever.
 *
 *     - Cloudinary's transforms are cheap to compute at request time
 *       and cache aggressively at the CDN edge. A `w_64,h_64,c_fill`
 *       avatar is served as a 2KB WebP on the second request; the
 *       storage cost of the ORIGINAL is unchanged.
 *
 *     - The same public_id can back multiple render sizes (nav avatar
 *       64px, profile avatar 128px, admin table avatar 32px) without
 *       touching the DB.
 *
 *   The rule mirrors the rest of the codebase: store identity,
 *   compute presentation. Same posture as the money contract (store
 *   minor units + ISO code, format at render).
 *
 * ---------------------------------------------------------------------
 * THE PUBLIC_ID SHAPE -- FOLDER IS INCLUDED
 * ---------------------------------------------------------------------
 *
 *   `upload.service.ts` signs `{ folder: 'businessplus', timestamp }`.
 *   Cloudinary returns a public_id that INCLUDES the folder prefix
 *   (e.g. `businessplus/reviews/abc123`). This function therefore
 *   does NOT prepend the folder -- the stored value is already the
 *   full public_id and the URL is `.../upload/{public_id}` verbatim.
 *
 *   A stored value with a leading slash (`/businessplus/xyz`) would
 *   produce a double-slash URL; the strip below normalises that.
 *
 * ---------------------------------------------------------------------
 * ABSOLUTE-URL PASSTHROUGH
 * ---------------------------------------------------------------------
 *
 *   `User.avatarUrl` is documented as "Absolute URL to a Cloudinary-
 *   hosted avatar". Every other Cloudinary-backed field
 *   (`Review.photoPublicIds`, `Review.customerAvatarPublicId`,
 *   `Quotation.provider.avatarPublicId`,
 *   `Quotation.attachmentPublicIds`) is a public_id.
 *
 *   The two shapes are indistinguishable at the type level -- both
 *   are `string`. Rather than push the ambiguity up to every caller,
 *   this function detects an already-absolute URL and returns it
 *   unchanged. A `http://` or `https://` prefix is a URL; anything
 *   else is a public_id.
 *
 *   When User.avatarUrl is migrated to store public_ids (a one-line
 *   service change), this branch becomes dead and the file loses
 *   four lines. Acceptable cost for tolerating today's split.
 *
 * ---------------------------------------------------------------------
 * 'raw' RESOURCE TYPE -- TRANSFORMS ARE SKIPPED
 * ---------------------------------------------------------------------
 *
 *   Cloudinary serves three resource types via separate URL
 *   prefixes: `/image/upload/`, `/video/upload/`, `/raw/upload/`.
 *   Transforms (`w_`, `h_`, `c_fill`, etc.) apply only to image and
 *   video. Passing a transform segment on a raw asset (PDF, DOCX)
 *   produces a URL Cloudinary rejects with a 400.
 *
 *   This function therefore IGNORES transform options when
 *   `resourceType === 'raw'`. The caller can pass them harmlessly;
 *   they simply do not appear in the output URL. Documented here so
 *   the omission is intentional, not a bug to "fix" later.
 *
 * ---------------------------------------------------------------------
 * MISSING CONFIGURATION -- RETURN null, DO NOT THROW
 * ---------------------------------------------------------------------
 *
 *   `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME` must be set in
 *   `apps/web/.env.local`. If it is unset (a fresh checkout, a
 *   misconfigured preview deploy), this function returns `null` for
 *   every call.
 *
 *   Rationale: the alternative -- throw -- would turn every avatar
 *   into a 500 page. The current renderers already fall back to
 *   initials when no image URL is available; returning `null` means
 *   a misconfigured deployment degrades to the pre-builder behavior
 *   (initials everywhere) rather than breaking the whole page.
 *
 *   The signal that something is wrong: every avatar renders as
 *   initials, and the deployment's env panel shows the var missing.
 *   That is louder than a 500 at the top of every page.
 *
 * ---------------------------------------------------------------------
 * INPUT NORMALISATION -- EMPTY STRING, WHITESPACE, null
 * ---------------------------------------------------------------------
 *
 *   Any of `null`, `undefined`, `''`, or a whitespace-only string
 *   produces `null`. Callers can write:
 *
 *     const src = buildCloudinaryUrl(user.avatarUrl, 'image', AVATAR_NAV);
 *     return src !== null ? <img src={src} /> : <Initials />;
 *
 *   without a separate `hasAvatar` check. The `null` return is the
 *   only signal the caller needs.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No signed-URL generation. All assets are uploaded with the
 *     default `type: upload` (public), so reads are plain CDN URLs.
 *     Private assets would need a signed-URL flow -- not needed
 *     today, and adding it here would pollute the common case.
 *
 *   - No responsive `srcset` builder. A future `<ResponsiveImage>`
 *     component can call this function twice with different widths.
 *     The srcset string is a React concern, not a URL concern.
 *
 *   - No `<Image>` integration. next/image needs `width`/`height`
 *     on every call site anyway; a wrapper would just move the
 *     required props one level down without removing them.
 */

import type { CloudinaryResourceType } from './cloudinary';

// -----------------------------------------------------------------------------
// Configuration
// -----------------------------------------------------------------------------

/**
 * The Cloudinary cloud name. Public by design -- the same value is
 * exposed on every CDN URL this function returns. Read from the
 * `NEXT_PUBLIC_` env namespace so it inlines into the client bundle
 * at build time.
 *
 * `undefined` when the env var is unset. Every public function below
 * checks for this and returns `null` -- see "MISSING CONFIGURATION"
 * in the file header.
 */
const CLOUD_NAME: string | undefined =
  process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;

/**
 * Cloudinary's delivery CDN base. Distinct from the upload endpoint
 * in `upload.service.ts` (`api.cloudinary.com/v1_1/...`) -- reads
 * and writes hit different hosts. This is the reads host.
 */
const DELIVERY_BASE = 'https://res.cloudinary.com';

// -----------------------------------------------------------------------------
// Public types
// -----------------------------------------------------------------------------

/**
 * A single Cloudinary transformation. Modelled as a plain object of
 * optional fields rather than an array of `{ key, value }` pairs so
 * callers get autocomplete on every Cloudinary primitive we expose.
 *
 * Only the fields we actually use are declared. Cloudinary supports
 * dozens more (`e_` effects, `l_` overlays, `r_` rounding, etc.);
 * adding one is a two-line change here (declare the field, append
 * its segment). YAGNI on the transform catalogue -- the presets
 * below cover the current three surfaces, and adding a fourth
 * feature adds its transform at that moment.
 */
export interface CloudinaryTransformOptions {
  /**
   * Target width in pixels. On an avatar with `crop: 'fill'` this is
   * the exact rendered width; with `crop: 'limit'` it is the
   * maximum (aspect preserved, no upscale).
   */
  readonly width?: number;

  /** Target height in pixels. Same semantics as `width`. */
  readonly height?: number;

  /**
   * Resize strategy.
   *
   *   'fill'  -- resize to width x height, cropping the excess.
   *              Used for avatars (square frame, face centered)
   *              and review photo thumbnails.
   *   'limit' -- resize so neither dimension exceeds the target,
   *              preserving aspect ratio, never upscaling. Used
   *              for full-size review photo display.
   *   'fit'   -- resize to fit within width x height, preserving
   *              aspect ratio. May letterbox.
   *   'scale' -- stretch to exact dimensions. Rarely correct.
   *   'thumb' -- Cloudinary's "smart" thumbnail; combines fill with
   *              gravity auto. Equivalent to `fill` + `gravity:
   *              'auto'` for our purposes.
   */
  readonly crop?: 'fill' | 'fit' | 'limit' | 'scale' | 'thumb';

  /**
   * Focal point selection when cropping.
   *
   *   'auto'   -- Cloudinary's AI picks the subject. Correct choice
   *               for avatars -- centers on the face when a face is
   *               detected, falls back to a saliency map otherwise.
   *   'face'   -- face-only; falls back to center when no face is
   *               detected. 'auto' is a superset of this.
   *   'center' -- geometric center. Used when 'auto' would be
   *               distracting (e.g. cropping a document scan).
   */
  readonly gravity?: 'auto' | 'face' | 'center';

  /**
   * Compression quality.
   *
   *   'auto'       -- Cloudinary picks a quality that keeps the
   *                   image visually lossless while minimising bytes.
   *                   Correct default for every use case here.
   *   'auto:good'  -- slightly higher quality, larger file.
   *   'auto:best'  -- highest quality, largest file.
   *   number       -- 1-100, explicit. Rarely the right answer.
   */
  readonly quality?: 'auto' | 'auto:good' | 'auto:best' | number;

  /**
   * Output format.
   *
   *   'auto' -- deliver WebP/AVIF to browsers that advertise support,
   *             JPEG/PNG otherwise. Content negotiation at the CDN
   *             edge. Correct default.
   *   Other  -- explicit format override. Used when the caller needs
   *             a specific format (e.g. a PNG for transparency that
   *             WebP's lossy mode would break).
   */
  readonly format?: 'auto' | 'webp' | 'avif' | 'jpg' | 'png';

  /**
   * Device-pixel-ratio multiplier. `'auto'` lets Cloudinary serve a
   * higher-resolution image to retina displays. Rarely needed with
   * `format: 'auto'` already in play; exposed for the case where an
   * avatar needs to be sharp on a 3x display and the base size is
   * small enough that doubling it is negligible.
   */
  readonly dpr?: 'auto' | number;
}

// -----------------------------------------------------------------------------
// Presets
// -----------------------------------------------------------------------------

/**
 * Nav-bar avatar (MarketingHeader / ProviderHeader). 64x64 with face
 * gravity -- the small circle next to the bell. Twice the CSS pixel
 * size so retina displays stay sharp; DPR auto handles the rest.
 */
export const AVATAR_NAV_PRESET: CloudinaryTransformOptions = {
  width: 64,
  height: 64,
  crop: 'fill',
  gravity: 'auto',
  quality: 'auto',
  format: 'auto',
};

/**
 * Large avatar (profile pages, provider detail, review author
 * headshot). 128x128 with face gravity. Same transform shape as the
 * nav preset, larger dimensions -- kept as a separate export so a
 * future design change to one does not silently change the other.
 */
export const AVATAR_LARGE_PRESET: CloudinaryTransformOptions = {
  width: 128,
  height: 128,
  crop: 'fill',
  gravity: 'auto',
  quality: 'auto',
  format: 'auto',
};

/**
 * Review photo thumbnail. 240x240 square crop -- grid tiles on the
 * review detail page. Crop-centered (not face) because a review
 * photo is usually a work-site shot, not a portrait; face gravity
 * would mispick the subject.
 */
export const REVIEW_PHOTO_THUMB_PRESET: CloudinaryTransformOptions = {
  width: 240,
  height: 240,
  crop: 'fill',
  gravity: 'center',
  quality: 'auto',
  format: 'auto',
};

/**
 * Full-size review photo. 1600px cap on the long edge, aspect
 * preserved, no upscale. Used by the lightbox / expanded view.
 * `limit` rather than `fit` because a small original (a 400px photo
 * a customer uploaded from an old phone) should display at its
 * native size, not be blown up to 1600px and pixelated.
 */
export const REVIEW_PHOTO_FULL_PRESET: CloudinaryTransformOptions = {
  width: 1600,
  height: 1600,
  crop: 'limit',
  quality: 'auto',
  format: 'auto',
};

// -----------------------------------------------------------------------------
// Internal helpers
// -----------------------------------------------------------------------------

/**
 * Return `true` when the input is already an absolute URL. Covers
 * `http://`, `https://`, and protocol-relative `//`. See "ABSOLUTE-
 * URL PASSTHROUGH" in the file header for why this branch exists.
 */
function isAbsoluteUrl(value: string): boolean {
  return (
    value.startsWith('https://') ||
    value.startsWith('http://') ||
    value.startsWith('//')
  );
}

/**
 * Strip a single leading slash from a public_id. Cloudinary public
 * IDs never start with `/`; a stored value that does would produce a
 * `//` in the URL that some CDN edges normalise and others reject.
 * One strip, no loop -- a `//foo` input is invalid data, not a path
 * to normalise twice.
 */
function stripLeadingSlash(value: string): string {
  return value.startsWith('/') ? value.slice(1) : value;
}

/**
 * Serialise a `CloudinaryTransformOptions` object into the
 * comma-separated segment Cloudinary expects between `upload/` and
 * the public_id.
 *
 * The field-to-segment mapping is the Cloudinary URL grammar:
 *
 *   width      -> `w_{n}`
 *   height     -> `h_{n}`
 *   crop       -> `c_{value}`
 *   gravity    -> `g_{value}`
 *   quality    -> `q_{value}`  (string literals pass through; numbers
 *                               stringify directly)
 *   format     -> `f_{value}`
 *   dpr        -> `dpr_{value}`
 *
 * Field ORDER in the output does not matter to Cloudinary (it parses
 * the segment as a set), but a stable order -- the one declared here,
 * which matches Cloudinary's own docs -- makes the URLs diffable in
 * tests and predictable in a browser's network panel.
 *
 * Returns the empty string when no fields are set, so the caller can
 * conditionally include the segment without an extra check.
 */
function buildTransformSegment(
  options: CloudinaryTransformOptions,
): string {
  const parts: string[] = [];

  if (options.width !== undefined) {
    parts.push(`w_${options.width}`);
  }
  if (options.height !== undefined) {
    parts.push(`h_${options.height}`);
  }
  if (options.crop !== undefined) {
    parts.push(`c_${options.crop}`);
  }
  if (options.gravity !== undefined) {
    parts.push(`g_${options.gravity}`);
  }
  if (options.quality !== undefined) {
    parts.push(`q_${options.quality}`);
  }
  if (options.format !== undefined) {
    parts.push(`f_${options.format}`);
  }
  if (options.dpr !== undefined) {
    parts.push(`dpr_${options.dpr}`);
  }

  return parts.join(',');
}

// -----------------------------------------------------------------------------
// Public API
// -----------------------------------------------------------------------------

/**
 * Build a Cloudinary delivery URL from a public_id and optional
 * transform options.
 *
 * Returns `null` -- never throws -- for every failure mode:
 *
 *   - `publicId` is `null`, `undefined`, `''`, or whitespace-only.
 *   - `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME` is not configured.
 *
 * A caller that gets `null` should render the fallback (initials for
 * avatars, a placeholder box for photos). See "MISSING CONFIGURATION"
 * in the file header for why the failure is silent rather than loud.
 *
 * If `publicId` is already an absolute URL, it is returned unchanged
 * (see "ABSOLUTE-URL PASSTHROUGH"). If `resourceType` is `'raw'`,
 * `options` is ignored (see "'raw' RESOURCE TYPE").
 *
 * @param publicId     The Cloudinary public_id (e.g.
 *                     `businessplus/reviews/abc123`). Folder prefix
 *                     is included by Cloudinary in the stored value.
 * @param resourceType One of `'image' | 'video' | 'raw'`. Defaults to
 *                     `'image'` -- the correct type for every current
 *                     caller.
 * @param options      Transformation options. See the presets above
 *                     for the shapes the app actually uses.
 * @returns The delivery URL, or `null` when the URL cannot be built.
 */
export function buildCloudinaryUrl(
  publicId: string | null | undefined,
  resourceType: CloudinaryResourceType = 'image',
  options: CloudinaryTransformOptions = {},
): string | null {
  // -- Step 1: normalise the input --
  if (publicId === null || publicId === undefined) {
    return null;
  }
  const trimmed = publicId.trim();
  if (trimmed.length === 0) {
    return null;
  }

  // -- Step 2: absolute URL passthrough --
  // See "ABSOLUTE-URL PASSTHROUGH" in the file header.
  if (isAbsoluteUrl(trimmed)) {
    return trimmed;
  }

  // -- Step 3: configuration check --
  // See "MISSING CONFIGURATION" in the file header.
  if (CLOUD_NAME === undefined || CLOUD_NAME.length === 0) {
    return null;
  }

  // -- Step 4: normalise the public_id --
  const cleanId = stripLeadingSlash(trimmed);

  // -- Step 5: build the transform segment --
  //
  // Raw assets do not accept transforms -- passing one produces a
  // 400 from Cloudinary. See "'raw' RESOURCE TYPE" in the header.
  const transformSegment =
    resourceType === 'raw' ? '' : buildTransformSegment(options);

  // -- Step 6: assemble the URL --
  //
  // Two shapes:
  //
  //   with transforms:
  //     {base}/{cloud}/{type}/upload/{transforms}/{publicId}
  //
  //   without transforms:
  //     {base}/{cloud}/{type}/upload/{publicId}
  //
  const base = `${DELIVERY_BASE}/${CLOUD_NAME}/${resourceType}/upload`;

  if (transformSegment.length === 0) {
    return `${base}/${cleanId}`;
  }

  return `${base}/${transformSegment}/${cleanId}`;
}