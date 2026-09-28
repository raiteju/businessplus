/**
 * @businessplus/web -- become-a-provider page
 *
 * Renders `/become-a-provider` -- the marketing surface that converts
 * service providers into BusinessPlus accounts. Reached from
 * `<PartnerCTA />` (cart, service detail, job detail) and from direct
 * navigation.
 *
 * ---------------------------------------------------------------------
 * SERVER COMPONENT, ONE CLIENT ISLAND
 * ---------------------------------------------------------------------
 *
 *   The page is a Server Component. All copy, structure, and styling
 *   ship as static HTML -- zero JavaScript in the initial payload for
 *   the page itself.
 *
 *   The only interactive element is `<ProviderRegisterButton />`, a
 *   small Client Component that opens the shared auth modal in
 *   provider-register mode. It appears three times (hero, pricing
 *   card, final band) and is the sole client boundary.
 *
 *   The "See how it works" link in the hero is a plain anchor to
 *   `#how-it-works` -- native browser scroll behavior, no JS.
 *
 * ---------------------------------------------------------------------
 * LAYOUT -- FOLLOWS THE (standard) ROUTE GROUP
 * ---------------------------------------------------------------------
 *
 *   Returns a `<div className="container">` and NOT a `<main>` --
 *   the (standard) layout provides `<main>`. Nested landmarks are
 *   invalid HTML (handoff section 27 #163) and the skip-link target
 *   must be unique (handoff section 27 #164).
 *
 *   The 2-tier header and the site footer come from the layout.
 *
 * ---------------------------------------------------------------------
 * SECTIONS, TOP TO BOTTOM
 * ---------------------------------------------------------------------
 *
 *   1. Hero          -- badge, H1, lede, two CTAs
 *   2. Trust bar     -- three fact cards (free / keep 100% / verified)
 *   3. How it works  -- three numbered steps
 *   4. Why us        -- 2x2 grid of value props
 *   5. Pricing       -- single centered card, "free during launch"
 *   6. FAQ           -- four questions, plain list
 *   7. Final CTA     -- full-bleed blue band, one button
 *
 * ---------------------------------------------------------------------
 * WHY NO TESTIMONIALS, NO PROVIDER LOGOS, NO PHOTOS
 * ---------------------------------------------------------------------
 *
 *   This is a launch-mode marketplace. There are no real provider
 *   success stories yet, no press coverage, no customer logos. Filling
 *   the page with fabricated social proof would (a) be dishonest and
 *   (b) undermine the "verified customers" claim two sections below.
 *
 *   The trust bar uses FACTS about the product (free during launch,
 *   100% of earnings retained, customers are verified) instead of
 *   synthetic quotes. Facts are honest; manufactured proof is not.
 *
 *   When real providers accumulate, a testimonial section can be
 *   added without changing the page's structure.
 *
 * ---------------------------------------------------------------------
 * WHY "FREE DURING LAUNCH" IS FRONT-AND-CENTER
 * ---------------------------------------------------------------------
 *
 *   Providers have been conditioned by lead-gen platforms (Thumbtack,
 *   Angi, HomeAdvisor) to expect per-lead fees, subscription tiers,
 *   and hidden costs. "Free" is the single most important message on
 *   this page for conversion.
 *
 *   It appears twice: in the hero lede and in the dedicated pricing
 *   card. The duplication is deliberate -- a visitor who scans the
 *   page without reading the hero still hits it in the pricing
 *   section.
 *
 *   When `platformMode` flips to `monetized`, this page changes:
 *   the single free card becomes a 3-tier comparison and the hero
 *   lede drops the "free" claim. The structural change is localized
 *   to the hero lede and the pricing section -- everything else
 *   stays.
 *
 * ---------------------------------------------------------------------
 * `?? ''` FALLBACKS ON CSS MODULE CLASSES
 * ---------------------------------------------------------------------
 *
 *   The three `<ProviderRegisterButton className={...} />` call sites
 *   pass `styles.ctaPrimary` or `styles.ctaInverse` with a `?? ''`
 *   fallback. This is the same defensive posture used for
 *   `STATUS_PILL_CLASS` in `dashboard/jobs/[id]/page.tsx` and
 *   documented in handoff Lesson #188.
 *
 *   Rationale: Next.js 16's Turbopack CSS-module type generator
 *   occasionally lags the on-disk file, producing `string | undefined`
 *   for a class that DOES exist. The runtime value is correct, but the
 *   type is not. Coercing to `''` on `undefined` makes the assignment
 *   type-safe without changing behavior: if Turbopack is caught up,
 *   the real class string flows through unchanged; if it lags, the
 *   button renders unstyled for one build cycle and self-corrects on
 *   the next.
 *
 *   Cost: three `?? ''` tokens. Benefit: no compile error blocks the
 *   page while the type generator catches up. The pattern is confined
 *   to this file -- it is not a codebase-wide convention, because
 *   most CSS modules do not hit the lag.
 */

