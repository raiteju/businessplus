/**
 * @businessplus/api — catalog seed (categories, services, service areas)
 *
 * Seeds a realistic starter catalog: 3 categories, 6 services, and one
 * ServiceArea row per service × active city. Run once after a fresh DB
 * is provisioned, and again any time the seed data below changes.
 *
 * UPSERT-BASED (like seed-geo.ts, not seed-admin.ts):
 *   Categories, services, and service areas have no user-generated
 *   state. Tuning a description or adding a new service SHOULD take
 *   effect on the next run, and re-running must never fail with a
 *   duplicate-key error. This mirrors the reasoning in seed-geo.ts.
 *
 * DEPENDENCIES — RUN seed-geo.ts FIRST
 *
 *   This script queries `cities` to fan out ServiceArea rows. If no
 *   active cities exist, the seed does nothing and exits with an
 *   actionable error message. Run order: seed-admin → seed-geo →
 *   seed-catalog.
 *
 * WHY NO PRUNING
 *
 *   If a service is removed from the SEED_SERVICES array, this script
 *   does NOT delete its document or its ServiceArea rows. Pruning was
 *   considered and rejected: it would silently delete any admin-curated
 *   content the moment someone rearranged the seed file. The correct
 *   way to remove a service is the admin UI (Phase 13), which flips
 *   `isActive: false` — the same soft-hide pattern used everywhere else.
 *   Orphan services are harmless: they simply don't appear in listings.
 *
 * WHY NO BANNERS HERE
 *
 *   Banner campaigns are editorial, not seed data — they depend on
 *   marketing timing and creatives that don't exist yet. The banner
 *   endpoint returns `{ banner: null }` cleanly when the collection is
 *   empty, which is a valid production state. Sample banners will land
 *   as a separate fixture for the web team in Phase 14.
 *
 * IDEMPOTENT INDEX CREATION
 *
 *   Calls `createIndexes()` on all four catalog models. In production,
 *   `autoIndex: false` means indexes are built here, not at app boot
 *   (same discipline as seed-geo.ts).
 *
 * Usage (from the repo root):
 *
 *   npm run seed:catalog --workspace=@businessplus/api
 *
 * Environment variables required:
 *   MONGODB_URI, MONGODB_DB_NAME — same as the API.
 *
 * Exit codes:
 *   0 — success
 *   1 — fatal error (DB failure, no active cities, integrity check failure)
 */

import { Types } from 'mongoose';

import { connectDatabase, disconnectDatabase } from '../config/database';
import { env } from '../config/env';
import { Banner } from '../shared/models/Banner.model';
import { Category } from '../shared/models/Category.model';
import { City } from '../shared/models/City.model';
import { Service } from '../shared/models/Service.model';
import { ServiceArea } from '../shared/models/ServiceArea.model';
import { baseLogger } from '../shared/middleware/requestContext';

import type { FormSchema } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Seed data — categories
// ─────────────────────────────────────────────────────────────────────────────

interface CategorySeed {
  readonly name: string;
  readonly slug: string;
  readonly description: string;
  readonly icon: string;
  readonly order: number;
  readonly metaTitle: string | null;
  readonly metaDescription: string | null;
}

const CATEGORIES: readonly CategorySeed[] = [
  {
    name: 'Cleaning',
    slug: 'cleaning',
    description:
      'Professional home and office cleaning services — deep cleans, regular upkeep, and move-in/move-out preparation.',
    icon: 'sparkles',
    order: 1,
    metaTitle: null,
    metaDescription: null,
  },
  {
    name: 'Plumbing',
    slug: 'plumbing',
    description:
      'Licensed plumbers for repairs, installations, and emergencies — leaks, blockages, water heaters, and fixtures.',
    icon: 'wrench',
    order: 2,
    metaTitle: null,
    metaDescription: null,
  },
  {
    name: 'Maintenance',
    slug: 'maintenance',
    description:
      'General home maintenance — AC service, electrical work, handyman tasks, and seasonal upkeep.',
    icon: 'tool',
    order: 3,
    metaTitle: null,
    metaDescription: null,
  },
];

// ─────────────────────────────────────────────────────────────────────────────
// Seed data — form schemas
//
// Extracted as standalone constants so the same schema shape can be reused
// across related services (e.g. Deep Clean and Regular Clean share the
// residence-type question). Keeping them here — not inline in the services
// array — also makes them read as data, which is what they are.
// ─────────────────────────────────────────────────────────────────────────────

