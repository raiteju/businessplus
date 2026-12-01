/**
 * Geographic contracts — countries, cities, coordinates, and addresses.
 *
 * Every request in the platform carries a resolved `GeoContext`. This
 * file defines that context's shape and the underlying data models.
 *
 * DESIGN DECISIONS:
 *
 * 1. Multi-city, single tenant (Model A).
 *    We are NOT a white-label platform serving many brands. We are one
 *    brand (BusinessPlus) serving many cities. Therefore:
 *      - No `tenantId` field anywhere.
 *      - Every city-scoped query is filtered by `cityId`.
 *      - Every index is compound-prefixed with `cityId`.
 *
 * 2. Coordinates use GeoJSON order: [longitude, latitude].
 *    This is a common source of bugs because most mapping tools
 *    (Google Maps, Apple Maps) display latitude first. But MongoDB's
 *    2dsphere index — which we use for the 3-Match algorithm — requires
 *    GeoJSON order: [lng, lat]. We follow MongoDB's convention here.
 *
 * 3. Currency lives on Country, not City.
 *    All cities in the UAE use AED. All cities in the US use USD. If
 *    we ever have a country with mixed currencies (unlikely), we'd
 *    override at the city level. For now, country is the source.
 *
 * 4. Addresses are per-user and per-city.
 *    A user can save multiple addresses ("Home", "Office") but each
 *    address belongs to exactly one city. This is what makes the
 *    "Select Job Location" screen work — the user picks from their
 *    saved addresses, and we know the city for filtering.
 *
 * 5. Country skylines are a per-country decorative asset.
 *    Each active country may carry a `skylinePublicId` pointing to a
 *    Cloudinary-hosted skyline silhouette (typically an SVG). The
 *    marketing hero band renders this silhouette on every city in
 *    the country, giving each market a local visual signature while
 *    keeping one image per country. See "Country.skylinePublicId"
 *    below for the full rationale.
 */

import type { CurrencyCode } from './currency';

// ─────────────────────────────────────────────────────────────
// GeoJSON coordinates
// ─────────────────────────────────────────────────────────────

/**
 * A single point on Earth, in GeoJSON order.
 *
 * The tuple is `[longitude, latitude]` — NOT `[latitude, longitude]`.
 * This matters because MongoDB's `2dsphere` index and `$near` operator
 * expect this exact order. Getting it wrong means your "nearby
 * providers" query returns results from the other side of the planet.
 *
 * Longitude range: -180 to 180 (east is positive)
 * Latitude range:  -90 to 90   (north is positive)
 *
 * Example — Dubai city center:
 *   [55.2708, 25.2048]
 *     │        │
 *     │        └── latitude  (25.2°N)
 *     └─────────── longitude (55.3°E)
 */
export type GeoPoint = readonly [longitude: number, latitude: number];

// ─────────────────────────────────────────────────────────────
// Country
// ─────────────────────────────────────────────────────────────

/**
 * A country the platform serves.
 *
 * Countries are seeded, not user-created. An admin can add a new one
 * when the platform expands to a new market, but end users can't
 * create countries on the fly.
 */
export interface Country {
  readonly id: string;

  /**
   * ISO 3166-1 alpha-2 country code, uppercase.
   *
   * 'AE' — United Arab Emirates
   * 'US' — United States
   * 'NP' — Nepal
   *
   * Uppercase by convention. The API validator enforces this.
   */
  readonly code: string;

  /**
   * Human-readable English name. This is the canonical display name;
   * localized names live in a future `i18n` layer, not here.
   */
  readonly name: string;

  /**
   * The default currency for all cities in this country.
   *
   * UAE → AED, US → USD, Nepal → NPR.
   *
   * If a specific city ever needs a different currency (not planned),
   * we'd add a city-level override. For now, country is authoritative.
   */
  readonly currency: CurrencyCode;

  /**
   * URL-safe identifier. `'united-arab-emirates'` → `/countries/united-arab-emirates`.
   * Kept lowercase, hyphenated, no spaces.
   */
  readonly slug: string;

