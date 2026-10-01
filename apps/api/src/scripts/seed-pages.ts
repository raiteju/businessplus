/**
 * @businessplus/api -- Content CMS page seed
 *
 * Seeds the `pages` collection with the eleven launch pages the site
 * footer links to. Run ONCE at launch, then never again -- from that
 * point forward the admin console is the only writer.
 *
 * The eleven pages:
 *
 *   /about                    /legal/terms
 *   /legal/privacy            /legal/posting-policy
 *   /faq                      /help
 *   /contact                  /advertise
 *   /join-us                  /member-benefits
 *   /legal/attribution
 *
 * ---------------------------------------------------------------------
 * WHY A SEED (NOT A MIGRATION, NOT STATIC REACT FILES)
 * ---------------------------------------------------------------------
 *
 *   Same reasoning the pricing seed documents. Content is DATA, the
 *   same way prices are data (Lesson 364). Eleven static .tsx files
 *   under app/legal/, app/about/, etc. would require a developer for
 *   every legal revision. A `pages` collection lets the admin
 *   console ship these pages as seeded content, then puts every
 *   future edit in the hands of a non-technical operator.
 *
 *   The seed is a one-shot data initialization that runs in a
 *   controlled environment and is re-runnable for development.
 *
 * ---------------------------------------------------------------------
 * WHY EVERYTHING SEEDS AS DRAFT (NOT PUBLISHED)
 * ---------------------------------------------------------------------
 *
 *   Same "draft-then-activate" discipline the PricingCatalog seed
 *   uses. The seed's job is to CREATE the initial content; the
 *   publish step is a conscious editorial decision that the
 *   operator makes from the admin console.
 *
 *   For legal pages (Terms, Privacy, Posting Policy, Attribution)
 *   this is not optional: shipping placeholder legal text as live
 *   content without human review is a liability. The draft state
 *   forces the operator to open each page, review the content, edit
 *   as needed, and click "Publish" -- at which point the footer link
 *   stops being a 404.
 *
 *   For marketing pages (About, FAQ, etc.) the discipline is the
 *   same even though the content is lower-stakes.
 *
 *   CONSEQUENCE: after this seed runs, the eleven footer links are
 *   STILL 404s. They go live when the operator publishes each page
 *   from the admin console. A technical operator can publish via
 *   the admin API in the interim:
 *
 *     POST /api/v1/admin/pages/:id/publish
 *
 * ---------------------------------------------------------------------
 * CONTENT QUALITY -- SUBSTANTIVE, NOT PLACEHOLDER
 * ---------------------------------------------------------------------
 *
 *   Every page seeds with substantive content. Marketing pages get
 *   publishable copy. Legal pages get a clearly-marked
 *   "TEMPLATE -- review by legal counsel before publishing" banner
 *   followed by a reasonable structural outline the reviewer can
 *   fill in.
 *
 *   The attribution page is the exception: it is NOT a template.
 *   CC-BY 4.0 requires a specific, accurate, factual credit for the
 *   GeoNames data we use. Placeholder text there would be a license
 *   violation, not just a bad UX. The content is written to be
 *   publishable as-is.
 *
 * ---------------------------------------------------------------------
 * IDEMPOTENCY -- SKIP BY DEFAULT, --force TO OVERWRITE
 * ---------------------------------------------------------------------
 *
 *   Running this script with no arguments will:
 *
 *     - For each slug: IF a page already exists at that slug, log a
 *       skip message and touch nothing.
 *     - IF no page exists at that slug, create it as a draft.
 *
 *   This makes re-running the seed safe: it can be added to a
 *   deployment pipeline without ever clobbering an operator's edits.
 *
 *   `--force` OVERWRITES existing page content with the seed values.
 *   The page's STATUS and PUBLISHED_AT are preserved (see
 *   `page.repository.upsertBySlug`'s JSDoc for the `$setOnInsert`
 *   split). A published page that is --force'd remains published
 *   with new content.
 *
 *   Do NOT use --force in production.
 *
 * ---------------------------------------------------------------------
 * WHY THE REPOSITORY IS USED FOR BOTH THE EXISTENCE CHECK AND THE WRITE
 * ---------------------------------------------------------------------
 *
 *   Unlike seed-pricing.ts (which had to bypass the repository for
 *   the existence check because the only read method filtered on
 *   `isActive: true`), the page repository has the exact method this
 *   seed needs:
 *
 *     - `Page.findOne({ slug })` for the existence check (direct
 *       model query, same as seed-pricing's pattern)
 *     - `pageRepo.upsertBySlug(input)` for the idempotent write
 *
 *   The existence check is direct (matching seed-pricing's "seeds
 *   may bypass the repository for existence probes" precedent) so
 *   the seed can log a human-readable summary before writing.
 *
 * ---------------------------------------------------------------------
 * CONNECTION VIA `config/database.ts` (NOT RAW mongoose.connect)
 * ---------------------------------------------------------------------
 *
 *   Same as every other seed script. The shared helpers own retry
 *   logic, structured logging, and DB-name selection. Duplicating
 *   that here would risk silent divergence from the API.
 *
 * ---------------------------------------------------------------------
 * RUNNING
 * ---------------------------------------------------------------------
 *
 *   From `apps/api`:
 *
 *     npx tsx src/scripts/seed-pages.ts              (safe)
 *     npx tsx src/scripts/seed-pages.ts --force      (overwrite)
 *
 *   Or via the workspace script if one is added to package.json:
 *
 *     npm run seed:pages --workspace=@businessplus/api
 *
 *   Requires the same MongoDB connection env vars as the API
 *   (`MONGODB_URI`, loaded by `config/env.ts`).
 */