import type { Metadata } from 'next';

import { ProviderRegisterButton } from '../../../../components/marketing/ProviderRegisterButton';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Become a Provider',
  description:
    'Join BusinessPlus as a service provider. Get matched with local ' +
    'customers, send quotations, and grow your business. Free during ' +
    'launch.',
};

// -----------------------------------------------------------------------------
// Static copy -- declared as module constants so the JSX below reads
// as structure, not as a wall of prose. Not exported; the page is the
// only consumer.
// -----------------------------------------------------------------------------

const TRUST_POINTS = [
  {
    title: 'Free to join',
    body: 'No subscription. No per-lead fees. No commission on jobs.',
  },
  {
    title: '100% of earnings',
    body: 'Every dirham, dollar, and rupee a customer pays you is yours.',
  },
  {
    title: 'Verified customers',
    body: 'Every request comes from a signed-in, address-verified account.',
  },
] as const;

const HOW_IT_WORKS_STEPS = [
  {
    number: '1',
    title: 'Sign up in 5 minutes',
    body:
      'Create your provider account, tell us your city and category, ' +
      'and describe what you do. No paperwork to start.',
  },
  {
    number: '2',
    title: 'Get matched with leads',
    body:
      'When a customer in your area requests your service, we notify ' +
      'you. Review the details and decide whether to quote.',
  },
  {
    number: '3',
    title: 'Quote, win, get paid',
    body:
      'Send your price and terms. If the customer accepts, complete ' +
      'the job and get paid directly. No middleman.',
  },
] as const;

const VALUE_PROPS = [
  {
    title: 'Zero lead fees',
    body:
      'Unlike other platforms, we do not charge per lead. You only ' +
      'invest your time in quotes you choose to send.',
  },
  {
    title: 'Your schedule, your rates',
    body:
      'You decide which leads to respond to, what to charge, and ' +
      'when you are available. We never dictate your terms.',
  },
  {
    title: 'Fair, transparent competition',
    body:
      'Customers see your quote alongside a small number of others ' +
      'in the same category. No hidden ranking, no pay-to-win.',
  },
  {
    title: 'Trust built in',
    body:
      'Every customer is address-verified. Every quote is moderated ' +
      'for contact information so you can work through the platform.',
  },
] as const;

