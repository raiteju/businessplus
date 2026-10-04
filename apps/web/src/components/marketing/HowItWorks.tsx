/**
 * @businessplus/web — HowItWorks section
 *
 * The "How BusinessPlus Works?" band: three numbered steps on the
 * left, a product illustration on the right. Server Component — pure
 * markup, no state.
 *
 * ═════════════════════════════════════════════════════════════════════
 * CONFIG-DRIVEN STRINGS + ILLUSTRATION
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Every visible string and the illustration come from the
 *   `HomepageConfig` singleton (fetched by the parent page and passed
 *   as props):
 *
 *     heading        — the section's <h2>
 *     subtitle       — the paragraph underneath
 *     steps          — exactly three { title, body } objects
 *     imagePublicId  — the Cloudinary public ID of the illustration,
 *                      or `null` to use the bundled default
 *
 *   The component reads them as individual props rather than a
 *   sliced config object — the same discipline the parent page uses
 *   for every section.
 *
 * ═════════════════════════════════════════════════════════════════════
 * THE ILLUSTRATION — TWO SOURCES, ONE SLOT
 * ═════════════════════════════════════════════════════════════════════
 *
 *   When `imagePublicId` is a non-null string, this component renders
 *   the Cloudinary asset at `buildCloudinaryUrl(imagePublicId)`.
 *
 *   When `imagePublicId` is `null`, OR when `buildCloudinaryUrl`
 *   returns `null` (missing env var, malformed public ID), the
 *   component renders the bundled file at
 *   `/brand/how-it-works-devices.webp` — the asset that shipped with
 *   the original design.
 *
 *   The bundled file lives in `apps/web/public/brand/` and is NEVER
 *   deleted. It is the fallback the operator reverts to by clicking
 *   "Remove" in the admin picker — see `HomepageConfig`'s
 *   "THE ONE IMAGE FIELD" header for the null-means-default contract.
 *
 *   INTRINSIC DIMENSIONS ARE ONLY PASSED FOR THE BUNDLED CASE.
 *   The bundled file's size (519×428) is known and stable, so
 *   `width` / `height` attributes are set to reserve the correct
 *   box before the bytes load — this prevents the "content jumps
 *   down as the image loads" layout shift.
 *
 *   For a Cloudinary-sourced image the intrinsic size is unknown at
 *   render time (the public ID does not encode dimensions). The
 *   `<img>` therefore renders without width/height, clamped by the
 *   existing `.deviceImage` CSS (`max-width: 100%; height: auto`)
 *   and the `.illustration` wrapper. The layout treats whatever size
 *   Cloudinary delivers as the intrinsic size.
 *
 *   TRACKED FOLLOW-UP: a future slice could constrain the
 *   Cloudinary image to the bundled file's aspect ratio via a
 *   wrapper with `aspect-ratio` and `object-fit: contain`. That
 *   would make any uploaded image render in the same box regardless
 *   of its native dimensions. Not done here because the current
 *   CSS + the fix would require a change to
 *   `HowItWorks.module.css`, which is outside this slice's scope.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY A PLAIN `<img>` NOT `next/image`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Same reasoning as every other marketing image in this codebase
 *   (ServiceCarousel, HeroSkyline). The `next/image` optimizer would
 *   add a runtime resize step for images that ship once and rarely
 *   change. The rest of the marketing components use plain `<img>`.
 *
 *   When to switch: when the app has 20+ Cloudinary-hosted images
 *   with varied sizes and lazy-loading needs.
 */

import { buildCloudinaryUrl } from '../../lib/cloudinary-url';

import styles from './HowItWorks.module.css';

import type { HomepageConfigStep } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Bundled fallback
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The bundled default illustration. Rendered when the config field is
 * `null` — see "THE ILLUSTRATION — TWO SOURCES, ONE SLOT" in the file
 * header.
 *
 * The dimensions are the file's intrinsic size. Passed to `<img>` to
 * reserve the correct aspect-ratio box before the bytes arrive.
 *
 * If the asset is later redesigned, replace the file in
 * `apps/web/public/brand/` and update the `width` / `height` numbers
 * below to match the new intrinsic size.
 */
const BUNDLED_IMAGE = {
  src: '/brand/how-it-works-devices.webp',
  width: 519,
  height: 428,
  alt: 'BusinessPlus shown on a tablet and mobile phone',
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// Props
// ─────────────────────────────────────────────────────────────────────────────

export interface HowItWorksProps {
  /** The section heading. Rendered as the <h2>. */
  readonly heading: string;

  /** The descriptive paragraph underneath the heading. */
  readonly subtitle: string;

  /**
   * Exactly three steps, in display order. The COUNT is fixed by the
   * design — the model and the controller both enforce length 3.
   *
   * The component maps over the array; a fourth element, if one ever
   * reached this layer, would render a fourth step. The validation
   * that stops that happens upstream.
   */
  readonly steps: readonly HomepageConfigStep[];

  /**
   * Cloudinary public ID for the product illustration, or `null` to
   * render the bundled default. See "THE ILLUSTRATION — TWO SOURCES,
   * ONE SLOT" in the file header.
   */
  readonly imagePublicId: string | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────────────────

export function HowItWorks({
  heading,
  subtitle,
  steps,
  imagePublicId,
}: HowItWorksProps) {
  // Resolve the Cloudinary URL once. `buildCloudinaryUrl` returns
  // `null` when the input is null/empty OR when the Cloudinary env
  // var is missing. Both cases collapse to "render the bundled
  // default" — the same `null` fallback path.
  const cloudinaryUrl =
    imagePublicId !== null ? buildCloudinaryUrl(imagePublicId) : null;

  const useCloudinaryImage =
    imagePublicId !== null && cloudinaryUrl !== null;

  return (
    <section className={styles.root}>
      <div className="container">
        <div className={styles.header}>
          <span className={styles.eyebrow} aria-hidden="true" />
          <h2 className={styles.title}>{heading}</h2>
          <p className={styles.subtitle}>{subtitle}</p>
        </div>

        <div className={styles.body}>
          <ol className={styles.steps}>
            {steps.map((step, index) => (
              // Using the index as key is safe here: the array is
              // fixed-length (3), the order is fixed by the design,
              // and the items do not reorder. A content-derived key
              // would remount the wrong rows when an operator edits
              // a step title.
              <li key={index} className={styles.step}>
                <span className={styles.stepIcon} aria-hidden="true">
                  <CheckIcon />
                </span>
                <div className={styles.stepBody}>
                  <h3 className={styles.stepTitle}>{step.title}</h3>
                  <p className={styles.stepText}>{step.body}</p>
                </div>
              </li>
            ))}
          </ol>

          <div className={styles.illustration}>
            {useCloudinaryImage ? (
              // Cloudinary image: intrinsic size unknown at render
              // time. Renders without width/height; the existing
              // `.deviceImage` CSS clamps it to the layout column.
              // See "THE ILLUSTRATION — TWO SOURCES, ONE SLOT".
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={cloudinaryUrl}
                alt={BUNDLED_IMAGE.alt}
                className={styles.deviceImage}
                loading="lazy"
              />
            ) : (
              // Bundled default: intrinsic size is known and stable.
              // width/height reserve the correct box before the bytes
              // arrive, preventing layout shift.
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={BUNDLED_IMAGE.src}
                alt={BUNDLED_IMAGE.alt}
                width={BUNDLED_IMAGE.width}
                height={BUNDLED_IMAGE.height}
                className={styles.deviceImage}
                loading="lazy"
              />
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Decorative icon
// ─────────────────────────────────────────────────────────────────────────────

function CheckIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}