/**
 * @businessplus/api — provider seed (test providers for matching)
 *
 * Creates a small fleet of realistic provider accounts + their
 * `ProviderProfile` documents, targeted at the Dubai market. The
 * purpose is to unblock end-to-end matching verification:
 * `matching.distribute_lead` needs candidates to select from, and
 * until now the `provider_profiles` collection was empty.
 *
 * WHY THIS SEED EXISTS
 *
 *   Every previous phase could be smoke-tested with a single customer
 *   account. Phase 7's matching engine is different — it produces
 *   output ONLY when it has candidates. Without seeded providers,
 *   the worker's `findCandidates` returns `[]`, `insertAssignments`
 *   inserts zero rows, and the shortfall path logs a warning. That is
 *   correct behavior on an empty supply, but it proves nothing about
 *   the scoring function.
 *
 *   The six providers below are chosen to make the scoring output
 *   VISIBLE:
 *
 *     - Two strong candidates (high rating, high job count) that
 *       should rank 1-2 on proximity tie-break.
 *     - One unrated candidate (ratingCount = 0) — trusted at 0.5
 *       rating score, should land in the top-3 on proximity.
 *     - One below the minimum acceptable rating — should be EXCLUDED
 *       by the `isEligible` filter in matching.service.ts.
 *     - One `paused` and one `suspended` — should be EXCLUDED by
 *       the `findCandidates` `status: 'active'` filter.
 *
 *   Net result: THREE eligible candidates for a Dubai deep-cleaning
 *   request, exactly matching `MATCH_TARGET_SIZE = 3`. No shortfall.
 *   Rerun with the whole fleet to see the top-3 selection work.
 *
 * UPSERT SEMANTICS — DIFFERENT FOR USER vs PROFILE
 *
 *   User:    CREATE-ONLY (never overwrite). Mirrors `seed-admin.ts`.
 *            If a user with the seed email already exists, we skip
 *            creation and reuse the existing `_id`. This is critical —
 *            a seed script must never be a credential-reset vector.
 *
 *   Profile: UPSERT WITH $set. Mirrors `seed-catalog.ts`. If the
 *            profile exists, update it with the current seed values.
 *            Rationale: profiles carry no credentials and no
 *            user-generated state; they exist purely to make matching
 *            work. If the seed file changes (say, a rating tweak),
 *            re-running should take effect immediately.
 *
 * DEPENDENCIES — RUN seed-geo AND seed-catalog FIRST
 *
 *   This script looks up:
 *     - City `dubai` (by slug) — from seed-geo
 *     - Service `deep-cleaning`, `regular-home-cleaning`, etc.
 *       (by slug) — from seed-catalog
 *
 *   If either lookup fails, the script exits with an actionable
 *   message telling you which prerequisite seed to run.
 *   Recommended order: seed:admin → seed:geo → seed:catalog →
 *   seed:providers.
 *
 * DATABASE RESET
 *
 *   To fully reset the provider fleet, drop the `provider_profiles`
 *   collection AND the six `provider{1..6}@test.local` User documents
 *   manually. This script never deletes — the same discipline as
 *   `seed-catalog.ts` (pruning is a footgun that silently destroys
 *   admin-curated state).
 *
 * Usage (from the repo root):
 *
 *   npm run seed:providers --workspace=@businessplus/api
 *
 * Environment variables required:
 *   MONGODB_URI, MONGODB_DB_NAME — same as the API.
 *
 * Exit codes:
 *   0 — success
 *   1 — fatal error (DB failure, missing prerequisite data, integrity check)
 */

import { Types } from 'mongoose';

import { connectDatabase, disconnectDatabase } from '../config/database';
import { env } from '../config/env';
import { hashPassword } from '../modules/auth/utils/password.util';
import { City } from '../shared/models/City.model';
import { ProviderProfile } from '../shared/models/ProviderProfile.model';
import { Service } from '../shared/models/Service.model';
import { User } from '../shared/models/User.model';
import { baseLogger } from '../shared/middleware/requestContext';

import type { SubscriptionTier } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Seed data
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Shared password for every seed provider. `password123` matches the
 * customer test account from handoff §9. Every provider can log in
 * with their email + this password.
 */
const SEED_PROVIDER_PASSWORD = 'password123';

