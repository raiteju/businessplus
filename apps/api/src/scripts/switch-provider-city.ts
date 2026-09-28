/**
 * @businessplus/api -- switch a provider's home city (TEST UTILITY)
 *
 * Reassigns a provider's `ProviderProfile.cityId` to a different city.
 * Used ONLY for verifying the multi-country pricing behavior -- the
 * provider's resolved country drives their billing currency, so
 * switching the city flips the currency on /provider/credits and
 * /provider/subscriptions on the next page refresh.
 *
 * ─────────────────────────────────────────────────────────────────
 * USAGE
 * ─────────────────────────────────────────────────────────────────
 *
 *   npx tsx --env-file=../../.env src/scripts/switch-provider-city.ts <email> <city-slug>
 *
 *   Example -- relocate Aisha to Kathmandu (to verify NPR):
 *     npx tsx --env-file=../../.env src/scripts/switch-provider-city.ts provider1@test.local kathmandu
 *
 *   Example -- restore Aisha to Dubai:
 *     npx tsx --env-file=../../.env src/scripts/switch-provider-city.ts provider1@test.local dubai
 *
 * ─────────────────────────────────────────────────────────────────
 * WHAT IT TOUCHES
 * ─────────────────────────────────────────────────────────────────
 *
 *   ONE field on ONE document: `ProviderProfile.cityId`.
 *
 *   It does NOT touch:
 *     - User (email, password, name, role unchanged)
 *     - Any other provider's profile
 *     - Any PricingCatalog / Country / City document
 *     - Any Order, Transaction, or Notification
 *     - Any other field on the target profile
 *
 *   The script is safe to run repeatedly. Running it with the same
 *   target city twice is a no-op (the second run reports "no change
 *   needed").
 *
 * ─────────────────────────────────────────────────────────────────
 * SAFETY CHECKS
 * ─────────────────────────────────────────────────────────────────
 *
 *   1. The email must resolve to an existing User with role='provider'.
 *      A customer email or a missing email aborts with a clear error.
 *
 *   2. The User must have a ProviderProfile. A user with role='provider'
 *      but no profile is a data-integrity issue -- the script reports
 *      it rather than silently doing nothing.
 *
 *   3. The target city slug must resolve to an existing, active City.
 *      A typo aborts with the list of valid slugs.
 *
 *   Every check fails LOUDLY before any write. The script never
 *   leaves the DB in a half-modified state.
 */

import { Types } from 'mongoose';

import { connectDatabase, disconnectDatabase } from '../config/database';
import { City } from '../shared/models/City.model';
import { ProviderProfile } from '../shared/models/ProviderProfile.model';
import { User } from '../shared/models/User.model';

// ─────────────────────────────────────────────────────────────────
// Arg parsing
// ─────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);

if (args.length !== 2) {
  console.error(
    'Usage: npx tsx --env-file=../../.env src/scripts/switch-provider-city.ts <email> <city-slug>',
  );
  console.error(
    'Example: npx tsx --env-file=../../.env src/scripts/switch-provider-city.ts provider1@test.local kathmandu',
  );
  process.exit(1);
}

const email = args[0]!.trim().toLowerCase();
const citySlug = args[1]!.trim().toLowerCase();

// ─────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────

interface LeanUser {
  readonly _id: Types.ObjectId;
  readonly email: string;
  readonly name: string;
  readonly role: string;
}

interface LeanCity {
  readonly _id: Types.ObjectId;
  readonly slug: string;
  readonly name: string;
  readonly isActive: boolean;
}

interface LeanProfile {
  readonly _id: Types.ObjectId;
  readonly userId: Types.ObjectId;
  readonly cityId: Types.ObjectId;
}

async function main(): Promise<void> {
  await connectDatabase();
  console.log('[switch-provider-city] connected to MongoDB');

  try {
    // ── Resolve the User ──
    const user = await User.findOne({ email })
      .select('email name role')
      .lean<LeanUser>()
      .exec();

    if (user === null) {
      console.error(`[switch-provider-city] no User with email '${email}'`);
      process.exitCode = 1;
      return;
    }

    if (user.role !== 'provider') {
      console.error(
        `[switch-provider-city] '${email}' has role '${user.role}'. ` +
          `Only providers have a ProviderProfile with a cityId.`,
      );
      process.exitCode = 1;
      return;
    }

    console.log(
      `[switch-provider-city] user: ${user.name} <${user.email}> (role: ${user.role})`,
    );

    // ── Resolve the target City ──
    const targetCity = await City.findOne({ slug: citySlug, isActive: true })
      .select('slug name isActive')
      .lean<LeanCity>()
      .exec();

    if (targetCity === null) {
      console.error(
        `[switch-provider-city] no ACTIVE city with slug '${citySlug}'.`,
      );
      // Print the valid options so a typo self-corrects on the next try.
      const validCities = await City.find({ isActive: true })
        .select('slug name isActive')
        .sort({ slug: 1 })
        .lean<LeanCity[]>()
        .exec();
      console.error('  Available city slugs:');
      for (const c of validCities) {
        console.error(`    ${c.slug}  (${c.name})`);
      }
      process.exitCode = 1;
      return;
    }

    // ── Resolve the ProviderProfile ──
    const profile = await ProviderProfile.findOne({ userId: user._id })
      .select('userId cityId')
      .lean<LeanProfile>()
      .exec();

    if (profile === null) {
      console.error(
        `[switch-provider-city] user '${email}' has role 'provider' ` +
          `but no ProviderProfile document. Data integrity issue -- aborting.`,
      );
      process.exitCode = 1;
      return;
    }

    // ── Resolve the CURRENT city (for the before-state print) ──
    const currentCity = await City.findById(profile.cityId)
      .select('slug name isActive')
      .lean<LeanCity>()
      .exec();

    const currentSlug = currentCity?.slug ?? '(missing)';
    console.log(
      `[switch-provider-city] BEFORE: cityId=${profile.cityId.toString()} (${currentSlug})`,
    );

    // ── No-op check ──
    if (currentCity !== null && currentCity.slug === targetCity.slug) {
      console.log(
        `[switch-provider-city] already in '${targetCity.slug}' -- no change needed.`,
      );
      return;
    }

    // ── The single write ──
    const updateResult = await ProviderProfile.updateOne(
      { _id: profile._id },
      { $set: { cityId: targetCity._id } },
    ).exec();

    if (updateResult.modifiedCount !== 1) {
      console.error(
        `[switch-provider-city] update reported modifiedCount=${updateResult.modifiedCount} ` +
          `(expected 1). The write did NOT land cleanly. Inspect manually.`,
      );
      process.exitCode = 1;
      return;
    }

    console.log(
      `[switch-provider-city] AFTER:  cityId=${targetCity._id.toString()} (${targetCity.slug} -- ${targetCity.name})`,
    );
    console.log('');
    console.log('[switch-provider-city] done. Refresh /provider/credits in the browser.');
    console.log(
      `[switch-provider-city] to revert: npx tsx --env-file=../../.env src/scripts/switch-provider-city.ts ${email} ${currentSlug}`,
    );
  } finally {
    await disconnectDatabase();
    console.log('[switch-provider-city] disconnected');
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[switch-provider-city] FATAL: ${message}`);
  if (err instanceof Error && err.stack !== undefined) {
    console.error(err.stack);
  }
  process.exitCode = 1;
});