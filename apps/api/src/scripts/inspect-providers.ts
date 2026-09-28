/**
 * @businessplus/api -- provider/pricing inspection (READ-ONLY)
 *
 * One-shot diagnostic. Prints every provider profile alongside their
 * resolved User (email, name, role), City, and Country -- plus each
 * country's currency and whether a PricingCatalog exists.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY THIS SCRIPT EXISTS
 * ─────────────────────────────────────────────────────────────────
 *
 *   The multi-country pricing test requires knowing WHICH provider
 *   is registered in WHICH country. Rather than hand-querying the
 *   DB through mongosh (which requires the connection URI and
 *   index knowledge), this script uses the codebase's own models +
 *   connection helper, so the queries match what the API runs in
 *   production.
 *
 * ─────────────────────────────────────────────────────────────────
 * READ-ONLY GUARANTEE
 * ─────────────────────────────────────────────────────────────────
 *
 *   This script performs ONLY `.find()` operations with `.lean()`.
 *   It never calls `.save()`, `.updateOne()`, `.deleteOne()`, or any
 *   write operation. Running it against production is safe -- the
 *   only effect is stdout.
 *
 * ─────────────────────────────────────────────────────────────────
 * OUTPUT SHAPE
 * ─────────────────────────────────────────────────────────────────
 *
 *   Sections, in order:
 *
 *     1. Countries -- code, name, currency, isActive
 *     2. Cities -- slug, name, country code, isActive
 *     3. PricingCatalogs -- country code, currency, enabled features,
 *                            version, isActive
 *     4. Providers -- one line per profile:
 *        user email | user name | city (slug) | country (code) | currency
 *
 *   The Providers section is the one to read for the test. A provider
 *   whose country is NP will see NPR; whose country is AE will see
 *   AED; whose country is US will see USD.
 *
 * ─────────────────────────────────────────────────────────────────
 * RUNNING
 * ─────────────────────────────────────────────────────────────────
 *
 *   From the repo root:
 *
 *     Push-Location apps\api
 *     npx tsx --env-file=../../.env src/scripts/inspect-providers.ts
 *     Pop-Location
 */

import { Types } from 'mongoose';

import { connectDatabase, disconnectDatabase } from '../config/database';
import { City } from '../shared/models/City.model';
import { Country } from '../shared/models/Country.model';
import { PricingCatalog } from '../shared/models/PricingCatalog.model';
import { ProviderProfile } from '../shared/models/ProviderProfile.model';
import { User } from '../shared/models/User.model';

// ─────────────────────────────────────────────────────────────────
// Lean projection types -- matched to the fields this script reads
// ─────────────────────────────────────────────────────────────────

interface CountryRow {
  readonly _id: Types.ObjectId;
  readonly code: string;
  readonly name: string;
  readonly currency: string;
  readonly isActive: boolean;
}

interface CityRow {
  readonly _id: Types.ObjectId;
  readonly name: string;
  readonly slug: string;
  readonly countryId: Types.ObjectId;
  readonly isActive: boolean;
}

interface CatalogRow {
  readonly countryId: Types.ObjectId;
  readonly currency: string;
  readonly creditPurchaseEnabled: boolean;
  readonly subscriptionEnabled: boolean;
  readonly version: number;
  readonly isActive: boolean;
}

interface ProfileRow {
  readonly userId: Types.ObjectId;
  readonly cityId: Types.ObjectId;
  readonly status: string;
  readonly tier: string;
}

interface UserRow {
  readonly _id: Types.ObjectId;
  readonly email: string;
  readonly name: string;
  readonly role: string;
}

// ─────────────────────────────────────────────────────────────────
// Formatting helpers -- keep the console output readable
// ─────────────────────────────────────────────────────────────────

function pad(s: string, n: number): string {
  return s.length >= n ? s : s + ' '.repeat(n - s.length);
}

function header(label: string): void {
  console.log('');
  console.log('='.repeat(72));
  console.log(label);
  console.log('='.repeat(72));
}