/**
 * The city every seed provider is registered in. Must exist as an
 * active `City` document with slug `dubai` (from seed-geo).
 */
const SEED_PROVIDER_CITY_SLUG = 'dubai';

/**
 * A seed provider record. Combines the User fields (email, name)
 * with the profile fields (services, location, stats).
 *
 * Services are declared by SLUG, not ObjectId — the real IDs are
 * looked up at runtime from the `services` collection. This keeps
 * the seed file readable and immune to ObjectId drift between runs.
 */
interface ProviderSeed {
  // ── User fields ──
  readonly email: string;
  readonly name: string;

  // ── Profile fields ──
  readonly serviceSlugs: readonly string[];
  readonly location: {
    readonly type: 'Point';
    readonly coordinates: readonly [number, number];
  };
  readonly serviceRadiusKm: number | null;
  readonly rating: number;
  readonly ratingCount: number;
  readonly completedJobs: number;
  readonly tier: SubscriptionTier;
  readonly status: 'active' | 'paused' | 'suspended';

  /**
   * When this provider last received a lead. `null` means "never".
   * Drives the freshness score component; the seed varies this so
   * the scoring function's freshness term is observable.
   */
  readonly lastLeadAt: Date | null;
}

/**
 * Helper to make the data table below scannable — "N days ago from
 * now" as a Date. Not exported; used only at seed-data definition
 * time. The `Date` is captured when the module is imported, so
 * re-running the seed within the same process would produce slightly
 * different values; that is acceptable for a test seed.
 */
function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

/**
 * The six seed providers.
 *
 * Location choices are relative to Dubai's center at
 * `[55.2708, 25.2048]` (lon, lat). The city's `serviceRadiusKm` is
 * 60, so all six locations are within the matchable radius — the
 * far one (~30km) is included so that proximity scoring has
 * meaningful variation to work with.
 *
 * STATS / STATUS VARIATION — see file header for the target
 * distribution (3 eligible, 1 rating-excluded, 1 paused, 1 suspended).
 */
const PROVIDERS: readonly ProviderSeed[] = [
  {
    // ── provider1 — CLOSE + STRONG (should rank #1) ──
    email: 'provider1@test.local',
    name: 'Aisha Al Mansoori',
    serviceSlugs: [
      'deep-cleaning',
      'regular-home-cleaning',
      'ac-repair-and-service',
    ],
    location: { type: 'Point', coordinates: [55.2750, 25.2100] }, // ~1km NE
    serviceRadiusKm: null, // use city default (60km)
    rating: 4.8,
    ratingCount: 120,
    completedJobs: 145,
    tier: 'full',
    status: 'active',
    lastLeadAt: daysAgo(2),
  },
  {
    // ── provider2 — MID + STRONG (should rank #2) ──
    email: 'provider2@test.local',
    name: 'Rajesh Kumar',
    serviceSlugs: [
      'deep-cleaning',
      'regular-home-cleaning',
      'plumbing-repair',
    ],
    location: { type: 'Point', coordinates: [55.3000, 25.2400] }, // ~5km NE
    serviceRadiusKm: null,
    rating: 4.9,
    ratingCount: 400,
    completedJobs: 450,
    tier: 'full',
    status: 'active',
    lastLeadAt: daysAgo(5),
  },
  {
    // ── provider3 — MID-FAR + UNRATED (should rank #3 on proximity) ──
    //
    // ratingCount = 0 → `isEligible` passes (unrated treated as trusted)
    // → rating score = 0.5 per `computeRatingScore`.
    email: 'provider3@test.local',
    name: 'Priya Sharma',
    serviceSlugs: ['deep-cleaning', 'regular-home-cleaning'],
    location: { type: 'Point', coordinates: [55.3500, 25.2800] }, // ~12km NE
    serviceRadiusKm: 20, // narrower radius than city default
    rating: 0,
    ratingCount: 0,
    completedJobs: 0,
    tier: 'full',
    status: 'active',
    lastLeadAt: null, // never received a lead — freshness score = 0
  },
  {
    // ── provider4 — FAR + BELOW RATING FLOOR ──
    //
    // rating 2.1 < MINIMUM_ACCEPTABLE_RATING (3.0) AND ratingCount > 0
    // → `isEligible` returns false → EXCLUDED from top-N selection.
    email: 'provider4@test.local',
    name: 'Hassan Ibrahim',
    serviceSlugs: ['deep-cleaning'],
    location: { type: 'Point', coordinates: [55.4500, 25.3500] }, // ~30km NE
    serviceRadiusKm: null,
    rating: 2.1,
    ratingCount: 40,
    completedJobs: 42,
    tier: 'full',
    status: 'active',
    lastLeadAt: daysAgo(20),
  },
  {
    // ── provider5 — CLOSE + PAUSED ──
    //
    // status 'paused' → `findCandidates` filter `status: 'active'`
    // EXCLUDES this provider entirely. Would otherwise rank highly
    // (close + mid rating), which makes the exclusion visible.
    email: 'provider5@test.local',
    name: 'Fatima Al Zaabi',
    serviceSlugs: ['deep-cleaning', 'ac-repair-and-service'],
    location: { type: 'Point', coordinates: [55.2650, 25.2000] }, // ~1km SW
    serviceRadiusKm: null,
    rating: 3.8,
    ratingCount: 20,
    completedJobs: 22,
    tier: 'limited',
    status: 'paused',
    lastLeadAt: daysAgo(45), // beyond FRESHNESS_WINDOW_DAYS → freshness = 0
  },
  {
    // ── provider6 — MID + SUSPENDED ──
    //
    // status 'suspended' → `findCandidates` EXCLUDES this provider
    // entirely, same mechanism as provider5.
    email: 'provider6@test.local',
    name: 'Omar Haddad',
    serviceSlugs: ['deep-cleaning', 'water-heater-installation'],
    location: { type: 'Point', coordinates: [55.3200, 25.2600] }, // ~9km NE
    serviceRadiusKm: null,
    rating: 4.5,
    ratingCount: 80,
    completedJobs: 95,
    tier: 'inactive',
    status: 'suspended',
    lastLeadAt: daysAgo(10),
  },
];

