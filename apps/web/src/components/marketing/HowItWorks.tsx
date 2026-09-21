/**
 * @businessplus/web — HowItWorks section
 *
 * Three numbered steps on the left, product screenshot on the right.
 * Server Component — pure markup, no state.
 *
 * ═════════════════════════════════════════════════════════════════════
 * PRODUCT IMAGE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The right-hand side renders a raster image from
 *   `public/brand/how-it-works-devices.webp` — a mockup showing the
 *   BusinessPlus interface on a tablet and a phone side-by-side.
 *
 *   Served from `public/` (Next.js's static-asset convention) so the
 *   file is available at `/brand/how-it-works-devices.webp` without
 *   any configuration.
 *
 *   WHY A PLAIN `<img>` NOT `next/image`:
 *
 *     - This is a single, fixed image with known dimensions. The
 *       `next/image` optimizer would add a runtime resize step for a
 *       file that ships once and never changes.
 *     - The rest of the marketing components use plain `<img>` (see
 *       `ServiceCarousel.tsx`). Same convention keeps the codebase
 *       coherent.
 *
 *   WHEN TO SWITCH TO `next/image`: when the app has 20+ images from
 *   Cloudinary with varied sizes and lazy-loading needs. Then the
 *   optimizer earns its keep.
 *
 *   If the asset is later redesigned, replace the file in `public/`
 *   and update the `width` / `height` numbers below to match the new
 *   intrinsic size — the browser needs both to reserve the correct
 *   space and prevent layout shift.
 */

import styles from './HowItWorks.module.css';

const STEPS = [
  {
    number: 1,
    title: 'Select the Service',
    body:
      'Browse our catalog and pick the service you need. From cleaning ' +
      'to renovation, every category is one click away.',
  },
  {
    number: 2,
    title: 'Post your Requirements',
    body:
      'Describe the job, add photos, set your budget. The more detail ' +
      'you provide, the more accurate your quotations will be.',
  },
  {
    number: 3,
    title: 'Get Quotes from Service Provider',
    body:
      'Up to three verified local providers respond with quotations. ' +
      'Compare them side-by-side and hire the one that fits.',
  },
] as const;

/**
 * Intrinsic size of the source image. Used by the browser to reserve
 * the correct aspect-ratio box before the bytes arrive — prevents the
 * classic "content jumps down as the image loads" layout shift.
 *
 * Update these numbers if the source image is redrawn at a different
 * size. The CSS scales the display; these are the raw dimensions.
 */
const DEVICES_IMAGE = {
  src: '/brand/how-it-works-devices.webp',
  width: 519,
  height: 428,
  alt: 'BusinessPlus shown on a tablet and mobile phone',
} as const;

export function HowItWorks() {
  return (
    <section className={styles.root}>
      <div className="container">
        <div className={styles.header}>
          <span className={styles.eyebrow} aria-hidden="true" />
          <h2 className={styles.title}>How BusinessPlus Works?</h2>
          <p className={styles.subtitle}>
            A simple three-step flow that connects you with the right
            service provider — no haggling, no phone tag, no uncertainty.
          </p>
        </div>

        <div className={styles.body}>
          <ol className={styles.steps}>
            {STEPS.map((step) => (
              <li key={step.number} className={styles.step}>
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
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={DEVICES_IMAGE.src}
              alt={DEVICES_IMAGE.alt}
              width={DEVICES_IMAGE.width}
              height={DEVICES_IMAGE.height}
              className={styles.deviceImage}
              loading="lazy"
            />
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