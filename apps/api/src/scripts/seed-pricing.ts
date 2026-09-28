/**
 * @businessplus/api -- pricing catalog seed
 *
 * Seeds the `pricing_catalogs` collection with the launch price
 * books for the three launch countries (UAE, Nepal, USA). Run ONCE
 * at launch, then never again -- from that point forward the admin
 * console is the only writer.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY A SEED (NOT A MIGRATION, NOT A RUNTIME DEFAULT)
 * ─────────────────────────────────────────────────────────────────
 *
 *   Prices are business decisions, not schema. They cannot live in
 *   a migration (migrations describe structural changes) and they
 *   cannot live in application code (that reintroduces the
 *   developer-edit-and-redeploy cycle this whole slice exists to
 *   eliminate).
 *
 *   A seed script is the correct primitive: a one-shot data
 *   initialization that runs in a controlled environment, is
 *   re-runnable for development, and never touches production after
 *   launch.
 *
 * ─────────────────────────────────────────────────────────────────
 * MODEL B -- PURCHASING-POWER-ADJUSTED PRICES
 * ─────────────────────────────────────────────────────────────────
 *
 *   The three launch countries get independent price points, NOT
 *   FX-converted equivalents. The rationale (documented at length
 *   in `packages/shared-types/src/pricing.ts`) is that a flat FX
 *   conversion either prices out low-income markets or leaves money
 *   on the table in high-income ones.
 *
 *   Approximate real-value comparison (rough 2026 rates):
 *
 *     10-credit pack:  AED 50   ≈   NPR 600    ≈   USD 13
 *                      (baseline)  (≈ AED 20)     (≈ AED 48)
 *
 *   Nepal pays roughly 40% of the UAE price in real terms -- the
 *   market-tuned number, not the FX number. USA pays slightly above
 *   the UAE price, reflecting higher willingness-to-pay.
 *
 *   These numbers are a STARTING POINT. They were chosen from
 *   comparable SaaS pricing in each market and will be validated
 *   against real conversion data over the first 90 days.
 *
 * ─────────────────────────────────────────────────────────────────
 * SUBSCRIPTIONS ARE SEEDED FOR UAE ONLY
 * ─────────────────────────────────────────────────────────────────
 *
 *   Nepal and USA catalogs ship with `subscriptionEnabled: false`
 *   and an empty `subscriptions: []` array. Their providers see the
 *   "coming soon" state on `/provider/subscription` until an admin
 *   flips the toggle.
 *
 *   Why:
 *
 *     1. Subscriptions are recurring -- a mistake here compounds.
 *        Credits are one-time; a bad credit price costs one
 *        transaction. A bad subscription price costs every month
 *        until someone notices.
 *
 *     2. Nepal's subscription market is unproven. The correct move
 *        is to launch credits first, measure usage, THEN price
 *        subscriptions against real data.
 *
 *     3. The USA launch is a future market. When it activates, the
 *        admin console sets the US subscription prices based on
 *        whatever conversion data exists at that time.
 *
 *   The subscription numbers for the two non-UAE countries will
 *   come via the admin console, not this seed.
 *
 * ─────────────────────────────────────────────────────────────────
 * IDEMPOTENCY -- SKIP BY DEFAULT, --force TO RESET
 * ─────────────────────────────────────────────────────────────────
 *
 *   Running this script with no arguments will:
 *
 *     - For each launch country: IF a catalog already exists, log a
 *       skip message and touch nothing.
 *     - IF a catalog does NOT exist, create it.
 *
 *   This makes re-running the seed safe: it can be added to a
 *   deployment pipeline without ever clobbering an admin's edits.
 *
 *   `--force` OVERWRITES existing catalogs with the seed values. Use
 *   it in local development to reset after experimenting with prices
 *   in the DB. Do NOT use it in production.
 *
 *   The correctness gate is the `{ countryId: 1 }` unique index on
 *   `pricing_catalogs` -- even if two processes run simultaneously,
 *   the second sees the first's document and skips.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY THE REPOSITORY IS NOT USED FOR THE EXISTENCE CHECK
 * ─────────────────────────────────────────────────────────────────
 *
 *   `pricing.repository.ts` only exposes `findActiveByCountryId`,
 *   which filters on `isActive: true`. The seed needs to detect
 *   catalogs in ANY state (a draft from a previous partial run must
 *   still be skipped or overwritten, not treated as "does not
 *   exist").
 *
 *   Rather than pollute the repository with a `findAnyByCountryId`
 *   method that only this script consumes, the seed does a direct
 *   `PricingCatalog.findOne({ countryId })`. That is a documented
 *   exception to the "repositories are the boundary" rule --
 *   acceptable here because (a) seeds are scripts, not services,
 *   and (b) the direct query is one line and reads more clearly
 *   than a wrapper.
 *
 *   The actual WRITE goes through `pricingRepo.upsertByCountryId` so
 *   the write shape stays consistent with the runtime path.
 *
 * ─────────────────────────────────────────────────────────────────
 * CONNECTION VIA `config/database.ts` (NOT RAW mongoose.connect)
 * ─────────────────────────────────────────────────────────────────
 *
 *   The seed uses the codebase's shared `connectDatabase` and
 *   `disconnectDatabase` helpers rather than calling
 *   `mongoose.connect(env.MONGODB_URI)` directly. The helpers own:
 *
 *     - Retry logic on transient network failures
 *     - Structured connection logging
 *     - The `MONGODB_DB_NAME` selection (default `'businessplus'`)
 *     - Proper `disconnectDatabase` semantics for graceful shutdown
 *
 *   Duplicating that logic here would mean a seed that silently
 *   diverges from how the API connects -- a real footgun when the
 *   connection settings change.
 *
 * ─────────────────────────────────────────────────────────────────
 * RUNNING
 * ─────────────────────────────────────────────────────────────────
 *
 *   From `apps/api`:
 *
 *     npx tsx src/scripts/seed-pricing.ts              (safe)
 *     npx tsx src/scripts/seed-pricing.ts --force      (reset)
 *
 *   Or via the workspace script if one is added to package.json:
 *
 *     npm run seed:pricing --workspace=@businessplus/api
 *
 *   Requires the same MongoDB connection env vars as the API
 *   (`MONGODB_URI`, loaded by `config/env.ts`).
 */

