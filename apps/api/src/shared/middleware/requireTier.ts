/**
 * @businessplus/api — subscription tier gate (STUB)
 *
 * What this middleware WILL do (Phase 8, when subscriptions land):
 *   - Read the current `PlatformConfig.platformMode` from cache.
 *   - If mode is 'launch' or 'soft_launch' — pass through unconditionally.
 *     Everything is free during pre-monetization; no tier checks apply.
 *   - If mode is 'monetized' — load the user's active Subscription,
 *     confirm the tier in the request's required set, and confirm the
 *     tier's quota for the requested action has not been exhausted.
 *     Quota exhaustion throws ApiError.forbidden with a code the client
 *     uses to prompt an upgrade.
 *   - If mode is 'maintenance' — pass through; only `isPlatformWritable`
 *     gates the request (handled elsewhere, not by tier).
 *
 * Why ship a stub now instead of waiting:
 *   Routes that will eventually be tier-gated can declare the middleware
 *   today. When Phase 8 replaces the stub body with real logic, no route
 *   file needs to change. The declaration sites are future-proof:
 *
 *     router.post(
 *       '/quotations',
 *       authenticate,
 *       authorize('provider'),
 *       requireTier('basic', 'premium', 'enterprise'),
 *       asyncHandler(async (req, res) => { ... }),
 *     );
 *
 *   The `requireTier(...)` call captures the required tiers now, even
 *   though the current body ignores them. When Phase 8 lands, the same
 *   call site starts enforcing. Zero migration cost.
 *
 * Why it isn't just a no-op:
 *   1. It runs the SAME middleware-ordering assertion that every other
 *      auth-dependent middleware runs: reject if `req.user` is missing.
 *      A route that accidentally mounts `requireTier` without
 *      `authenticate` fails fast with a clear 401, not a mysterious
 *      TypeError at some arbitrary line inside the Phase 8 body.
 *   2. It validates its own arguments at factory time. Passing zero
 *      tiers is a bug (the route would reject everyone once monetized);
 *      we throw at module load so it surfaces during boot.
 *   3. It documents its future contract inline, so a contributor reading
 *      the file in Phase 6 understands exactly what it will become and
 *      doesn't accidentally build logic that assumes tiers are ignored
 *      forever.
 *
 * Relationship to PlatformConfig:
 *   `platformMode` is a four-state enum: 'launch' | 'soft_launch' |
 *   'monetized' | 'maintenance'. During 'launch' and 'soft_launch',
 *   tier checks are bypassed entirely — every user has effective
 *   enterprise access. During 'monetized', the tier set matters. This
 *   means the SAME route, unchanged, behaves differently depending on a
 *   single admin toggle. No deploys, no feature flags scattered across
 *   the codebase.
 *
 *   Implementation note for Phase 8: the platform-mode read MUST go
 *   through the 60-second-cached PlatformConfig service (see
 *   shared/services/platformConfig), not a fresh DB query. On Vercel's
 *   10-second budget, a DB round-trip per request just to check a mode
 *   string would be wasteful and slow.
 */

import { ApiError } from '../core/ApiError';

import type { RequestHandler } from 'express';
import type { SubscriptionTier } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Marker code emitted when the stub runs. Phase 8 will replace this
 * with the real tier-enforcement codes:
 *   - SUBSCRIPTION_REQUIRED (no active subscription)
 *   - TIER_INSUFFICIENT      (subscription tier below route requirement)
 *   - QUOTA_EXHAUSTED        (quota for this tier used up this period)
 *
 * During Phase 2–7, this code appears in metadata only for debugging,
 * never in responses. The stub always passes through.
 */
const STUB_CODE = 'TIER_CHECK_STUBBED' as const;

// ─────────────────────────────────────────────────────────────────────────────
// Middleware factory
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Return a middleware that will (in Phase 8) require the user's active
 * subscription tier to be one of the supplied tiers.
 *
 * @param allowedTiers one or more tiers permitted to access the route.
 *                     Must be non-empty. Called at route declaration
 *                     time so typos and zero-argument mistakes fail at
 *                     boot, not in production.
 */