// ─────────────────────────────────────────────────────────────────────────────
// Helpers (mirror seed-catalog.ts / seed-admin.ts)
// ─────────────────────────────────────────────────────────────────────────────

function log(message: string, data?: Record<string, unknown>): void {
  baseLogger.info(data ?? {}, message);
}

function fail(message: string, err?: unknown): never {
  if (err) {
    baseLogger.error({ err }, message);
  } else {
    baseLogger.error(message);
  }
  process.exit(1);
}

// ─────────────────────────────────────────────────────────────────────────────
// Prerequisite lookups
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Resolve the Dubai city ID. Fails with an actionable message if the
 * city is missing — that means `seed:geo` hasn't been run (or was run
 * against a different DB).
 */
async function resolveDubaiCityId(): Promise<Types.ObjectId> {
  const city = await City.findOne({
    slug: SEED_PROVIDER_CITY_SLUG,
    isActive: true,
  })
    .select('_id')
    .lean<{ _id: Types.ObjectId } | null>()
    .exec();

  if (!city) {
    fail(
      `City with slug '${SEED_PROVIDER_CITY_SLUG}' not found or inactive. ` +
        'Run "npm run seed:geo" first — this script registers providers in ' +
        'Dubai and cannot proceed without it.',
    );
  }
  return city._id;
}

/**
 * Resolve every distinct service slug referenced by the seed data to
 * its ObjectId. Fails if any is missing — that means `seed:catalog`
 * hasn't been run, or a seed-data slug doesn't match a real service.
 */
async function resolveServiceIdsBySlug(
  slugs: readonly string[],
): Promise<Map<string, Types.ObjectId>> {
  const distinct = Array.from(new Set(slugs));
  const services = await Service.find({ slug: { $in: distinct } })
    .select('_id slug')
    .lean<{ _id: Types.ObjectId; slug: string }[]>()
    .exec();

  const bySlug = new Map<string, Types.ObjectId>();
  for (const svc of services) {
    bySlug.set(svc.slug, svc._id);
  }

  const missing = distinct.filter((slug) => !bySlug.has(slug));
  if (missing.length > 0) {
    fail(
      `Services not found: ${missing.join(', ')}. Run ` +
        '"npm run seed:catalog" first — this script references real ' +
        'service slugs and cannot proceed without them.',
    );
  }
  return bySlug;
}