const RESIDENCE_TYPE_FIELD = {
  id: 'residenceType',
  type: 'select' as const,
  label: 'Residence Type',
  description: null,
  required: true,
  placeholder: null,
  defaultValue: null,
  multiple: false,
  options: [
    { value: 'studio', label: 'Studio' },
    { value: '1_bedroom', label: '1 Bedroom Apartment' },
    { value: '2_bedroom', label: '2 Bedroom Apartment' },
    { value: '3_bedroom_plus', label: '3+ Bedroom Apartment' },
    { value: 'villa', label: 'Villa / Townhouse' },
    { value: 'office', label: 'Office / Commercial Space' },
  ],
};

const WHEN_NEEDED_FIELD = {
  id: 'whenNeeded',
  type: 'radio' as const,
  label: 'When do you need it?',
  description: null,
  required: true,
  placeholder: null,
  defaultValue: 'within_week',
  options: [
    { value: 'urgent', label: 'Urgent — within 24 hours' },
    { value: 'within_week', label: 'Within a week' },
    { value: 'flexible', label: 'Flexible — pick a date with me' },
  ],
};

const DETAILS_TEXTAREA_FIELD = {
  id: 'details',
  type: 'textarea' as const,
  label: 'Additional Details',
  description: 'Anything specific we should know — areas to focus on, access instructions, etc.',
  required: false,
  placeholder: 'e.g. Kitchen and two bathrooms need deep cleaning; please bring extra supplies',
  defaultValue: null,
  minLength: null,
  maxLength: 2000,
  rows: 5,
};

const CLEANING_FORM: FormSchema = {
  version: 1,
  fields: [
    {
      id: 'serviceType',
      type: 'select',
      label: 'What type of cleaning do you need?',
      description: null,
      required: true,
      placeholder: null,
      defaultValue: null,
      multiple: false,
      options: [
        { value: 'deep_clean', label: 'Deep Cleaning' },
        { value: 'regular_clean', label: 'Regular Cleaning' },
        { value: 'move_out', label: 'Move-Out Cleaning' },
        { value: 'post_construction', label: 'Post-Construction Cleaning' },
      ],
    },
    RESIDENCE_TYPE_FIELD,
    WHEN_NEEDED_FIELD,
    DETAILS_TEXTAREA_FIELD,
  ],
};

const REGULAR_CLEANING_FORM: FormSchema = {
  version: 1,
  fields: [
    {
      id: 'frequency',
      type: 'radio',
      label: 'How often?',
      description: null,
      required: true,
      placeholder: null,
      defaultValue: 'weekly',
      options: [
        { value: 'weekly', label: 'Weekly' },
        { value: 'biweekly', label: 'Every two weeks' },
        { value: 'monthly', label: 'Monthly' },
      ],
    },
    RESIDENCE_TYPE_FIELD,
    {
      id: 'rooms',
      type: 'number',
      label: 'Number of rooms',
      description: null,
      required: true,
      placeholder: 'e.g. 3',
      defaultValue: null,
      min: 1,
      max: 20,
      integerOnly: true,
    },
    DETAILS_TEXTAREA_FIELD,
  ],
};

const PLUMBING_REPAIR_FORM: FormSchema = {
  version: 1,
  fields: [
    {
      id: 'urgency',
      type: 'radio',
      label: 'Is this an emergency?',
      description: 'Emergency jobs are routed to on-call providers first.',
      required: true,
      placeholder: null,
      defaultValue: 'scheduled',
      options: [
        { value: 'emergency', label: 'Yes — water is actively leaking or blocked' },
        { value: 'scheduled', label: 'No — I can schedule a visit' },
      ],
    },
    {
      id: 'problemArea',
      type: 'checkbox',
      label: 'Which areas are affected?',
      description: null,
      required: true,
      placeholder: null,
      defaultValue: null,
      options: [
        { value: 'kitchen', label: 'Kitchen' },
        { value: 'bathroom', label: 'Bathroom' },
        { value: 'balcony', label: 'Balcony / Outdoor' },
        { value: 'other', label: 'Other' },
      ],
    },
    {
      id: 'problemSummary',
      type: 'text',
      label: 'Describe the problem in one line',
      description: null,
      required: true,
      placeholder: 'e.g. Kitchen sink dripping constantly',
      defaultValue: null,
      minLength: 5,
      maxLength: 200,
    },
    DETAILS_TEXTAREA_FIELD,
  ],
};

