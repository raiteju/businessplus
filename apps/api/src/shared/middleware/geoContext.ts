/**
 * @businessplus/api — Geo context middleware
 *
 * Resolves the geographic context for the current request and attaches
 * it to `req.geo`. Every city-aware downstream consumer (matching,
 * quotes, catalog, admin filters) reads `req.geo` — never re-parses
 * Vercel headers, never re-queries the DB for the city.
 *
 * Resolution chain (mirrors shared-types/src/geo.ts):
 *   1. `?city=<slug>` query param     → source 'query_param'
 *   2. `x-city-id` header              → source 'header'
 *   3. Authenticated user's default    → source 'user_default'
 *      saved address
 *   4. `x-vercel-ip-city` header       → source 'ip_city'
 *   5. `x-vercel-ip-country` header    → source 'ip_country'
 *      → default city in that country
 *   6. Platform default slug           → source 'platform_default'
 *
 * This file OWNS steps 1, 2, 4, 5, 6 (the header/param parsing) and
 * DELEGATES steps 3 and the "hit the DB to find a matching City/Country
 * document" work to an injected resolver.
 *
 * WHY DEPENDENCY INJECTION:
 *   This file is Phase 3, File 4. `geo.repository.ts` (File 6) and
 *   `geo.service.ts` (File 7) do not exist yet — and even once they do,
 *   importing them here would create a load-order dependency from
 *   middleware back into a feature module. The middleware is a transport
 *   layer concern (parse headers, attach to req); the resolver is a
 *   domain concern (find the City document). Splitting them via a
 *   factory keeps both testable in isolation and lets `routes/index.ts`
 *   (File 14) own the wiring.
 *
 * WHAT THIS FILE DOES NOT DO:
 *   - Does not import any Mongoose model. No DB access here at all.
 *   - Does not require authentication. Mount it AFTER
 *     `optionalAuthenticate` on any router that wants step 3 to work;
 *     if `req.user` is absent, step 3 is skipped silently.
 *   - Does not cache. Cache lives in the resolver (geo.service.ts),
 *     keyed by the resolution input, using GEO_CACHE_TTL_SECONDS.
 *
 * MOUNTING:
 *   Public routers may mount this middleware without auth. Authenticated
 *   routers should mount `optionalAuthenticate` BEFORE this middleware
 *   so that `req.user` is available for step 3.
 *
 *   Example (routes/index.ts, Phase 3 File 14):
 *     router.use(optionalAuthenticate, geoContext);
 *
 *   Or per-router, if some feature doesn't want geo overhead:
 *     router.use('/quotes', optionalAuthenticate, geoContext, quoteRouter);
 */

import { CITY_ID_HEADER } from '@businessplus/shared-config';

import type { Request, RequestHandler } from 'express';
import type { GeoContext, GeoResolutionSource } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Local fallback
//
// TODO(Phase 13): replace with `PlatformConfig.defaultCitySlug` once the
// PlatformConfig document and its cache land. Until then, hardcoded as
// the seeded launch city. Do NOT read from env here — env is validated
// in config/env.ts and must not grow a geo concern.
// ─────────────────────────────────────────────────────────────────────────────

const DEFAULT_CITY_SLUG_FALLBACK = 'dubai';

// ─────────────────────────────────────────────────────────────────────────────
// Vercel header parsing
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The three geo-relevant headers Vercel attaches to every edge request.
 *
 * All three are optional from our perspective: a request from a
 * non-Vercel environment (local dev, curl from localhost, an
 * integration test) simply won't have them, and the chain falls
 * through to the platform default. Vercel URL-encodes header values
 * (city names with spaces, non-ASCII characters), so consumers must
 * decode before use.
 */
export interface VercelGeoHeaders {
  readonly ipCity: string | null;
  readonly ipCountry: string | null;
  readonly ipCountryRegion: string | null;
}

/**
 * Read Vercel's geo headers from the request. Returns null for any
 * header that is missing or empty after trim. Does NOT decode URL
 * encoding — callers that need the value for display should decode.
 * For matching against seeded city names, we compare against the
 * normalized form the seed uses (lowercase, hyphenated).
 */
export function parseVercelGeoHeaders(req: Request): VercelGeoHeaders {
  return {
    ipCity: readHeader(req, 'x-vercel-ip-city'),
    ipCountry: readHeader(req, 'x-vercel-ip-country'),
    ipCountryRegion: readHeader(req, 'x-vercel-ip-country-region'),
  };
}

/**
 * Extract the client IP that geo resolution was derived from. Prefers
 * `x-forwarded-for` (Vercel sets this; first entry is the original
 * client when behind a proxy chain). Falls back to `req.ip`, which
 * Express populates from the socket when `trust proxy` is set.
 *
 * Returns null if nothing usable is present — e.g. a same-host curl.
 * This value is for logging and fraud analysis only; it is NEVER
 * persisted.
 */