import { Types } from 'mongoose';

import { connectDatabase, disconnectDatabase } from '../config/database';
import { Page } from '../shared/models/Page.model';

import * as pageRepo from '../modules/page/page.repository';

import type { PageSeoSubdoc } from '../shared/models/Page.model';
import type { InsertPageInput } from '../modules/page/page.repository';

// ---------------------------------------------------------------------
// CLI parsing
// ---------------------------------------------------------------------

const FORCE = process.argv.slice(2).includes('--force');

// ---------------------------------------------------------------------
// Page definitions
//
// Each definition is the exact `InsertPageInput` shape the repository
// accepts (minus `updatedBy`, which is always null for seed writes --
// no admin User is the author of seed content).
// ---------------------------------------------------------------------

interface PageDefinition {
  readonly slug: string;
  readonly title: string;
  readonly subtitle: string | null;
  readonly bodyMarkdown: string;
  readonly seo: PageSeoSubdoc;
}

const PAGE_DEFS: readonly PageDefinition[] = [
  // -----------------------------------------------------------------
  // /about
  // -----------------------------------------------------------------
  {
    slug: 'about',
    title: 'About BusinessPlus',
    subtitle:
      'One platform, many cities -- connecting customers with trusted local service providers.',
    bodyMarkdown: `BusinessPlus is a services marketplace that connects customers with verified local providers across Dubai, Abu Dhabi, Kathmandu, and New York City. One brand, many cities.

## How it works

**For customers.** Post a quote request for any local service -- cleaning, moving, repairs, tutoring, and more. Verified providers respond with quotations. You compare, pick the best offer, and the work gets done.

**For providers.** Create a profile, get verified, and receive leads from customers who are actively searching for what you offer. Respond with quotes, win jobs, build a reputation.

## Why we built this

Local services have always been a word-of-mouth business. Finding a good provider meant asking friends, scrolling social media, or taking a chance on whoever showed up first. We are building the infrastructure that turns those informal networks into a transparent, verified marketplace.

## Our principles

- **Trust first.** Every provider is verified before they can respond to leads.
- **Fair pricing.** No hidden fees. Customers see exactly what they pay; providers see exactly what they earn.
- **Local focus.** Every city has its own market dynamics. We tune to each one rather than imposing a single global model.

## Where we operate

BusinessPlus is live in Dubai, Abu Dhabi, Kathmandu, and New York City. Additional cities are coming as we validate the model in each market.

Ready to get started? Post your first quote request, or register as a provider.`,
    seo: {
      title: 'About BusinessPlus | Dubai Service Marketplace',
      description:
        'BusinessPlus is a services marketplace connecting customers with verified local providers across Dubai, Abu Dhabi, Kathmandu, and NYC.',
      ogImageUrl: null,
    },
  },

  // -----------------------------------------------------------------
  // /legal/terms
  // -----------------------------------------------------------------
  {
    slug: 'legal/terms',
    title: 'Terms of Use',
    subtitle: 'The rules that govern your use of BusinessPlus.',
    bodyMarkdown: `> **TEMPLATE -- review by legal counsel before publishing.** The text below is a starting outline, not a legally binding agreement. Have a qualified lawyer review and complete it before this page goes live.

These Terms of Use ("Terms") govern your access to and use of the BusinessPlus platform.

## 1. Acceptance of terms

By accessing or using BusinessPlus, you agree to be bound by these Terms. If you do not agree, do not use the platform.

## 2. Eligibility

You must be at least 18 years old and legally capable of entering into binding contracts to create an account.

## 3. Your account

- You are responsible for maintaining the confidentiality of your account credentials.
- You are responsible for all activity that occurs under your account.
- You must provide accurate and complete information when creating your account.

## 4. Using BusinessPlus

**Customers** may post quote requests, review provider quotations, accept offers, and leave reviews.

**Providers** may create profiles, respond to quote requests, and fulfill accepted jobs.

**All users** agree not to:

- Post false, misleading, or defamatory content
- Harass, threaten, or abuse other users
- Violate any applicable law or regulation
- Interfere with the operation of the platform

## 5. Quotes, quotations, and contracts

BusinessPlus is a marketplace, not a party to any agreement between a customer and a provider. When a customer accepts a provider's quotation, that creates a direct contract between them. BusinessPlus is not responsible for the performance of that contract.

## 6. Payments

Payment terms, including amount, currency, and method, are agreed between the customer and the provider. BusinessPlus may facilitate payments but does not guarantee payment by any party.

## 7. Content

You retain ownership of the content you post. You grant BusinessPlus a license to display that content on the platform.

## 8. Termination

We may suspend or terminate your account for violation of these Terms.

## 9. Disclaimers and limitations of liability

[To be drafted by legal counsel.]

## 10. Governing law

[To be drafted by legal counsel -- specify jurisdiction and venue.]

## 11. Changes to these terms

We may update these Terms from time to time. Material changes will be announced on the platform.

## 12. Contact

For questions about these Terms, contact [add contact email].`,
    seo: {
      title: 'Terms of Use | BusinessPlus',
      description:
        'The rules that govern your access to and use of the BusinessPlus services marketplace.',
      ogImageUrl: null,
    },
  },

  // -----------------------------------------------------------------
  // /legal/privacy
  // -----------------------------------------------------------------
  {
    slug: 'legal/privacy',
    title: 'Privacy Policy',
    subtitle: 'How we collect, use, and protect your information.',
    bodyMarkdown: `> **TEMPLATE -- review by legal counsel before publishing.** This is a starting outline, not a binding privacy policy. Have a qualified lawyer review it against the specific jurisdictions you operate in (UAE PDPL, Nepal Privacy Act, GDPR if applicable, US state privacy laws) before this page goes live.

## 1. What information we collect

- **Account information.** Name, email, phone, password (hashed), and role.
- **Profile information.** For providers: business details, service categories, city, verification documents.
- **Usage information.** Pages you visit, features you use, device and browser data.
- **Communications.** Messages you exchange with other users through the platform.
- **Payment information.** Transaction records. We do not store full card numbers -- payment processing is handled by our payment providers.

## 2. How we use your information

- To operate and improve the platform
- To match customers with providers
- To verify provider identity and business legitimacy
- To send transactional notifications (new leads, quotes, reviews)
- To detect and prevent fraud

## 3. What we share

- **With other users.** Your public profile information is visible to other users. Messages are visible to the recipient.
- **With service providers.** Payment processors, email delivery, cloud hosting, and analytics providers who help us operate the platform.
- **With authorities.** When required by law.

We do not sell your personal information.

## 4. Your rights

Depending on your jurisdiction, you may have the right to:

- Access the personal information we hold about you
- Correct inaccurate information
- Delete your account and associated data
- Object to certain processing
- Export your data in a portable format

## 5. Data retention

We retain account information for as long as your account is active and for a reasonable period afterward to comply with legal obligations.

## 6. Security

We use industry-standard measures to protect your information. No system is completely secure; please use a strong password and keep it confidential.

## 7. Children

BusinessPlus is not intended for users under 18. We do not knowingly collect information from children.

## 8. Changes to this policy

We may update this policy. Material changes will be announced on the platform.

## 9. Contact

For privacy questions, contact [add privacy contact email].`,
    seo: {
      title: 'Privacy Policy | BusinessPlus',
      description:
        'How BusinessPlus collects, uses, and protects your personal information.',
      ogImageUrl: null,
    },
  },

  // -----------------------------------------------------------------
  // /legal/posting-policy
  // -----------------------------------------------------------------
  {
    slug: 'legal/posting-policy',
    title: 'Posting Policy',
    subtitle: 'What you can and cannot post on BusinessPlus.',
    bodyMarkdown: `> **TEMPLATE -- review by legal counsel before publishing.** Have a qualified reviewer confirm this policy against your local laws before publishing.

This policy describes what content is and is not allowed on BusinessPlus. It applies to quote requests, quotations, messages, reviews, and provider profiles.

## Prohibited content

You may not post content that:

- **Is illegal.** This includes offering, requesting, or facilitating illegal services.
- **Is fraudulent or misleading.** Fake reviews, false credentials, invented service descriptions.
- **Harasses or threatens.** Targeted abuse of any user.
- **Contains hate speech.** Attacking people based on race, religion, ethnicity, gender, sexual orientation, disability, or national origin.
- **Is sexually explicit.** Adult content is not permitted.
- **Violates intellectual property.** Content that infringes copyrights, trademarks, or trade secrets.
- **Contains personal information of others** without their consent.
- **Is spam or unauthorized advertising.** Including mass messaging, referral schemes, and off-platform solicitation.
- **Involves regulated services** that require specific licenses, unless the provider holds and discloses those licenses.

## Moderation

We review reports of prohibited content and may remove content, warn users, or suspend accounts. Serious or repeated violations result in permanent removal.

## Reporting

If you encounter content that violates this policy, use the "Report" option on the item or email [add moderation email].

## Appeals

If your content was removed and you believe it should not have been, you may appeal to [add appeals email].`,
    seo: {
      title: 'Posting Policy | BusinessPlus',
      description:
        'What content is and is not allowed on the BusinessPlus platform, including prohibited content and how to report it.',
      ogImageUrl: null,
    },
  },

  // -----------------------------------------------------------------
  // /legal/attribution
  //
  // This is NOT a template. CC-BY 4.0 requires an accurate, factual
  // credit for the GeoNames data we use -- placeholder text here
  // would be a license violation, not just a bad UX. The content
  // below is written to be publishable as-is; the operator's review
  // is confirming accuracy, not writing the page.
  // -----------------------------------------------------------------
  {
    slug: 'legal/attribution',
    title: 'Attribution',
    subtitle:
      'Third-party data, software, and services used by BusinessPlus.',
    bodyMarkdown: `BusinessPlus builds on open data, open-source software, and infrastructure from many third parties. This page lists those sources and the licenses under which we use them. We are grateful to the maintainers of every project below.

## City reference data -- GeoNames

Our city reference catalog is seeded from the [GeoNames](https://www.geonames.org/) \`cities15000\` dataset. GeoNames publishes open geographic data under the [Creative Commons Attribution 4.0 International License (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/).

The dataset provides place names, coordinates, country assignments, administrative region codes, population figures, and IANA timezones for towns and cities worldwide with a population of at least 15,000.

**Modifications.** We normalize coordinates to GeoJSON ordering, denormalize human-readable region names for a subset of countries, and store the data in a schema optimized for our admin picker. The underlying geographic values are unmodified.

## Icons

Interface icons in some parts of the platform are drawn from [Lucide](https://lucide.dev/), an open-source icon library released under the [ISC License](https://github.com/lucide-icons/lucide/blob/main/LICENSE).

## Contact

For questions about our use of third-party data or software, email legal@businessplus.com.`,
    seo: {
      title: 'Attribution | BusinessPlus',
      description:
        'Third-party data, software, and services used by BusinessPlus, including GeoNames city reference data (CC BY 4.0).',
      ogImageUrl: null,
    },
  },

  // -----------------------------------------------------------------
  // /faq
  // -----------------------------------------------------------------
  {
    slug: 'faq',
    title: 'Frequently Asked Questions',
    subtitle: 'Answers to the questions we hear most.',
    bodyMarkdown: `## For customers

**How do I post a quote request?**
Browse services, add what you need to your cart, and submit. You will be matched with verified providers in your city who can respond with quotations.

**Is BusinessPlus free to use?**
Posting quote requests and receiving quotes is free. You only pay providers for the work they do.

**How are providers verified?**
Every provider submits identity and business verification documents before they can respond to leads. See our About page for details on our verification process.

**What if I am not happy with the work?**
You can leave an honest review. If a provider's behaviour violates our Posting Policy, report it.

**Which cities are supported?**
Dubai, Abu Dhabi, Kathmandu, and New York City. More cities are coming.

## For providers

**How do I become a provider?**
Register, complete your profile, and submit verification documents. Once approved, you can respond to leads.

**How does the credit system work?**
Responding to leads consumes credits. You can purchase credit packs from your provider dashboard. Pricing varies by country.

**How do I get more leads?**
Complete your profile thoroughly, respond quickly to new leads, and maintain a high review rating. Response speed and rating quality both improve your lead quality over time.

**Can I offer services in multiple cities?**
Yes, subject to verification in each city you operate in.

**How are quotations structured?**
Each quotation includes a price, an estimated timeline, and any notes. Customers see all quotations and pick the best offer.

## Account and billing

**How do I reset my password?**
Use the "Forgot password" link on the sign-in page.

**How do I delete my account?**
Contact support. Note that some records may be retained for legal and accounting purposes.

**Where can I see my order history?**
Account > Orders. Every transaction, with invoice details.

## Still need help?

Visit the Help Desk or contact us.`,
    seo: {
      title: 'FAQ | BusinessPlus',
      description:
        'Frequently asked questions about using BusinessPlus as a customer or as a provider.',
      ogImageUrl: null,
    },
  },

  // -----------------------------------------------------------------
  // /help
  // -----------------------------------------------------------------
  {
    slug: 'help',
    title: 'Help Desk',
    subtitle: 'Get answers, or reach out for support.',
    bodyMarkdown: `## Quick answers

Most questions are already answered in our [FAQ](/faq). Start there.

## Getting support

**General inquiries.** support@businessplus.com

**Provider questions.** providers@businessplus.com

**Report content or abuse.** moderation@businessplus.com

**Legal and privacy.** legal@businessplus.com

**Press and partnerships.** press@businessplus.com

We aim to respond to every message within two business days.

## Business hours

Support is staffed Sunday through Thursday, 9:00-18:00 Gulf Standard Time, excluding public holidays.

Messages received outside business hours are answered the next business day.

## Report a bug

If you have found a bug, please include:

- A description of what you expected to happen
- A description of what actually happened
- A screenshot or exact error message, if available
- The city and, if applicable, the page URL

Send bug reports to support@businessplus.com with "Bug" in the subject line.

## Report a security issue

If you believe you have found a security vulnerability, please email security@businessplus.com. We take every report seriously and will respond promptly. Please do not disclose security issues publicly before we have had a chance to address them.`,
    seo: {
      title: 'Help Desk | BusinessPlus',
      description:
        'Get answers or reach BusinessPlus support for general, provider, legal, or security questions.',
      ogImageUrl: null,
    },
  },

  // -----------------------------------------------------------------
  // /contact
  // -----------------------------------------------------------------
  {
    slug: 'contact',
    title: 'Contact Us',
    subtitle: "We'd love to hear from you.",
    bodyMarkdown: `## Email us

We staff different inboxes for different concerns, so your message reaches the right team quickly.

| Topic | Address |
|---|---|
| Customer support | support@businessplus.com |
| Provider support | providers@businessplus.com |
| Moderation and abuse reports | moderation@businessplus.com |
| Legal and privacy | legal@businessplus.com |
| Press and partnerships | press@businessplus.com |
| Security disclosures | security@businessplus.com |

## Business hours

Sunday through Thursday, 9:00-18:00 Gulf Standard Time.

## Social

Follow us on [LinkedIn](#) and [X](#) for platform updates and announcements.

## Office

BusinessPlus is operated from Dubai, United Arab Emirates. Registered business address available on request for legal and business inquiries.

## Before you write

Most questions are already answered in our [FAQ](/faq) or on our [Help Desk](/help). Check those first -- it is usually faster than waiting for a reply.`,
    seo: {
      title: 'Contact Us | BusinessPlus',
      description:
        'Reach the BusinessPlus team by email for customer support, provider questions, legal, press, or security disclosures.',
      ogImageUrl: null,
    },
  },

  // -----------------------------------------------------------------
  // /advertise
  // -----------------------------------------------------------------
  {
    slug: 'advertise',
    title: 'Advertise on BusinessPlus',
    subtitle:
      'Reach customers who are actively searching for local services.',
    bodyMarkdown: `## Why advertise with us

BusinessPlus puts your brand in front of customers at the exact moment they are deciding who to hire. Unlike display advertising, our placements run alongside genuine service searches -- your message reaches people who are ready to spend.

## Our audience

Our users span Dubai, Abu Dhabi, Kathmandu, and New York City, and include both household customers looking for local services and small-business owners sourcing repeatable vendors.

## Placement options

- **Sponsored provider listings.** Appear at the top of relevant category results with a clearly-labelled "Sponsored" badge.
- **Category sponsorships.** Own a service category in a city for a fixed period.
- **Newsletter placements.** Featured slots in our periodic customer newsletter.
- **Custom partnerships.** Bespoke placements for brands that need something specific.

## Brand safety

Every ad runs against our Posting Policy. We will decline any placement that misleads users, targets minors, or conflicts with our community standards.

## Get in touch

Email **advertise@businessplus.com** with:

- Your brand or business name
- The city or cities you want to reach
- A brief description of what you are promoting

Our partnerships team will follow up with availability, pricing, and a suggested placement plan.`,
    seo: {
      title: 'Advertise on BusinessPlus | Reach Local Service Customers',
      description:
        'Reach customers who are actively searching for local services in Dubai, Abu Dhabi, Kathmandu, and NYC.',
      ogImageUrl: null,
    },
  },

  // -----------------------------------------------------------------
  // /join-us
  // -----------------------------------------------------------------
  {
    slug: 'join-us',
    title: 'Join Us',
    subtitle: 'Build the future of local services with us.',
    bodyMarkdown: `## What we are building

BusinessPlus is modernising how local services get bought and sold. We are a small, product-focused team working on infrastructure that millions of people will eventually use to hire cleaners, movers, tutors, and contractors.

## How we work

- **Ship in small slices.** We release continuously and validate every change against real usage.
- **Write it down.** Every meaningful decision is documented. Context lives in the repo, not in someone's head.
- **Bias to action.** When the data is ambiguous, we pick a direction, ship, and learn.
- **Local first.** Every market has its own dynamics. We tune to the market rather than imposing a single global model.

## Open roles

Current openings are posted on our LinkedIn page. We hire across engineering, design, operations, and market expansion.

## Speculative applications

If we are not advertising the role you are looking for but you think you can help, write to **careers@businessplus.com** with:

- The kind of role you want
- A short note on what you would build or improve at BusinessPlus
- A link to your CV, portfolio, or GitHub

We read every message, though we cannot always reply immediately.

## What we offer

- Competitive compensation benchmarked to your market
- Remote-friendly with a hub in Dubai
- Real ownership of the surface you work on
- Direct access to the founding team`,
    seo: {
      title: 'Join Us | Careers at BusinessPlus',
      description:
        'Build the future of local services with us. Explore open roles and speculative applications at BusinessPlus.',
      ogImageUrl: null,
    },
  },

  // -----------------------------------------------------------------
  // /member-benefits
  // -----------------------------------------------------------------
  {
    slug: 'member-benefits',
    title: 'Member Benefits',
    subtitle: 'What you get as a BusinessPlus member.',
    bodyMarkdown: `## For customers

- **Verified providers only.** Every provider submits identity and business documents before they can respond to your quote requests.
- **Multiple quotes per request.** Compare pricing, timelines, and reviews from several providers at once.
- **Transparent reviews.** Every review is tied to a completed job. No anonymous drive-by ratings.
- **Free to use.** Posting quote requests and receiving quotes costs you nothing. You pay providers directly.
- **Order history.** Every transaction is visible from your account, with invoice details you can export.

## For providers

- **Verified customer requests.** Leads come from real accounts with completed profiles.
- **Pay-as-you-go credits.** Buy credit packs in your local currency. No monthly commitment on the credits plan.
- **Optional subscription plans.** For high-volume providers, subscription tiers offer a discounted per-lead rate and priority placement in search.
- **Reputation system.** Reviews and completed jobs build a public reputation that travels with your profile.
- **Provider dashboard.** Leads, quotations, reviews, and notifications in one place.

## Coming soon

- Multi-city provider listings
- In-app messaging upgrades
- Job scheduling and reminders
- Enhanced verification tiers for specialized services

## Questions?

Visit our [FAQ](/faq) or [contact us](/contact).`,
    seo: {
      title: 'Member Benefits | BusinessPlus',
      description:
        'What BusinessPlus members get: verified providers, transparent reviews, pay-as-you-go credits, and optional subscription plans.',
      ogImageUrl: null,
    },
  },
];