const WATER_HEATER_FORM: FormSchema = {
  version: 1,
  fields: [
    {
      id: 'heaterType',
      type: 'select',
      label: 'Water heater type',
      description: null,
      required: true,
      placeholder: null,
      defaultValue: null,
      multiple: false,
      options: [
        { value: 'electric_storage', label: 'Electric Storage' },
        { value: 'gas_instant', label: 'Gas Instant' },
        { value: 'solar', label: 'Solar' },
        { value: 'not_sure', label: 'Not sure — please advise' },
      ],
    },
    {
      id: 'preferredDate',
      type: 'date',
      label: 'Preferred date',
      description: null,
      required: false,
      placeholder: null,
      defaultValue: null,
      includeTime: false,
      minDaysFromNow: 1,
    },
    DETAILS_TEXTAREA_FIELD,
  ],
};

const AC_SERVICE_FORM: FormSchema = {
  version: 1,
  fields: [
    {
      id: 'acType',
      type: 'select',
      label: 'AC type',
      description: null,
      required: true,
      placeholder: null,
      defaultValue: null,
      multiple: false,
      options: [
        { value: 'split', label: 'Split Unit' },
        { value: 'central', label: 'Central / Ducted' },
        { value: 'window', label: 'Window Unit' },
        { value: 'portable', label: 'Portable' },
      ],
    },
    {
      id: 'serviceKind',
      type: 'radio',
      label: 'What do you need?',
      description: null,
      required: true,
      placeholder: null,
      defaultValue: 'service',
      options: [
        { value: 'service', label: 'Routine service & cleaning' },
        { value: 'repair', label: 'Repair' },
        { value: 'install', label: 'New installation' },
      ],
    },
    {
      id: 'units',
      type: 'number',
      label: 'Number of units',
      description: null,
      required: true,
      placeholder: 'e.g. 2',
      defaultValue: null,
      min: 1,
      max: 50,
      integerOnly: true,
    },
    DETAILS_TEXTAREA_FIELD,
  ],
};

const ELECTRICAL_MAINTENANCE_FORM: FormSchema = {
  version: 1,
  fields: [
    {
      id: 'issueType',
      type: 'radio',
      label: 'What best describes the issue?',
      description: null,
      required: true,
      placeholder: null,
      defaultValue: 'diagnostic',
      options: [
        { value: 'outage', label: 'Power outage in part of the property' },
        { value: 'fixture', label: 'Install / replace a fixture or socket' },
        { value: 'diagnostic', label: 'General inspection / diagnostics' },
      ],
    },
    DETAILS_TEXTAREA_FIELD,
  ],
};

// ─────────────────────────────────────────────────────────────────────────────
// Seed data — services
// ─────────────────────────────────────────────────────────────────────────────

interface ServiceSeed {
  readonly categorySlug: string;
  readonly name: string;
  readonly slug: string;
  readonly shortDescription: string;
  readonly description: string;
  readonly startingPriceAmountMinor: number | null;
  readonly startingPriceCurrency: 'AED' | 'USD' | 'NPR';
  readonly formSchema: FormSchema;
  readonly order: number;
}

