/**
 * @businessplus/api — quote-request module constants
 *
 * Module-scoped, business-tunable values for the quote-request flow.
 *
 * WHY NOT IN @businessplus/shared-config
 *
 *   `shared-config` is for values that cross workspace boundaries —
 *   constants the worker, web, and mobile apps all need to agree on
 *   (rate limits, cache TTLs, currency metadata). These two values are
 *   used ONLY by the quote-request module in the API. Putting them in
 *   shared-config would grow a cross-cutting surface for a
 *   single-consumer concern, which is exactly the kind of premature
 *   generalization that turns a small config package into a junk
 *   drawer.
 *
 *   If the mobile app ever needs to DISPLAY "requests expire in N days"
 *   without an API call, we promote QUOTE_REQUEST_DEFAULT_TTL_DAYS to
 *   shared-config. Until then, it stays local.
 *
 * WHY NOT INLINE IN THE SERVICE
 *
 *   These values WILL move to `PlatformConfig` in Phase 13 as
 *   admin-editable settings. When that happens, the migration is a
 *   one-file change: this file's two exports become reads from the
 *   platform config service (or are deleted entirely and the service
 *   reads from PlatformConfig directly).
 *
 *   Inlining them in the service would mean a service-file edit during
 *   the Phase 13 migration — coupling a business-policy change to a
 *   code-logic file. Keeping them here keeps the seam clean.
 *
 * WHY `as const`
 *
 *   `as const` narrows each value to its literal type
 *   (`14` instead of `number`). Downstream code that does arithmetic
 *   works either way; the narrowing matters for code that switches or
 *   branches on the value, and it costs nothing.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Expiry
// ─────────────────────────────────────────────────────────────────────────────

/**
 * How many days a quote request remains `active` before it automatically
 * transitions to `expired` (via the Phase 12 sweep job).
 *
 * 14 days is the current business policy: long enough that customers
 * who post before a weekend or a short trip still get quotes, short
 * enough that stale requests do not clutter the provider dashboard and
 * matching pool. When a market matures and response rates stabilize,
 * this is the number to tune first.
 *
 * Enforced at creation time — `expiresAt` is stored on the document as
 * a fixed timestamp. Changing this constant does NOT retroactively
 * change existing requests; it affects only new ones. That is the
 * correct behavior for a customer-facing promise ("your request will
 * be open for two weeks") — silently shortening an in-flight request
 * would be a bait-and-switch.
 */
export const QUOTE_REQUEST_DEFAULT_TTL_DAYS = 14 as const;

// ─────────────────────────────────────────────────────────────────────────────
// Size limits
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Maximum number of distinct items (services) a customer can submit in
 * one quote request.
 *
 * Rationale for the cap:
 *   - The matching engine runs per-item (Phase 7). A request with 100
 *     items would trigger 100 candidate-retrieval + scoring passes and
 *     100 × N provider notifications — a cheap way for a single account
 *     to saturate the worker.
 *   - The cart UI becomes unusable past ~20 items; past 10 the request
 *     itself is almost always a mistake (a customer splitting one job
 *     across many service entries rather than filling a single form
 *     with details).
 *   - 20 is comfortably above any legitimate household use case we have
 *     seen in the mockups (largest realistic: "AC service × 4 units +
 *     plumbing repair × 2 + deep clean × 1").
 *
 * Enforced in the SERVICE layer, not the model. The model accepts
 * whatever it is given — a future admin tool might legitimately insert
 * a larger request via an internal path. The cap is a policy on the
 * public submission flow.
 */
export const QUOTE_REQUEST_MAX_ITEMS = 20 as const;