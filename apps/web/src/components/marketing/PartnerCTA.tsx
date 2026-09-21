/**
 * @businessplus/web — Partnership CTA band
 *
 * Full-bleed light-blue band with centered text and one CTA.
 * Server Component.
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
        <a href="/partner" className={styles.cta}>
          Become a Partner
        </a>
      </div>
    </section>
  );
}