const SERVICES: readonly ServiceSeed[] = [
  {
    categorySlug: 'cleaning',
    name: 'Deep Cleaning',
    slug: 'deep-cleaning',
    shortDescription:
      'A thorough top-to-bottom clean of every room, including areas regular cleaning misses.',
    description:
      'Our deep cleaning service covers every surface, corner, and fixture in your property. ' +
      'Ideal for seasonal refreshes, moving in, or after a long gap between regular cleans.\n\n' +
      '**What is included:** all rooms, kitchen (including inside cabinets and appliances on request), ' +
      'bathrooms (tiles, grout, fixtures), windows on the inside, and floors.',
    startingPriceAmountMinor: 25000,
    startingPriceCurrency: 'AED',
    formSchema: CLEANING_FORM,
    order: 1,
  },
  {
    categorySlug: 'cleaning',
    name: 'Regular Home Cleaning',
    slug: 'regular-home-cleaning',
    shortDescription:
      'Recurring cleaning on a schedule that fits your home — weekly, biweekly, or monthly.',
    description:
      'Consistent upkeep by the same trusted team. Choose a schedule and we will keep your home ' +
      'consistently fresh without you having to think about it.',
    startingPriceAmountMinor: 12000,
    startingPriceCurrency: 'AED',
    formSchema: REGULAR_CLEANING_FORM,
    order: 2,
  },
  {
    categorySlug: 'plumbing',
    name: 'Plumbing Repair',
    slug: 'plumbing-repair',
    shortDescription:
      'Fast, licensed plumbers for leaks, blockages, fixtures, and emergencies.',
    description:
      'From a dripping tap to a burst pipe, our licensed plumbers arrive with the right parts and ' +
      'diagnostic tools. Emergency jobs are routed to on-call providers first.',
    startingPriceAmountMinor: 15000,
    startingPriceCurrency: 'AED',
    formSchema: PLUMBING_REPAIR_FORM,
    order: 1,
  },
  {
    categorySlug: 'plumbing',
    name: 'Water Heater Installation & Replacement',
    slug: 'water-heater-installation',
    shortDescription:
      'Supply and install a new water heater — electric, gas, or solar — with old unit removal.',
    description:
      'Certified installers handle the full lifecycle: removal and disposal of the old unit, supply ' +
      'and fitting of the new one, and testing to confirm safe operation. All work is warrantied.',
    startingPriceAmountMinor: 80000,
    startingPriceCurrency: 'AED',
    formSchema: WATER_HEATER_FORM,
    order: 2,
  },
  {
    categorySlug: 'maintenance',
    name: 'AC Repair & Service',
    slug: 'ac-repair-and-service',
    shortDescription:
      'Routine service, repairs, and new installations for split, central, and window AC units.',
    description:
      'Keep your AC running efficiently through the hottest months. We service all major brands, ' +
      'clean filters and coils, top up refrigerant, and diagnose and repair faults.',
    startingPriceAmountMinor: 18000,
    startingPriceCurrency: 'AED',
    formSchema: AC_SERVICE_FORM,
    order: 1,
  },
  {
    categorySlug: 'maintenance',
    name: 'Electrical Maintenance',
    slug: 'electrical-maintenance',
    shortDescription:
      'Diagnostics, fixture installation, and outage troubleshooting by licensed electricians.',
    description:
      'Our electricians handle everything from replacing a socket to diagnosing partial outages. ' +
      'All work is done to local code and reported with a written safety summary.',
    startingPriceAmountMinor: 14000,
    startingPriceCurrency: 'AED',
    formSchema: ELECTRICAL_MAINTENANCE_FORM,
    order: 2,
  },
];

// ─────────────────────────────────────────────────────────────────────────────
// Helpers (mirror seed-geo.ts)
// ─────────────────────────────────────────────────────────────────────────────

function log(message: string, data?: Record<string, unknown>): void {
  baseLogger.info(data ?? {}, message);
}

