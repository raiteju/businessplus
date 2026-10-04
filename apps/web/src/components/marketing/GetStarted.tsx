'use client';

/**
 * @businessplus/web — GetStarted section
 *
 * Two side-by-side cards: "I need a Service Provider" (customer) and
 * "I am a Service Provider" (provider). The two CTAs open the auth
 * modal — in customer or provider register mode respectively.
 *
 * ═════════════════════════════════════════════════════════════════════
 * CONFIG-DRIVEN STRINGS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Eight strings come from the `HomepageConfig` singleton (fetched
 *   by the parent page and passed as props):
 *
 *     heading            — the section's <h2>
 *     subtitle           — the paragraph underneath
 *     customerTitle      — the customer card's <h3>
 *     customerBody       — the customer card's body copy
 *     customerCtaLabel   — the customer card's button label
 *     providerTitle      — the provider card's <h3>
 *     providerBody       — the provider card's body copy
 *     providerCtaLabel   — the provider card's button label
 *
 *   The component reads them as individual props rather than a
 *   sliced config object — same discipline the parent page uses for
 *   every section.
 *
 *   WHAT IS *NOT* CONFIG-DRIVEN: the two CTA actions. The customer
 *   card opens the customer registration flow (`openRegister`); the
 *   provider card opens the provider registration flow
 *   (`openProviderRegister`). Those are structural decisions, not
 *   marketing decisions — see `homepage-config.ts`'s "WHAT IS
 *   EDITABLE AND WHAT IS NOT". The operator edits the LABEL;
 *   engineers edit the DESTINATION.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY THIS IS A CLIENT COMPONENT
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The two CTAs need `useAuthModal()` — a React hook, which requires
 *   a Client Component boundary. The section therefore opts into
 *   `'use client'`.
 *
 *   The alternative would be to split the section into:
 *
 *     - `GetStarted.tsx` (Server) — header, two cards, icons, text
 *     - `GetStartedCTA.tsx` (Client) — the button, one per card
 *
 *   That's the pattern used elsewhere in the marketing site
 *   (ServiceGrid → ServiceCarousel, HeroBanner → HeroNav +
 *   PopularSearches). The split wasn't done here because the ratio
 *   is different: the whole section is 2 short SVGs + 6 short
 *   paragraphs + 2 buttons — roughly 2 KB of markup either way.
 *   Splitting would add one file and one indirection for a saving
 *   measured in bytes.
 *
 *   Passing the config strings as props does NOT change this
 *   calculus. Plain strings serialize across the Server → Client
 *   boundary trivially; the parent page is a Server Component and
 *   this file remains a Client Component, with the strings flowing
 *   as immutable props.
 *
 *   If the section grows — testimonial cards, richer visuals,
 *   embedded video — the split becomes worth doing. Flagged here so
 *   the decision is visible and revisitable.
 *
 * ═════════════════════════════════════════════════════════════════════
 * TWO INTENTS, TWO TRIGGERS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The API requires a `role: 'customer' | 'provider'` on register
 *   (see `auth.controller.ts` and shared-types' `RegisterInput`).
 *   This section is exactly where the two intents are expressed to
 *   the user — "I need a Service Provider" vs "I am a Service
 *   Provider" — so it's the natural place to route them into the
 *   matching register flow:
 *
 *     customer CTA  → openRegister()          → role 'customer'
 *     provider CTA  → openProviderRegister()  → role 'provider'
 *
 *   The modal's subtitle reflects the role ("Join to post requests…"
 *   vs "Join as a service provider…"), so the user sees confirmation
 *   that the platform understood their intent.
 *
 *   No role picker inside the modal — see `AuthModal.tsx`'s
 *   "ROLE — CUSTOMER VS PROVIDER" section for the full rationale.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY <button> NOT <a href="/register">
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The CTAs are buttons that open the auth modal, not links to a
 *   URL. Semantically correct: a link navigates to a URL; a button
 *   performs an action. Opening a modal is an action, not a
 *   navigation.
 */

import { useAuthModal } from './AuthModalProvider';

import styles from './GetStarted.module.css';

// ─────────────────────────────────────────────────────────────────────────────
// Props
// ─────────────────────────────────────────────────────────────────────────────

export interface GetStartedProps {
  /** The section heading. Rendered as the <h2>. */
  readonly heading: string;

  /** The descriptive paragraph underneath the heading. */
  readonly subtitle: string;

  /** The customer card's <h3>. */
  readonly customerTitle: string;

  /** The customer card's body copy. */
  readonly customerBody: string;

  /**
   * The customer card's CTA label. The DESTINATION is fixed to the
   * customer registration flow — see "CONFIG-DRIVEN STRINGS" in the
   * file header.
   */
  readonly customerCtaLabel: string;

  /** The provider card's <h3>. */
  readonly providerTitle: string;

  /** The provider card's body copy. */
  readonly providerBody: string;

  /**
   * The provider card's CTA label. The DESTINATION is fixed to the
   * provider registration flow.
   */
  readonly providerCtaLabel: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────────────────

export function GetStarted({
  heading,
  subtitle,
  customerTitle,
  customerBody,
  customerCtaLabel,
  providerTitle,
  providerBody,
  providerCtaLabel,
}: GetStartedProps) {
  const { openRegister, openProviderRegister } = useAuthModal();

  return (
    <section className={styles.root}>
      <div className="container">
        <div className={styles.header}>
          <span className={styles.eyebrow} aria-hidden="true" />
          <h2 className={styles.title}>{heading}</h2>
          <p className={styles.subtitle}>{subtitle}</p>
        </div>

        <div className={styles.cards}>
          {/* ── Customer card ── */}
          <article className={styles.card}>
            <span className={styles.cardIcon} aria-hidden="true">
              <CustomerIcon />
            </span>
            <h3 className={styles.cardTitle}>{customerTitle}</h3>
            <p className={styles.cardText}>{customerBody}</p>
            <button
              type="button"
              className={styles.cardCta}
              onClick={openRegister}
            >
              {customerCtaLabel}
            </button>
          </article>

          {/* ── Provider card ── */}
          <article className={styles.card}>
            <span className={styles.cardIcon} aria-hidden="true">
              <ProviderIcon />
            </span>
            <h3 className={styles.cardTitle}>{providerTitle}</h3>
            <p className={styles.cardText}>{providerBody}</p>
            <button
              type="button"
              className={styles.cardCta}
              onClick={openProviderRegister}
            >
              {providerCtaLabel}
            </button>
          </article>
        </div>
      </div>
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Inline icons (Lucide paths, MIT)
// ─────────────────────────────────────────────────────────────────────────────

function CustomerIcon() {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  );
}

function ProviderIcon() {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}