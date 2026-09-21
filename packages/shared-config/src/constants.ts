/**
 * Cross-cutting constants used by every workspace.
 *
 * These are values that are:
 *   - Stable across environments (unlike env vars).
 *   - Needed by more than one workspace (so not inlined in any one).
 *   - Not business-tunable at runtime (unlike PlatformConfig fields).
 *
 * Anything that an admin might want to change without a deploy belongs
 * in `PlatformConfig` in the database, NOT here. The line between the
 * two: constants are implementation details; platform config is
 * business policy.
 */

// ─────────────────────────────────────────────────────────────
// Reference numbers
// ─────────────────────────────────────────────────────────────

/**
 * Prefix used for every public quote-request reference number.
 * Produces strings like `REF-JB0001`, `REF-JB0002`, etc.
 *
 * The "JB" stands for "Job". Chosen over "QR" (ambiguous with QR
 * codes) and "QRQ" (ugly). Short, memorable, unambiguous in support
 * conversations.
 */
export const JOB_REFERENCE_PREFIX = 'REF-JB';

/**
 * Minimum number of digits in a reference number's numeric part.
 * Zero-padded to this width.
 *
 * 5 gives us `REF-JB00001` through `REF-JB99999`. Beyond that, the
 * number just grows naturally (`REF-JB100000`). At 100 new quote
 * requests per day, this lasts 1000 days before rolling over.
 */
export const JOB_REFERENCE_PAD_WIDTH = 5;

// ─────────────────────────────────────────────────────────────
// Authentication
// ─────────────────────────────────────────────────────────────

/**
 * The cookie name for the refresh token on web.
 *
 * Prefixed with `__Host-` on production for extra security — this
 * prefix tells the browser to only send the cookie over HTTPS, only
 * to the exact domain (no subdomains), and never allow JavaScript
 * access. In development (HTTP on localhost) the prefix is dropped
 * because `__Host-` requires HTTPS.
 *
 * The value here is the base name; `env.ts` composes the final
 * cookie name based on `NODE_ENV`.
 */
export const REFRESH_COOKIE_BASE_NAME = 'bp_rt';

/**
 * The HTTP header carrying the access token.
 *
 * Standard `Authorization: Bearer <token>` — matches what every
 * client library and API testing tool expects.
 */
export const AUTH_HEADER_NAME = 'authorization';
export const AUTH_HEADER_PREFIX = 'Bearer';

/**
 * Password reset tokens expire after 30 minutes. Short enough that
 * a leaked reset email can't be exploited hours later; long enough
 * that a user doesn't have to rush.
 */
export const PASSWORD_RESET_TOKEN_TTL_MINUTES = 30;

/**
 * Email verification tokens expire after 24 hours. Longer than
 * password reset because users often register and verify on
 * different days.
 */
export const EMAIL_VERIFICATION_TOKEN_TTL_HOURS = 24;

/**
 * Minimum time between password-reset requests for the same email,
 * in seconds. Prevents an attacker from spamming a user's inbox
 * via the "forgot password" flow.
 */
export const PASSWORD_RESET_COOLDOWN_SECONDS = 60;

// ─────────────────────────────────────────────────────────────
// Rate limiting windows
// ─────────────────────────────────────────────────────────────

/**
 * Auth endpoints (login, register, forgot-password) are rate limited
 * per IP. These are the defaults; specific routes can override.
 */
export const AUTH_RATE_LIMIT_WINDOW_SECONDS = 15 * 60;
export const AUTH_RATE_LIMIT_MAX_ATTEMPTS = 10;

/**
 * Quote submission is limited to prevent spam and abuse of the
 * matching pipeline (which costs real CPU + geospatial queries).
 */
export const QUOTE_SUBMIT_RATE_LIMIT_WINDOW_SECONDS = 60 * 60;
export const QUOTE_SUBMIT_RATE_LIMIT_MAX_ATTEMPTS = 20;

/**
 * General API rate limit applied to every request. Very generous —
 * meant to stop scrapers, not humans.
 */
export const GLOBAL_RATE_LIMIT_WINDOW_SECONDS = 60;
export const GLOBAL_RATE_LIMIT_MAX_ATTEMPTS = 120;

// ─────────────────────────────────────────────────────────────
// Pagination
// ─────────────────────────────────────────────────────────────

/**
 * Default page size for list endpoints when the client doesn't
 * specify one.
 */
export const DEFAULT_PAGE_SIZE = 20;

/**
 * Maximum page size a client can request. Prevents a malicious or
 * buggy client from asking for `?pageSize=999999` and DoSing the
 * database.
 */
export const MAX_PAGE_SIZE = 100;

/**
 * Default sort order for list endpoints. Newest first — matches
 * user expectation for jobs, quotations, reviews, notifications.
 */