import { Types } from 'mongoose';

import { connectDatabase, disconnectDatabase } from '../config/database';
import { Country } from '../shared/models/Country.model';
import { PricingCatalog } from '../shared/models/PricingCatalog.model';

import * as pricingRepo from '../modules/payment/pricing.repository';

import type { CurrencyCode } from '@businessplus/shared-types';
import type {
  CreditPackSubdoc,
  SubscriptionTierSubdoc,
  TaxConfigurationSubdoc,
} from '../shared/models/PricingCatalog.model';
import type { UpsertPricingCatalogInput } from '../modules/payment/pricing.repository';

// ─────────────────────────────────────────────────────────────────
// CLI parsing
// ─────────────────────────────────────────────────────────────────

const FORCE = process.argv.slice(2).includes('--force');

// ─────────────────────────────────────────────────────────────────
// Price books -- one per launch country
//
// Every amount is in MINOR units of the country's currency:
//   AED -> fils   (100 fils = 1 dirham)
//   NPR -> paisa  (100 paisa = 1 rupee)
//   USD -> cents  (100 cents = 1 dollar)
//
// So a UAE pack priced at "AED 50" is written as `5000` here.
// ─────────────────────────────────────────────────────────────────

/**
 * UAE price book -- all features enabled. Subscriptions seeded here;
 * other countries seed with subscriptions disabled.
 */
const UAE_PRICE_BOOK = {
  countryCode: 'AE' as const,
  currency: 'AED' as CurrencyCode,

  creditPurchaseEnabled: true,
  creditPacks: [
    { size: 10, amountMinor: 5000, popular: false },
    { size: 25, amountMinor: 11000, popular: true },
    { size: 50, amountMinor: 20000, popular: false },
  ] satisfies readonly CreditPackSubdoc[],

  subscriptionEnabled: true,
  subscriptions: [
    { tier: 'limited', monthly: 2900, quarterly: 7900, yearly: 29000 },
    { tier: 'full', monthly: 9900, quarterly: 26900, yearly: 99000 },
  ] satisfies readonly SubscriptionTierSubdoc[],

  tax: {
    mode: 'inclusive',
    rateBasisPoints: 500,
    label: 'VAT',
  } satisfies TaxConfigurationSubdoc,
} as const;

