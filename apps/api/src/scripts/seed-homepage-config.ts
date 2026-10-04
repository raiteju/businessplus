/**
 * @businessplus/api -- seed-homepage-config
 *
 * Creates the `homepage_config` singleton with the initial values
 * that match the CURRENT hardcoded strings on the public homepage.
 *
 * ---------------------------------------------------------------------
 * WHY THE INITIAL VALUES MATTER MORE THAN THE SCRIPT
 * ---------------------------------------------------------------------
 *
 *   This is the load-bearing design choice of the whole slice:
 *
 *     Deploying the HomepageConfig backend + seeding this singleton
 *     produces ZERO visual change on the public homepage. Every
 *     component reads its string from the config; the config's
 *     initial values are byte-identical to what the component
 *     previously rendered inline.
 *
 *   An operator who never opens the admin page sees exactly the site
 *   they saw yesterday. An operator who DOES open the page can change
 *   any string without a deploy.
 *
 *   IF A DEFAULT STRING DIVERGES FROM THE CURRENT COMPONENT STRING,
 *   the divergence is a silent copy change that ships to production
 *   the moment this script runs. The values below were transcribed
 *   character-for-character from:
 *
 *     - HeroBanner.tsx        (hero + signup band strings)
 *     - HowItWorks.tsx        (heading, subtitle, three steps)
 *     - GetStarted.tsx        (heading, subtitle, two cards)
 *     - PartnerCTA.tsx        (heading, subtitle, CTA label)
 *
 *   THE TYPOGRAPHY IS DELIBERATE:
 *
 *     - The `Let's Get Started` heading uses a CURLY apostrophe
 *       (U+2019 '), matching the source JSX's `&rsquo;` entity.
 *       A straight apostrophe (U+0027 ') would render differently
 *       and is NOT the current string.
 *
 *     - The em dash in the "no haggling, no phone tag" subtitle uses
 *       U+2014 (-), matching the source's `-` literal.
 *
 *     - The `{city}` placeholder in `heroHeadlineTemplate` is a
 *       LITERAL BRACE-DELIMITED TOKEN. The public hero component
 *       substitutes it at render time.
 *
 * ---------------------------------------------------------------------
 * THE ONE NULLABLE FIELD -- howItWorksImagePublicId
 * ---------------------------------------------------------------------
 *
 *   The image field seeds as `null`, activating the bundled-image
 *   fallback on the public homepage. The component renders
 *   `/brand/how-it-works-devices.webp` when the field is null; an
 *   operator uploads a custom image through the admin form when they
 *   are ready.
 *
 *   WHY SEED AS NULL (NOT WITH THE BUNDLED PATH):
 *
 *     The field is a CLOUDINARY public ID, not a filesystem path.
 *     The bundled default lives in `apps/web/public/brand/` and is
 *     never on Cloudinary. Seeding the field with a path like
 *     `/brand/how-it-works-devices.webp` would make the Web
 *     component call `buildCloudinaryUrl('/brand/...')` — which
 *     produces a broken URL.
 *
 *     `null` is the correct signal: "no custom upload; use the
 *     bundled fallback". The Web component owns the fallback logic.
 *
 *   This is the ONE field where the seed produces a value the
 *   component does NOT render verbatim. Every other field seeds with
 *   a string the component renders as-is.
 *
 * ---------------------------------------------------------------------
 * IDEMPOTENT -- CREATE-ONLY, NEVER OVERWRITE
 * ---------------------------------------------------------------------
 *
 *   The upsert uses `$setOnInsert` for every field. Consequence:
 *
 *     - FIRST run on an empty collection: creates the singleton
 *       with the values below.
 *     - RE-RUN on a populated collection: no-op. The existing
 *       document (which may carry admin edits) is untouched.
 *
 *   Same discipline as `seed-config.ts` and `seed-catalog.ts`'s
 *   `$setOnInsert` pattern.
 *
 * ---------------------------------------------------------------------
 * THE FIELD-SHAPE BACKFILL -- WHY IT EXISTS
 * ---------------------------------------------------------------------
 *
 *   `$setOnInsert` never touches an existing document, which is
 *   correct for VALUES but wrong for SHAPE. When this slice added
 *   `howItWorksImagePublicId`, every existing deployment's singleton
 *   was missing the key entirely — the model's `default: null`
 *   fires on INSERT, not on READ, so a `findById().lean()` against
 *   an old document returns an object with the key absent.
 *
 *   The backfill step below runs BEFORE the upsert and, if the
 *   field is missing on the existing document, adds it with
 *   `null`. This is:
 *
 *     - IDEMPOTENT. Once the field exists, the filter
 *       (`{ howItWorksImagePublicId: { $exists: false } }`) no
 *       longer matches and no write happens.
 *
 *     - VALUE-PRESERVING. It only sets the field when it's absent;
 *       an operator's uploaded image ID is never overwritten.
 *
 *     - SAFE ON FIRST SEED. On a fresh collection, the document
 *       doesn't exist yet, so the backfill matches nothing and is
 *       a no-op. The upsert then creates the document with the
 *       new field already present.
 *
 *   This pattern generalizes: any future nullable-field addition
 *   to the singleton gets the same two-line backfill. The
 *   alternative — leaving old documents with a missing key — would
 *   force the Web component and the admin form to defend against
 *   `undefined` in addition to `null`, which is exactly the
 *   ambiguity the wire contract is designed to eliminate.
 *
 * ---------------------------------------------------------------------
 * INVOCATION
 * ---------------------------------------------------------------------
 *
 *   From the repo root:
 *
 *     npx dotenv-cli -e .env -- npx tsx apps/api/src/scripts/seed-homepage-config.ts
 *
 *   The `dotenv-cli` wrapper loads `.env` (the repo-root env file),
 *   which supplies `MONGODB_URI` and `MONGODB_DB_NAME`.
 *
 *   Same invocation pattern as `seed-config.ts`, `seed-geo.ts`,
 *   `seed-catalog.ts`, and every other seed script in this directory.
 *
 * ---------------------------------------------------------------------
 * DEPENDENCIES
 * ---------------------------------------------------------------------
 *
 *   No cross-collection dependencies. Unlike `seed-geo.ts` (which
 *   must run before `seed-config.ts` because the latter references
 *   `defaultCitySlug`), this script is standalone: the homepage copy
 *   references no other document. It can run at any point after the
 *   database is reachable.
 *
 * ESM import note:
 *   See `User.model.ts`. The default `mongoose` import is the
 *   runtime access point for `connect` / `disconnect`; the model
 *   files handle the `models` access internally.
 */

