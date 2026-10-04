/**
 * @businessplus/web -- Partnership CTA band
 *
 * Full-bleed light-blue band with centered text and one CTA. Server
 * Component — pure markup, no state.
 *
 * ---------------------------------------------------------------------
 * CONFIG-DRIVEN STRINGS
 * ---------------------------------------------------------------------
 *
 *   Three strings come from the `HomepageConfig` singleton (fetched
 *   by the parent page and passed as props):
 *
 *     heading   — the section's <h2>
 *     subtitle  — the paragraph underneath
 *     ctaLabel  — the button label
 *
 *   The component reads them as individual props rather than a
 *   sliced config object — same discipline the parent page uses for
 *   every other section.
 *
 * ---------------------------------------------------------------------
 * DESTINATION -- `/become-a-provider` (HARDCODED)
 * ---------------------------------------------------------------------
 *
 *   The CTA label is admin-editable; the DESTINATION is not. See
 *   `homepage-config.ts`'s "WHAT IS EDITABLE AND WHAT IS NOT" for
 *   the general rule: labels belong to marketing, URLs belong to
 *   routing.
 *
 *   The href points at the provider onboarding page. It previously
 *   pointed at `/partner`, which was never built — a 404 on every
 *   page that rendered this band (cart, service detail, job detail).
 *   Now that the provider onboarding page exists at
 *   `/become-a-provider`, the href points there.
 *
 *   The label and copy stay "Partner" / "Partnership" rather than
 *   "Provider" because the voice of this band leans aspirational —
 *   it reads as an invitation, not an onboarding form. When the
 *   customer-facing tone shifts (e.g. a future redesign that wants
 *   "Offer your services"), update the DEFAULT string in the
 *   `seed-homepage-config.ts` seed — or, more commonly, let an
 *   operator edit the label through `/admin/homepage-config` and
 *   leave the code alone.
 */

import styles from './PartnerCTA.module.css';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

export interface PartnerCTAProps {
  /** The section heading. Rendered as the <h2>. */
  readonly heading: string;

  /** The descriptive paragraph underneath the heading. */
  readonly subtitle: string;

  /**
   * The CTA button label. The DESTINATION (`/become-a-provider`) is
   * hardcoded — see "DESTINATION" in the file header.
   */
  readonly ctaLabel: string;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function PartnerCTA({
  heading,
  subtitle,
  ctaLabel,
}: PartnerCTAProps) {
  return (
    <section className={styles.root}>
      <div className={`container ${styles.inner}`}>
        <h2 className={styles.title}>{heading}</h2>
        <p className={styles.text}>{subtitle}</p>
        <a href="/become-a-provider" className={styles.cta}>
          {ctaLabel}
        </a>
      </div>
    </section>
  );
}