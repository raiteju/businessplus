/**
 * The scoring weights used by the 3-Match algorithm.
 *
 * The final score for a candidate provider is a weighted sum of
 * five normalized components:
 *
 *   score = W.proximity     * proximityScore     // 0..1
 *         + W.rating        * ratingScore        // 0..1
 *         + W.experience    * experienceScore    // 0..1
 *         + W.freshness     * freshnessScore     // 0..1
 *         - W.activePenalty * activeLeadLoad     // 0..1
 *
 * Components are computed in the worker's `matching-engine.service.ts`
 * and combined using these weights. Weights are stored here (rather
 * than hardcoded in the engine) so they can be overridden by
 * `PlatformConfig.matchingWeights` without a redeploy.
 */

import type { MatchingWeights } from '@businessplus/shared-types';

/**
 * Default weights used when `PlatformConfig.matchingWeights` is not
 * set. These are the values we ship with — later they'll be tuned
 * against real conversion data.
 *
 * Reasoning behind each weight:
 *
 *   proximity     (0.40) — Distance is the single strongest predictor
 *                          of whether a provider can service a job.
 *                          Highest weight, but not overwhelmingly so.
 *
 *   rating        (0.25) — Social proof matters a lot for choosing a
 *                          provider, but only above a certain threshold.
 *                          A 4.8 and a 5.0 are functionally equivalent.
 *
 *   experience    (0.15) — Completed jobs signal reliability. Weighted
 *                          logarithmically in the engine to prevent
 *                          ancient power-users from monopolizing.
 *
 *   freshness     (0.10) — Recently-active providers respond faster.
 *                          Small boost to keep the platform feeling alive.
 *
 *   activePenalty (0.10) — Discourages assigning a 4th lead to a provider
 *                          who already has 3 open. Prevents single-provider
 *                          monopolies in low-supply cities.
 *
 * Weights don't need to sum to 1.0 — they're relative importance, not
 * probabilities. The current sum is 1.00, which is coincidental.
 */
export const DEFAULT_MATCHING_WEIGHTS: MatchingWeights = {
  proximity: 0.40,
  rating: 0.25,
  experience: 0.15,
  freshness: 0.10,
  activePenalty: 0.10,
};

/**
 * Hard cap on experience contribution, in completed jobs.
 *
 * The experience score is `log1p(completedJobs) / log1p(EXPERIENCE_CAP)`.
 * Using a cap prevents a provider with 10,000 jobs from dominating a
 * provider with 500 — past this threshold, additional experience adds
 * diminishing (and eventually negligible) value.
 */
export const EXPERIENCE_CAP = 500;

/**
 * How many active (non-terminal) leads a provider can hold before
 * the active penalty component reaches its maximum.
 *
 * 3 corresponds to the platform's "3 active jobs at a time" soft
 * guideline. Beyond this, the provider is meaningfully overloaded
 * and the algorithm should prefer alternatives.
 */
export const ACTIVE_LEAD_SATURATION = 3;

/**
 * The freshness score decays over this many days. A provider whose
 * last accepted lead was `FRESHNESS_WINDOW_DAYS` ago or more scores
 * zero on freshness. Anything more recent scores between 0 and 1.
 */
export const FRESHNESS_WINDOW_DAYS = 30;

/**
 * Below this rating, a provider's `ratingScore` collapses to zero.
 * Prevents providers with 1-star averages from being matched at all,
 * regardless of how close they are.
 *
 * 3.0 is the standard "below acceptable" line in service marketplaces.
 */
export const MINIMUM_ACCEPTABLE_RATING = 3.0;

/**
 * Below this many completed jobs, a provider is treated as new and
 * receives a small penalty in the experience component. Signals to
 * the algorithm that their score is unproven.
 */
export const NEW_PROVIDER_JOB_THRESHOLD = 5;