/**
 * @businessplus/web -- SiteFooter
 *
 * The multi-column footer at the bottom of every marketing page.
 * Four link columns, a bottom bar with brand + copyright + social
 * icons. Server Component -- pure markup, no state.
 *
 * ---------------------------------------------------------------------
 * THIS REVISION FIXES FOUR PRE-EXISTING HREF MISMATCHES
 * ---------------------------------------------------------------------
 *
 *   Four footer links pointed at slugs the `seed-pages.ts` script
 *   does NOT create. The seed header claims to seed "the ten launch
 *   pages the site footer already links to", so the seed was written
 *   with the canonical slugs and the FOOTER drifted at some point.
 *   Fixed here:
 *
 *     Footer said      ->  Seed creates
 *     /careers             /join-us
 *     /benefits            /member-benefits
 *     /legal/posting       /legal/posting-policy
 *     /support             /help
 *
 *   The fix brings every link in this file into agreement with the
 *   seed script's canonical slugs. Two entries (`/advertise`,
 *   `/about`) were already correct and are unchanged.
 *
 * ---------------------------------------------------------------------
 * TRACKED DEBT DISCOVERED WHILE FIXING THE ABOVE
 * ---------------------------------------------------------------------
 *
 *   (1) THE FOOTER USES `<a>` FOR INTERNAL NAVIGATION.
 *
 *       Codebase rule (handoff Section 6.8): "Internal navigation
 *       uses `<Link>`, not `<a href>`. `<a>` is reserved for
 *       external, `target="_blank"`, `download`, `mailto:`, and
 *       `tel:`."
 *
 *       This file uses `<a>` for internal routes. It works -- a
 *       full page reload, not a client-side navigation. It costs
 *       the RSC payload and disables Next.js prefetching.
 *
 *       NOT FIXED IN THIS REVISION. Converting twelve internal
 *       links to `<Link>` is not a syntax swap: `<Link>` prefetches
 *       routes on hover / viewport-enter by default. In a footer
 *       rendered on EVERY marketing page, that is eleven additional
 *       prefetches per page load, with real network cost. The
 *       correct conversion uses `prefetch={false}` on each footer
 *       link -- a deliberate pattern that deserves its own slice,
 *       not a bundled drive-by change.
 *
 *       Tracked as a follow-up. Do not "fix" this file's `<a>` tags
 *       to `<Link>` without addressing the prefetch behavior.
 *
 *   (2) THE CONTACT BLOCK STILL CARRIES PLACEHOLDER DATA.
 *
 *       The current values are:
 *         Phone:   +1 (800) 97 97 69
 *         Address: 502 New Design Str, Saskatchewan, Canada
 *         Email:   contact@businessplus.ca
 *
 *       These are template values. The platform's actual operating
 *       address is Dubai, UAE; the actual email domain is
 *       `businessplus.com` (see `/contact`), not `.ca`. Replacing
 *       these requires business decisions (real phone number, real
 *       address line) that this slice does not own.
 *
 *       Tracked as a follow-up. The stale values are visually
 *       harmless but factually wrong -- every page shows them.
 *
 * ---------------------------------------------------------------------
 * WHY THE FOOTER IS A SERVER COMPONENT
 * ---------------------------------------------------------------------
 *
 *   No state, no interactivity, no `usePathname`. It renders the
 *   same markup on every page. A Client Component would ship a
 *   bundle for nothing.
 */

import { Logo } from '../brand/Logo';

import styles from './SiteFooter.module.css';

// ─────────────────────────────────────────────────────────────────────────────
// Link groups
//
// Every href here MUST match a slug seeded by
// `apps/api/src/scripts/seed-pages.ts`. If the footer and the seed
// disagree, the footer link 404s. The four fixes noted in the file
// header are exactly this class of bug.
// ─────────────────────────────────────────────────────────────────────────────

interface FooterLink {
  readonly label: string;
  readonly href: string;
}

interface FooterColumn {
  readonly title: string;
  readonly links: readonly FooterLink[];
}

const COLUMNS: readonly FooterColumn[] = [
  {
    title: 'BusinessPlus',
    links: [
      { label: 'Advertise on BusinessPlus', href: '/advertise' },
      { label: 'About', href: '/about' },
      { label: 'Join Us', href: '/join-us' },
      { label: 'Member Benefits', href: '/member-benefits' },
    ],
  },
  {
    title: 'Legal Info',
    links: [
      { label: 'Terms of Use', href: '/legal/terms' },
      { label: 'Privacy Policy', href: '/legal/privacy' },
      { label: 'Posting Policy', href: '/legal/posting-policy' },
      { label: 'Attribution', href: '/legal/attribution' },
    ],
  },
  {
    title: 'Support',
    links: [
      { label: 'Help Desk', href: '/help' },
      { label: 'Contact', href: '/contact' },
      { label: 'FAQ', href: '/faq' },
    ],
  },
] as const;

/**
 * Contact block -- the fourth column. Rendered separately from the
 * link columns because it carries structured text (phone / address
 * / email), not just links.
 *
 * STALE PLACEHOLDER DATA -- see the file header "(2) THE CONTACT
 * BLOCK STILL CARRIES PLACEHOLDER DATA" for the reasoning. Do not
 * change these without confirming the correct values with the
 * business.
 */
