'use client';

/**
 * @businessplus/web -- user avatar (image with initials fallback)
 *
 * Renders a circular avatar for a user. If the user has a resolvable
 * avatar URL, renders it as an <img>; otherwise renders their
 * initials inside a colored circle. If the image itself fails to
 * load (broken URL, deleted asset, network drop mid-session), the
 * component swaps to the initials fallback on the fly.
 *
 * ---------------------------------------------------------------------
 * WHY A SHARED COMPONENT
 * ---------------------------------------------------------------------
 *
 *   Three surfaces currently render a user avatar:
 *
 *     - MarketingHeader's mobile drawer
 *     - UserMenu (the desktop dropdown in MarketingHeader)
 *     - ProviderHeader
 *
 *   Before this component existed, each surface carried its own
 *   `getInitial(name)` / `getInitials(name)` helper and its own
 *   avatar circle markup. Two of the three would have needed the
 *   same img-with-fallback logic when real avatars landed. One
 *   shared component is cheaper than three parallel implementations
 *   that will drift.
 *
 * ---------------------------------------------------------------------
 * INITIALS FALLBACK IS THE LOADING AND ERROR STATE
 * ---------------------------------------------------------------------
 *
 *   The initials circle is not a placeholder shown only before the
 *   image loads -- it is the permanent fallback for users who have
 *   never uploaded an avatar, AND the recovery state for users whose
 *   avatar URL resolves to a 404 (Cloudinary asset deleted, user
 *   migrated, etc.).
 *
 *   Two failure triggers flip the component to initials:
 *
 *     1. `buildCloudinaryUrl` returns null -- no avatar_url set, or
 *        the value was empty/whitespace, or the Cloudinary cloud
 *        name env var is unset.
 *
 *     2. The <img>'s `onError` fires -- the URL existed but the
 *        asset could not be fetched.
 *
 *   Both paths lead to the same visual result. The customer never
 *   sees a broken-image icon.
 *
 * ---------------------------------------------------------------------
 * SIZE PROP -- THREE DISCRETE SIZES, NOT A PIXEL NUMBER
 * ---------------------------------------------------------------------
 *
 *   Callers pass `size="sm" | "md" | "lg"`, not a raw pixel count.
 *   The pixel values (and the matching Cloudinary transform preset)
 *   live in the CSS module and in `cloudinary-url.ts` respectively.
 *
 *   Rationale: the two must stay in sync. If a caller passed
 *   `size={48}` and the CSS rendered 48px but the Cloudinary preset
 *   was still fetching 64px, the browser would downscale a larger
 *   image -- wasteful but not wrong. The reverse (CSS 64px, image
 *   48px) would render visibly blurry. A discrete union keeps the
 *   two decision points tied together by a single literal.
 *
 *   sm -- 32px. Inline table rows, dense lists.
 *   md -- 40px. Nav header, review author headshot (default).
 *   lg -- 80px. Profile pages, expanded review author card.
 *
 * ---------------------------------------------------------------------
 * WHY A CLIENT COMPONENT
 * ---------------------------------------------------------------------
 *
 *   `imgFailed` is React state, and `onError` is a DOM event handler.
 *   Neither works in a Server Component. The component is a leaf --
 *   its parent can stay a Server Component and render this at the
 *   boundary, same pattern as every other client island in the app.
 *
 * ---------------------------------------------------------------------
 * ACCESSIBILITY
 * ---------------------------------------------------------------------
 *
 *   - `<img>` branch: `alt` is the user's display name. Screen
 *     readers announce "Rajesh Kumar" when the avatar is the only
 *     thing conveying identity (e.g. in a compact header row).
 *
 *   - Initials branch: `<span role="img" aria-label="...">`. The
 *     initials text is decorative (a sighted user reads the shape,
 *     not the letters); the aria-label carries the semantic content.
 *
 *   - `alt` prop override: a caller that renders the user's name in
 *     an adjacent text node can pass `alt=""` to mark the avatar
 *     decorative and avoid the name being announced twice. Default
 *     is the display name so the safe case (avatar-only identity)
 *     is also the default.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No link wrapping. Whether the avatar links to a profile is the
 *     caller's concern; a shared component that hardcoded an <a>
 *     would force every caller into the same destination.
 *
 *   - No dropdown. The ProviderHeader avatar is wrapped in a
 *     dropdown; the MarketingHeader drawer avatar is not. Dropdown
 *     logic lives at the call site.
 *
 *   - No status indicator (online dot, verified badge). None of the
 *     current surfaces display one; adding it before a consumer
 *     exists would be speculative.
 */

import { useCallback, useState } from 'react';