  /**
   * Cloudinary public ID for the country's skyline silhouette.
   *
   * A single decorative image — typically an SVG silhouette (Burj
   * Khalifa for AE, Everest ridge for NP, Manhattan skyline for US,
   * CN Tower / Rockies for CA) — that the marketing hero band renders
   * as its base layer on every page of every city in this country.
   *
   * WHY PER-COUNTRY, NOT PER-CITY:
   *   Cities within a country share a visual identity. Dubai, Abu
   *   Dhabi, and Sharjah all read as "UAE". Duplicating a near-
   *   identical silhouette per city would mean N uploads to maintain
   *   when the art is refreshed, for a distinction no visitor would
   *   recognize. One image per country, N cities served.
   *
   * WHY A DECORATIVE LAYER, NOT A BANNER:
   *   Banners (`Banner` in catalog.ts) are scheduled advertising
   *   placements — many per slot, time-windowed, priority-sorted,
   *   owned by marketing campaigns. The skyline is permanent identity
   *   art, one per country, owned by platform design. Mixing them into
   *   one collection would force the banner model to grow a
   *   `countryId` axis it has no other use for, and would make
   *   "expire this ad" and "refresh our skyline" the same operation.
   *   They are separate concerns; they live on separate documents.
   *
   * WHY ON Country, NOT A SEPARATE COLLECTION:
   *   `GeoContext.country` is already attached to every request by the
   *   geo middleware. Putting the skyline here means the hero reads
   *   `geo.country.skylinePublicId` with zero extra fetches — no join,
   *   no second read, no cache to invalidate separately. A
   *   `country_assets` collection would add a hop for a single image
   *   and delay the read path while offering no current benefit.
   *
   * FORMAT IS NOT DECLARED HERE:
   *   The wire carries a public ID string. Whether the underlying
   *   asset is SVG, PNG, or WebP is a delivery detail decided by the
   *   renderer (`HeroSkyline.tsx` on the web side), which inspects
   *   the file extension on the public ID and picks the appropriate
   *   Cloudinary URL branch. An SVG silhouette wants no transform
   *   flags; a raster skyline wants `w_1920` and quality. Keeping the
   *   DTO format-agnostic means changing the asset type later is a
   *   reupload, not a schema migration.
   *
   * NULL MEANS "NO SKYLINE YET":
   *   Countries backfilled before this field existed (and any future
   *   country enabled before its art is ready) carry `null`. The
   *   `HeroSkyline` component renders nothing in that case — the
   *   hero band shows only its plain background, which is a valid
   *   (if visually plainer) state. There is no fallback to another
   *   country's skyline; a Canadian visitor seeing the Dubai skyline
   *   would be worse than seeing no skyline at all.
   */
  readonly skylinePublicId: string | null;

  /**
   * Whether the country is currently accepting new traffic.
   *
   * Setting this to `false` hides the country from the geo-selector
   * and forces traffic from its IPs to the global default. Useful for
   * staged rollouts or regulatory pauses without deleting data.
   */
  readonly isActive: boolean;
}

// ─────────────────────────────────────────────────────────────
// City
// ─────────────────────────────────────────────────────────────

/**
 * A city the platform operates in.
 *
 * The `center` field is critical: it's the point from which distance
 * is measured for the 3-Match algorithm. A provider in Dubai is
 * "nearby" a job in Dubai if the distance from the job's coordinates
 * to the provider's coordinates is within `serviceRadiusKm`.
 *
 * The `serviceRadiusKm` is city-specific because city sizes vary
 * wildly. Dubai is compact; NYC is sprawling; Kathmandu is dense.
 * A fixed radius would be wrong for at least two of the three.
 */
export interface City {
  readonly id: string;

  /**
   * The country this city belongs to. Used to fetch the currency
   * and to group cities in the admin UI.
   */
  readonly countryId: string;

  /**
   * Human-readable English name. 'Dubai', 'Abu Dhabi', 'Kathmandu',
   * 'New York City'. Localized names ('دبي', 'काठमाडौं') come later.
   */
  readonly name: string;

  /**
   * URL-safe identifier used in routes and SEO slugs:
   * `/services/kitchen-cleaning-in-dubai`.
   */
  readonly slug: string;

