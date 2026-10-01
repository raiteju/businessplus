/**
 * @businessplus/api -- CityCatalog model
 *
 * Mongoose schema and model for the `city_catalog` collection. The
 * catalog is REFERENCE DATA -- a snapshot of the GeoNames
 * cities15000 dump (~25,000 places worldwide, population >=
 * 15,000). It is the searchable candidate pool an admin draws from
 * when adopting a new market.
 *
 * ---------------------------------------------------------------------
 * CATALOG vs. CITY -- WHY THIS IS A SEPARATE COLLECTION
 * ---------------------------------------------------------------------
 *
 *   `cities` (the City model) holds the ADOPTED MARKETS the
 *   platform actually operates in. Every row is a business object
 *   referenced by provider profiles, quotations, and price
 *   snapshots. It is small (4 rows today) and admin-writable over
 *   HTTP.
 *
 *   `city_catalog` (this model) holds the REFERENCE LIST of every
 *   place in the world above the population threshold. Every row
 *   is a candidate. It is large (~25,000 rows), read-only over
 *   HTTP, and written ONLY by `seed-city-catalog.ts`.
 *
 *   Same word in English ("city"), two different concepts in the
 *   system. Keeping them in separate collections gives us:
 *
 *     1. Re-seed safety. Re-running the seed UPSERTS `city_catalog`
 *        by `geonameId` and NEVER touches `cities`. Every
 *        provider, quotation, and price snapshot keeps working.
 *
 *     2. Query clarity. "Which places exist?" queries the catalog.
 *        "Which markets do we operate in?" queries cities. A
 *        single collection would blur both.
 *
 *     3. Index shape. The catalog needs a `{ countryCode,
 *        population }` index for the picker. Cities needs
 *        `{ countryId, slug }` for uniqueness. Different shapes,
 *        different collections.
 *
 * ---------------------------------------------------------------------
 * THE COLLECTION IS RE-SEEDABLE; ADOPTED MARKETS ARE NOT
 * ---------------------------------------------------------------------
 *
 *   `seed-city-catalog.ts` uses `bulkWrite` with `updateOne` +
 *   `upsert: true` operations, keyed on `geonameId`. The upsert
 *   makes the seed IDEMPOTENT -- running it twice against the same
 *   dump produces the same collection state. Running it against a
 *   NEWER dump updates changed rows in place; rows that were
 *   removed from GeoNames stay (we do NOT delete on re-seed, since
 *   an adopted city may still reference a now-deprecated catalog
 *   row).
 *
 *   The `cities` collection is never touched by the seed script.
 *   Adopting a catalog row copies a subset of its fields into a
 *   new City document; the two diverge immediately after creation
 *   and never re-synchronize. That is by design -- the adopted
 *   city is a business object with admin-editable radius,
 *   timezone, and slug; the catalog row remains a fixed
 *   reference.
 *
 * ---------------------------------------------------------------------
 * WHY alternateNames IS NOT STORED
 * ---------------------------------------------------------------------
 *
 *   GeoNames ships an `alternate names` column that can contain
 *   dozens of entries per row (translations, historical names,
 *   colloquial spellings). It is genuinely useful for search --
 *   a Greek user searching "Αθήνα" should find Athens.
 *
 *   We deliberately do NOT store it in v1:
 *
 *     1. Size. Average row grows by ~30-50 strings; the collection
 *        grows from ~8 MB to ~30+ MB. Every search query drags the
 *        array into memory.
 *
 *     2. Coverage. The 95% case is name-based search in the
 *        operator's own language. Alternate-name search is an
 *        edge case that does not justify the storage cost today.
 *
 *     3. Re-seed safety. Adding the field later is a schema
 *        addition + re-run of `seed-city-catalog.ts` against the
 *        same dump. Zero risk -- the upsert-by-geonameId handles
 *        it.
 *
 *   Tracked as a future enhancement. When it lands, a text index
 *   spanning `name` + `asciiName` + `alternateNames` becomes the
 *   search index.
 *
 * ---------------------------------------------------------------------
 * WHY center IS [longitude, latitude] -- THE ORDERING TRAP
 * ---------------------------------------------------------------------
 *
 *   GeoNames stores coordinates as two columns: LATITUDE first
 *   (column 5 of the dump), LONGITUDE second (column 6). GeoJSON
 *   -- and this schema -- use the OPPOSITE order: `[longitude,
 *   latitude]`.
 *
 *   The seed script swaps these at parse time. By the time a
 *   document reaches this schema, the value is already in the
 *   correct order. The `geoPointSchema` validator below enforces
 *   the coordinate RANGES but cannot enforce the ORDER (both
 *   numbers are valid in isolation). The discipline lives in the
 *   seed script's parse step and in the file comment there.
 *
 *   Same trap documented in `City.model.ts` and `CityForm.tsx`.
 *   Getting it wrong silently puts the point in the ocean and
 *   produces nonsense distance results -- which is why the swap is
 *   asserted by a single test in the seed script.
 *
 * ---------------------------------------------------------------------
 * WHY admin1Name IS DENORMALIZED
 * ---------------------------------------------------------------------
 *
 *   GeoNames ships `admin1Code` (a short region code) in the
 *   cities15000 dump but NOT the human-readable region name. The
 *   name lives in a SEPARATE dump (`admin1CodesASCII.txt`) that
 *   we have not adopted.
 *
 *   The seed script denormalizes `admin1Name` for the small set of
 *   countries the platform currently supports (AE, US, NP, DE,
 *   AU, AX) using an inlined mapping. For other countries,
 *   `admin1Name` is null and the picker falls back to rendering
 *   just the code.
 *
 *   Both fields are stored so the wire contract can expose both
 *   and the client can pick the best available disambiguator
 *   without branching on availability. See
 *   `shared-types/src/city-catalog.ts` "WHY admin1Code AND
 *   admin1Name ARE BOTH PRESENT".
 *
 * ---------------------------------------------------------------------
 * WHY timezone AND population ARE NULLABLE
 * ---------------------------------------------------------------------
 *
 *   The GeoNames dump is community-maintained and NOT 100%
 *   complete:
 *
 *     - `timezone` is absent for ~2% of rows. When absent, the
 *       admin form falls back to the parent country's default
 *       timezone (a field on the Country model to be added in a
 *       future slice).
 *
 *     - `population` is absent for many smaller places. When
 *       absent, the picker omits the population from its
 *       disambiguation label.
 *
 *   Null is the honest representation. A `0` would lie ("this
 *   place has zero people") and would collide with a legitimate
 *   census report of 0 for a disputed or uninhabited area.
 *
 * ---------------------------------------------------------------------
 * INLINE geoPointSchema -- WHY NOT SHARED WITH City.model.ts
 * ---------------------------------------------------------------------
 *
 *   This file duplicates the `GeoPointSubdoc` interface and the
 *   `geoPointSchema` sub-schema declared inline in
 *   `City.model.ts`. The duplication is deliberate.
 *
 *   `City.model.ts`'s header documents the extraction rule as
 *   follows: "Defined inline rather than in a shared
 *   `geo.schema.ts` because City is the only model currently
 *   using a GeoJSON field. When a second consumer appears
 *   (provider service areas, if they become polygons), extract.
 *   Two is a coincidence; three is a pattern."
 *
 *   The "three is a pattern" rule is the more specific guidance in
 *   that header and it overrides the more general "when a second
 *   consumer appears" sentence. We are at TWO consumers today
 *   (City, CityCatalog). The third -- a plausible provider
 *   service-area polygon, or a future Address with a GeoJSON
 *   centroid -- is when the extraction earns its keep.
 *
 *   Until then, the ~40-line duplication is cheaper than a
 *   `geo.schema.ts` module with two consumers. Extraction at the
 *   third consumer is a mechanical refactor: create the module,
 *   swap two imports, delete two inline copies. Tracked as owed
 *   follow-up.
 *
 * ---------------------------------------------------------------------
 * WHY NO 2dsphere INDEX ON center
 * ---------------------------------------------------------------------
 *
 *   `City.model.ts` declares a `2dsphere` index on `center` because
 *   the matching engine runs `$near` / `$geoWithin` queries against
 *   it. The catalog has no such query: the picker searches by
 *   `countryCode` + name prefix, never by proximity. Storing the
 *   coordinates without a spatial index saves index build time
 *   during seed and index memory at rest.
 *
 *   If a future feature wants "nearest catalog city to these
 *   coordinates" (e.g. a Mapbox-click-to-fill UX), we add the
 *   index then. One line, one re-run of `createIndexes()`.
 *
 * ---------------------------------------------------------------------
 * Indexes
 * ---------------------------------------------------------------------
 *
 *   - { geonameId: 1 }              unique. The upsert key for the
 *                                    seed script. Also the FK a
 *                                    client uses to cross-reference
 *                                    a data issue with GeoNames.
 *
 *   - { countryCode: 1,
 *       population: -1 }             compound. The picker's
 *                                    initial state: "top N cities
 *                                    in country X by population".
 *                                    Also covers `{ countryCode }`
 *                                    alone via prefix.
 *
 *   - { countryCode: 1,
 *       name: 1 }                    compound. Scopes the
 *                                    name-prefix search to a
 *                                    country and lets Mongo avoid
 *                                    a full-collection scan on the
 *                                    regex.
 *
 *   Built explicitly by `seed-city-catalog.ts` via
 *   `CityCatalog.createIndexes()`. `autoIndex: false` in production
 *   means Mongoose does NOT build them at boot -- the seed is the
 *   one place that does.
 *
 * ESM import note:
 *   See User.model.ts. Access `models` via the default mongoose
 *   import; the named export type-checks but throws under the real
 *   ESM loader.
 */