export const DEFAULT_SORT_ORDER: 'asc' | 'desc' = 'desc';

// ─────────────────────────────────────────────────────────────
// File uploads
// ─────────────────────────────────────────────────────────────

/**
 * Maximum size (in bytes) for a single uploaded file. 10 MB.
 *
 * Enforced by the API before the signed Cloudinary upload URL is
 * issued — and re-enforced by Cloudinary itself.
 */
export const MAX_UPLOAD_SIZE_BYTES = 10 * 1024 * 1024;

/**
 * Allowed MIME types for customer attachments on quote requests.
 * Anything outside this list is rejected before upload.
 */
export const ALLOWED_ATTACHMENT_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const;

/**
 * Maximum number of attachments per cart item / quotation / review.
 */
export const MAX_ATTACHMENTS_PER_ENTITY = 5;

// ─────────────────────────────────────────────────────────────
// Cache TTLs (Redis)
// ─────────────────────────────────────────────────────────────

/**
 * Platform config is cached with a short TTL. Short enough that an
 * admin toggle takes effect quickly even if cache invalidation fails;
 * long enough that the DB isn't hammered on every request.
 */
export const PLATFORM_CONFIG_CACHE_TTL_SECONDS = 60;

/**
 * City and country documents rarely change. Cached for 10 minutes.
 */
export const GEO_CACHE_TTL_SECONDS = 600;

/**
 * Category documents change infrequently. Cached for 5 minutes.
 */
export const CATEGORY_CACHE_TTL_SECONDS = 300;

/**
 * Idempotency keys are stored for 24 hours. Long enough that a
 * retry storm from a flaky client can't double-charge; short enough
 * that the Redis key space stays small.
 */
export const IDEMPOTENCY_KEY_TTL_SECONDS = 24 * 60 * 60;

// ─────────────────────────────────────────────────────────────
// Money formatting
// ─────────────────────────────────────────────────────────────

/**
 * The divisor to convert from major units to minor units for
 * 2-decimal currencies (AED, USD, NPR).
 *
 * Do NOT use this directly — always go through the money utility
 * that reads the currency's `decimals` from `CURRENCY_METADATA`.
 * This constant exists only as a documented default.
 */
export const DEFAULT_MINOR_UNIT_FACTOR = 100;

// ─────────────────────────────────────────────────────────────
// Geo
// ─────────────────────────────────────────────────────────────

/**
 * Radius (in meters) used by MongoDB's `$near` for the broad
 * candidate query before re-ranking. Generous on purpose — the
 * scoring function applies the actual per-city radius.
 *
 * 100 km covers Dubai → Abu Dhabi metro area as a single blob, which
 * is the widest case in our launch set. The re-ranker discards
 * candidates outside the city's own `serviceRadiusKm`.
 */
export const MATCHING_BROAD_RADIUS_METERS = 100_000;

/**
 * Number of candidates to fetch from MongoDB before re-ranking.
 * Larger than the top-N we actually return (3) to allow the scorer
 * to prefer quality over pure proximity.
 *
 * 30 is a sweet spot: enough candidates that we rarely miss the
 * "best fit" within the top 3, small enough that scoring is fast.
 */
export const MATCHING_CANDIDATE_POOL_SIZE = 30;

/**
 * Target number of providers to assign per item. The business rule
 * is "up to 3 nearby, highly-rated providers" — this is the "3".
 */
export const MATCHING_TARGET_ASSIGNMENTS = 3;

// ─────────────────────────────────────────────────────────────
// Content moderation
// ─────────────────────────────────────────────────────────────

/**
 * Placeholder inserted wherever the moderation pipeline redacts
 * contact info from a text field.
 *
 * Kept short and visually distinct so users understand their input
 * was changed but not why (details are in the ModerationLog). Do not
 * change without updating frontend rendering hints.
 */
export const MODERATION_REDACTION_PLACEHOLDER = '[hidden]';

/**
 * If a single submission produces more than this many high-severity
 * findings, the pipeline rejects it outright instead of redacting.
 * Three or more high-severity attempts in one message is abuse.
 */
export const MODERATION_REJECT_THRESHOLD_HIGH = 3;

// ─────────────────────────────────────────────────────────────
// Logging
// ─────────────────────────────────────────────────────────────

/**
 * Header name used to correlate a request through the whole system.
 * Injected by `requestContext` middleware if the client doesn't
 * supply one, then propagated through events and jobs.
 */
export const REQUEST_ID_HEADER = 'x-request-id';

/**
 * Header used by clients to explicitly select a city for the
 * current request. Overrides IP-based detection. Set by the web
 * city switcher and by the mobile app's persistent preference.
 */
export const CITY_ID_HEADER = 'x-city-id';