  /**
   * The geographic center of the city, in GeoJSON order.
   *
   * Used as the origin point for `$near` queries. When a job is
   * posted, we sort providers by distance from the job's actual
   * coordinates (not from this center) — but this center is what
   * defines what "in Dubai" means for filtering.
   */
  readonly center: GeoPoint;

  /**
   * The maximum distance (in kilometers) from `center` within which
   * a provider is considered "in this city" for matching purposes.
   *
   * Dubai:     ~60 km
   * Abu Dhabi: ~90 km
   * NYC:       ~50 km
   * Kathmandu: ~25 km
   *
   * Tuned per city based on urban sprawl and provider density.
   */
  readonly serviceRadiusKm: number;

  /**
   * Timezone in IANA format. Used for:
   *   - Displaying "2 hours ago" timestamps correctly.
   *   - Scheduling notification digests at a reasonable hour.
   *   - Business-hours logic ("respond within 4 working hours").
   *
   * Examples: 'Asia/Dubai', 'Asia/Kathmandu', 'America/New_York'.
   */
  readonly timezone: string;

  /**
   * Whether the city is currently live on the platform.
   *
   * A city with `isActive: false`:
   *   - Does not appear in the city switcher.
   *   - Is not matched by IP-based geo resolution.
   *   - Is hidden from service listings.
   *   - Still has all its data intact (safe to re-enable).
   *
   * This is how we soft-launch a new city without deleting it later.
   */
  readonly isActive: boolean;
}

// ─────────────────────────────────────────────────────────────
// GeoContext (attached to every request)
// ─────────────────────────────────────────────────────────────

/**
 * The resolved geographic context for the current request.
 *
 * Attached to `req.geo` by the `geoContext` middleware. Every
 * city-aware query in the codebase reads this — never re-parses
 * headers, never re-queries the database for the city.
 *
 * The middleware resolution order (documented once, here):
 *   1. Explicit `?city=<slug>` query param   (user clicked "Change City")
 *   2. `X-City-Id` header                    (mobile app persistent selection)
 *   3. User's default saved address          (if authenticated)
 *   4. Vercel's `X-Vercel-IP-City` header    (automatic detection)
 *   5. Vercel's `X-Vercel-IP-Country` → default city in that country
 *   6. `PlatformConfig.defaultCityId`        (global fallback)
 *
 * Because of the final fallback, `city` is never null. Every request
 * has a city. If someone hits the API with a bogus IP and no
 * override, they get the platform's default city — which is exactly
 * how Amazon works.
 */
export interface GeoContext {
  /**
   * The resolved city. Never null — falls back to `PlatformConfig.defaultCityId`.
   */
  readonly city: City;

  /**
   * The resolved country, denormalized for convenience.
   *
   * Would normally be derivable from `city.countryId`, but we include
   * it here so downstream code doesn't have to do a second lookup
   * on every request. It's cheap at write time and saves a DB call
   * on the hot path.
   *
   * Carries `skylinePublicId` — the marketing hero reads it from
   * here with no additional fetch. See `Country.skylinePublicId`.
   */
  readonly country: Country;

  /**
   * Where the city came from. Useful for logging, analytics, and
   * debugging "why is this user seeing Kathmandu jobs?"
   */
  readonly source: GeoResolutionSource;

  /**
   * When the user is being served the fallback city (because we
   * couldn't detect their actual location), this is `true`. The
   * frontend can display a subtle "Showing results for Dubai. Change
   * city?" prompt based on this flag.
   */
  readonly isFallback: boolean;

  /**
   * The raw IP that was used for geo resolution, if any. Useful for
   * debugging geo-related bugs and for fraud detection.
   *
   * Privacy note: this is NOT stored in the database. It only lives
   * on the request object for the duration of the request.
   */
  readonly resolvedFromIp: string | null;
}

/**
 * How the current request's city was determined.
 *
 * Each value maps to one step in the resolution chain documented
 * above `GeoContext`.
 */