/**
 * Nepal price book -- credits enabled, subscriptions DISABLED.
 *
 * The subscription array is empty and the boolean is false. When
 * Nepal's subscription market is validated (target: 90 days post
 * credit launch), admin flips `subscriptionEnabled: true` and fills
 * `subscriptions` via the admin console.
 *
 * Nepal's credit prices are roughly 40% of the UAE price in real
 * terms (see the file header "MODEL B").
 */
const NEPAL_PRICE_BOOK = {
  countryCode: 'NP' as const,
  currency: 'NPR' as CurrencyCode,

  creditPurchaseEnabled: true,
  creditPacks: [
    { size: 10, amountMinor: 60000, popular: false },
    { size: 25, amountMinor: 140000, popular: true },
    { size: 50, amountMinor: 260000, popular: false },
  ] satisfies readonly CreditPackSubdoc[],

  subscriptionEnabled: false,
  subscriptions: [] satisfies readonly SubscriptionTierSubdoc[],

  tax: {
    mode: 'inclusive',
    rateBasisPoints: 1300,
    label: 'VAT',
  } satisfies TaxConfigurationSubdoc,
} as const;

/**
 * USA price book -- credits enabled, subscriptions DISABLED.
 *
 * USD is fully supported by PayPal and Mongo's Money schema (the
 * `CurrencyCode` union already includes `'USD'`). Only the plan
 * subscription IDs would need to be provisioned in PayPal when
 * subscriptions activate for the US market.
 *
 * US credit prices are slightly above UAE in real terms (see the
 * file header "MODEL B"). Tax is seeded as 'Sales tax' with 0% --
 * US sales tax on digital goods varies by state and is applied at
 * checkout based on the buyer's address, which the current checkout
 * flow does not yet capture. When US sales-tax handling ships, this
 * rate will be updated (or moved to a per-state lookup).
 */
const USA_PRICE_BOOK = {
  countryCode: 'US' as const,
  currency: 'USD' as CurrencyCode,

  creditPurchaseEnabled: true,
  creditPacks: [
    { size: 10, amountMinor: 1300, popular: false },
    { size: 25, amountMinor: 2800, popular: true },
    { size: 50, amountMinor: 5000, popular: false },
  ] satisfies readonly CreditPackSubdoc[],

  subscriptionEnabled: false,
  subscriptions: [] satisfies readonly SubscriptionTierSubdoc[],

  tax: {
    mode: 'exclusive',
    rateBasisPoints: 0,
    label: 'Sales tax',
  } satisfies TaxConfigurationSubdoc,
} as const;

/**
 * The three launch price books, in the order they will be seeded.
 * Adding a fourth country is a `+1` entry here plus a re-run with
 * `--force` on a dev environment (or a manual admin entry on prod).
 */
const PRICE_BOOKS = [UAE_PRICE_BOOK, NEPAL_PRICE_BOOK, USA_PRICE_BOOK] as const;

// ─────────────────────────────────────────────────────────────────
// Seed orchestration
// ─────────────────────────────────────────────────────────────────

interface SeedOutcome {
  readonly countryCode: string;
  readonly status: 'created' | 'overwritten' | 'skipped' | 'no_country';
  readonly detail: string;
}

