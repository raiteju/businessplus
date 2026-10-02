/**
 * @businessplus/api — City model
 *
 * Mongoose schema and model for the `cities` collection. A city is a
 * market the platform operates in — one of the four launch markets
 * (Dubai, Abu Dhabi, Kathmandu, NYC) as seeded by `seed-geo.ts`, and
 * any future expansion.
 *
 * ⚠️ RECONSTRUCTED FILE — READ THIS FIRST
 *
 *   This file was previously corrupted on disk: its contents were
 *   overwritten with the Cart model by an unknown process, and the
 *   git repository had no committed HEAD to restore from
 *   (`fatal: invalid object name 'HEAD'`). The file was therefore
 *   reconstructed from its two authoritative consumers:
 *
 *     - `apps/api/src/modules/geo/geo.repository.ts`
 *     - `apps/api/src/scripts/seed-geo.ts`
 *
 *   Every field, type, index, and query pattern below is derived from
 *   what those files actually reference. If a property is not used by
 *   either consumer, it is not in this schema.
 *
 *   Once this file is saved and typecheck passes, commit the current
 *   workspace state to git (`git add . && git commit -m "..."`) so a
 *   future corruption is recoverable. The repo currently has NO
 *   commits — every file in the codebase is in the same
 *   unrecoverable state as this one was.
 *
 * SCOPE — A CITY BELONGS TO EXACTLY ONE COUNTRY
 *
 *   `countryId` is required and immutable in practice (only the seed
 *   writes it). A city cannot be shared between countries — the
 *   compound index `{ countryId, slug }` allows two cities named
 *   "Springfield" in different countries, which is correct; the
 *   `slug` alone is therefore NOT globally unique. See
 *   `geo.repository.ts`'s `findActiveCityBySlug` for how the query
 *   handles the (rare, non-existent today) cross-country collision.
 *
 * GEOJSON — `center` IS `[longitude, latitude]`
 *
 *   The `center.coordinates` array is a GeoJSON Point: `[lng, lat]`,
 *   NOT `[lat, lng]`. Dubai is `[55.2708, 25.2048]`, not
 *   `[25.2048, 55.2708]`. Getting this backwards silently puts the
 *   city in the ocean and produces nonsense distance queries —
 *   which is why `seed-geo.ts` documents the convention in its own
 *   header. The schema can't validate ordering (both numbers are
 *   valid coordinates in isolation), so the discipline lives in the
 *   seed data and in this comment.
 *
 *   The `2dsphere` index on `center` is what makes radius queries
 *   possible — provider matching (Phase 7) uses it. It is NOT on
 *   any hot path yet, but building it at seed time is cheap and
 *   avoids a later migration.
 *
 * SERVICE RADIUS — PER-CITY, TUNABLE
 *
 *   `serviceRadiusKm` is the radius within which providers are
 *   considered "local" to the city. It differs per city because
 *   geography differs: Kathmandu Valley is ~25km wide, Abu Dhabi's
 *   metro area spans ~90km. The matching engine uses this to scope
 *   provider assignments. Changing it is a seed-data edit + re-seed,
 *   not a schema change.
 *
 * TIMEZONE — IANA STRING, NO VALIDATION
 *
 *   `timezone` holds an IANA identifier (`'Asia/Dubai'`,
 *   `'America/New_York'`). It is deliberately typed as a string, not
 *   an enum: the list of valid IANA zones is version-dependent (new
 *   zones appear, old ones get deprecated), and pinning it in code
 *   means a zone rename becomes a schema migration. The
 *   `Intl.DateTimeFormat` constructor will throw on an invalid zone
 *   at the point of use — that's the correct place for the check.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * countryCode — WRITE-TIME DENORMALIZATION
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *   `countryCode` is the parent Country's ISO 3166-1 alpha-2 code,
 *   stored as a first-class field on the City document.
 *
 *   WHY IT EXISTS:
 *
 *     The admin list at `/admin/cities` groups cities by country
 *     and sorts the groups ALPHABETICALLY (Germany → Nepal → UAE →
 *     US). Sorting by `countryId` clusters cities under the same
 *     parent correctly, but orders the GROUPS by ObjectId —
 *     effectively random. A sort key derived per-query would require
 *     a join before the sort, which Mongo cannot express in a single
 *     `.find()`. Denormalizing at write time makes the sort a plain
 *     field sort on an indexed column.
 *
 *   WHY IT IS SAFE:
 *
 *     `Country.code` is immutable (guarded by
 *     `COUNTRY_CODE_IMMUTABLE` in `admin-country.service.ts`). The
 *     code CANNOT change after a country is created, so a write-time
 *     snapshot on the child never goes stale. This is the precondition
 *     that makes write-time denormalization correct; the sibling
 *     `countryName` (which IS editable on the parent) is deliberately
 *     NOT denormalized at write time for exactly this reason — see
 *     `admin-city.repository.ts` `loadCountryContext`.
 *
 *   WHY IT IS OPTIONAL TODAY:
 *
 *     The field was added after the collection already had rows.
 *     Making it required immediately would break `City.create` for
 *     every request until the backfill and service update deployed
 *     in lockstep.
 *
 *     The transition sequence:
 *
 *       1. This file declares `countryCode` as OPTIONAL.
 *       2. A backfill script populates existing rows.
 *       3. `createCity` starts setting the field on every new row.
 *       4. A follow-up slice flips the schema to `required: true`
 *          once both populations are verified.
 *
 *     This is the standard zero-downtime sequence for adding a
 *     non-null field to an existing collection.
 *
 * INDEXES
 *
 *   - { countryId: 1, slug: 1 } unique  → the primary lookup scope.
 *                                          Guarantees no two cities
 *                                          in the same country share
 *                                          a slug.
 *   - { countryId: 1 }                  → listCitiesByCountryId
 *                                          (already covered by the
 *                                          compound index prefix,
 *                                          but declared explicitly
 *                                          for clarity in
 *                                          `explain()` output).
 *   - { isActive: 1 }                   → every public read filters
 *                                          on this. Small enough
 *                                          that it doesn't matter
 *                                          today; will matter when
 *                                          the city count grows.
 *   - { center: '2dsphere' }            → radius queries (Phase 7
 *                                          provider matching).
 *   - { countryCode: 1,
 *       isActive: -1,
 *       name: 1 }                       → the admin list sort.
 *                                          Matches the exact sort
 *                                          shape in
 *                                          `admin-city.repository.ts`
 *                                          `listAdminCities`.
 *
 *   Built explicitly by `seed-geo.ts` via `City.createIndexes()`.
 *   `autoIndex: false` in production means Mongoose does NOT build
 *   them at boot — the seed is the one place that does. Adding an
 *   index here means re-running the seed (or calling
 *   `createIndexes()` manually) to actually create it.
 *
 *   ─────────────────────────────────────────────────────────────────
 *   INDEX NAME 'is_active' -- WHY THE SCHEMA CONFORMS TO THE DB
 *   ─────────────────────────────────────────────────────────────────
 *
 *     This declaration originally used the name `active`. The live
 *     database already had an index on `{ isActive: 1 }` named
 *     `is_active` from an earlier state of the schema. When
 *     `createIndexes()` ran for the first time after this file was
 *     reconstructed, MongoDB rejected the attempt with:
 *
 *       IndexOptionsConflict (code 85):
 *       "Index already exists with a different name: is_active"
 *
 *     A single-field index on the same key with a different name is
 *     functionally identical -- the name is metadata, not behavior.
 *     Rather than dropping and recreating the existing index (a write
 *     to a production database for zero functional gain), the schema
 *     conforms to what is already in the DB.
 *
 *     If a future collection is spun up fresh (a new dev environment,
 *     a test database), `createIndexes()` will build this index under
 *     the SAME name -- the schema is now the single source of truth,
 *     and it agrees with the existing live DB.
 *
 *     General rule for future readers: when a named index in a
 *     reconstructed schema disagrees with the DB, conform the schema
 *     to the DB unless there is a reason to prefer the schema's name.
 *     DB surgery for a naming difference is expensive and risky; a
 *     one-line schema change is neither.
 *
 * CACHE
 *
 *   City documents are cached in Upstash Redis via the geo service
 *   (see `modules/geo/geo.service.ts`). This model file has no cache
 *   concern — it just declares the schema. Cache invalidation on
 *   re-seed is manual (documented in `seed-geo.ts`'s header).
 *
 * ESM import note:
 *   See User.model.ts. Access `models` via the default mongoose import.
 */

