/**
 * @businessplus/api -- swap a country's pricing catalog to a different
 * currency (DEV TEST UTILITY)
 *
 * Rewrites `PricingCatalog.currency` and translates all pack / tier
 * amounts to a known-good price book. Used to run a sandbox payment
 * flow against a currency PayPal's sandbox actually accepts.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS
 * ─────────────────────────────────────────────────────────────────
 *
 *   PayPal's SANDBOX rejects `AED` with `CURRENCY_NOT_SUPPORTED`,
 *   even for accounts created with `Country: AE`. This is a sandbox
 *   tenant limitation, not a real-world one -- PayPal UAE production
 *   accounts process AED normally.
 *
 *   To exercise the outbound checkout path (create Order, call
 *   PayPal, receive approval URL, redirect back) we need the UAE
 *   provider to be billed in a currency the sandbox accepts. This
 *   script swaps the UAE catalog to USD for that test, and swaps it
 *   back after.
 *
 *   This is a DATA-ONLY change. No code path is aware of the swap --
 *   the catalog is the single source of truth for pricing, exactly
 *   as the pricing architecture was designed to be. Reverting is
 *   running the same script with `AE AED` (or re-running the seed
 *   with `--force`, which resets to the original values).
 *
 * ─────────────────────────────────────────────────────────────────
 * SWAP PROFILES -- EXPLICIT VALUES, NOT FX MATH
 * ─────────────────────────────────────────────────────────────────
 *
 *   The profiles below are NOT computed from exchange rates. They
 *   are hand-picked round numbers that mirror the launch price book
 *   for the target currency (see `seed-pricing.ts` for the USD /
 *   NPR launch prices).
 *
 *   Rationale: FX-converted prices produce ugly values (AED 50 ×
 *   0.272 = $13.60) that make the sandbox approval screen harder to
 *   read and the test harder to reason about. Round numbers are
 *   correct for a test.
 *
 *   Adding a new profile = one entry in `SWAP_PROFILES`. No other
 *   change.
 *
 * ─────────────────────────────────────────────────────────────────
 * PRODUCTION GUARD
 * ─────────────────────────────────────────────────────────────────
 *
 *   Refuses to run when `NODE_ENV === 'production'` unless
 *   `--force-prod` is passed. Same guard as
 *   `switch-provider-city.ts` -- see that file's header for the full
 *   rationale. This script mutates the pricing catalog, which
 *   affects every provider in the target country. That is a real
 *   production change and must be a deliberate act.
 *
 * ─────────────────────────────────────────────────────────────────
 * VERSION BUMP
 * ─────────────────────────────────────────────────────────────────
 *
 *   Every run increments `PricingCatalog.version` by 1 and resets
 *   `activatedAt` to now. This mirrors what an admin activating a
 *   new price book would do, and it is what makes Orders placed
 *   during the test traceable to "the USD-swapped version" rather
 *   than "the original AED version".
 *
 *   After the revert, version increments again. The full sequence is
 *   auditable in the DB.
 *
 * ─────────────────────────────────────────────────────────────────
 * USAGE
 * ─────────────────────────────────────────────────────────────────
 *
 *   Swap AE → USD (before a sandbox test):
 *     npx tsx --env-file=../../.env src/scripts/switch-catalog-currency.ts AE USD
 *
 *   Swap AE back to AED (revert):
 *     npx tsx --env-file=../../.env src/scripts/switch-catalog-currency.ts AE AED
 *
 *   Force against a production database (DANGEROUS):
 *     npx tsx --env-file=../../.env src/scripts/switch-catalog-currency.ts AE USD --force-prod
 *
 * ─────────────────────────────────────────────────────────────────
 * SAFETY CHECKS (in order, all before any write)
 * ─────────────────────────────────────────────────────────────────
 *
 *   0. NODE_ENV is not 'production' (or --force-prod was passed)
 *   1. Two positional args supplied (countryCode, targetCurrency)
 *   2. A SWAP_PROFILE exists for the (countryCode, targetCurrency)
 *      pair -- otherwise the script cannot know what values to write
 *   3. The Country row exists in the DB
 *   4. An active PricingCatalog exists for that Country
 *   5. The catalog is not already in the target currency (no-op guard)
 *
 *   Every check fails LOUDLY before any write.
 */

import { Types } from 'mongoose';

import { connectDatabase, disconnectDatabase } from '../config/database';
import { Country } from '../shared/models/Country.model';
import { PricingCatalog } from '../shared/models/PricingCatalog.model';

import type {
  CreditPackSubdoc,
  SubscriptionTierSubdoc,
} from '../shared/models/PricingCatalog.model';
import type { CurrencyCode } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────
// Arg parsing
// ─────────────────────────────────────────────────────────────────

const rawArgs = process.argv.slice(2);
const forceProd = rawArgs.includes('--force-prod');
const args = rawArgs.filter((a) => a !== '--force-prod');