export function requireTier(
  ...allowedTiers: readonly SubscriptionTier[]
): RequestHandler {
  if (allowedTiers.length === 0) {
    // Same fail-fast reasoning as authorize(). A route gated by
    // requireTier() with no tiers is a bug that would reject every
    // provider the moment we flip platformMode to 'monetized'.
    throw new Error(
      'requireTier() requires at least one tier. Called with zero arguments.',
    );
  }

  // Freeze at factory time. Phase 8 will consult this set on every
  // request; a mutation later in the process would be invisible and
  // catastrophic. Freezing here means the check always sees the
  // original declaration.
  const allowed: ReadonlySet<SubscriptionTier> = new Set(allowedTiers);
  const allowedList = allowedTiers.join(', ');

  return (req, _res, next): void => {
    const user = req.user;

    // Middleware-ordering assertion. `requireTier` is meaningless
    // without an authenticated user. This is the ONE active check the
    // stub performs — everything else is deferred to Phase 8.
    if (!user) {
      next(
        ApiError.unauthorized('Authentication required', {
          code: 'AUTH_REQUIRED_FOR_REQUIRE_TIER',
          metadata: {
            path: req.originalUrl,
            allowedTiers: allowedList,
          },
        }),
      );
      return;
    }

    // ─────────────────────────────────────────────────────────────────────
    // STUB BODY — Phase 8 replaces everything below this line.
    //
    // The full implementation will be:
    //
    //   const platformMode = await platformConfigService.getMode();
    //   if (platformMode === 'launch' || platformMode === 'soft_launch'
    //       || platformMode === 'maintenance') {
    //     next();
    //     return;
    //   }
    //
    //   const subscription = await subscriptionService.findActiveFor(user.userId);
    //   if (!subscription) {
    //     next(ApiError.forbidden('An active subscription is required', {
    //       code: 'SUBSCRIPTION_REQUIRED',
    //     }));
    //     return;
    //   }
    //
    //   if (!allowed.has(subscription.tier)) {
    //     next(ApiError.forbidden(`This action requires one of: ${allowedList}`, {
    //       code: 'TIER_INSUFFICIENT',
    //       metadata: { currentTier: subscription.tier, allowedTiers: allowedList },
    //     }));
    //     return;
    //   }
    //
    //   // Quota check delegated to the service — it knows the ledger.
    //   try {
    //     await subscriptionService.assertQuotaFor(user.userId, req.route.path);
    //   } catch (err) {
    //     next(err);
    //     return;
    //   }
    //
    //   next();
    // ─────────────────────────────────────────────────────────────────────

    // Record the intent in metadata so logs during Phase 2–7 can see
    // which routes are already declaring tier requirements. This is
    // purely diagnostic — it does not affect behavior.
    //
    // `allowed.size` is read here deliberately. The Set is otherwise
    // unused during the stub phase, and `noUnusedLocals` would flag it.
    // Reading it here both silences the warning and adds a useful field
    // to the diagnostic log — `allowedTierCount` tells you how many
    // tiers the route gates on without parsing the joined string.
    req.log.debug(
      {
        stubCode: STUB_CODE,
        userId: user.userId,
        allowedTiers: allowedList,
        allowedTierCount: allowed.size,
        path: req.originalUrl,
      },
      'requireTier stub — passing through (Phase 8 will enforce)',
    );

    next();
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Helper: platform mode gating
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Marker constant so the Phase 8 rewrite has a stable reference point.
 * Kept as a separate export so that a grep for this constant shows
 * exactly what the future implementation will branch on, without
 * scattering string literals through the code.
 *
 * Phase 8 replaces this array with an import from
 * `@businessplus/shared-config/platform-modes`.
 */
export const PLATFORM_MODES_BYPASS_TIER_CHECK: readonly string[] = [
  'launch',
  'soft_launch',
  'maintenance',
] as const;