import mongoose, {
  model,
  Schema,
  Types,
  type HydratedDocument,
  type Model,
} from 'mongoose';

// ─────────────────────────────────────────────────────────────────────────────
// Sub-schema: GeoPoint
//
// GeoJSON Point — `coordinates: [longitude, latitude]`. See the file
// header "GEOJSON" section for the ordering trap.
//
// Value object — no identity. `_id: false`.
//
// Defined inline rather than in a shared `geo.schema.ts` because City
// is the only model currently using a GeoJSON field. When a second
// consumer appears (provider service areas, if they become polygons),
// extract. Two is a coincidence; three is a pattern.
// ─────────────────────────────────────────────────────────────────────────────

export interface GeoPointSubdoc {
  readonly type: 'Point';
  readonly coordinates: readonly [number, number];
}

const geoPointSchema = new Schema<GeoPointSubdoc>(
  {
    type: {
      type: String,
      enum: {
        values: ['Point'],
        message: 'type must be "Point" — only GeoJSON Points are supported',
      },
      required: true,
      default: 'Point',
    },
    coordinates: {
      type: [Number],
      required: true,
      validate: {
        validator: (arr: number[]): boolean => {
          // Exactly two elements: [longitude, latitude].
          if (arr.length !== 2) {
            return false;
          }
          const [lng, lat] = arr as [number, number];
          // Bounds per GeoJSON spec (RFC 7946):
          //   longitude ∈ [-180, 180]
          //   latitude  ∈ [-90, 90]
          // Values outside these ranges are silently accepted by Mongo
          // but produce broken distance results, so we reject them here.
          return (
            Number.isFinite(lng) &&
            Number.isFinite(lat) &&
            lng >= -180 &&
            lng <= 180 &&
            lat >= -90 &&
            lat <= 90
          );
        },
        message:
          'center.coordinates must be [longitude, latitude] with longitude ' +
          'in [-180, 180] and latitude in [-90, 90]',
      },
    },
  },
  { _id: false },
);