// ---------------------------------------------------------------------
// Seed orchestration
// ---------------------------------------------------------------------

interface SeedOutcome {
  readonly slug: string;
  readonly status: 'created' | 'overwritten' | 'skipped';
  readonly detail: string;
}

async function seedOne(def: PageDefinition): Promise<SeedOutcome> {
  // ── Existing check (any status, including drafts) ──
  //
  // Direct model query, matching seed-pricing.ts's pattern -- seeds
  // may bypass the repository for existence probes so they can
  // produce a human-readable summary before deciding to write.
  const existing = await Page.findOne({ slug: def.slug })
    .select('_id status')
    .lean<{ _id: Types.ObjectId; status: string }>()
    .exec();

  if (existing !== null && !FORCE) {
    return {
      slug: def.slug,
      status: 'skipped',
      detail: `Page already exists (status: ${existing.status}). Pass --force to overwrite.`,
    };
  }

  // ── Build the upsert input ──
  const input: InsertPageInput = {
    slug: def.slug,
    title: def.title,
    subtitle: def.subtitle,
    bodyMarkdown: def.bodyMarkdown,
    seo: def.seo,
    // Seed writes are attributable to "system", not to a User.
    updatedBy: null,
  };

  await pageRepo.upsertBySlug(input);

  // `upsertBySlug` preserves `status` and `publishedAt` on update
  // (they are in `$setOnInsert`, not `$set`). On insert, the repo
  // hardcodes `status: 'draft'` and `publishedAt: null`. So a fresh
  // seed produces eleven drafts; a --force re-run on a page an
  // operator has already published leaves that page published with
  // new content.
  return {
    slug: def.slug,
    status: existing !== null ? 'overwritten' : 'created',
    detail: `Title: "${def.title}", body: ${def.bodyMarkdown.length} chars`,
  };
}

