/**
 * @businessplus/api — entitlement service
 *
 * Computes the current access state for a provider by composing:
 *
 *   - PlatformConfig  (platform mode + feature flags)   — singleton
 *   - ProviderProfile (provider-side status)             — 1:1 with User
 *   - Subscription    (active sub, if any)               — optional
 *   - CreditWallet    (credit balance, if any)           — optional
 *
 * into a single `Entitlement` value. Every gate in the platform —
 * "can this provider view leads?", "can this provider respond to a
 * quotation?" — asks THIS service rather than reading any of the four
 * documents directly.
 *
 * ═════════════════════════════════════════════════════════════════════
 * THE DECISION TREE (Locked Decision #72 — Fix A)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The old model conflated two orthogonal questions — "what plan are
 *   they on?" and "can they act right now?" — into a single tier
 *   resolution. That produced a dead credit path: `computeCanRespond`
 *   blocked `inactive` and `limited`-without-sub before the credit
 *   check could ever run. The smoke test in Phase 8.4 caught it.
 *
 *   Fix A separates the two payment rails cleanly:
 *
 *     "Subscription gates quota; credits gate pay-per-use. When no
 *      active subscription exists, tier rules do not apply — the
 *      credit balance is the sole gate."
 *
 *   The full tree, evaluated in order:
 *
 *     1. Platform mode is 'maintenance'
 *          → canViewLeads=false, canRespond=false, prompt=null
 *            (nothing the provider can do; no actionable prompt)
 *
 *     2. isQuoteRequestFree OR isTierBypassed(config)
 *          → tier='full', canRespond=true, prompt=null
 *            (launch / soft_launch-with-free / subscription-disabled)
 *
 *     3. Active subscription exists AND tier='full'
 *          → tier='full', canRespond=true, prompt=null
 *            (unlimited quota via subscription)
 *
 *     4. Active subscription exists AND tier='limited'
 *          → remaining = max(0, limit − used)
 *            if remaining > 0: canRespond=true
 *            if remaining = 0: canRespond=false,
 *                              prompt='Upgrade to respond to more leads'
 *
 *     5. No active subscription
 *          a. creditSystemEnabled AND wallet.balance > 0
 *               → tier='inactive', canRespond=true, prompt=null
 *                 (pay-per-use via credits)
 *          b. otherwise
 *               → tier='inactive', canRespond=false
 *                 prompt = buildNoAccessPrompt(config)
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY `tier: 'inactive'` IS HONEST EVEN WHEN canRespond=true
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The wire `tier` field describes the SUBSCRIPTION state. A
 *   provider paying via credits has no subscription; the honest value
 *   is `'inactive'`. Their capability comes from `canRespond: true`,
 *   not from the tier string.
 *
 *   Consumers MUST use `canRespond`, never `tier`, to gate response
 *   actions. Locked Decision #69 already establishes this service as
 *   the single source of truth — the tier field is informational.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY profile.tier IS NO LONGER CONSULTED
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Under the old model, `ProviderProfile.tier` was a cache of
 *   `Subscription.tier`, and entitlement fell back to it when no
 *   active subscription existed. That fallback caused a subtle but
 *   serious bug: seeded providers carry `profile.tier: 'full'`, so in
 *   `monetized` mode they resolved to `full` and bypassed every
 *   payment gate — even with no subscription and zero credits.
 *
 *   Fix A removes the fallback. `ProviderProfile.tier` remains a
 *   matching-engine input (see handoff §12), but entitlement no longer
 *   reads it. If the cache diverges from the subscription, entitlement
 *   is not the layer that should paper over it.
 *
 * ═════════════════════════════════════════════════════════════════════
 * PROVIDER STATUS INTERACTION
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Two independent status fields affect the result:
 *
 *     - `User.status` — governed by the auth layer. A `suspended`
 *       user cannot even log in; they never reach entitlement code.
 *
 *     - `ProviderProfile.status` — provider-domain availability.
 *       `paused` and `suspended` both exclude a provider from NEW
 *       leads, but they are handled by the matching engine's
 *       `findCandidates` filter, not by this service. Entitlement
 *       answers "given an already-assigned lead, can this provider
 *       act on it?" — a `paused` provider with a previously assigned
 *       lead can still respond to it.
 *
 *   `ProviderProfile.status` gates MATCHING; entitlement gates
 *   RESPONDING. Orthogonal concerns.
 *
 * ═════════════════════════════════════════════════════════════════════
 * UPGRADE PROMPT CONTENT
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The contract's `upgradePrompt` is a human-readable string shown
 *   inline in the provider's UI. It is populated ONLY when the
 *   provider cannot respond AND the reason is one they can fix.
 *   It is null when:
 *
 *     - The provider can respond (nothing to fix).
 *     - The reason is not actionable (platform in `maintenance`).
 *
 *   Callers render the string verbatim; they never branch on the
 *   entitlement fields to derive their own message.
 *
 * ESM import note:
 *   This file imports only type-only symbols from
 *   `@businessplus/shared-types` plus mongoose types.
 */