const CONTACT = {
  title: 'Contact',
  callLabel: 'Call us 24/7',
  phone: '+1 (800) 97 97 69',
  phoneHref: 'tel:+1800979769',
  addressLine1: '502 New Design Str',
  addressLine2: 'Saskatchewan, Canada',
  email: 'contact@businessplus.ca',
  emailHref: 'mailto:contact@businessplus.ca',
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────────────────

export function SiteFooter() {
  return (
    <footer className={styles.root}>
      <div className={`container ${styles.inner}`}>
        {/* ── Top: link columns + contact block ── */}
        <div className={styles.columns}>
          {COLUMNS.map((column) => (
            <div key={column.title} className={styles.column}>
              <h3 className={styles.columnTitle}>{column.title}</h3>
              <ul className={styles.columnLinks}>
                {column.links.map((link) => (
                  <li key={link.href}>
                    <a href={link.href} className={styles.link}>
                      {link.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}

          <div className={styles.column}>
            <h3 className={styles.columnTitle}>{CONTACT.title}</h3>
            <ul className={styles.columnLinks}>
              <li>
                <span className={styles.contactLabel}>{CONTACT.callLabel}</span>
                <br />
                <a href={CONTACT.phoneHref} className={styles.contactStrong}>
                  {CONTACT.phone}
                </a>
              </li>
              <li className={styles.contactAddress}>
                {CONTACT.addressLine1}
                <br />
                {CONTACT.addressLine2}
              </li>
              <li>
                <a href={CONTACT.emailHref} className={styles.link}>
                  {CONTACT.email}
                </a>
              </li>
            </ul>
          </div>
        </div>

        {/* ── Bottom: brand + copyright + social ── */}
        <div className={styles.bottomBar}>
          <a href="/" className={styles.brandLink} aria-label="BusinessPlus home">
            <Logo height={28} />
          </a>

          <p className={styles.copyright}>
            &copy; {new Date().getFullYear()} BusinessPlus. All rights reserved.
          </p>

          <ul className={styles.socials} aria-label="Follow BusinessPlus">
            <li>
              <a
                href="https://facebook.com"
                className={styles.socialIcon}
                aria-label="Facebook"
                target="_blank"
                rel="noopener noreferrer"
              >
                <FacebookIcon />
              </a>
            </li>
            <li>
              <a
                href="https://twitter.com"
                className={styles.socialIcon}
                aria-label="Twitter"
                target="_blank"
                rel="noopener noreferrer"
              >
                <TwitterIcon />
              </a>
            </li>
            <li>
              <a
                href="https://linkedin.com"
                className={styles.socialIcon}
                aria-label="LinkedIn"
                target="_blank"
                rel="noopener noreferrer"
              >
                <LinkedInIcon />
              </a>
            </li>
            <li>
              <a
                href="https://instagram.com"
                className={styles.socialIcon}
                aria-label="Instagram"
                target="_blank"
                rel="noopener noreferrer"
              >
                <InstagramIcon />
              </a>
            </li>
          </ul>
        </div>
      </div>
    </footer>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Social icons (Lucide paths, MIT)
// ─────────────────────────────────────────────────────────────────────────────

function FacebookIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
      <path d="M22 12a10 10 0 1 0-11.56 9.88v-6.99H7.9V12h2.54V9.8c0-2.5 1.49-3.89 3.77-3.89 1.09 0 2.24.2 2.24.2v2.46h-1.26c-1.24 0-1.63.77-1.63 1.56V12h2.78l-.44 2.89h-2.34v6.99A10 10 0 0 0 22 12z" />
    </svg>
  );
}

function TwitterIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
      <path d="M18.9 2H22l-7.6 8.6L23 22h-6.9l-5.4-7.1L4.4 22H1.2l8-9.2L1 2h7l4.9 6.5L18.9 2zm-1.1 18h1.7L7.3 3.8H5.5L17.8 20z" />
    </svg>
  );
}

function LinkedInIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
      <path d="M20.45 20.45h-3.56v-5.57c0-1.33-.03-3.05-1.86-3.05-1.86 0-2.15 1.45-2.15 2.95v5.67H9.32V9h3.42v1.56h.05c.48-.9 1.64-1.86 3.37-1.86 3.6 0 4.27 2.37 4.27 5.45v6.3zM5.34 7.43a2.06 2.06 0 1 1 0-4.13 2.06 2.06 0 0 1 0 4.13zm1.78 13.02H3.56V9h3.56v11.45zM22.22 0H1.77C.79 0 0 .77 0 1.72v20.56C0 23.23.79 24 1.77 24h20.45c.98 0 1.78-.77 1.78-1.72V1.72C24 .77 23.2 0 22.22 0z" />
    </svg>
  );
}

function InstagramIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="2" y="2" width="20" height="20" rx="5" />
      <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
      <line x1="17.5" y1="6.5" x2="17.51" y2="6.5" />
    </svg>
  );
}