// ---------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------

async function main(): Promise<void> {
  const startedAt = Date.now();

  console.log(
    `[seed-pages] starting (mode: ${FORCE ? 'FORCE (will overwrite content, preserve status)' : 'safe (skip existing)'})`,
  );

  await connectDatabase();
  console.log('[seed-pages] connected to MongoDB');

  try {
    const outcomes: SeedOutcome[] = [];
    for (const def of PAGE_DEFS) {
      // eslint-disable-next-line no-await-in-loop -- sequential by
      // design: each upsert hits the unique index, and running them
      // sequentially makes the console output readable.
      const outcome = await seedOne(def);
      outcomes.push(outcome);
    }

    // ── Summary ──
    console.log('');
    console.log('[seed-pages] summary:');
    for (const o of outcomes) {
      const marker =
        o.status === 'created'
          ? 'CREATED'
          : o.status === 'overwritten'
            ? 'OVERWROTE'
            : 'SKIPPED';
      console.log(`  [${marker}] /${o.slug} -- ${o.detail}`);
    }
    console.log('');

    // ── Post-run instructions ──
    const createdCount = outcomes.filter(
      (o) => o.status === 'created',
    ).length;
    const overwrittenCount = outcomes.filter(
      (o) => o.status === 'overwritten',
    ).length;
    const skippedCount = outcomes.filter(
      (o) => o.status === 'skipped',
    ).length;

    const elapsedMs = Date.now() - startedAt;
    console.log(
      `[seed-pages] done in ${elapsedMs}ms ` +
        `(created: ${createdCount}, overwritten: ${overwrittenCount}, skipped: ${skippedCount})`,
    );

    if (createdCount + overwrittenCount > 0) {
      console.log('');
      console.log(
        '[seed-pages] NOTE: every page was seeded as DRAFT. ' +
          'The footer links will continue to 404 until each page is ' +
          'published. Publish from the admin console, or (for now) via ' +
          'POST /api/v1/admin/pages/:id/publish.',
      );
    }

    process.exitCode = 0;
  } finally {
    // Always disconnect -- a hung connection prevents the Node
    // process from exiting, which would break CI.
    await disconnectDatabase();
    console.log('[seed-pages] disconnected');
  }
}

// ---------------------------------------------------------------------
// Entry point
//
// Wrapped so an unexpected throw exits non-zero with a clear message
// rather than an unhandled-rejection stack trace. CI pipelines read
// the exit code; a human reads the message.
// ---------------------------------------------------------------------

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[seed-pages] FATAL: ${message}`);
  if (err instanceof Error && err.stack !== undefined) {
    console.error(err.stack);
  }
  process.exitCode = 1;
});