if (args.length !== 2) {
  console.error(
    'Usage: npx tsx --env-file=../../.env src/scripts/switch-catalog-currency.ts <countryCode> <targetCurrency> [--force-prod]',
  );
  console.error(
    'Example: npx tsx --env-file=../../.env src/scripts/switch-catalog-currency.ts AE USD',
  );
  process.exit(1);
}

const countryCode = args[0]!.trim().toUpperCase();
const targetCurrency = args[1]!.trim().toUpperCase() as CurrencyCode;

// ─────────────────────────────────────────────────────────────────
// Swap profiles
//
// Explicit values per (countryCode, targetCurrency). Round numbers,
// not FX math. See "SWAP PROFILES" in the file header.
// ─────────────────────────────────────────────────────────────────

interface SwapProfile {
  readonly creditPacks: readonly CreditPackSubdoc[];
  readonly subscriptions: readonly SubscriptionTierSubdoc[];
}

const SWAP_PROFILES: Readonly<Record<string, SwapProfile>> = {
  // ── UAE -- original AED (the state a revert restores) ──
  'AE:AED': {
    creditPacks: [
      { size: 10, amountMinor: 5000, popular: false },
      { size: 25, amountMinor: 11000, popular: true },
      { size: 50, amountMinor: 20000, popular: false },
    ],
    subscriptions: [
      { tier: 'limited', monthly: 2900, quarterly: 7900, yearly: 29000 },
      { tier: 'full', monthly: 9900, quarterly: 26900, yearly: 99000 },
    ],
  },

  // ── UAE -- temporarily priced in USD for the sandbox test ──
  // Values match the USA launch price book (see `seed-pricing.ts`)
  // so a USD-denominated UAE provider sees the same numbers a real
  // US provider would see. That is the honest sandbox approximation.
  'AE:USD': {
    creditPacks: [
      { size: 10, amountMinor: 1300, popular: false },
      { size: 25, amountMinor: 2800, popular: true },
      { size: 50, amountMinor: 5000, popular: false },
    ],
    subscriptions: [
      { tier: 'limited', monthly: 800, quarterly: 2200, yearly: 7900 },
      { tier: 'full', monthly: 2700, quarterly: 7300, yearly: 26900 },
    ],
  },

  // ── Nepal -- original NPR (revert target; no USD swap defined) ──
  'NP:NPR': {
    creditPacks: [
      { size: 10, amountMinor: 60000, popular: false },
      { size: 25, amountMinor: 140000, popular: true },
      { size: 50, amountMinor: 260000, popular: false },
    ],
    subscriptions: [],
  },

  // ── USA -- original USD ──
  'US:USD': {
    creditPacks: [
      { size: 10, amountMinor: 1300, popular: false },
      { size: 25, amountMinor: 2800, popular: true },
      { size: 50, amountMinor: 5000, popular: false },
    ],
    subscriptions: [],
  },
};

// ─────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────

interface LeanCountry {
  readonly _id: Types.ObjectId;
  readonly code: string;
  readonly name: string;
}

interface LeanCatalog {
  readonly _id: Types.ObjectId;
  readonly currency: string;
  readonly creditPurchaseEnabled: boolean;
  readonly subscriptionEnabled: boolean;
  readonly version: number;
  readonly creditPacks: readonly CreditPackSubdoc[];
  readonly subscriptions: readonly SubscriptionTierSubdoc[];
}