import mongoose, {
  model,
  Schema,
  type HydratedDocument,
  type Model,
  type Types,
} from 'mongoose';

// ─────────────────────────────────────────────────────────────────────────────
// Sub-schema: GeoPoint
//
// GeoJSON Point -- `coordinates: [longitude, latitude]`. See the file
// header "WHY center IS [longitude, latitude]" for the ordering trap.
//
// Value object -- no identity. `_id: false`.
//
// Intentionally duplicated from City.model.ts. See the file header
// "INLINE geoPointSchema -- WHY NOT SHARED WITH City.model.ts" for
// the extraction rule.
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
        message: 'type must be "Point" -- only GeoJSON Points are supported',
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
          //   longitude in [-180, 180]
          //   latitude  in [-90, 90]
          // Values outside these ranges are silently accepted by
          // Mongo but produce broken distance results, so we reject
          // them here.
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
          'center.coordinates must be [longitude, latitude] with ' +
          'longitude in [-180, 180] and latitude in [-90, 90]',
      },
    },
  },
  { _id: false },
);

// ─────────────────────────────────────────────────────────────────────────────
// Document interface
// ─────────────────────────────────────────────────────────────────────────────

export interface CityCatalogSchema {
  /** MongoDB primary key. Serialized to CityCatalogEntry.id at the wire boundary. */
  _id: Types.ObjectId;