import mongoose from 'mongoose';

import {
  HomepageConfig,
  HOMEPAGE_CONFIG_SINGLETON_ID,
} from '../shared/models/HomepageConfig.model';

import type { HomepageConfigStep } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Initial values
//
// Every string below is transcribed CHARACTER-FOR-CHARACTER from the
// source component. See "WHY THE INITIAL VALUES MATTER MORE THAN
// THE SCRIPT" in the file header.
// ─────────────────────────────────────────────────────────────────────────────

const INITIAL_STEPS: readonly HomepageConfigStep[] = [
  {
    title: 'Select the Service',
    body:
      'Browse our catalog and pick the service you need. From ' +
      'cleaning to renovation, every category is one click away.',
  },
  {
    title: 'Post your Requirements',
    body:
      'Describe the job, add photos, set your budget. The more ' +
      'detail you provide, the more accurate your quotations will be.',
  },
  {
    title: 'Get Quotes from Service Provider',
    body:
      'Up to three verified local providers respond with quotations. ' +
      'Compare them side-by-side and hire the one that fits.',
  },
];

const INITIAL_HOMEPAGE_CONFIG = {
  // ── Hero band ──
  heroHeadlineTemplate:
    'Get genuine quotations directly from verified service providers in {city}',
  heroSearchPlaceholder: 'What are you looking for?',
  heroCtaLabel: 'Start Now',

  // ── Signup band ──
  signupBandText: 'Create an account to enjoy more exclusive features',
  signupBandCtaLabel: 'Sign up Now',

  // ── How BusinessPlus Works ──
  howItWorksHeading: 'How BusinessPlus Works?',
  howItWorksSubtitle:
    'A simple three-step flow that connects you with the right ' +
    'service provider \u2014 no haggling, no phone tag, no uncertainty.',
  howItWorksSteps: INITIAL_STEPS,

  // The ONE nullable field. `null` activates the bundled-image
  // fallback in the Web component; see "THE ONE NULLABLE FIELD" in
  // the file header for why this is NOT the bundled file's path.
  howItWorksImagePublicId: null,

  // ── Let's Get Started ──
  // The apostrophe in "Let's" is U+2019 (’), matching the source
  // JSX's `&rsquo;` entity.
  getStartedHeading: 'Let\u2019s Get Started',
  getStartedSubtitle:
    'Whether you need a service done or you provide one, the ' +
    'platform is built for you.',
  getStartedCustomerTitle: 'I need a Service Provider',
  getStartedCustomerBody:
    'Post your job in minutes and receive quotations from ' +
    'verified local providers \u2014 no phone calls, no paperwork, ' +
    'no commitment.',
  getStartedCustomerCtaLabel: 'Get Started Now',
  getStartedProviderTitle: 'I am a Service Provider',
  getStartedProviderBody:
    'Grow your business with qualified leads in your city. ' +
    'Respond to jobs you want, on your terms, at your price.',
  getStartedProviderCtaLabel: 'Join BusinessPlus',

  // ── Partner CTA ──
  partnerCtaHeading: 'Looking for Partnership?',
  partnerCtaSubtitle:
    'Reach thousands of local customers with your services. ' +
    'Partner with BusinessPlus and grow together.',
  partnerCtaCtaLabel: 'Become a Partner',
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  // ── Read configuration from the environment ──
  const uri = process.env.MONGODB_URI;
  if (uri === undefined || uri.length === 0) {
    throw new Error(
      'MONGODB_URI is not set. Run with dotenv-cli:' +
        '\n  npx dotenv-cli -e .env -- npx tsx apps/api/src/scripts/seed-homepage-config.ts',
    );
  }

  const dbName = process.env.MONGODB_DB_NAME;

  console.log('[seed-homepage-config] connecting to MongoDB...');
  await mongoose.connect(
    uri,
    dbName !== undefined && dbName.length > 0 ? { dbName } : {},
  );
  console.log(
    `[seed-homepage-config] connected (db: ${
      mongoose.connection.name
    })`,
  );

  // ── Build indexes ──
  //
  // The HomepageConfig model declares NO custom indexes (every read
  // is `findById('singleton')`, covered by the default `_id_`
  // index). `createIndexes()` still runs the default-index build,
  // which is a no-op on a fresh database and a safe idempotent call
  // on an existing one.
  //
  // NEVER `syncIndexes()`. `syncIndexes` DROPS indexes that are not
  // in the model's declaration — correct for a schema migration,
  // catastrophic as a routine seed step. Same discipline as every
  // other seed script in this directory.
  await HomepageConfig.createIndexes();
  console.log('[seed-homepage-config] indexes ensured');

  // ── Field-shape backfill ──
  //
  // Runs BEFORE the upsert. If the singleton already exists but
  // predates the `howItWorksImagePublicId` field, this adds it with
  // `null`. Idempotent — the `$exists: false` filter stops matching
  // once the field is present.
  //
  // See "THE FIELD-SHAPE BACKFILL -- WHY IT EXISTS" in the file
  // header for the full reasoning.
  //
  // NOTE ON THE FILTER TYPE: the model's `FilterQuery<T>` accepts
  // `$exists` on any field. TypeScript narrows the query object
  // correctly through Mongoose's `FilterQuery` type; no cast is
  // needed.
  const backfillResult = await HomepageConfig.updateOne(
    {
      _id: HOMEPAGE_CONFIG_SINGLETON_ID,
      howItWorksImagePublicId: { $exists: false },
    },
    { $set: { howItWorksImagePublicId: null } },
  );

  if (backfillResult.modifiedCount > 0) {
    console.log(
      '[seed-homepage-config] backfilled howItWorksImagePublicId ' +
        '(added as null on an existing singleton)',
    );
  }

  // ── Upsert with create-only discipline ──
  //
  // `$setOnInsert` ensures:
  //
  //   - NEW document  -> all initial values are written.
  //   - EXISTING doc  -> the update is a complete no-op; the
  //                      document (and any admin edits it carries)
  //                      is untouched.
  //
  // The `_id` is on the FILTER, not on the `$setOnInsert`. MongoDB
  // rejects `$setOnInsert._id` when the filter also contains `_id`
  // — the filter's value IS the new document's `_id` for the upsert
  // path.
  const result = await HomepageConfig.updateOne(
    { _id: HOMEPAGE_CONFIG_SINGLETON_ID },
    { $setOnInsert: INITIAL_HOMEPAGE_CONFIG },
    { upsert: true },
  );

  if (result.upsertedCount > 0) {
    console.log(
      '[seed-homepage-config] created singleton (initial values written)',
    );
  } else {
    console.log(
      '[seed-homepage-config] singleton already exists — skipped (create-only)',
    );
  }

  // ── Disconnect ──
  //
  // Explicit disconnect so the Node process exits cleanly. Mongoose
  // keeps the connection pool alive by default; without this call,
  // the script would hang after the upsert and require a SIGINT.
  await mongoose.disconnect();
  console.log('[seed-homepage-config] done');
}

// ─────────────────────────────────────────────────────────────────────────────
// Entry point
// ─────────────────────────────────────────────────────────────────────────────

main().catch((err: unknown) => {
  console.error('[seed-homepage-config] failed:');
  console.error(err);
  process.exit(1);
});