async function main(): Promise<void> {
  // ── Production guard ──
  const nodeEnv = process.env.NODE_ENV ?? '(unset)';
  const isProduction = process.env.NODE_ENV === 'production';

  console.log(
    `[switch-catalog-currency] NODE_ENV: ${nodeEnv}${forceProd ? ' (--force-prod)' : ''}`,
  );

  if (isProduction && !forceProd) {
    console.error('');
    console.error('════════════════════════════════════════════════════════════════');
    console.error('  REFUSING TO RUN: NODE_ENV is "production".');
    console.error('════════════════════════════════════════════════════════════════');
    console.error('');
    console.error('  This script rewrites a country\'s pricing catalog, which');
    console.error('  affects every provider in that country.');
    console.error('');
    console.error('  If this is intentional, re-run with --force-prod:');
    console.error('');
    console.error(
      `    npx tsx --env-file=../../.env src/scripts/switch-catalog-currency.ts ${countryCode} ${targetCurrency} --force-prod`,
    );
    console.error('');
    process.exitCode = 1;
    return;
  }

  // ── Resolve the swap profile BEFORE connecting to the DB ──
  // If the caller misspelled a code, fail immediately without a
  // round trip. Cheaper and clearer.
  const profileKey = `${countryCode}:${targetCurrency}`;
  const profile = SWAP_PROFILES[profileKey];

  if (profile === undefined) {
    console.error(
      `[switch-catalog-currency] no swap profile for '${profileKey}'.`,
    );
    console.error('  Available profiles:');
    for (const key of Object.keys(SWAP_PROFILES)) {
      console.error(`    ${key}`);
    }
    process.exitCode = 1;
    return;
  }

  await connectDatabase();
  console.log('[switch-catalog-currency] connected to MongoDB');

  try {
    // ── Resolve the Country ──
    const country = await Country.findOne({ code: countryCode })
      .select('_id code name')
      .lean<LeanCountry>()
      .exec();

    if (country === null) {
      console.error(
        `[switch-catalog-currency] no Country with code '${countryCode}'.`,
      );
      process.exitCode = 1;
      return;
    }

    console.log(
      `[switch-catalog-currency] country: ${country.code} -- ${country.name}`,
    );

    // ── Resolve the PricingCatalog (ANY state, not just active) ──
    const catalog = await PricingCatalog.findOne({ countryId: country._id })
      .select(
        'currency creditPurchaseEnabled subscriptionEnabled version creditPacks subscriptions',
      )
      .lean<LeanCatalog>()
      .exec();

    if (catalog === null) {
      console.error(
        `[switch-catalog-currency] no PricingCatalog for '${countryCode}'. ` +
          `Run seed-pricing.ts first.`,
      );
      process.exitCode = 1;
      return;
    }

    // ── Print BEFORE state ──
    console.log('');
    console.log('BEFORE:');
    console.log(`  currency:          ${catalog.currency}`);
    console.log(`  version:           ${catalog.version}`);
    console.log(
      `  creditPurchase:    ${catalog.creditPurchaseEnabled ? 'ON' : 'OFF'}`,
    );
    console.log(
      `  subscription:      ${catalog.subscriptionEnabled ? 'ON' : 'OFF'}`,
    );
    console.log(`  credit packs (${catalog.creditPacks.length}):`);
    for (const p of catalog.creditPacks) {
      console.log(
        `    size=${p.size}  amountMinor=${p.amountMinor}  popular=${p.popular}`,
      );
    }
    console.log(`  subscriptions (${catalog.subscriptions.length}):`);
    for (const s of catalog.subscriptions) {
      console.log(
        `    tier=${s.tier}  monthly=${s.monthly}  quarterly=${s.quarterly}  yearly=${s.yearly}`,
      );
    }

    // ── No-op check ──
    if (catalog.currency === targetCurrency) {
      console.log('');
      console.log(
        `[switch-catalog-currency] already in ${targetCurrency} -- no change needed.`,
      );
      return;
    }

    // ── Apply the swap ──
    const nextVersion = catalog.version + 1;
    const now = new Date();

    const result = await PricingCatalog.updateOne(
      { _id: catalog._id },
      {
        $set: {
          currency: targetCurrency,
          creditPacks: profile.creditPacks,
          subscriptions: profile.subscriptions,
          version: nextVersion,
          activatedAt: now,
        },
      },
    ).exec();

    if (result.modifiedCount !== 1) {
      console.error(
        `[switch-catalog-currency] update reported modifiedCount=${result.modifiedCount} ` +
          `(expected 1). The write did NOT land cleanly. Inspect manually.`,
      );
      process.exitCode = 1;
      return;
    }

    // ── Print AFTER state ──
    console.log('');
    console.log('AFTER:');
    console.log(`  currency:          ${targetCurrency}`);
    console.log(`  version:           ${nextVersion}`);
    console.log(`  activatedAt:       ${now.toISOString()}`);
    console.log(`  credit packs (${profile.creditPacks.length}):`);
    for (const p of profile.creditPacks) {
      console.log(
        `    size=${p.size}  amountMinor=${p.amountMinor}  popular=${p.popular}`,
      );
    }
    console.log(`  subscriptions (${profile.subscriptions.length}):`);
    for (const s of profile.subscriptions) {
      console.log(
        `    tier=${s.tier}  monthly=${s.monthly}  quarterly=${s.quarterly}  yearly=${s.yearly}`,
      );
    }

    console.log('');
    console.log(
      '[switch-catalog-currency] done. Refresh /provider/credits in the browser.',
    );

    // ── Revert hint ──
    // The original currency is recoverable from the swap profile
    // registry IF a reverse profile exists for this country. For AE
    // it does ('AE:AED'). For any country without a reverse profile,
    // tell the operator to re-run the seed.
    const revertCurrency = countryCode === 'AE' ? 'AED' : '(see seed)';
    if (revertCurrency !== '(see seed)') {
      console.log(
        `[switch-catalog-currency] to revert: npx tsx --env-file=../../.env src/scripts/switch-catalog-currency.ts ${countryCode} ${revertCurrency}`,
      );
    } else {
      console.log(
        `[switch-catalog-currency] to revert: npx tsx --env-file=../../.env src/scripts/seed-pricing.ts --force`,
      );
    }
  } finally {
    await disconnectDatabase();
    console.log('[switch-catalog-currency] disconnected');
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[switch-catalog-currency] FATAL: ${message}`);
  if (err instanceof Error && err.stack !== undefined) {
    console.error(err.stack);
  }
  process.exitCode = 1;
});