function extractResolvedFromIp(req: Request): string | null {
  const xff = readHeader(req, 'x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first && first.length > 0) {
      return first;
    }
  }
  return typeof req.ip === 'string' && req.ip.length > 0 ? req.ip : null;
}

/**
 * Case-insensitive single-header read with trim. Returns null for
 * missing, empty, or whitespace-only values so callers never have to
 * distinguish `undefined` from `''`.
 */
function readHeader(req: Request, name: string): string | null {
  const raw = req.headers[name];
  if (Array.isArray(raw)) {
    const first = raw[0];
    return typeof first === 'string' && first.trim().length > 0 ? first.trim() : null;
  }
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Resolver contract
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Everything the resolver needs to pick a city. Parsed by this
 * middleware from the request; consumed by the geo service.
 *
 * The resolver returns a full `GeoContext` (including its own `source`
 * and `isFallback` decisions), because only the resolver knows whether
 * step 3 (user's default address) actually produced a hit. This
 * middleware's job ends at "hand the inputs over."
 */
export interface GeoResolutionInput {
  /** `?city=<slug>` from the query string. */
  readonly citySlugFromQuery: string | null;
  /** `x-city-id` header, verbatim. */
  readonly cityIdFromHeader: string | null;
  /** `req.user.userId` if the request is authenticated, else null. */
  readonly userId: string | null;
  /** `x-vercel-ip-city`, already trimmed. */
  readonly ipCity: string | null;
  /** `x-vercel-ip-country`, already trimmed. */
  readonly ipCountry: string | null;
  /** `x-vercel-ip-country-region`, already trimmed. */
  readonly ipCountryRegion: string | null;
  /** Client IP for logging / fraud, or null. Never persisted. */
  readonly resolvedFromIp: string | null;
  /** Slug of the platform fallback city. See DEFAULT_CITY_SLUG_FALLBACK. */
  readonly defaultCitySlug: string;
}

/**
 * The resolver function shape. Injected by routes/index.ts. Must
 * return a fully-populated GeoContext — never null — because the
 * fallback chain guarantees a city exists (seeded platform default).
 */
export type GeoContextResolver = (input: GeoResolutionInput) => Promise<GeoContext>;

export interface GeoContextDeps {
  readonly resolve: GeoContextResolver;
  /**
   * Override the platform fallback slug. Defaults to
   * DEFAULT_CITY_SLUG_FALLBACK. Kept in deps (not read from a module
   * const directly) so tests can point at a fixture city without
   * mutating global state.
   */
  readonly defaultCitySlug?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Middleware factory
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Build the geo context middleware.
 *
 * Mount AFTER `optionalAuthenticate` so step 3 has access to `req.user`.
 * If the resolver throws (Mongo down, seed missing), the error
 * propagates to `next(err)` — the request fails with a 500 through the
 * standard error envelope. This is deliberate: silently defaulting to
 * the fallback city on a DB outage would hide a real incident behind
 * "everything is Dubai."
 */
export function createGeoContextMiddleware(deps: GeoContextDeps): RequestHandler {
  const fallbackSlug = deps.defaultCitySlug ?? DEFAULT_CITY_SLUG_FALLBACK;

  return async (req, _res, next): Promise<void> => {
    try {
      const vercel = parseVercelGeoHeaders(req);

      const input: GeoResolutionInput = {
        citySlugFromQuery: readQueryParam(req, 'city'),
        cityIdFromHeader: readHeader(req, CITY_ID_HEADER),
        userId: req.user?.userId ?? null,
        ipCity: vercel.ipCity,
        ipCountry: vercel.ipCountry,
        ipCountryRegion: vercel.ipCountryRegion,
        resolvedFromIp: extractResolvedFromIp(req),
        defaultCitySlug: fallbackSlug,
      };

      const ctx = await deps.resolve(input);
      req.geo = ctx;

      // Attach a compact, PII-free log line. IP is intentionally
      // omitted from the info log even though it lives on the context
      // for the duration of the request; log shipping pipelines are
      // broader than the request lifetime.
      req.log.debug(
        {
          geoCityId: ctx.city.id,
          geoCountryId: ctx.country.id,
          geoSource: ctx.source,
          geoFallback: ctx.isFallback,
        },
        'geo context resolved',
      );

      next();
    } catch (err) {
      next(err);
    }
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Query param helper
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Read a single string query param, trimmed, returning null for
 * missing / empty / non-string values (arrays from `?city=a&city=b`
 * are treated as absent rather than silently picking one).
 */
function readQueryParam(req: Request, name: string): string | null {
  const raw = req.query[name];
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Type re-exports for consumers
//
// Re-exported so routes/index.ts and tests don't have to reach into
// shared-types for the source enum just to construct a resolver.
// ─────────────────────────────────────────────────────────────────────────────

export type { GeoContext, GeoResolutionSource };