// ─────────────────────────────────────────────────────────────────────────────
// Upsert primitives
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Ensure a provider User exists by email. CREATE-ONLY — if the user
 * already exists, reuse their `_id` and do NOT touch any field.
 * Mirrors `seed-admin.ts`'s "never overwrite credentials" discipline.
 *
 * Returns the user's `_id` plus whether it was freshly created.
 */
async function ensureProviderUser(
  seed: ProviderSeed,
  passwordHash: string,
): Promise<{ userId: Types.ObjectId; created: boolean }> {
  const email = seed.email.toLowerCase().trim();

  const existing = await User.findOne({ email })
    .select('_id')
    .lean<{ _id: Types.ObjectId } | null>()
    .exec();

  if (existing) {
    return { userId: existing._id, created: false };
  }

  const created = await User.create({
    email,
    name: seed.name.trim(),
    role: 'provider',
    status: 'active',
    emailVerified: true,
    avatarUrl: null,
    passwordHash,
    googleId: null,
    linkedProviders: [],
    lastLoginAt: null,
    refreshTokenHash: null,
    passwordResetTokenHash: null,
    passwordResetExpiresAt: null,
  });

  return { userId: created._id, created: true };
}

/**
 * Upsert a ProviderProfile for the given userId. Unlike the User
 * upsert above, this DOES overwrite — profiles carry no credentials
 * and no user-generated state, so a seed value change should take
 * effect on the next run.
 *
 * Uses `findOneAndUpdate` with `$set` + `upsert: true`, mirroring
 * `seed-catalog.ts`'s `upsertService` / `upsertCategory` pattern.
 *
 * Returns whether the profile was freshly created (vs. updated).
 */