// ─────────────────────────────────────────────────────────────────────────────
// Document interface
// ─────────────────────────────────────────────────────────────────────────────

export interface CitySchema {
  /** MongoDB primary key. Serialized to City.id at the wire boundary. */
  _id: Types.ObjectId;

  /**
   * The country this city belongs to. Required. See the file header
   * "SCOPE" section for why a city cannot be shared between countries.
   */
  countryId: Types.ObjectId;

  /**
   * ISO 3166-1 alpha-2 code of the parent country, uppercase.
   *
   * WRITE-TIME DENORMALIZED from the parent Country's `code`, set
   * once at create and never updated (the parent `countryId` is
   * immutable, so the code cannot change either).
   *
   * OPTIONAL TODAY — see the file header "countryCode — WRITE-TIME
   * DENORMALIZATION" for the transition sequence. Existing rows are
   * populated by a backfill; new rows are populated by `createCity`.
   * A follow-up slice flips this to `required: true` once both
   * populations are verified.
   *
   * PRIMARY USE: the admin list sort. The compound index
   * `{ countryCode, isActive, name }` makes the "Germany → Nepal →
   * UAE → US" grouping a single indexed scan.
   */
  countryCode?: string;

  /** Display name: 'Dubai', 'Abu Dhabi', 'New York City'. */
  name: string;

  /**
   * URL-safe identifier: 'dubai', 'abu-dhabi', 'nyc'. Lowercase,
   * trimmed. Unique per country (see indexes below), NOT globally.
   */
  slug: string;

  /**
   * Geographic center of the city. See the file header "GEOJSON"
   * section for the [lng, lat] ordering contract.
   */
  center: GeoPointSubdoc;

  /**
   * The radius, in kilometers, within which providers are considered
   * "local" to this city. Used by the Phase 7 matching engine. See
   * the file header "SERVICE RADIUS" section.
   */
  serviceRadiusKm: number;

  /**
   * IANA timezone identifier: 'Asia/Dubai', 'America/New_York'. See
   * the file header "TIMEZONE" section for why this is a string, not
   * an enum.
   */
  timezone: string;

  /**
   * Whether this city is visible to end users. Inactive cities are
   * hidden from every public read (geo.repository.ts filters on
   * `isActive: true` unconditionally). Set to `false` to hide a
   * market without deleting its data — providers, services, and
   * historical requests remain intact.
   */
  isActive: boolean;

  /** Auto-populated by Mongoose `timestamps: true`. */
  createdAt: Date;

  /** Auto-populated by Mongoose `timestamps: true`. */
  updatedAt: Date;
}

export type CityDocument = HydratedDocument<CitySchema>;
export type CityModel = Model<CitySchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Schema definition
// ─────────────────────────────────────────────────────────────────────────────