import {
  AVATAR_LARGE_PRESET,
  AVATAR_NAV_PRESET,
  buildCloudinaryUrl,
} from '../../lib/cloudinary-url';

import styles from './UserAvatar.module.css';

// -----------------------------------------------------------------------------
// Public types
// -----------------------------------------------------------------------------

/**
 * Discrete avatar sizes. See "SIZE PROP" in the file header for the
 * rationale behind a union rather than a pixel number.
 */
export type UserAvatarSize = 'sm' | 'md' | 'lg';

export interface UserAvatarProps {
  /**
   * The user's display name. Used for two things:
   *   1. Extracting initials for the fallback circle.
   *   2. The default `alt` text when the image renders.
   */
  readonly name: string;

  /**
   * The avatar URL or public_id. `null` / `undefined` / `''` /
   * whitespace all fall through to the initials circle. Absolute
   * URLs pass through unchanged (see `cloudinary-url.ts`); bare
   * public_ids are expanded into a Cloudinary delivery URL with the
   * size-appropriate transform applied.
   */
  readonly avatarUrl: string | null | undefined;

  /**
   * Rendered size. Defaults to `'md'` -- the nav-header size, which
   * is where most avatars in the app live.
   */
  readonly size?: UserAvatarSize;

  /**
   * Optional additional className, applied on the root element
   * alongside the module classes. Used by call sites that need to
   * adjust margin or positioning without forking the component.
   */
  readonly className?: string;

  /**
   * Alt text override. Defaults to `name`. Pass `''` when the user's
   * name is rendered adjacently, so screen readers do not announce
   * it twice.
   */
  readonly alt?: string;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function UserAvatar({
  name,
  avatarUrl,
  size = 'md',
  className,
  alt,
}: UserAvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);

  const handleImgError = useCallback(() => {
    setImgFailed(true);
  }, []);

  // The Cloudinary preset is chosen by size so the fetched asset is
  // never larger than the rendered frame. `sm` and `md` share the
  // nav preset (64x64) because the difference between 32px and 40px
  // of rendering is negligible against a 2x retina target; `lg`
  // gets the 128x128 preset. See "SIZE PROP" in the file header.
  const preset = size === 'lg' ? AVATAR_LARGE_PRESET : AVATAR_NAV_PRESET;

  // `buildCloudinaryUrl` returns null when no URL can be built --
  // missing avatarUrl, empty string, or unconfigured Cloudinary
  // cloud name. All three lead to the initials fallback.
  const src = buildCloudinaryUrl(avatarUrl, 'image', preset);

  const initials = getInitials(name);
  const ariaLabel = alt ?? name;

  const rootClass = buildRootClass(size, className);

  // Failure branch -- render initials. Covers both the "no URL" case
  // (src === null) and the "URL failed to load" case (imgFailed).
  if (src === null || imgFailed) {
    return (
      <span
        className={rootClass}
        role="img"
        aria-label={ariaLabel}
      >
        {initials}
      </span>
    );
  }

  // Success branch -- render the image. `loading="lazy"` because
  // avatars are rarely above the fold on the pages that render
  // several of them (review lists, lead tables). `decoding="async"`
  // so decode work does not block the main thread. Both are safe on
  // a header avatar too -- the browser ignores them when the image
  // is already in the HTTP cache.
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={ariaLabel}
      className={rootClass}
      onError={handleImgError}
      loading="lazy"
      decoding="async"
    />
  );
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Compose the className string from the module classes plus the
 * caller's optional override. Order matters only for readability;
 * CSS specificity is not affected by class order.
 *
 * `styles[size]` is typed `string` because the CSS module declares
 * each size class as a named export -- TypeScript narrows the indexed
 * access against the union `size` to `string`, so no undefined check
 * is needed.
 */
function buildRootClass(
  size: UserAvatarSize,
  className: string | undefined,
): string {
  const parts = [styles.root, styles[size]];
  if (className !== undefined && className.length > 0) {
    parts.push(className);
  }
  return parts.join(' ');
}

/**
 * Derive two-letter initials from a display name.
 *
 *   "Rajesh Kumar"  -> "RK"
 *   "Aisha"         -> "A"
 *   "Mary Jane W."  -> "MW"
 *   ""              -> "?"
 *
 * First letter of the first word + first letter of the last word.
 * Single-word names produce a single letter, not a two-letter
 * duplication ("A", not "AA"). Empty names produce "?" -- the same
 * placeholder both headers used before this component existed.
 */
function getInitials(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0) {
    return '?';
  }
  const parts = trimmed.split(/\s+/);
  const first = parts[0]?.[0] ?? '';
  const last =
    parts.length > 1 ? parts[parts.length - 1]?.[0] ?? '' : '';
  return (first + last).toUpperCase() || '?';
}