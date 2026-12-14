/**
 * migrate-pricing-to-usd.ts -- one-time switch of pricing catalogs to USD.
 *
 * Business rule (2026-12): every market bills in USD, with the admin
 * setting each country's prices separately (see
 * modules/payment/billing-currency.ts). Catalogs created before that
 * rule are still in their local currency (e.g. AED).
 *
 * Amounts are NOT converted: a country's USD price is a business
 * decision, not an exchange-rate calculation. So for every non-USD
 * catalog this script:
 *   1. sets `currency` to USD,
 *   2. sets `isActive` to false (draft), so nothing can be bought at
 *      the old numbers read as dollars.
 * The admin then edits the prices in Admin -> Pricing and activates.
 *
 * USAGE (from the repo root)
 *   npm run migrate:pricing-usd --workspace=apps/api            dry run
 *   npm run migrate:pricing-usd --workspace=apps/api -- --apply write
 */

import { connectDatabase, disconnectDatabase } from '../config/database';
import { Country } from '../shared/models/Country.model';
import { PricingCatalog } from '../shared/models/PricingCatalog.model';
import { BILLING_CURRENCY } from '../modules/payment/billing-currency';

import type { Types } from 'mongoose';

interface Row {
  _id: Types.ObjectId;
  countryId: Types.ObjectId;
  currency: string;
  isActive: boolean;
  creditPacks: { size: number; amountMinor: number }[];
  subscriptions: { tier: string; monthly: number; quarterly: number; yearly: number }[];
}

function line(text = ''): void {
  process.stdout.write(`${text}\n`);
}

const major = (minor: number): string => (minor / 100).toFixed(2);

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  await connectDatabase();

  const rows = await PricingCatalog.find({ currency: { $ne: BILLING_CURRENCY } })
    .select('countryId currency isActive creditPacks subscriptions')
    .lean<Row[]>()
    .exec();

  if (rows.length === 0) {
    line(`All pricing catalogs are already in ${BILLING_CURRENCY}. Nothing to do.`);
    return;
  }

  line(apply ? 'APPLYING changes:' : 'DRY RUN (add --apply to write):');
  for (const row of rows) {
    const country = await Country.findById(row.countryId)
      .select('name code')
      .lean<{ name: string; code: string }>()
      .exec();
    line();
    line(`${country?.name ?? 'Unknown'} (${country?.code ?? '?'})  ${row.currency} -> ${BILLING_CURRENCY}` +
      `  ${row.isActive ? '[was ACTIVE -> will be DRAFT]' : '[draft]'}`);
    for (const p of row.creditPacks) {
      line(`  pack ${p.size} credits: ${row.currency} ${major(p.amountMinor)}  -> set a new USD price`);
    }
    for (const t of row.subscriptions) {
      line(`  ${t.tier}: ${row.currency} ${major(t.monthly)}/${major(t.quarterly)}/${major(t.yearly)} (m/q/y) -> set new USD prices`);
    }
    if (apply) {
      await PricingCatalog.updateOne(
        { _id: row._id },
        { $set: { currency: BILLING_CURRENCY, isActive: false } },
      ).exec();
    }
  }
  line();
  line(apply
    ? 'Done. Now set USD prices in Admin -> Pricing and activate each country.'
    : 'Nothing written. Re-run with --apply to make these changes.');
}

main()
  .catch((err: unknown) => {
    process.stderr.write(`migrate-pricing-to-usd failed: ${String(err)}\n`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDatabase().catch(() => undefined);
  });