  /**
   * GeoNames stable identifier. Unique across the collection and
   * stable across re-seeds -- the upsert key. See the file header
   * "THE COLLECTION IS RE-SEEDABLE".
   */
  geonameId: number;

  /**
   * Display name in UTF-8 ('Kathmandu', 'Munchen', 'New York City').
   * Prefilled into the city form's `name` field on adoption.
   */
  name: string;

  /**
   * ASCII-normalized form of the name, from GeoNames column 3.
   * Search-only -- the picker matches against both `name` and
   * `asciiName` (case-insensitive) so a user typing 'Munchen'
   * finds a row whose `name` is 'Munchen' (with umlaut) after
   * normalization. Not displayed.
   */
  asciiName: string;

  /**
   * ISO 3166-1 alpha-2 country code, uppercase ('NP', 'AE', 'US').
   * Scopes the row to a country -- the same code the Country model
   * carries. Stored uppercase via the schema's `uppercase: true`
   * so a seed script that forgets to normalize cannot create a
   * duplicate row.
   */
  countryCode: string;

  /**
   * GeoNames admin1 code -- the state / province / region
   * identifier. Null when GeoNames has no admin1 assignment for
   * the row (rare). Used for slug collision auto-suffixing and for
   * disambiguation.
   */
  admin1Code: string | null;

  /**
   * Human-readable name of the admin1 region ('Bagmati',
   * 'California'). Denormalized at seed time from a small inlined
   * mapping for supported countries. Null when unavailable. See
   * the file header "WHY admin1Name IS DENORMALIZED".
   */
  admin1Name: string | null;

  /**
   * Geographic center, in GeoJSON order: `[longitude, latitude]`.
   * See the file header for the ordering trap.
   */
  center: GeoPointSubdoc;

  /**
   * IANA timezone identifier ('Asia/Kathmandu'). Null when the
   * GeoNames row omits it. See the file header "WHY timezone AND
   * population ARE NULLABLE".
   */
  timezone: string | null;