function warn(message: string, data?: Record<string, unknown>): void {
  baseLogger.warn(data ?? {}, message);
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
// Upsert primitives
// ─────────────────────────────────────────────────────────────────────────────

async function upsertCategory(seed: CategorySeed): Promise<Types.ObjectId> {
  const doc = await Category.findOneAndUpdate(
    { slug: seed.slug },
    {
      $set: {
        name: seed.name,
        slug: seed.slug,
        description: seed.description,
        icon: seed.icon,
        order: seed.order,
        isActive: true,
        metaTitle: seed.metaTitle,
        metaDescription: seed.metaDescription,
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  )
    .select('_id')
    .lean<{ _id: Types.ObjectId }>()
    .exec();

  if (!doc) {
    throw new Error(`upsertCategory returned null for slug=${seed.slug}`);
  }
  return doc._id;
}

async function upsertService(
  seed: ServiceSeed,
  categoryId: Types.ObjectId,
): Promise<Types.ObjectId> {
  const startingPrice =
    seed.startingPriceAmountMinor === null
      ? null
      : {
          amountMinor: seed.startingPriceAmountMinor,
          currency: seed.startingPriceCurrency,
        };

  const doc = await Service.findOneAndUpdate(
    { slug: seed.slug },
    {
      $set: {
        categoryId,
        name: seed.name,
        slug: seed.slug,
        shortDescription: seed.shortDescription,
        description: seed.description,
        startingPrice,
        formSchema: seed.formSchema,
        mediaPublicIds: [],
        metaTitle: null,
        metaDescription: null,
        isActive: true,
        order: seed.order,
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  )
    .select('_id')
    .lean<{ _id: Types.ObjectId }>()
    .exec();

  if (!doc) {
    throw new Error(`upsertService returned null for slug=${seed.slug}`);
  }
  return doc._id;
}

/**
 * Ensure a ServiceArea row exists for (serviceId, cityId). Uses upsert
 * on the unique compound index so re-runs are no-ops when the row is
 * already present.
 *
 * Does NOT touch `isPaused` on an existing row — that flag is an admin
 * decision (Phase 13) and re-running the seed must not silently unpause
 * a service that was deliberately paused.
 */
async function ensureServiceArea(
  serviceId: Types.ObjectId,
  cityId: Types.ObjectId,
): Promise<void> {
  await ServiceArea.updateOne(
    { serviceId, cityId },
    {
      $setOnInsert: {
        serviceId,
        cityId,
        activeSince: new Date(),
        isPaused: false,
      },
    },
    { upsert: true },
  ).exec();
}

// ─────────────────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  log('seed:catalog starting', {
    env: env.NODE_ENV,
    db: env.MONGODB_DB_NAME,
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
    await Category.createIndexes();
    await Service.createIndexes();
    await ServiceArea.createIndexes();
    await Banner.createIndexes();
    log('Catalog indexes ensured');
  } catch (err) {
    fail('Failed to create catalog indexes', err);
  }

  // ── 3. Verify active cities exist (seed-geo must have run) ─────────────

  const cities = await City.find({ isActive: true })
    .select('_id slug name')
    .lean<{ _id: Types.ObjectId; slug: string; name: string }[]>()
    .exec();

  if (cities.length === 0) {
    fail(
      'No active cities found. Run "npm run seed:geo" first — this script ' +
        'fans out ServiceArea rows across active cities and cannot proceed without them.',
    );
  }

  log('Active cities resolved', {
    count: cities.length,
    slugs: cities.map((c) => c.slug),
  });

  // ── 4. Upsert categories ───────────────────────────────────────────────

  const categoryIdBySlug = new Map<string, Types.ObjectId>();

  for (const seed of CATEGORIES) {
    try {
      const id = await upsertCategory(seed);
      categoryIdBySlug.set(seed.slug, id);
      log('Category upserted', { slug: seed.slug, id: id.toString() });
    } catch (err) {
      fail(`Failed to upsert category slug=${seed.slug}`, err);
    }
  }

  // ── 5. Upsert services ─────────────────────────────────────────────────

  const serviceIds: Types.ObjectId[] = [];

  for (const seed of SERVICES) {
    const categoryId = categoryIdBySlug.get(seed.categorySlug);
    if (!categoryId) {
      fail(
        `Service slug=${seed.slug} references unknown category slug=${seed.categorySlug}. ` +
          'This is a bug in the seed data — the category must be in the CATEGORIES array.',
      );
    }
    try {
      const id = await upsertService(seed, categoryId);
      serviceIds.push(id);
      log('Service upserted', {
        slug: seed.slug,
        categorySlug: seed.categorySlug,
        id: id.toString(),
      });
    } catch (err) {
      fail(`Failed to upsert service slug=${seed.slug}`, err);
    }
  }

  // ── 6. Fan out ServiceArea rows ────────────────────────────────────────

  let areaRowsEnsured = 0;

  for (const serviceId of serviceIds) {
    for (const city of cities) {
      try {
        await ensureServiceArea(serviceId, city._id);
        areaRowsEnsured += 1;
      } catch (err) {
        fail(
          `Failed to ensure ServiceArea for serviceId=${serviceId.toString()} ` +
            `cityId=${city._id.toString()}`,
          err,
        );
      }
    }
  }

  log('ServiceArea rows ensured', {
    count: areaRowsEnsured,
    perService: cities.length,
    services: serviceIds.length,
  });

  // ── 7. Integrity check: at least one service available in each city ────
  //
  // Not a hard requirement — an admin could legitimately pause every
  // service in a market — but on a fresh seed it is a signal that
  // something went wrong upstream. We log a warning rather than fail,
  // because this is a valid state after admin curation.

  for (const city of cities) {
    const count = await ServiceArea.countDocuments({
      cityId: city._id,
      isPaused: false,
    }).exec();

    if (count === 0) {
      warn('City has no unpaused services after seed', {
        citySlug: city.slug,
        cityName: city.name,
      });
    }
  }

  log('seed:catalog complete', {
    categories: CATEGORIES.length,
    services: SERVICES.length,
    cities: cities.length,
    serviceAreaRows: areaRowsEnsured,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Entrypoint (mirrors seed-geo.ts)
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