/**
 * @businessplus/web -- Partnership CTA band
 *
 * Full-bleed light-blue band with centered text and one CTA.
 * Server Component.
 *
 * ---------------------------------------------------------------------
 * DESTINATION -- `/become-a-provider`
 * ---------------------------------------------------------------------
 *
 *   The CTA previously pointed at `/partner`, which was never built --
 *   a 404 on every page that renders this band (cart, service detail,
 *   job detail). Now that the provider onboarding page exists at
 *   `/become-a-provider`, the href points there.
 *
 *   The label and copy stay "Partner" / "Partnership" rather than
 *   "Provider" because the voice of this band leans aspirational --
 *   it reads as an invitation, not an onboarding form. When the
 *   customer-facing tone shifts (e.g. a future redesign that wants
 *   "Offer your services"), update the strings here without touching
 *   the href.
 */

import styles from './PartnerCTA.module.css';

export function PartnerCTA() {
  return (
    <section className={styles.root}>
      <div className={`container ${styles.inner}`}>
        <h2 className={styles.title}>Looking for Partnership?</h2>
        <p className={styles.text}>
          Reach thousands of local customers with your services. Partner
          with BusinessPlus and grow together.
        </p>
        <a href="/become-a-provider" className={styles.cta}>
          Become a Partner
        </a>
      </div>
    </section>
  );
}