// ─────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  await connectDatabase();
  console.log('[inspect-providers] connected to MongoDB');

  try {
    // ── Countries ──
    const countries = await Country.find({})
      .select('code name currency isActive')
      .sort({ code: 1 })
      .lean<CountryRow[]>()
      .exec();

    header('COUNTRIES');
    if (countries.length === 0) {
      console.log('  (none)');
    } else {
      for (const c of countries) {
        console.log(
          `  ${pad(c.code, 4)} ${pad(c.currency, 4)} ${pad(c.isActive ? 'active' : 'inactive', 10)} ${c.name}  (_id: ${c._id.toString()})`,
        );
      }
    }

    // ── Cities ──
    const cities = await City.find({})
      .select('name slug countryId isActive')
      .sort({ slug: 1 })
      .lean<CityRow[]>()
      .exec();

    header('CITIES');
    if (cities.length === 0) {
      console.log('  (none)');
    } else {
      const countryById = new Map<string, CountryRow>();
      for (const c of countries) {
        countryById.set(c._id.toString(), c);
      }

      for (const city of cities) {
        const country = countryById.get(city.countryId.toString());
        const cc = country !== undefined ? country.code : '??';
        console.log(
          `  ${pad(city.slug, 16)} ${pad(cc, 4)} ${pad(city.isActive ? 'active' : 'inactive', 10)} ${city.name}  (_id: ${city._id.toString()})`,
        );
      }
    }

    // ── Pricing Catalogs ──
    const catalogs = await PricingCatalog.find({})
      .select(
        'countryId currency creditPurchaseEnabled subscriptionEnabled version isActive',
      )
      .lean<CatalogRow[]>()
      .exec();

    header('PRICING CATALOGS');
    if (catalogs.length === 0) {
      console.log('  (none -- run seed-pricing.ts)');
    } else {
      const countryById = new Map<string, CountryRow>();
      for (const c of countries) {
        countryById.set(c._id.toString(), c);
      }

      for (const cat of catalogs) {
        const country = countryById.get(cat.countryId.toString());
        const cc = country !== undefined ? country.code : '??';
        const credits = cat.creditPurchaseEnabled ? 'credits:on' : 'credits:off';
        const subs = cat.subscriptionEnabled ? 'subs:on' : 'subs:off';
        const live = cat.isActive ? 'LIVE' : 'draft';
        console.log(
          `  ${pad(cc, 4)} ${pad(cat.currency, 4)} ${pad(credits, 13)} ${pad(subs, 11)} v${cat.version}  ${live}`,
        );
      }
    }

    // ── Providers -- THE SECTION THAT MATTERS FOR THE TEST ──
    const profiles = await ProviderProfile.find({})
      .select('userId cityId status tier')
      .lean<ProfileRow[]>()
      .exec();

    header('PROVIDERS (this is the multi-country test list)');
    if (profiles.length === 0) {
      console.log('  (none)');
    } else {
      // Build lookup maps once, for O(1) joins in the loop.
      const userById = new Map<string, UserRow>();
      const users = await User.find({
        _id: { $in: profiles.map((p) => p.userId) },
      })
        .select('email name role')
        .lean<UserRow[]>()
        .exec();
      for (const u of users) {
        userById.set(u._id.toString(), u);
      }

      const cityById = new Map<string, CityRow>();
      for (const city of cities) {
        cityById.set(city._id.toString(), city);
      }

      const countryById = new Map<string, CountryRow>();
      for (const c of countries) {
        countryById.set(c._id.toString(), c);
      }

      for (const profile of profiles) {
        const user = userById.get(profile.userId.toString());
        const city = cityById.get(profile.cityId.toString());
        const country =
          city !== undefined
            ? countryById.get(city.countryId.toString())
            : undefined;

        const email = user?.email ?? '(user missing)';
        const name = user?.name ?? '(no name)';
        const citySlug = city?.slug ?? '(city missing)';
        const countryCode = country?.code ?? '??';
        const currency = country?.currency ?? '??';

        console.log(
          `  ${pad(email, 32)} ${pad(name, 20)} city=${pad(citySlug, 12)} country=${pad(countryCode, 4)} currency=${currency}`,
        );
      }
    }

    console.log('');
  } finally {
    await disconnectDatabase();
    console.log('[inspect-providers] disconnected');
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[inspect-providers] FATAL: ${message}`);
  if (err instanceof Error && err.stack !== undefined) {
    console.error(err.stack);
  }
  process.exitCode = 1;
});