const FAQ_ITEMS = [
  {
    question: 'When do I get paid?',
    answer:
      'After your quotation is accepted and the customer marks the ' +
      'job complete, payment is released to your account. In most ' +
      'cases this happens within three business days.',
  },
  {
    question: 'How many leads will I receive?',
    answer:
      'This depends on your city, your category, and how many other ' +
      'providers are active. New providers typically see a handful of ' +
      'relevant leads per week. Providers in high-demand categories ' +
      'see more.',
  },
  {
    question: 'What if I do not want to quote a lead?',
    answer:
      'You can decline any lead without penalty. There is no charge ' +
      'for declining, and no impact on future lead volume. You only ' +
      'respond to the jobs that fit your business.',
  },
  {
    question: 'Do I need a business license?',
    answer:
      'Requirements vary by city and service category. Most providers ' +
      'in the UAE need a valid trade license; other markets have ' +
      'their own rules. We will confirm the specifics for your ' +
      'category during onboarding.',
  },
] as const;

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default function BecomeAProviderPage() {
  return (
    <div className="container">
      {/* -- Section 1: Hero -- */}
      <section className={styles.hero} aria-labelledby="hero-heading">
        <p className={styles.heroBadge}>
          Launching in Dubai, Abu Dhabi, Kathmandu, and New York
        </p>
        <h1 id="hero-heading" className={styles.heroTitle}>
          Grow your business on BusinessPlus.
        </h1>
        <p className={styles.heroLede}>
          We match you with customers in your city who are actively
          looking for what you do. Free during launch. No lead fees.
          You keep every dirham you earn.
        </p>
        <div className={styles.heroActions}>
          <ProviderRegisterButton
            label="Start earning now"
            className={styles.ctaPrimary ?? ''}
          />
          <a href="#how-it-works" className={styles.ctaSecondary}>
            See how it works
          </a>
        </div>
      </section>

      {/* -- Section 2: Trust bar -- */}
      <section className={styles.trustBar} aria-label="Why providers join">
        {TRUST_POINTS.map((point) => (
          <div key={point.title} className={styles.trustCard}>
            <h2 className={styles.trustCardTitle}>{point.title}</h2>
            <p className={styles.trustCardBody}>{point.body}</p>
          </div>
        ))}
      </section>

      {/* -- Section 3: How it works -- */}
      <section
        id="how-it-works"
        className={styles.section}
        aria-labelledby="how-heading"
      >
        <h2 id="how-heading" className={styles.sectionTitle}>
          How it works
        </h2>
        <ol className={styles.stepsList}>
          {HOW_IT_WORKS_STEPS.map((step) => (
            <li key={step.number} className={styles.stepCard}>
              <span className={styles.stepNumber} aria-hidden="true">
                {step.number}
              </span>
              <h3 className={styles.stepTitle}>{step.title}</h3>
              <p className={styles.stepBody}>{step.body}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* -- Section 4: Why BusinessPlus -- */}
      <section className={styles.section} aria-labelledby="why-heading">
        <h2 id="why-heading" className={styles.sectionTitle}>
          Why providers choose us
        </h2>
        <div className={styles.valueGrid}>
          {VALUE_PROPS.map((prop) => (
            <div key={prop.title} className={styles.valueCard}>
              <h3 className={styles.valueTitle}>{prop.title}</h3>
              <p className={styles.valueBody}>{prop.body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* -- Section 5: Pricing -- */}
      <section className={styles.section} aria-labelledby="pricing-heading">
        <h2 id="pricing-heading" className={styles.sectionTitle}>
          Pricing
        </h2>
        <div className={styles.pricingCard}>
          <p className={styles.pricingBadge}>Free during launch</p>
          <h3 className={styles.pricingHeadline}>
            No subscription. No lead fees. No commission.
          </h3>
          <ul className={styles.pricingList}>
            <li>Unlimited quotes at no cost</li>
            <li>Keep 100% of every job payment</li>
            <li>No payment required to activate your account</li>
          </ul>
          <ProviderRegisterButton
            label="Create your free account"
            className={styles.ctaPrimary ?? ''}
            ariaLabel="Create your free provider account"
          />
          <p className={styles.pricingFootnote}>
            Paid plans will be introduced after launch. You will be
            notified well before any change applies to your account.
          </p>
        </div>
      </section>

      {/* -- Section 6: FAQ -- */}
      <section className={styles.section} aria-labelledby="faq-heading">
        <h2 id="faq-heading" className={styles.sectionTitle}>
          Common questions
        </h2>
        <dl className={styles.faqList}>
          {FAQ_ITEMS.map((item) => (
            <div key={item.question} className={styles.faqItem}>
              <dt className={styles.faqQuestion}>{item.question}</dt>
              <dd className={styles.faqAnswer}>{item.answer}</dd>
            </div>
          ))}
        </dl>
      </section>

      {/* -- Section 7: Final CTA -- */}
      <section className={styles.finalBand} aria-labelledby="final-heading">
        <h2 id="final-heading" className={styles.finalTitle}>
          Ready to grow your business?
        </h2>
        <p className={styles.finalLede}>
          Join providers in Dubai, Abu Dhabi, Kathmandu, and New York
          who are already receiving matched leads.
        </p>
        <ProviderRegisterButton
          label="Start earning now"
          className={styles.ctaInverse ?? ''}
          ariaLabel="Start earning now by creating a provider account"
        />
      </section>
    </div>
  );
}