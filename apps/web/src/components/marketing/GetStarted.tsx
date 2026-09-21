'use client';

/**
 * @businessplus/web — GetStarted section
 *
 * Two side-by-side cards: "I need a Service Provider" (customer) and
 * "I am a Service Provider" (provider). The two CTAs open the auth
 * modal — in customer or provider register mode respectively.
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
 *   PopularSearches). It keeps the client JS to the absolute
 *   minimum — only the interactive piece ships to the browser.
 *
 *   The split wasn't done here because the ratio is different. In
 *   ServiceGrid, the server content is dozens of cards (a whole
 *   horizontal strip) versus one small client island. Here, the
 *   whole section is 2 short SVGs + 6 short paragraphs + 2 buttons —
 *   roughly 2 KB of markup either way. Splitting would add one file
 *   and one indirection for a saving measured in bytes.
 *
 *   The rule of thumb: split when the client island is small
 *   RELATIVE to the surrounding server content. Skip the split when
 *   the section is small enough that the whole thing fits in the
 *   client bundle without meaningful cost. This section is the
 *   latter.
 *
 *   If the section grows — say, testimonial cards, richer visuals,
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
 *     "Get Started Now"    → openRegister()          → role 'customer'
 *     "Join BusinessPlus"  → openProviderRegister()  → role 'provider'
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
 *   The previous revision rendered the CTAs as `<a href="/register">`
 *   — a link to a page that doesn't exist yet (404). This revision
 *   turns them into buttons that open the auth modal.
 *
 *   Semantically correct: a link navigates to a URL; a button
 *   performs an action. Opening a modal is an action, not a
 *   navigation. Screen readers announce them differently, and
 *   right-click / middle-click on a button behaves correctly (no
 *   "open in new tab" for an action).
 *
 *   The `.cardCta` class was originally written for an `<a>` element.
 *   `<button>` inherits most of the same styling but carries a few
 *   user-agent defaults (padding, border, font). If the CSS module
 *   doesn't already reset those, the visual difference is minor but
 *   visible — flagged so a follow-up CSS pass can normalize if
 *   needed.
 */

import { useAuthModal } from './AuthModalProvider';

import styles from './GetStarted.module.css';

// ─────────────────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────────────────

export function GetStarted() {
  const { openRegister, openProviderRegister } = useAuthModal();

  return (
    <section className={styles.root}>
      <div className="container">
        <div className={styles.header}>
          <span className={styles.eyebrow} aria-hidden="true" />
          <h2 className={styles.title}>Let&rsquo;s Get Started</h2>
          <p className={styles.subtitle}>
            Whether you need a service done or you provide one, the
            platform is built for you.
          </p>
        </div>

        <div className={styles.cards}>
          {/* ── Customer card ── */}
          <article className={styles.card}>
            <span className={styles.cardIcon} aria-hidden="true">
              <CustomerIcon />
            </span>
            <h3 className={styles.cardTitle}>
              I need a Service Provider
            </h3>
            <p className={styles.cardText}>
              Post your job in minutes and receive quotations from
              verified local providers — no phone calls, no paperwork,
              no commitment.
            </p>
            <button
              type="button"
              className={styles.cardCta}
              onClick={openRegister}
            >
              Get Started Now
            </button>
          </article>

          {/* ── Provider card ── */}
          <article className={styles.card}>
            <span className={styles.cardIcon} aria-hidden="true">
              <ProviderIcon />
            </span>
            <h3 className={styles.cardTitle}>I am a Service Provider</h3>
            <p className={styles.cardText}>
              Grow your business with qualified leads in your city.
              Respond to jobs you want, on your terms, at your price.
            </p>
            <button
              type="button"
              className={styles.cardCta}
              onClick={openProviderRegister}
            >
              Join BusinessPlus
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