async function seedOne(
  book: (typeof PRICE_BOOKS)[number],
): Promise<SeedOutcome> {
  // ── Resolve the Country by ISO code ──
  //
  // The `code` field on Country is uppercase + 2-char (see
  // Country.model.ts). The seed books use uppercase codes, so the
  // lookup is direct.
  const country = await Country.findOne({ code: book.countryCode })
    .select('_id code name')
    .lean<{ _id: Types.ObjectId; code: string; name: string }>()
    .exec();

  if (country === null) {
    return {
      countryCode: book.countryCode,
      status: 'no_country',
      detail:
        `No Country document with code '${book.countryCode}'. ` +
        `Run seed-geo.ts first, then re-run this seed.`,
    };
  }

  // ── Existing check (any state, including drafts) ──
  //
  // Direct model query, not a repository method -- see the file
  // header "WHY THE REPOSITORY IS NOT USED FOR THE EXISTENCE CHECK"
  // for the rationale.
  const existing = await PricingCatalog.findOne({
    countryId: country._id,
  })
    .select('_id isActive version')
    .lean<{ _id: Types.ObjectId; isActive: boolean; version: number }>()
    .exec();

  if (existing !== null && !FORCE) {
    return {
      countryCode: book.countryCode,
      status: 'skipped',
      detail:
        `Catalog already exists (isActive: ${existing.isActive}, ` +
        `version: ${existing.version}). Pass --force to overwrite.`,
    };
  }

  // ── Build the upsert input ──
  const now = new Date();
  const input: UpsertPricingCatalogInput = {
    countryId: country._id.toString(),
    currency: book.currency,
    creditPurchaseEnabled: book.creditPurchaseEnabled,
    subscriptionEnabled: book.subscriptionEnabled,
    creditPacks: book.creditPacks,
    subscriptions: book.subscriptions,
    tax: book.tax,
    isActive: true,
    // Seed always writes version 1 for a fresh install. A --force
    // re-run on an existing doc bumps to (existing.version + 1) so
    // historical orders that snapshotted the old version still
    // resolve correctly.
    version:
      existing !== null && FORCE ? existing.version + 1 : 1,
    // Active since the seed writes `isActive: true`. Use "now" for
    // a fresh install; use "now" again on a --force reset (the
    // activation timestamp reflects when the current version went
    // live, not when the row was first created).
    activatedAt: now,
    // Seed writes are attributable to "system", not to a User.
    updatedBy: null,
  };

  await pricingRepo.upsertByCountryId(input);

  return {
    countryCode: book.countryCode,
    status: existing !== null ? 'overwritten' : 'created',
    detail:
      `Currency: ${book.currency}, ` +
      `credits: ${book.creditPacks.length} packs, ` +
      `subs: ${book.subscriptionEnabled ? book.subscriptions.length + ' tiers' : 'disabled'}, ` +
      `version: ${input.version}`,
  };
}

// ─────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const startedAt = Date.now();

  console.log(
    `[seed-pricing] starting (mode: ${FORCE ? 'FORCE (will overwrite)' : 'safe (skip existing)'})`,
  );

  // ── Connect ──
  //
  // Uses the codebase's shared `connectDatabase` helper -- see the
  // file header "CONNECTION VIA `config/database.ts`" for why.
  await connectDatabase();
  console.log('[seed-pricing] connected to MongoDB');

  try {
    const outcomes: SeedOutcome[] = [];
    for (const book of PRICE_BOOKS) {
      // eslint-disable-next-line no-await-in-loop -- sequential by
      // design: each upsert hits the unique index, and running them
      // sequentially makes the console output readable.
      const outcome = await seedOne(book);
      outcomes.push(outcome);
    }

    // ── Summary ──
    console.log('');
    console.log('[seed-pricing] summary:');
    for (const o of outcomes) {
      const marker =
        o.status === 'created'
          ? 'CREATED'
          : o.status === 'overwritten'
            ? 'OVERWROTE'
            : o.status === 'skipped'
              ? 'SKIPPED'
              : 'NO COUNTRY';
      console.log(`  [${marker}] ${o.countryCode} -- ${o.detail}`);
    }
    console.log('');

    // ── Exit code ──
    //
    // Non-zero only when a country was missing -- that indicates the
    // seed-geo script has not run, which is a real setup problem
    // that a CI pipeline should surface. Skips are normal and
    // succeed.
    const missingCountries = outcomes.filter(
      (o) => o.status === 'no_country',
    );
    const elapsedMs = Date.now() - startedAt;
    console.log(`[seed-pricing] done in ${elapsedMs}ms`);

    if (missingCountries.length > 0) {
      console.error(
        `[seed-pricing] FAILED: ${missingCountries.length} launch ` +
          `country/countries missing from the DB.`,
      );
      process.exitCode = 1;
    } else {
      process.exitCode = 0;
    }
  } finally {
    // Always disconnect -- a hung connection prevents the Node
    // process from exiting, which would break CI. Uses the
    // codebase's shared helper for symmetry with `connectDatabase`.
    await disconnectDatabase();
    console.log('[seed-pricing] disconnected');
  }
}

// ─────────────────────────────────────────────────────────────────
// Entry point
//
// Wrapped so an unexpected throw exits non-zero with a clear message
// rather than an unhandled-rejection stack trace. CI pipelines read
// the exit code; a human reads the message.
// ─────────────────────────────────────────────────────────────────

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[seed-pricing] FATAL: ${message}`);
  if (err instanceof Error && err.stack !== undefined) {
    console.error(err.stack);
  }
  process.exitCode = 1;
});