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
 * SCOPE — A CITY BELONGS TO EXACTLY ONE COUNTRY
 *
 *   `countryId` is required and immutable in practice (only the seed
 *   writes it). A city cannot be shared between countries — the
 *   compound index `{ countryId, slug }` allows two cities named
 *   "Springfield" in different countries, which is correct; the
 *   `slug` alone is therefore NOT globally unique.
 *
 * GEOJSON — `center` IS `[longitude, latitude]`
 *
 *   The `center.coordinates` array is a GeoJSON Point: `[lng, lat]`,
 *   NOT `[lat, lng]`. Dubai is `[55.2708, 25.2048]`, not
 *   `[25.2048, 55.2708]`. Getting this backwards silently puts the
 *   city in the ocean and produces nonsense distance queries.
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
 *   provider assignments.
 *
 * TIMEZONE — IANA STRING, NO VALIDATION
 *
 *   `timezone` holds an IANA identifier. It is deliberately typed as
 *   a string, not an enum: the list of valid IANA zones is
 *   version-dependent. The `Intl.DateTimeFormat` constructor will
 *   throw on an invalid zone at the point of use — that's the
 *   correct place for the check.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * countryCode AND countryName — WRITE-TIME DENORMALIZATION
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *   Both fields are snapshots of parent Country data, captured at
 *   City creation and (in practice) never updated afterward:
 *
 *     countryCode  -- the parent Country's ISO 3166-1 alpha-2 code
 *     countryName  -- the parent Country's display name
 *
 *   WHY THEY EXIST:
 *
 *     The admin list at `/admin/cities` groups cities by country
 *     and sorts the groups ALPHABETICALLY by NAME (Australia →
 *     Germany → Nepal → United Arab Emirates → United States).
 *
 *     Sorting by `countryId` clusters cities under the same parent
 *     correctly, but orders the GROUPS by ObjectId — effectively
 *     random.
 *
 *     Sorting by a joined field is not expressible in a single
 *     Mongo `.find()` — the join happens after the query, so
 *     there's nothing for the `.sort()` to key on. Denormalizing at
 *     write time makes the sort a plain indexed field sort.
 *
 *   WHY THEY ARE SAFE:
 *
 *     `Country.code` is IMMUTABLE (guarded by
 *     `COUNTRY_CODE_IMMUTABLE` in `admin-country.service.ts`). The
 *     code snapshot on a child cannot go stale.
 *
 *     `Country.name` is EDITABLE. This is the one trade-off in the
 *     design: a country rename leaves every child city displaying
 *     and sorting by the OLD name until
 *     `backfill-city-country-fields.ts` re-runs. That is acceptable
 *     because:
 *
 *       1. Country renames are a once-per-decade operation.
 *       2. The fix is one command, run once per rename.
 *       3. The alternative — a read-time join — cannot be sorted
 *          by, which is the whole reason we are here.
 *
 *     See `packages/shared-types/src/admin-city.ts` "countryCode IS
 *     DENORMALIZED AT WRITE TIME -- countryName IS NOT" for the
 *     earlier reasoning that this revision reverses. That docstring
 *     is updated in the same slice.
 *
 *   WHY THEY ARE OPTIONAL TODAY:
 *
 *     Both fields were added after the collection already had rows.
 *     The transition sequence for each:
 *
 *       1. This file declares the field as OPTIONAL.
 *       2. A backfill script populates existing rows.
 *       3. `createCity` starts setting the field on every new row.
 *       4. A follow-up slice flips the schema to `required: true`
 *          once both populations are verified.
 *
 *     Both fields are populated together by the same backfill script
 *     and the same `createCity` call. They flip to `required: true`
 *     in the same follow-up slice.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * INDEXES
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *   - { countryId: 1, slug: 1 } unique  → the primary lookup scope.
 *                                          Guarantees no two cities
 *                                          in the same country share
 *                                          a slug.
 *   - { countryId: 1 }                  → listCitiesByCountryId
 *   - { isActive: 1 }                   → every public read filters
 *                                          on this.
 *   - { center: '2dsphere' }            → radius queries (Phase 7
 *                                          provider matching).
 *   - { countryName: 1,
 *       isActive: -1,
 *       name: 1 }                       → the admin list sort (name
 *                                          ascending, active first,
 *                                          then city name).
 *   - { countryCode: 1,
 *       isActive: -1,
 *       name: 1 }                       → RETAINED BUT NO LONGER
 *                                          the primary sort key.
 *                                          The admin list sorts by
 *                                          `countryName` now; this
 *                                          index is kept so a
 *                                          future sort-by-code
 *                                          feature (or the code
 *                                          chip's filter link)
 *                                          stays indexed. Costs
 *                                          ~10KB, zero query time
 *                                          unless used.
 *
 *   Built explicitly by `seed-geo.ts` and
 *   `backfill-city-country-fields.ts` via `City.createIndexes()`.
 *   `autoIndex: false` in production means Mongoose does NOT build
 *   them at boot — those scripts are the places that do.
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
          if (arr.length !== 2) {
            return false;
          }
          const [lng, lat] = arr as [number, number];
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
   * WRITE-TIME DENORMALIZED from the parent Country's `code`. Optional
   * during the transition window — see the file header "countryCode
   * AND countryName — WRITE-TIME DENORMALIZATION".
   */
  countryCode?: string;

  /**
   * Display name of the parent country at the moment of creation
   * ('United Arab Emirates', 'Nepal').
   *
   * WRITE-TIME DENORMALIZED from the parent Country's `name`. Optional
   * during the transition window — see the file header.
   *
   * PRIMARY USE: the admin list sort. The compound index
   * `{ countryName, isActive, name }` makes the alphabetical
   * country-group sort a single indexed scan.
   *
   * TRADE-OFF: `Country.name` is editable. A rename leaves child
   * cities with the OLD name until the backfill re-runs. Acceptable
   * — see the file header for the reasoning.
   */
  countryName?: string;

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
   * "local" to this city.
   */
  serviceRadiusKm: number;

  /**
   * IANA timezone identifier: 'Asia/Dubai', 'America/New_York'.
   */
  timezone: string;

  /**
   * Whether this city is visible to end users. Inactive cities are
   * hidden from every public read.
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
    // countryCode and countryName are both OPTIONAL at the schema
    // level during the transition window. See the file header
    // "countryCode AND countryName — WRITE-TIME DENORMALIZATION".
    //
    // The minlength/maxlength validators run ONLY when the field is
    // present — Mongoose skips string-length validators on null and
    // undefined values (unlike `required`, which fails on both).
    countryCode: {
      type: String,
      required: false,
      uppercase: true,
      trim: true,
      minlength: [2, 'countryCode must be exactly 2 characters'],
      maxlength: [2, 'countryCode must be exactly 2 characters'],
    },
    countryName: {
      type: String,
      required: false,
      trim: true,
      minlength: [1, 'countryName cannot be empty'],
      maxlength: [120, 'countryName must be 120 characters or fewer'],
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
      max: [500, 'serviceRadiusKm must be 500 or fewer'],
    },
    timezone: {
      type: String,
      required: [true, 'timezone is required'],
      trim: true,
      maxlength: [64, 'timezone must be 64 characters or fewer'],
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
// ─────────────────────────────────────────────────────────────────────────────

citySchema.index(
  { countryId: 1, slug: 1 },
  { unique: true, name: 'country_slug_unique' },
);

citySchema.index({ countryId: 1 }, { name: 'country' });

// NAME 'is_active' (not 'active') -- conforms to the index name that
// already exists in the live database. See the earlier
// IndexOptionsConflict this name resolved.
citySchema.index({ isActive: 1 }, { name: 'is_active' });

citySchema.index({ center: '2dsphere' }, { name: 'center_2dsphere' });

// The PRIMARY admin list sort as of this revision. Matches
// `admin-city.repository.ts` `listAdminCities`:
//
//     .sort({ countryName: 1, isActive: -1, name: 1 })
//
// Replaces the earlier `country_code_active_name` index as the
// primary key. NOT `sparse` -- the field will become `required:
// true` after the transition slice, and a sparse index would skip
// the very rows the backfill is meant to catch.
citySchema.index(
  { countryName: 1, isActive: -1, name: 1 },
  { name: 'country_name_active_name' },
);

// RETAINED -- no longer the primary sort key, but kept so that a
// future sort-by-code feature (or the `?countryId=` filter link
// built from the code chip) stays indexed. Costs ~10KB, zero query
// time unless used.
citySchema.index(
  { countryCode: 1, isActive: -1, name: 1 },
  { name: 'country_code_active_name' },
);

// ─────────────────────────────────────────────────────────────────────────────
// Model export
// ─────────────────────────────────────────────────────────────────────────────

export const City: CityModel =
  (mongoose.models.City as CityModel | undefined) ??
  model<CitySchema>('City', citySchema);