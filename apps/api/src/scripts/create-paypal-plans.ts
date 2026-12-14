/**
 * create-paypal-plans.ts -- one-time setup of PayPal subscription plans.
 *
 * Reads the ACTIVE pricing catalog of one country (default: AE) and
 * creates, in the PayPal account from .env (sandbox or live):
 *   - one PayPal product "BusinessPlus Provider Subscription"
 *   - six plans: Limited + Full x monthly / quarterly / yearly,
 *     priced exactly as the catalog (USD, tax-inclusive)
 * then prints the six PAYPAL_PLAN_ID_* lines to paste into .env.
 *
 * Dry run by default (prints what it would create). PayPal plans can be
 * deactivated but never deleted, so check the prices before --apply.
 *
 * USAGE (from the repo root)
 *   npm run paypal:create-plans --workspace=apps/api
 *   npm run paypal:create-plans --workspace=apps/api -- --apply
 *   npm run paypal:create-plans --workspace=apps/api -- --country=AE --apply
 */

import { connectDatabase, disconnectDatabase } from '../config/database';
import { env } from '../config/env';
import { Country } from '../shared/models/Country.model';
import { PricingCatalog } from '../shared/models/PricingCatalog.model';

import type { Types } from 'mongoose';

type Period = 'monthly' | 'quarterly' | 'yearly';

interface TierRow {
  tier: string;
  monthly: number;
  quarterly: number;
  yearly: number;
}

const PERIODS: readonly { key: Period; unit: 'MONTH' | 'YEAR'; count: number }[] = [
  { key: 'monthly', unit: 'MONTH', count: 1 },
  { key: 'quarterly', unit: 'MONTH', count: 3 },
  { key: 'yearly', unit: 'YEAR', count: 1 },
];

function line(text = ''): void {
  process.stdout.write(`${text}\n`);
}

function baseUrl(): string {
  return env.PAYPAL_MODE === 'live'
    ? 'https://api-m.paypal.com'
    : 'https://api-m.sandbox.paypal.com';
}

async function getToken(): Promise<string> {
  const id = env.PAYPAL_CLIENT_ID;
  const secret = env.PAYPAL_CLIENT_SECRET;
  if (!id || !secret) {
    throw new Error('PAYPAL_CLIENT_ID / PAYPAL_CLIENT_SECRET are not set in .env');
  }
  const res = await fetch(`${baseUrl()}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  const body = (await res.json()) as { access_token?: string };
  if (!res.ok || !body.access_token) {
    throw new Error(`PayPal auth failed (${res.status}): ${JSON.stringify(body)}`);
  }
  return body.access_token;
}

async function paypalPost(token: string, path: string, body: unknown): Promise<{ id: string }> {
  const res = await fetch(`${baseUrl()}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
    body: JSON.stringify(body),
  });
  const json = (await res.json()) as { id?: string };
  if (!res.ok || !json.id) {
    throw new Error(`PayPal ${path} failed (${res.status}): ${JSON.stringify(json)}`);
  }
  return { id: json.id };
}

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const countryArg = process.argv.find((a) => a.startsWith('--country='));
  const countryCode = (countryArg?.split('=')[1] ?? 'AE').toUpperCase();

  await connectDatabase();

  const country = await Country.findOne({ code: countryCode })
    .select('name code')
    .lean<{ _id: Types.ObjectId; name: string; code: string }>()
    .exec();
  if (country === null) throw new Error(`No country with code ${countryCode}`);

  const catalog = await PricingCatalog.findOne({ countryId: country._id, isActive: true })
    .select('currency subscriptions')
    .lean<{ currency: string; subscriptions: TierRow[] }>()
    .exec();
  if (catalog === null) throw new Error(`${country.name} has no ACTIVE pricing catalog`);
  if (catalog.currency !== 'USD') {
    throw new Error(`${country.name} catalog is in ${catalog.currency}; run migrate:pricing-usd first`);
  }
  if (catalog.subscriptions.length === 0) {
    throw new Error(`${country.name} catalog has no subscription tiers`);
  }

  line(`PayPal mode: ${env.PAYPAL_MODE}   Country: ${country.name} (${country.code})`);
  line(apply ? 'CREATING in PayPal:' : 'DRY RUN (add --apply to create):');
  for (const t of catalog.subscriptions) {
    for (const p of PERIODS) {
      line(`  ${t.tier.padEnd(8)} ${p.key.padEnd(10)} USD ${(t[p.key] / 100).toFixed(2)}`);
    }
  }
  if (!apply) {
    line();
    line('Nothing created. Check the prices, then re-run with --apply.');
    return;
  }

  const token = await getToken();
  const product = await paypalPost(token, '/v1/catalogs/products', {
    name: 'BusinessPlus Provider Subscription',
    description: 'Monthly, quarterly or yearly provider plan on BusinessPlus',
    type: 'SERVICE',
    category: 'SOFTWARE',
  });
  line(`Product created: ${product.id}`);

  const envLines: string[] = [];
  for (const t of catalog.subscriptions) {
    for (const p of PERIODS) {
      const value = (t[p.key] / 100).toFixed(2);
      const plan = await paypalPost(token, '/v1/billing/plans', {
        product_id: product.id,
        name: `BusinessPlus ${t.tier} ${p.key} (${country.code})`,
        description: `${t.tier} plan, billed ${p.key}, USD ${value} incl. tax`,
        status: 'ACTIVE',
        billing_cycles: [
          {
            frequency: { interval_unit: p.unit, interval_count: p.count },
            tenure_type: 'REGULAR',
            sequence: 1,
            total_cycles: 0,
            pricing_scheme: { fixed_price: { value, currency_code: 'USD' } },
          },
        ],
        payment_preferences: {
          auto_bill_outstanding: true,
          setup_fee_failure_action: 'CANCEL',
          payment_failure_threshold: 3,
        },
      });
      envLines.push(`PAYPAL_PLAN_ID_${t.tier.toUpperCase()}_${p.key.toUpperCase()}=${plan.id}`);
    }
  }

  line();
  line('Paste these lines into the root .env, then restart the API:');
  for (const l of envLines) line(l);
}

main()
  .catch((err: unknown) => {
    process.stderr.write(`create-paypal-plans failed: ${String(err)}\n`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDatabase().catch(() => undefined);
  });
