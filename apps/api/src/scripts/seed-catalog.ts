/**
 * @businessplus/api — catalog seed (categories, services, service areas)
 *
 * Seeds a realistic starter catalog: 3 categories, 6 services, and one
 * ServiceArea row per service × active city. Run once after a fresh DB
 * is provisioned.
 *
 * ---------------------------------------------------------------------
 * UPSERT-BASED (like seed-geo.ts, not seed-admin.ts) -- BUT
 * CREATE-ONLY FOR ADMIN-OWNED FIELDS
 * ---------------------------------------------------------------------
 *
 *   Categories, services, and service areas have no user-generated
 *   state. Re-running the seed must never fail with a duplicate-key
 *   error, and adding a NEW service or category to the arrays below
 *   SHOULD take effect on the next run. This mirrors the reasoning in
 *   seed-geo.ts.
 *
 *   Since the admin category CRUD surface shipped (`/admin/categories`,
 *   v34), the seed is CREATE-ONLY for every field the admin console
 *   can edit -- see "CREATE-ONLY FOR ADMIN-OWNED FIELDS" below for the
 *   full reasoning and the list of affected fields.
 *
 * ---------------------------------------------------------------------
 * CREATE-ONLY FOR ADMIN-OWNED FIELDS (v34 -- ADMIN CATEGORY SLICE)
 * ---------------------------------------------------------------------
 *
 *   BEFORE the admin category CRUD surface shipped, this seed was the
 *   ONLY writer for `categories` and `services`. `$set` on every field
 *   meant a re-run would overwrite any manual DB edit -- which was
 *   fine while there WAS no manual edit path: the seed file WAS the
 *   edit path, and the fact that a re-run reflected the current file
 *   was the entire point.
 *
 *   With `/admin/categories` live, that discipline is now actively
 *   dangerous. An operator who flips a category's `isActive` to
 *   `false` to hide it during a content audit would find it silently
 *   flipped back to `true` the next time anyone ran this seed. Same
 *   for `order`, `name`, `description`, `icon`, and the meta
 *   overrides on both categories and services. The admin's edit is a
 *   deliberate act; the seed's overwrite is a side effect of a
 *   scheduled or ad-hoc maintenance command that has no idea what it
 *   is destroying.
 *
 *   The fix mirrors `seed-config.ts`'s "IDEMPOTENT -- CREATE-ONLY"
 *   pattern: every admin-owned field moves from `$set` to
 *   `$setOnInsert`. The seed STILL CREATES a category or service that
 *   does not exist. It NEVER OVERWRITES one that does. Re-running is
 *   safe for the operator and safe for the admin's edits.
 *
 *   CONSEQUENCE -- EDITING THIS FILE NO LONGER UPDATES EXISTING ROWS.
 *   Changing a `description` in the CATEGORIES or SERVICES array below
 *   and re-running the seed does NOT propagate that change to rows
 *   already in the DB. That is the intended behavior: the admin
 *   console is now the update path for existing rows. If a data fix
 *   is genuinely needed in production, it is an explicit migration
 *   script, not a seed re-run. The seeding script's job is to get a
 *   fresh database to a known starting state; keeping an existing
 *   database in sync with a file is a different job with different
 *   safety properties, and it is not this script's job.
 *
 *   `ServiceArea` was ALREADY using `$setOnInsert` -- its row's
 *   `isPaused` flag has been an admin decision since v27, and the
 *   seed has never touched it. No change there.
 *
 *   `slug` STAYS as the find key on every upsert -- it is the stable
 *   identity of the row. On insert, `slug` is included in the
 *   `$setOnInsert` payload so the new row carries it. On existing
 *   rows, nothing about the row is touched.
 *
 *   The section that follows ("DEPENDENCIES") and the section after
 *   it ("WHY NO PRUNING") are the same pre-existing reasoning that
 *   has always governed this file. Read them alongside this section
 *   -- they explain WHY the seed does not delete rows and WHY it
 *   cannot run before geo, and both reasons are unchanged.
 *
 * ---------------------------------------------------------------------
 * DEPENDENCIES -- RUN seed-geo.ts FIRST
 * ---------------------------------------------------------------------
 *
 *   This script queries `cities` to fan out ServiceArea rows. If no
 *   active cities exist, the seed does nothing and exits with an
 *   actionable error message. Run order: seed-admin → seed-geo →
 *   seed-catalog.
 *
 * ---------------------------------------------------------------------
 * WHY NO PRUNING
 * ---------------------------------------------------------------------
 *
 *   If a service is removed from the SEED_SERVICES array, this script
 *   does NOT delete its document or its ServiceArea rows. Pruning was
 *   considered and rejected: it would silently delete any admin-curated
 *   content the moment someone rearranged the seed file. The correct
 *   way to remove a service is the admin UI, which flips
 *   `isActive: false` -- the same soft-hide pattern used everywhere
 *   else. Orphan services are harmless: they simply don't appear in
 *   listings.
 *
 *   The create-only discipline below is the OTHER HALF of this same
 *   reasoning: not only does the seed refuse to delete a row an admin
 *   might have curated, it also refuses to overwrite one.
 *
 * ---------------------------------------------------------------------
 * WHY NO BANNERS HERE
 * ---------------------------------------------------------------------
 *
 *   Banner campaigns are editorial, not seed data -- they depend on
 *   marketing timing and creatives that don't exist yet. The banner
 *   endpoint returns `{ banner: null }` cleanly when the collection is
 *   empty, which is a valid production state. Sample banners will land
 *   as a separate fixture for the web team in Phase 14.
 *
 * ---------------------------------------------------------------------
 * IDEMPOTENT INDEX CREATION
 * ---------------------------------------------------------------------
 *
 *   Calls `createIndexes()` on all four catalog models. In production,
 *   `autoIndex: false` means indexes are built here, not at app boot
 *   (same discipline as seed-geo.ts). `createIndexes()` is the
 *   non-destructive variant -- it does NOT drop indexes the schema
 *   does not declare. `syncIndexes()` would, and is never used in
 *   this repo.
 *
 * ---------------------------------------------------------------------
 * Usage (from the repo root):
 * ---------------------------------------------------------------------
 *
 *   npm run seed:catalog --workspace=@businessplus/api
 *
 * Environment variables required:
 *   MONGODB_URI, MONGODB_DB_NAME -- same as the API.
 *
 * Exit codes:
 *   0 -- success
 *   1 -- fatal error (DB failure, no active cities, integrity check failure)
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
// Ensure primitives
//
// All three use `$setOnInsert` -- see "CREATE-ONLY FOR ADMIN-OWNED
// FIELDS" in the file header for why. The verbs below are
// "ensure<Thing>" rather than "upsert<Thing>": the operation creates a
// missing row but NEVER updates an existing one, which is a different
// guarantee than the traditional upsert.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Ensure a category with this slug exists, creating it if not.
 *
 * CREATE-ONLY for the payload fields -- see "CREATE-ONLY FOR
 * ADMIN-OWNED FIELDS" in the file header. On an existing row this is a
 * no-op that returns the current `_id`; on a missing row every field
 * from the seed is written via `$setOnInsert`.
 *
 * The unique index on `slug` (see Category.model.ts) makes the upsert
 * a single round-trip, not a check-then-insert race. Two concurrent
 * runs of this seed would still converge on one document.
 *
 * `setDefaultsOnInsert: true` keeps the schema's own defaults applying
 * on insert. `isActive` is hardcoded to `true` on insert, matching the
 * seed's intent -- an operator who wants a hidden category flips it
 * after creation via the admin console.
 */