const citySchema = new Schema<CitySchema>(
  {
    countryId: {
      type: Schema.Types.ObjectId,
      ref: 'Country',
      required: [true, 'countryId is required'],
    },
    // countryCode is OPTIONAL at the schema level during the
    // transition window. See the file header "countryCode —
    // WRITE-TIME DENORMALIZATION" for the sequence and the eventual
    // flip to `required: true`.
    //
    // The minlength/maxlength validators run ONLY when the field is
    // present — Mongoose skips string-length validators on null and
    // undefined values (unlike `required`, which fails on both). This
    // is why the validators can be declared now without breaking any
    // existing write.
    //
    // `uppercase: true` normalizes any case on write. It matches the
    // Country model's `code` field's behavior, and it means a caller
    // that accidentally passes `'ae'` still lands a valid `'AE'`.
    countryCode: {
      type: String,
      required: false,
      uppercase: true,
      trim: true,
      minlength: [2, 'countryCode must be exactly 2 characters'],
      maxlength: [2, 'countryCode must be exactly 2 characters'],
    },
    name: {
      type: String,
      required: [true, 'name is required'],
      trim: true,
      maxlength: [120, 'name must be 120 characters or fewer'],
    },
    slug: {
      type: String,
      required: [true, 'slug is required'],
      trim: true,
      lowercase: true,
      maxlength: [80, 'slug must be 80 characters or fewer'],
      // Slug-shape validation: lowercase alphanumerics and single
      // hyphens between them. Matches how service and category slugs
      // are stored and how the Web app builds URLs from them.
      match: [
        /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
        'slug must contain only lowercase letters, numbers, and single hyphens',
      ],
    },
    center: {
      type: geoPointSchema,
      required: [true, 'center is required'],
    },
    serviceRadiusKm: {
      type: Number,
      required: [true, 'serviceRadiusKm is required'],
      min: [1, 'serviceRadiusKm must be at least 1'],
      // Upper bound is a sanity check — no real market is larger than
      // ~500km of effective service area. A typo (`6000` instead of
      // `60`) would break matching without any visible symptom;
      // rejecting it at write time makes the mistake loud.
      max: [500, 'serviceRadiusKm must be 500 or fewer'],
    },
    timezone: {
      type: String,
      required: [true, 'timezone is required'],
      trim: true,
      maxlength: [64, 'timezone must be 64 characters or fewer'],
      // No enum — see the file header "TIMEZONE" section. Validation
      // happens at the point of use (`Intl.DateTimeFormat` throws on
      // an invalid zone), which is the correct place because the IANA
      // list is version-dependent.
    },
    isActive: {
      type: Boolean,
      required: true,
      default: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: 'cities',
    toJSON: {
      virtuals: true,
    },
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Indexes
//
// Every index here is required by a specific query in
// `geo.repository.ts`, `admin-city.repository.ts`, or the seed
// script's index-creation step (`City.createIndexes()` — see
// `seed-geo.ts`). See the file header "INDEXES" section for the
// mapping.
//
// With `autoIndex: false` in production, these are built once by
// `seed-geo.ts` on first run. Adding an index here means re-running
// the seed or running `City.createIndexes()` manually — Mongoose will
// NOT build it at boot.
// ─────────────────────────────────────────────────────────────────────────────

// Primary scope: a city is identified by (countryId, slug). Unique
// within a country — allows two cities named "Springfield" in
// different countries. This is the index every consumer query hits
// first.
citySchema.index(
  { countryId: 1, slug: 1 },
  { unique: true, name: 'country_slug_unique' },
);

// List cities in a country. Covered by the compound index prefix, but
// declared explicitly so `explain()` output shows it as a named plan
// rather than an implicit prefix match — makes slow-query debugging
// easier.
citySchema.index({ countryId: 1 }, { name: 'country' });

// Every public read filters on `isActive: true`. Not critical today
// (four cities), but declaring it now means no migration when the
// city count grows into the hundreds.
//
// NAME 'is_active' (not 'active') -- conforms to the index name that
// already exists in the live database. See the file header
// "INDEX NAME 'is_active'" for the IndexOptionsConflict that arose
// from the earlier `active` name and why the schema conforms rather
// than the DB being dropped and recreated.
citySchema.index({ isActive: 1 }, { name: 'is_active' });

// GeoJSON index for radius queries. Phase 7 provider matching uses
// `$near` / `$geoWithin` against `center` — those queries REQUIRE a
// 2dsphere index or they throw. Built here so the index is present
// the moment matching needs it.
citySchema.index({ center: '2dsphere' }, { name: 'center_2dsphere' });

// The admin list sort. Matches the exact compound sort in
// `admin-city.repository.ts` `listAdminCities`:
//
//     .sort({ countryCode: 1, isActive: -1, name: 1 })
//
// Without this index the sort runs in memory once the collection
// outgrows a page. With it, the sort is an indexed scan.
//
// NOT `sparse: true`. The field will be `required: true` after the
// transition slice, so the index should cover every document. A
// sparse index would skip documents where the field is null or
// absent, silently breaking equality matches on `countryCode` for
// any row the backfill missed — exactly the failure this index is
// supposed to catch, not mask.
citySchema.index(
  { countryCode: 1, isActive: -1, name: 1 },
  { name: 'country_code_active_name' },
);

// ─────────────────────────────────────────────────────────────────────────────
// Model export
//
// Re-registration guard against OverwriteModelError on Vercel warm
// invocations. See User.model.ts for the pattern rationale.
// ─────────────────────────────────────────────────────────────────────────────

export const City: CityModel =
  (mongoose.models.City as CityModel | undefined) ??
  model<CitySchema>('City', citySchema);