import { ApiError } from '../../shared/core/ApiError';
import {
  PLATFORM_CONFIG_SINGLETON_ID,
  PlatformConfig,
} from '../../shared/models/PlatformConfig.model';

import * as providerRepo from '../provider/provider.repository';
import { resolveActiveSubscription } from './subscription-lifecycle';
import * as subscriptionRepo from './subscription.repository';

import type { Entitlement } from '@businessplus/shared-types';
import type { PlatformConfigSchema } from '../../shared/models/PlatformConfig.model';

// ─────────────────────────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Compute the current entitlement for a provider.
 *
 * Throws:
 *   - 404 `PROVIDER_PROFILE_NOT_FOUND` — the userId has no provider
 *     profile. Callers reaching this service should have gone through
 *     `authorize('provider')` middleware, so this is a defensive 404
 *     for the "profile was hard-deleted mid-session" edge case.
 *
 *   - 500 `PLATFORM_CONFIG_MISSING` — the singleton document is
 *     missing. This is a data-integrity problem that must be fixed by
 *     running `seed:config`; the entitlement layer refuses to fall
 *     back to hard-coded defaults because a broken config would
 *     silently change platform behavior.
 *
 * Returns an `Entitlement` — the contract shape. All fields readonly.
 */
export async function computeEntitlement(
  providerId: string,
): Promise<Entitlement> {
  // ── Load the four inputs in parallel ──
  const [platformConfig, profile, activeSubscription, wallet] =
    await Promise.all([
      loadPlatformConfig(),
      providerRepo.findProfileByUserId(providerId),
      // Expires a cancelled plan whose paid period has ended.
      resolveActiveSubscription(providerId),
      subscriptionRepo.findWalletByProviderId(providerId),
    ]);

  // ── Guard: provider must exist ──
  if (profile === null) {
    throw ApiError.notFound('Provider profile not found', {
      code: 'PROVIDER_PROFILE_NOT_FOUND',
    });
  }

  // ── Derived inputs ──
  //
  // `creditSystemActive` is false in maintenance mode regardless of the
  // `creditSystemEnabled` flag — reporting a frozen balance as if it
  // were spendable would be misleading. Same rule as the previous
  // version of this file.
  const creditSystemActive =
    platformConfig.creditSystemEnabled &&
    platformConfig.platformMode !== 'maintenance';

  const walletBalance = wallet?.balance ?? 0;

  // ── Rule 1 — maintenance blocks everything ──
  //
  // The prompt is null because there is nothing the provider can do.
  // Maintenance is an operator action; showing "upgrade" would be
  // actively misleading.
  if (platformConfig.platformMode === 'maintenance') {
    return {
      providerId,
      tier: 'inactive',
      canViewLeads: false,
      canRespond: false,
      responsesRemaining: 0,
      creditBalance: null,
      upgradePrompt: null,
    };
  }

  // ── Rule 2 — free mode ──
  //
  // Two triggers, both meaning "no payment gate right now":
  //
  //   - `isQuoteRequestFree`: the admin has declared quotes free
  //     platform-wide, regardless of mode.
  //   - `isTierBypassed`: launch mode OR `subscriptionEnabled=false`.
  //
  // In free mode every provider is `full` tier and can always respond.
  // The credit balance is still reported (if the credit system is on)
  // so the UI can show it — but it does not gate.
  if (platformConfig.isQuoteRequestFree || isTierBypassed(platformConfig)) {
    return {
      providerId,
      tier: 'full',
      canViewLeads: true,
      canRespond: true,
      responsesRemaining: null,
      creditBalance: creditSystemActive ? walletBalance : null,
      upgradePrompt: null,
    };
  }

  // ── Rule 3 — active subscription exists ──
  //
  // The subscription model is in play. Two sub-cases by tier.
  if (activeSubscription !== null) {
    // ── 3a — full tier: unlimited ──
    if (activeSubscription.tier === 'full') {
      return {
        providerId,
        tier: 'full',
        canViewLeads: true,
        canRespond: true,
        responsesRemaining: null,
        creditBalance: creditSystemActive ? walletBalance : null,
        upgradePrompt: null,
      };
    }

    // ── 3b — limited tier: quota-gated ──
    //
    // `responseLimit` is null only for `full` tier (see the model),
    // so a `limited` subscription always has a numeric limit. The
    // `?? 0` is a defensive clamp against a malformed document.
    //
    // `max(0, …)` guards against a stale `responsesUsed` that has
    // somehow exceeded `responseLimit` — the increment path validates
    // before writing, but the clamp means the UI never shows a
    // negative remaining count.
    const limit = activeSubscription.responseLimit ?? 0;
    const remaining = Math.max(0, limit - activeSubscription.responsesUsed);

    if (remaining > 0) {
      return {
        providerId,
        tier: 'limited',
        canViewLeads: true,
        canRespond: true,
        responsesRemaining: remaining,
        creditBalance: creditSystemActive ? walletBalance : null,
        upgradePrompt: null,
      };
    }

    return {
      providerId,
      tier: 'limited',
      canViewLeads: true,
      canRespond: false,
      responsesRemaining: 0,
      creditBalance: creditSystemActive ? walletBalance : null,
      upgradePrompt: 'Upgrade to respond to more leads',
    };
  }

  // ── Rule 4 — no active subscription → credit-gated ──
  //
  // Fix A's core: tier rules do not apply here. The credit balance is
  // the sole gate. A provider with credits can respond even though
  // their `tier` field reports `'inactive'` — the wire contract
  // describes subscription state, not capability.
  if (creditSystemActive && walletBalance > 0) {
    return {
      providerId,
      tier: 'inactive',
      canViewLeads: true,
      canRespond: true,
      responsesRemaining: 0,
      creditBalance: walletBalance,
      upgradePrompt: null,
    };
  }

  // ── Rule 5 — no sub, no credits → blocked ──
  //
  // The prompt enumerates whatever options the config actually offers.
  // See `buildNoAccessPrompt` for the enumeration.
  return {
    providerId,
    tier: 'inactive',
    canViewLeads: true,
    canRespond: false,
    responsesRemaining: 0,
    creditBalance: creditSystemActive ? walletBalance : null,
    upgradePrompt: buildNoAccessPrompt(platformConfig),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Private helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Load the PlatformConfig singleton. Throws 500 if the document is
 * missing — this is a data-integrity problem, not a transient failure.
 *
 * WHY NO FALLBACK TO HARD-CODED DEFAULTS
 *
 *   A missing config is a deployment bug (the seed step didn't run) or
 *   a data corruption event. Silently falling back to `'launch'` would
 *   hide the problem AND make every provider `full` — which in a
 *   monetized deployment would grant free access to everyone. Failing
 *   loudly is the correct posture.
 */
async function loadPlatformConfig(): Promise<PlatformConfigSchema> {
  const config = await PlatformConfig.findById(PLATFORM_CONFIG_SINGLETON_ID)
    .lean<PlatformConfigSchema>()
    .exec();

  if (config === null) {
    throw ApiError.internal(
      'Platform configuration is missing. An administrator must run ' +
        'the config seed to restore service.',
      { code: 'PLATFORM_CONFIG_MISSING' },
    );
  }

  return config;
}

/**
 * True when platform-wide flags disable the subscription model
 * entirely, making every provider effectively `full` tier.
 *
 * Triggers:
 *   - `platformMode === 'launch'` — the launch posture: no gating.
 *   - `!subscriptionEnabled` — the admin has explicitly disabled the
 *     subscription model regardless of mode.
 *
 * Note: `soft_launch` does NOT bypass here — a soft launch surfaces
 * the tier system to providers so they see the eventual upsell. The
 * `isQuoteRequestFree` flag is checked separately in rule 2 and can
 * additionally short-circuit in soft_launch if the admin wants a
 * payment-free window with the tier UI still visible.
 */
function isTierBypassed(config: PlatformConfigSchema): boolean {
  return config.platformMode === 'launch' || !config.subscriptionEnabled;
}

/**
 * Build the human-readable prompt for a provider blocked by rule 5
 * (no active subscription, no credits). Enumerates the options the
 * current config actually offers.
 *
 * Cases:
 *
 *   - Both subscription and credits enabled → offer both.
 *   - Only subscription enabled             → "Subscribe to respond…"
 *   - Only credits enabled                  → "Buy credits to respond…"
 *   - Neither enabled                       → null (config anomaly;
 *                                              providers shouldn't
 *                                              reach rule 5 in this
 *                                              state, but if they do,
 *                                              there is nothing we
 *                                              can honestly offer).
 */
function buildNoAccessPrompt(config: PlatformConfigSchema): string | null {
  const subAvailable = config.subscriptionEnabled;
  const creditAvailable = config.creditSystemEnabled;

  if (subAvailable && creditAvailable) {
    return 'Subscribe or purchase credits to respond to leads';
  }
  if (subAvailable) {
    return 'Subscribe to respond to leads';
  }
  if (creditAvailable) {
    return 'Buy credits to respond to this lead';
  }
  return null;
}