async function ensureCategory(seed: CategorySeed): Promise<Types.ObjectId> {
  const doc = await Category.findOneAndUpdate(
    { slug: seed.slug },
    {
      $setOnInsert: {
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
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  )
    .select('_id')
    .lean<{ _id: Types.ObjectId }>()
    .exec();

  if (!doc) {
    throw new Error(`ensureCategory returned null for slug=${seed.slug}`);
  }
  return doc._id;
}

/**
 * Ensure a service with this slug exists, creating it if not.
 *
 * CREATE-ONLY for the payload fields -- same contract as
 * `ensureCategory`. The header explains why. On an existing row, this
 * is a no-op that returns the current `_id`. In particular, an admin's
 * edit to `startingPrice`, `formSchema`, `mediaPublicIds`, `isActive`,
 * or `order` on an existing service is NOT clobbered by a re-run of
 * this seed.
 *
 * The `categoryId` argument is looked up from `categoryIdBySlug` by the
 * caller. On insert it is the FK; on existing rows, the CURRENT value
 * is preserved -- even if the seed's `categorySlug` has changed. Moving
 * a service to a different category is an admin action, not a seed
 * action.
 */
async function ensureService(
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
      $setOnInsert: {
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
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  )
    .select('_id')
    .lean<{ _id: Types.ObjectId }>()
    .exec();

  if (!doc) {
    throw new Error(`ensureService returned null for slug=${seed.slug}`);
  }
  return doc._id;
}

/**
 * Ensure a ServiceArea row exists for (serviceId, cityId). Uses upsert
 * on the unique compound index so re-runs are no-ops when the row is
 * already present.
 *
 * Does NOT touch `isPaused` on an existing row -- that flag is an admin
 * decision and re-running the seed must not silently unpause a service
 * that was deliberately paused. This has been true since the flag was
 * introduced; the v34 create-only discipline extended the same
 * protection to the category and service payloads.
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

  // ── 4. Ensure categories ───────────────────────────────────────────────

  const categoryIdBySlug = new Map<string, Types.ObjectId>();

  for (const seed of CATEGORIES) {
    try {
      const id = await ensureCategory(seed);
      categoryIdBySlug.set(seed.slug, id);
      log('Category ensured', { slug: seed.slug, id: id.toString() });
    } catch (err) {
      fail(`Failed to ensure category slug=${seed.slug}`, err);
    }
  }

  // ── 5. Ensure services ─────────────────────────────────────────────────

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
      const id = await ensureService(seed, categoryId);
      serviceIds.push(id);
      log('Service ensured', {
        slug: seed.slug,
        categorySlug: seed.categorySlug,
        id: id.toString(),
      });
    } catch (err) {
      fail(`Failed to ensure service slug=${seed.slug}`, err);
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