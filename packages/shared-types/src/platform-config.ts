/**
 * Platform configuration contracts.
 *
 * A single `PlatformConfig` document holds every platform-wide toggle
 * and tunable. It's cached in Redis and invalidated on write, so
 * admins can flip behavior without a deploy.
 *
 * The `platformMode` field is the master switch. It selects a preset
 * combination of the individual feature flags, which means admins
 * pick a mode rather than reasoning about N independent toggles.
 */

// ─────────────────────────────────────────────────────────────
// Platform mode
// ─────────────────────────────────────────────────────────────

/**
 * The four postures the platform can be in.
 *
 * - `launch`       Everything free. All providers full access.
 * - `soft_launch`  Tiers visible as upsell, quotes still free.
 * - `monetized`    Tiers enforced, credits deducted, full system.
 * - `maintenance`  Read-only. Providers can browse, not respond.
 */
export type PlatformMode =
  | 'launch'
  | 'soft_launch'
  | 'monetized'
  | 'maintenance';

// ─────────────────────────────────────────────────────────────
// Matching weights
// ─────────────────────────────────────────────────────────────

/**
 * Tunable weights for the 3-Match scoring formula.
 *
 * The final score is a weighted sum:
 *
 *   score = w.proximity  * proximityScore
 *         + w.rating     * ratingScore
 *         + w.experience * experienceScore
 *         + w.freshness  * freshnessScore
 *         - w.activePenalty * activeLeadLoad
 *
 * Each component is normalized to [0, 1] before weighting, so the
 * weights represent relative importance. They don't need to sum to
 * anything in particular.
 */
export interface MatchingWeights {
  readonly proximity: number;
  readonly rating: number;
  readonly experience: number;
  readonly freshness: number;
  readonly activePenalty: number;
}

// ─────────────────────────────────────────────────────────────
// Platform config
// ─────────────────────────────────────────────────────────────

/**
 * The singleton configuration document.
 *
 * There is exactly one document with a well-known `_id` (e.g.,
 * `'singleton'`). Reads go through `platformConfig.service` which
 * caches the doc in Redis with a short TTL and invalidates on write.
 */
export interface PlatformConfig {
  readonly id: string;

  /**
   * The master posture. When this changes, the derived flags below
   * are updated to match the mode's preset combination.
   */
  readonly platformMode: PlatformMode;

  // ── Derived flags (mirrors of platformMode's preset) ──

  /**
   * When true, quotations are submitted without any credit deduction.
   */
  readonly isQuoteRequestFree: boolean;

  /**
   * When false, every tier gate passes as if the provider were on
   * `full`. When true, tier rules are enforced.
   */
  readonly subscriptionEnabled: boolean;

  /**
   * When false, the credit wallet is not consulted or mutated. When
   * true, credits are deducted per quotation (unless
   * `isQuoteRequestFree` overrides).
   */
  readonly creditSystemEnabled: boolean;

  // ── Global defaults ──

  /**
   * The city used when geo resolution fails entirely. Must match
   * the `slug` of an active City.
   */
  readonly defaultCitySlug: string;

  /**
   * Fallback currency when a city's currency can't be resolved.
   * Should always match the default city's country currency.
   */
  readonly defaultCurrency: string;

  /**
   * How many quotes a customer should expect per item. Used only
   * for the "You will receive X quotes" copy — the matching engine
   * uses the tier's own target.
   */
  readonly expectedQuoteCount: number;

  /**
   * How long a lead stays active before auto-expiring, in hours.
   */
  readonly leadExpiryHours: number;

  /**
   * How long a quotation remains valid by default, in days. Providers
   * can override per-quotation.
   */
  readonly quotationValidityDays: number;

  // ── Matching tunables ──

  /**
   * The weights used by the 3-Match algorithm.
   */
  readonly matchingWeights: MatchingWeights;

  // ── Feature flags ──

  /**
   * When true, attachments are scanned by the OCR provider. When
   * false, attachments skip OCR scanning (regex scanning of text
   * still runs).
   */
  readonly enableOcrScan: boolean;

  /**
   * When true, customers can post quote requests without registering.
   * Not implemented in v1; reserved for future use.
   */
  readonly enableGuestQuoteRequests: boolean;

  /**
   * When true, new provider registrations are auto-approved. When
   * false, an admin must approve each provider before they can
   * receive leads.
   */
  readonly autoApproveProviders: boolean;

  // ── Metadata ──

  /**
   * The admin who last changed the mode, for audit purposes.
   */
  readonly lastModeChangeByUserId: string | null;

  /**
   * When the mode was last changed.
   */
  readonly lastModeChangedAt: string | null;

  readonly updatedAt: string;
}

// ─────────────────────────────────────────────────────────────
// Input DTOs
// ─────────────────────────────────────────────────────────────

/**
 * Request body for `PATCH /admin/platform-config`.
 *
 * Every field is optional — admins can update one knob without
 * sending the whole config. The service layer merges the patch
 * with the current config, re-derives the flags if `platformMode`
 * changed, then writes the result.
 */
export interface UpdatePlatformConfigInput {
  readonly platformMode?: PlatformMode;
  readonly defaultCitySlug?: string;
  readonly expectedQuoteCount?: number;
  readonly leadExpiryHours?: number;
  readonly quotationValidityDays?: number;
  readonly matchingWeights?: MatchingWeights;
  readonly enableOcrScan?: boolean;
  readonly enableGuestQuoteRequests?: boolean;
  readonly autoApproveProviders?: boolean;

  /**
   * Advanced override. When true, the service layer permits direct
   * manipulation of the derived flags instead of forcing them to
   * match `platformMode`. Should be used only during testing.
   */
  readonly allowFlagOverride?: boolean;
  readonly isQuoteRequestFree?: boolean;
  readonly subscriptionEnabled?: boolean;
  readonly creditSystemEnabled?: boolean;
}

// ─────────────────────────────────────────────────────────────
// Mode presets (type-level only)
// ─────────────────────────────────────────────────────────────

/**
 * The flag combination that each platform mode applies.
 *
 * The runtime values live in `@businessplus/shared-config` so both
 * the API and any client-side preview can agree on what flipping the
 * mode will do.
 */
export interface PlatformModePreset {
  readonly isQuoteRequestFree: boolean;
  readonly subscriptionEnabled: boolean;
  readonly creditSystemEnabled: boolean;
  readonly label: string;
  readonly description: string;
}