  /**
   * Population from GeoNames. Null when the row omits it. Used for
   * sort priority and disambiguation labels.
   */
  population: number | null;

  /** Auto-populated by Mongoose `timestamps: true`. */
  createdAt: Date;

  /** Auto-populated by Mongoose `timestamps: true`. */
  updatedAt: Date;
}

export type CityCatalogDocument = HydratedDocument<CityCatalogSchema>;
export type CityCatalogModel = Model<CityCatalogSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Schema definition
// ─────────────────────────────────────────────────────────────────────────────

const cityCatalogSchema = new Schema<CityCatalogSchema>(
  {
    geonameId: {
      type: Number,
      required: [true, 'geonameId is required'],
      min: [1, 'geonameId must be a positive integer'],
      validate: {
        validator: (v: number): boolean => Number.isInteger(v),
        message: 'geonameId must be an integer',
      },
    },
    name: {
      type: String,
      required: [true, 'name is required'],
      trim: true,
      minlength: [1, 'name cannot be empty'],
      maxlength: [200, 'name must be at most 200 characters'],
    },
    asciiName: {
      type: String,
      required: [true, 'asciiName is required'],
      trim: true,
      minlength: [1, 'asciiName cannot be empty'],
      maxlength: [200, 'asciiName must be at most 200 characters'],
    },
    countryCode: {
      type: String,
      required: [true, 'countryCode is required'],
      uppercase: true,
      trim: true,
      minlength: [2, 'countryCode must be exactly 2 characters'],
      maxlength: [2, 'countryCode must be exactly 2 characters'],
    },
    admin1Code: {
      type: String,
      default: null,
      trim: true,
      maxlength: [20, 'admin1Code must be at most 20 characters'],
    },
    admin1Name: {
      type: String,
      default: null,
      trim: true,
      maxlength: [120, 'admin1Name must be at most 120 characters'],
    },
    center: {
      type: geoPointSchema,
      required: [true, 'center is required'],
    },
    timezone: {
      type: String,
      default: null,
      trim: true,
      maxlength: [64, 'timezone must be at most 64 characters'],
      // No enum -- the IANA list is version-dependent. See the City
      // model header for the same decision.
    },
    population: {
      type: Number,
      default: null,
      min: [0, 'population must be >= 0'],
      validate: {
        validator: (v: number | null): boolean =>
          v === null || Number.isInteger(v),
        message: 'population must be an integer or null',
      },
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: 'city_catalog',
    toJSON: {
      virtuals: true,
    },
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Indexes
//
// Every index here serves a specific query. See the file header
// "Indexes" section for the mapping.
//
// With `autoIndex: false` in production, these are built once by
// `seed-city-catalog.ts` via `CityCatalog.createIndexes()`. Adding
// an index here means re-running the seed or calling
// `createIndexes()` manually -- Mongoose will NOT build it at boot.
// ─────────────────────────────────────────────────────────────────────────────

// The upsert key for the seed script, AND the external stable
// identifier a client uses to cross-reference a data issue with
// GeoNames. Unique because two places with the same geonameId would
// indicate a data-integrity failure in the dump or a bug in the
// seed's parse step.
cityCatalogSchema.index(
  { geonameId: 1 },
  { unique: true, name: 'geonameId_unique' },
);

// The picker's initial-state query: "top N cities in country X by
// population descending". Also covers `{ countryCode }` alone via
// prefix.
cityCatalogSchema.index(
  { countryCode: 1, population: -1 },
  { name: 'country_population_desc' },
);

// The picker's name-prefix search: scopes the regex to a country and
// lets Mongo avoid a full-collection scan. The regex itself cannot
// use the index (no case-insensitive collation), but the
// countryCode prefix does, and the collection is small enough that
// scanning one country's rows (max ~2,800 for India) is trivial.
cityCatalogSchema.index(
  { countryCode: 1, name: 1 },
  { name: 'country_name' },
);

// ─────────────────────────────────────────────────────────────────────────────
// Model export
//
// Re-registration guard against OverwriteModelError on Vercel warm
// invocations. See User.model.ts for the pattern rationale.
// ─────────────────────────────────────────────────────────────────────────────

export const CityCatalog: CityCatalogModel =
  (mongoose.models.CityCatalog as CityCatalogModel | undefined) ??
  model<CityCatalogSchema>('CityCatalog', cityCatalogSchema);