async function ensureProviderProfile(
  seed: ProviderSeed,
  userId: Types.ObjectId,
  cityId: Types.ObjectId,
  serviceIdBySlug: Map<string, Types.ObjectId>,
): Promise<{ profileId: Types.ObjectId; created: boolean }> {
  const serviceIds: Types.ObjectId[] = [];
  for (const slug of seed.serviceSlugs) {
    const id = serviceIdBySlug.get(slug);
    if (!id) {
      // Guaranteed by `resolveServiceIdsBySlug` earlier, but a defensive
      // check keeps the failure localized if the seed data is edited
      // without re-validating.
      throw new Error(
        `seed-providers: internal error — service slug '${slug}' not in ` +
          'the resolved map. This should be impossible; check the seed data.',
      );
    }
    serviceIds.push(id);
  }

  const existing = await ProviderProfile.findOne({ userId })
    .select('_id')
    .lean<{ _id: Types.ObjectId } | null>()
    .exec();

  const doc = await ProviderProfile.findOneAndUpdate(
    { userId },
    {
      $set: {
        cityId,
        services: serviceIds,
        location: {
          type: seed.location.type,
          coordinates: [seed.location.coordinates[0], seed.location.coordinates[1]],
        },
        serviceRadiusKm: seed.serviceRadiusKm,
        rating: seed.rating,
        ratingCount: seed.ratingCount,
        completedJobs: seed.completedJobs,
        tier: seed.tier,
        status: seed.status,
        lastLeadAt: seed.lastLeadAt,
      },
      $setOnInsert: {
        userId,
      },
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  )
    .select('_id')
    .lean<{ _id: Types.ObjectId } | null>()
    .exec();

  if (!doc) {
    throw new Error(
      `ensureProviderProfile returned null for userId=${userId.toString()}`,
    );
  }

  return { profileId: doc._id, created: existing === null };
}

// ─────────────────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  log('seed:providers starting', {
    env: env.NODE_ENV,
    db: env.MONGODB_DB_NAME,
    providerCount: PROVIDERS.length,
  });

  // ── 1. Connect to MongoDB ──────────────────────────────────────────────

  try {
    await connectDatabase();
    log('MongoDB connected');
  } catch (err) {
    fail('MongoDB connection failed', err);
  }

  // ── 2. Ensure indexes exist ────────────────────────────────────────────

  try {
    await User.createIndexes();
    await ProviderProfile.createIndexes();
    log('Provider-related indexes ensured');
  } catch (err) {
    fail('Failed to create provider indexes', err);
  }

  // ── 3. Resolve prerequisite references (city + services) ───────────────

  const cityId = await resolveDubaiCityId();
  log('City resolved', { slug: SEED_PROVIDER_CITY_SLUG, id: cityId.toString() });

  const allServiceSlugs = PROVIDERS.flatMap((p) => p.serviceSlugs);
  const serviceIdBySlug = await resolveServiceIdsBySlug(allServiceSlugs);
  log('Services resolved', {
    distinctSlugs: serviceIdBySlug.size,
    slugs: Array.from(serviceIdBySlug.keys()),
  });

  // ── 4. Pre-hash the shared password once ───────────────────────────────
  //
  // bcrypt cost 10 is intentionally slow (~100ms per hash). Hashing
  // six times would add ~600ms of pure CPU to every seed run for zero
  // benefit — all six providers share the same seed password, so one
  // hash is sufficient. bcrypt produces a different salt per hash, so
  // reusing the same hash across accounts is fine here: it means two
  // seed providers with identical stored hashes would still be
  // cryptographically indistinguishable, and no security property is
  // lost (the seeds are test accounts with a documented password).

  let sharedPasswordHash: string;
  try {
    sharedPasswordHash = await hashPassword(SEED_PROVIDER_PASSWORD);
  } catch (err) {
    fail('Failed to hash seed provider password', err);
  }

  // ── 5. Iterate the seed data ───────────────────────────────────────────

  let usersCreated = 0;
  let usersReused = 0;
  let profilesCreated = 0;
  let profilesUpdated = 0;

  for (const seed of PROVIDERS) {
    let userId: Types.ObjectId;
    try {
      const result = await ensureProviderUser(seed, sharedPasswordHash);
      userId = result.userId;
      if (result.created) {
        usersCreated += 1;
      } else {
        usersReused += 1;
      }
    } catch (err) {
      fail(`Failed to ensure User for ${seed.email}`, err);
    }

    try {
      const result = await ensureProviderProfile(
        seed,
        userId,
        cityId,
        serviceIdBySlug,
      );
      if (result.created) {
        profilesCreated += 1;
      } else {
        profilesUpdated += 1;
      }

      log('Provider upserted', {
        email: seed.email,
        userId: userId.toString(),
        profileId: result.profileId.toString(),
        profileCreated: result.created,
        status: seed.status,
        tier: seed.tier,
        serviceCount: seed.serviceSlugs.length,
      });
    } catch (err) {
      fail(`Failed to ensure ProviderProfile for ${seed.email}`, err);
    }
  }

  // ── 6. Integrity check — sanity-check the eligible-candidate count ─────
  //
  // The whole point of this seed is to give the matching engine
  // candidates. If the count of `status: 'active'` providers in Dubai
  // is zero, something went wrong upstream and we should fail loudly
  // rather than leave a silently-empty provider fleet.
  //
  // We do NOT enforce a specific number here — the seed data can be
  // tuned over time. We only assert "at least one active provider
  // exists", which is the minimum for matching to do anything.

  const activeCount = await ProviderProfile.countDocuments({
    cityId,
    status: 'active',
  }).exec();

  if (activeCount === 0) {
    fail(
      'Integrity check failed: zero active providers in Dubai after seed. ' +
        'Check the PROVIDERS array — at least one entry must have ' +
        "status: 'active'.",
    );
  }

  // ── 7. Summary ─────────────────────────────────────────────────────────

  log('seed:providers complete', {
    usersCreated,
    usersReused,
    profilesCreated,
    profilesUpdated,
    activeInDubai: activeCount,
  });

  if (usersCreated > 0) {
    baseLogger.warn(
      `Seed providers created with password '${SEED_PROVIDER_PASSWORD}'. ` +
        'This is a TEST credential — do not use in production.',
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Entrypoint (mirrors seed-catalog.ts / seed-admin.ts)
// ─────────────────────────────────────────────────────────────────────────────

(async () => {
  try {
    await main();
  } catch (err) {
    fail('Unexpected error during seed', err);
  } finally {
    try {
      await disconnectDatabase();
    } catch (err) {
      baseLogger.error({ err }, 'error disconnecting MongoDB');
    }
    process.exit(0);
  }
})();