export type GeoResolutionSource =
  | 'query_param'     // Explicit ?city= in URL
  | 'header'          // X-City-Id header (mobile app)
  | 'user_default'    // Authenticated user's saved default address
  | 'ip_city'         // Detected from IP → exact city match
  | 'ip_country'      // Detected from IP → country → default city
  | 'platform_default'; // Global fallback

// ─────────────────────────────────────────────────────────────
// Address
// ─────────────────────────────────────────────────────────────

/**
 * A saved address belonging to a user.
 *
 * Addresses are the intermediate step between "user's location" and
 * "job location." When a customer posts a job, they either pick an
 * existing saved address or create a new one. The job request then
 * references the address, and matching runs against the address's
 * coordinates.
 *
 * The structure reflects how addresses actually work in our four
 * target markets:
 *   - UAE: street address + building name + apt/unit (Western style)
 *   - Nepal: district + area + landmark-based descriptions
 *   - USA: street number + street name + apt + zip
 *
 * We use a generic field set that maps to all three. If a market ever
 * needs something radically different, we add a `countrySpecificFields`
 * map — but we're not there yet, and YAGNI.
 */
export interface Address {
  readonly id: string;

  /**
   * The owner. Only this user (and admins) can view or modify it.
   */
  readonly userId: string;

  /**
   * A user-supplied label like 'Home', 'Office', 'Mum's place'.
   * Optional — if absent, UI shows the street address as the label.
   */
  readonly label: string | null;

  /**
   * Street address: number + street name in the US, or the primary
   * address line in the UAE/Nepal. This is the minimum required to
   * identify a location.
   */
  readonly streetAddress: string;

  /**
   * Building name. Common in the UAE ('Burj Views Tower A') and often
   * used in Nepal where street numbering is inconsistent. Optional
   * because not every address has one.
   */
  readonly buildingName: string | null;

  /**
   * Apartment, unit, or villa number. Optional for the same reason.
   */
  readonly aptNo: string | null;

  /**
   * The city this address belongs to.
   *
   * A user can have addresses in multiple cities (e.g., someone living
   * in Dubai with a business address in Abu Dhabi). The city is
   * resolved on save, not on read — this makes geo-filtering simple
   * (`Address.find({ cityId, userId })`).
   */
  readonly cityId: string;

  /**
   * Display name of `cityId`, joined on read so UIs never show a raw
   * ObjectId. Empty string if the city row cannot be found.
   */
  readonly cityName: string;

  /**
   * The exact geographic coordinates of this address.
   *
   * Obtained by geocoding the address string (Phase 3). This is what
   * the 3-Match algorithm uses to find nearby providers — more precise
   * than the city's center point.
   *
   * If geocoding fails (bad address string, API quota, etc.), we fall
   * back to the city's center. The `geocoded` flag below records
   * whether that fallback happened.
   */
  readonly geoPoint: GeoPoint;

  /**
   * `true` if `geoPoint` was derived from the actual address string.
   * `false` if we fell back to the city's center point because
   * geocoding failed.
   *
   * Used by the matching algorithm to slightly deprioritize jobs whose
   * location is only known at city-precision. A provider isn't going
   * to drive 40 km to a vague address without knowing more.
   */
  readonly geocoded: boolean;

  /**
   * Whether this is the user's default address. Exactly one address
   * per user can be default. Setting a new default clears the flag
   * on any previously-default address (transactional in the service
   * layer).
   *
   * The default address is what the geo middleware uses at step 3 of
   * the resolution chain.
   */
  readonly isDefault: boolean;

  readonly createdAt: string;
  readonly updatedAt: string;
}

// ─────────────────────────────────────────────────────────────
// Input DTOs
// ─────────────────────────────────────────────────────────────

/**
 * Request body for `POST /addresses` and `PUT /addresses/:id`.
 *
 * Note: `geoPoint` is intentionally absent. The client does not send
 * coordinates — the server geocodes the address string. This prevents
 * clients from spoofing coordinates to game the matching algorithm.
 */
export interface AddressInput {
  readonly label?: string;
  readonly streetAddress: string;
  readonly buildingName?: string;
  readonly aptNo?: string;
  readonly cityId: string;
  readonly isDefault?: boolean;
}