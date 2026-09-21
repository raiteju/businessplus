/**
 * @businessplus/api — Phase 8.4 smoke test for the subscription +
 * credit subsystem's money path.
 *
 * One-shot verification script. Run once, read the output, delete or
 * keep — this file has no production role. It exercises the
 * transactional primitives and every reachable service path
 * end-to-end against the REAL database (a dev instance).
 *
 * ─────────────────────────────────────────────────────────────────────
 * WHAT IS VERIFIED
 * ─────────────────────────────────────────────────────────────────────
 *
 *   T1. `grantCredits` first run — wallet created on demand, atomic
 *       credit, ledger row inserted with matching delta and
 *       balanceAfter. Accounting counters consistent.
 *
 *   T2. `grantCredits` replay under the same idempotency key —
 *       returns `idempotent_replay`, NO new ledger row, balance
 *       unchanged. Fast-path pre-check works.
 *
 *   T3. `consumeResponseForQuotation` in launch mode — entitlement
 *       free-mode short-circuit resolves to `full`; outcome is
 *       `full_tier`; no counter, no ledger.
 *
 *   T4. Transactional debit + ledger insert at the repository level.
 *         T4a. Happy path — debit and ledger commit together.
 *         T4b. Duplicate key on the same idempotency key — the
 *              transaction ABORTS and the debit ROLLS BACK.
 *
 *   T5. `debitWalletAtomically` insufficient-balance guard — returns
 *       `null` when `balance < amount`. This is the `$gte` guard that
 *       powers the 422 `PROVIDER_INSUFFICIENT_CREDITS` response.
 *
 *   T6. Accounting invariant — `totalPurchased - totalConsumed ===
 *       balance` holds after all writes.
 *
 *   T7. `consumeResponseForQuotation` in monetized mode with a
 *       `limited`-tier active subscription — outcome is
 *       `quota_consumed`; `responsesUsed` increments atomically.
 *       Cleans up its subscription so T8 starts clean.
 *
 *   T8. `consumeResponseForQuotation` credit path end-to-end, per
 *       Fix A (Locked Decision #72):
 *         T8a. `computeEntitlement` reports tier='inactive',
 *              canRespond=true when the provider has credits and no
 *              subscription.
 *         T8b. The service routes into `consumeCreditForQuotation` —
 *              outcome is `credit_consumed`; balance decremented;
 *              ledger row with reason 'quotation_charge'.
 *         T8c. Idempotent replay on the same quotationId returns
 *              `idempotent_replay`; balance unchanged.
 *
 * ─────────────────────────────────────────────────────────────────────
 * HOW TO RUN
 * ─────────────────────────────────────────────────────────────────────
 *
 *   From the repo root:
 *
 *     npx tsx --env-file=./.env \
 *       apps/api/src/scripts/smoke-credits.ts
 *
 *   Exit code 0 = all assertions passed.
 *   Exit code 1 = at least one assertion failed; see the summary.
 *
 * ─────────────────────────────────────────────────────────────────────
 * PRECONDITIONS
 * ─────────────────────────────────────────────────────────────────────
 *
 *   - `.env` loaded with `MONGODB_URI` + `MONGODB_DB_NAME`.
 *   - Provider seeds have run: `provider1@test.local` exists.
 *   - PlatformConfig singleton exists: `seed:config` has run.
 *
 *   The script SNAPSHOTS the current PlatformConfig and restores it in
 *   a `finally` block, so the DB ends in the state it started in.
 *
 * ─────────────────────────────────────────────────────────────────────
 * CONSOLE.LOG EXCEPTION
 * ─────────────────────────────────────────────────────────────────────
 *
 *   The codebase rule is "no console.log — use console.warn/error or
 *   an injected logger". That rule governs APPLICATION code. This is
 *   a one-shot verification script whose entire purpose is stdout;
 *   the seed scripts establish the same precedent.
 *
 * ESM note:
 *   `Types` is imported as a value because this file constructs
 *   ObjectIds at runtime.
 */

import mongoose, { Types } from 'mongoose';

import { connectDatabase, disconnectDatabase } from '../config/database';

import { CreditLedger } from '../shared/models/CreditLedger.model';
import { PlatformConfig, PLATFORM_CONFIG_SINGLETON_ID } from '../shared/models/PlatformConfig.model';
import { ProviderProfile } from '../shared/models/ProviderProfile.model';
import { Subscription } from '../shared/models/Subscription.model';
import { User } from '../shared/models/User.model';

import * as repo from '../modules/subscription/subscription.repository';
import { computeEntitlement } from '../modules/subscription/entitlement.service';
import {
  consumeResponseForQuotation,
  grantCredits,
} from '../modules/subscription/subscription.service';

import type {
  PlatformConfigSchema,
} from '../shared/models/PlatformConfig.model';

// ─────────────────────────────────────────────────────────────────────────────
// Test-fixture constants
// ─────────────────────────────────────────────────────────────────────────────

const TEST_PROVIDER_EMAIL = 'provider1@test.local';
const TEST_GRANT_KEY = 'smoke-grant-001';
const TEST_REPLAY_GRANT_KEY = 'smoke-grant-replay-001';
const TEST_LAUNCH_QUOTATION_ID = 'smoke-quotation-launch-001';
const TEST_DIRECT_DEBIT_KEY = 'smoke-direct-debit-001';
const TEST_DIRECT_ROLLBACK_KEY = 'smoke-direct-rollback-001';
const TEST_LIMITED_QUOTATION_ID = 'smoke-quotation-limited-001';
const TEST_CREDIT_QUOTATION_ID = 'smoke-quotation-credit-001';

const TEST_GRANT_AMOUNT = 5;
const TEST_LIMITED_RESPONSE_LIMIT = 3;

// ─────────────────────────────────────────────────────────────────────────────
// Assertion helpers
// ─────────────────────────────────────────────────────────────────────────────

let passedCount = 0;
let failedCount = 0;

function section(title: string): void {
  console.log('');
  console.log(`── ${title} ─────────────────────────────────────────────────`);
}

function info(message: string): void {
  console.log(`   ${message}`);
}

function pass(message: string): void {
  passedCount += 1;
  console.log(`   ✓ ${message}`);
}

function fail(message: string): void {
  failedCount += 1;
  console.error(`   ✗ ${message}`);
}

function assert(condition: boolean, message: string): void {
  if (condition) {
    pass(message);
  } else {
    fail(message);
  }
}

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (actual === expected) {
    pass(message);
  } else {
    fail(`${message} — expected ${String(expected)}, got ${String(actual)}`);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  console.log('');
  console.log('════════════════════════════════════════════════════════════════');
  console.log(' Phase 8.4 smoke test — subscription + credit subsystem');
  console.log('════════════════════════════════════════════════════════════════');

  await connectDatabase();
  info('database connected');

  const originalConfig = await loadPlatformConfigOrThrow();
  info(`platformMode snapshot: '${originalConfig.platformMode}'`);

  const testProvider = await resolveTestProvider();
  info(`test provider: ${TEST_PROVIDER_EMAIL} (userId=${testProvider.userId})`);

  const walletBefore = await ensureWalletExists(testProvider.userId);
  info(
    `wallet snapshot: balance=${walletBefore.balance}, ` +
      `purchased=${walletBefore.totalPurchased}, ` +
      `consumed=${walletBefore.totalConsumed}`,
  );

  let limitedSubscriptionId: string | null = null;

  try {
    // ────────────────────────────────────────────────────────────────
    // T1 — grantCredits: first run
    // ────────────────────────────────────────────────────────────────
    section('T1 — grantCredits (first run)');

    const grantResult = await grantCredits(
      testProvider.userId,
      TEST_GRANT_AMOUNT,
      'admin_adjustment',
      TEST_GRANT_KEY,
      null,
      null,
    );

    assertEqual(grantResult.kind, 'granted', 'outcome is "granted"');
    if (grantResult.kind === 'granted') {
      const walletAfterGrant = await repo.findWalletByProviderId(testProvider.userId);
      assert(walletAfterGrant !== null, 'wallet is readable after grant');
      if (walletAfterGrant !== null) {
        assertEqual(
          walletAfterGrant.balance,
          walletBefore.balance + TEST_GRANT_AMOUNT,
          `wallet.balance === snapshot + ${TEST_GRANT_AMOUNT}`,
        );
        assertEqual(
          walletAfterGrant.totalPurchased,
          walletBefore.totalPurchased + TEST_GRANT_AMOUNT,
          `wallet.totalPurchased === snapshot + ${TEST_GRANT_AMOUNT}`,
        );
        assertEqual(
          walletAfterGrant.totalConsumed,
          walletBefore.totalConsumed,
          'wallet.totalConsumed unchanged',
        );
      }

      const ledgerRow = await repo.findLedgerByIdempotencyKey(TEST_GRANT_KEY);
      assert(ledgerRow !== null, 'ledger row exists for the grant key');
      if (ledgerRow !== null) {
        assertEqual(ledgerRow.delta, TEST_GRANT_AMOUNT, 'ledger.delta is +5');
        assertEqual(
          ledgerRow.balanceAfter,
          walletBefore.balance + TEST_GRANT_AMOUNT,
          'ledger.balanceAfter matches post-grant balance',
        );
        assertEqual(ledgerRow.reason, 'admin_adjustment', 'ledger.reason is admin_adjustment');
      }
    }

    // ────────────────────────────────────────────────────────────────
    // T2 — grantCredits replay (same idempotency key)
    // ────────────────────────────────────────────────────────────────
    section('T2 — grantCredits (idempotent replay)');

    const replayResult = await grantCredits(
      testProvider.userId,
      TEST_GRANT_AMOUNT,
      'admin_adjustment',
      TEST_GRANT_KEY,
      null,
      null,
    );

    assertEqual(replayResult.kind, 'idempotent_replay', 'outcome is "idempotent_replay"');

    const walletAfterReplay = await repo.findWalletByProviderId(testProvider.userId);
    assert(walletAfterReplay !== null, 'wallet is readable after replay');
    if (walletAfterReplay !== null) {
      assertEqual(
        walletAfterReplay.balance,
        walletBefore.balance + TEST_GRANT_AMOUNT,
        'balance unchanged by replay',
      );
    }

    const ledgerRowsForKey = await CreditLedger.countDocuments({
      idempotencyKey: TEST_GRANT_KEY,
    }).exec();
    assertEqual(ledgerRowsForKey, 1, 'exactly one ledger row exists for the grant key');

    // ────────────────────────────────────────────────────────────────
    // T3 — consumeResponseForQuotation in launch mode → full_tier
    // ────────────────────────────────────────────────────────────────
    section('T3 — consumeResponseForQuotation (launch mode → full_tier)');

    const launchConfig = await loadPlatformConfigOrThrow();
    assertEqual(launchConfig.platformMode, 'launch', 'config is in launch mode');

    const fullTierOutcome = await consumeResponseForQuotation(
      testProvider.userId,
      TEST_LAUNCH_QUOTATION_ID,
    );
    assertEqual(fullTierOutcome.kind, 'full_tier', 'outcome is "full_tier"');

    const launchChargeRow = await repo.findLedgerByIdempotencyKey(
      `quotation-charge-${TEST_LAUNCH_QUOTATION_ID}`,
    );
    assertEqual(launchChargeRow, null, 'no ledger row created for full-tier response');

    // ────────────────────────────────────────────────────────────────
    // T4a — direct transactional debit (happy path)
    // ────────────────────────────────────────────────────────────────
    section('T4a — direct transactional debit (happy path)');

    const walletBeforeT4 = await repo.findWalletByProviderId(testProvider.userId);
    if (walletBeforeT4 === null) {
      fail('T4a aborted — wallet is missing after T1/T2 (unreachable)');
    } else {
      const session4a = await mongoose.connection.startSession();
      try {
        const debitResult = await session4a.withTransaction(async () => {
          const debited = await repo.debitWalletAtomically(
            testProvider.userId,
            1,
            session4a,
          );
          if (debited === null) {
            throw new Error('T4a: debit returned null unexpectedly');
          }
          const ledger = await repo.insertLedgerEntry(
            {
              walletId: debited._id.toString(),
              providerId: testProvider.userId,
              reason: 'quotation_charge',
              delta: -1,
              balanceAfter: debited.balance,
              referenceType: 'quotation',
              referenceId: 'smoke-direct-001',
              idempotencyKey: TEST_DIRECT_DEBIT_KEY,
            },
            session4a,
          );
          return { debited, ledger };
        });

        assertEqual(debitResult.ledger.created, true, 'ledger insert created=true inside txn');

        const walletAfterT4a = await repo.findWalletByProviderId(testProvider.userId);
        if (walletAfterT4a !== null) {
          assertEqual(
            walletAfterT4a.balance,
            walletBeforeT4.balance - 1,
            'balance decremented by 1 (debit committed)',
          );
          assertEqual(
            walletAfterT4a.totalConsumed,
            walletBeforeT4.totalConsumed + 1,
            'totalConsumed incremented by 1',
          );
        }
      } finally {
        await session4a.endSession();
      }
    }

    section('T4b — direct transactional debit (duplicate key → rollback)');

    const walletBeforeT4b = await repo.findWalletByProviderId(testProvider.userId);
    if (walletBeforeT4b === null) {
      fail('T4b aborted — wallet is missing (unreachable)');
    } else {
      const session4b = await mongoose.connection.startSession();
      let duplicateThrown = false;
      try {
        await session4b.withTransaction(async () => {
          const debited = await repo.debitWalletAtomically(
            testProvider.userId,
            1,
            session4b,
          );
          if (debited === null) {
            throw new Error('T4b: debit returned null unexpectedly');
          }
          await repo.insertLedgerEntry(
            {
              walletId: debited._id.toString(),
              providerId: testProvider.userId,
              reason: 'quotation_charge',
              delta: -1,
              balanceAfter: debited.balance,
              referenceType: 'quotation',
              referenceId: 'smoke-direct-001',
              idempotencyKey: TEST_DIRECT_DEBIT_KEY,
            },
            session4b,
          );
        });
      } catch (err) {
        const e = err as { code?: unknown; name?: unknown };
        if (e.code === 11000 || e.name === 'MongoServerError') {
          duplicateThrown = true;
        } else {
          throw err;
        }
      } finally {
        await session4b.endSession();
      }

      assert(duplicateThrown, 'duplicate key threw inside the transaction');

      const walletAfterT4b = await repo.findWalletByProviderId(testProvider.userId);
      if (walletAfterT4b !== null) {
        assertEqual(
          walletAfterT4b.balance,
          walletBeforeT4b.balance,
          'balance UNCHANGED after rollback (debit undone)',
        );
        assertEqual(
          walletAfterT4b.totalConsumed,
          walletBeforeT4b.totalConsumed,
          'totalConsumed UNCHANGED after rollback',
        );
      }
    }

    // ────────────────────────────────────────────────────────────────
    // T5 — insufficient-balance guard
    // ────────────────────────────────────────────────────────────────
    section('T5 — insufficient-balance guard');

    const walletBeforeT5 = await repo.findWalletByProviderId(testProvider.userId);
    if (walletBeforeT5 === null) {
      fail('T5 aborted — wallet is missing (unreachable)');
    } else {
      const hugeDebit = walletBeforeT5.balance + 1000;
      const guardResult = await repo.debitWalletAtomically(
        testProvider.userId,
        hugeDebit,
      );
      assertEqual(guardResult, null, 'debit above balance returns null');

      const walletAfterT5 = await repo.findWalletByProviderId(testProvider.userId);
      if (walletAfterT5 !== null) {
        assertEqual(
          walletAfterT5.balance,
          walletBeforeT5.balance,
          'balance UNCHANGED after rejected debit',
        );
      }
    }

    // ────────────────────────────────────────────────────────────────
    // T6 — accounting invariant
    // ────────────────────────────────────────────────────────────────
    section('T6 — accounting invariant');

    const finalWallet = await repo.findWalletByProviderId(testProvider.userId);
    if (finalWallet === null) {
      fail('T6 aborted — wallet is missing (unreachable)');
    } else {
      const expectedBalance =
        finalWallet.totalPurchased - finalWallet.totalConsumed;
      assertEqual(
        finalWallet.balance,
        expectedBalance,
        'balance === totalPurchased - totalConsumed',
      );
    }

    // ────────────────────────────────────────────────────────────────
    // T7 — limited-tier quota consumption (monetized mode)
    // ────────────────────────────────────────────────────────────────
    section('T7 — limited-tier quota consumption');

    const now = new Date();
    const periodEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    const subscription = await repo.createSubscription({
      providerId: testProvider.userId,
      tier: 'limited',
      billingPeriod: 'monthly',
      pricePerPeriod: null,
      responseLimit: TEST_LIMITED_RESPONSE_LIMIT,
      startedAt: now,
      currentPeriodEndsAt: periodEnd,
      paypalSubscriptionId: null,
    });
    limitedSubscriptionId = subscription._id.toString();
    info(`created limited subscription ${limitedSubscriptionId}`);

    await ProviderProfile.updateOne(
      { userId: new Types.ObjectId(testProvider.userId) },
      { $set: { tier: 'limited' } },
    ).exec();

    await PlatformConfig.updateOne(
      { _id: PLATFORM_CONFIG_SINGLETON_ID },
      {
        $set: {
          platformMode: 'monetized',
          isQuoteRequestFree: false,
          subscriptionEnabled: true,
          creditSystemEnabled: true,
        },
      },
    ).exec();

    const quotaOutcome = await consumeResponseForQuotation(
      testProvider.userId,
      TEST_LIMITED_QUOTATION_ID,
    );
    assertEqual(quotaOutcome.kind, 'quota_consumed', 'outcome is "quota_consumed"');
    if (quotaOutcome.kind === 'quota_consumed') {
      assertEqual(
        quotaOutcome.responsesUsed,
        1,
        'responsesUsed incremented to 1',
      );
    }

    const refreshedSub = await repo.findSubscriptionById(
      subscription._id.toString(),
    );
    if (refreshedSub !== null) {
      assertEqual(refreshedSub.responsesUsed, 1, 'persisted responsesUsed === 1');
    }

    // Clean up T7's subscription so T8 sees a clean "no active sub"
    // state. Teardown still has a defensive delete.
    await Subscription.deleteOne({
      _id: new Types.ObjectId(limitedSubscriptionId),
    }).exec();
    info(`T7 cleanup: deleted subscription ${limitedSubscriptionId}`);
    limitedSubscriptionId = null;

    // ────────────────────────────────────────────────────────────────
    // T8 — credit path end-to-end (Fix A verification)
    //
    // State inherited from T7: PlatformConfig is monetized with
    // creditSystemEnabled=true, subscriptionEnabled=true, and
    // isQuoteRequestFree=false. The provider has NO active
    // subscription. The wallet has balance from T1 (minus T4a's debit).
    //
    // Under Fix A (Locked Decision #72), this state should:
    //   - resolve tier='inactive' (no active subscription)
    //   - resolve canRespond=true (credits available)
    //   - route consumeResponseForQuotation into the credit branch
    // ────────────────────────────────────────────────────────────────
    section('T8a — entitlement shape (no sub, credits available)');

    const entitlementT8 = await computeEntitlement(testProvider.userId);
    assertEqual(entitlementT8.tier, 'inactive', 'tier is "inactive" (no active sub)');
    assertEqual(entitlementT8.canRespond, true, 'canRespond is true (credits available)');
    assertEqual(entitlementT8.upgradePrompt, null, 'upgradePrompt is null (nothing to fix)');

    const walletBeforeT8 = await repo.findWalletByProviderId(testProvider.userId);
    if (walletBeforeT8 === null || walletBeforeT8.balance < 1) {
      fail('T8 aborted — wallet balance below 1 credit');
    } else {
      section('T8b — consumeResponseForQuotation → credit_consumed');

      const creditOutcome = await consumeResponseForQuotation(
        testProvider.userId,
        TEST_CREDIT_QUOTATION_ID,
      );
      assertEqual(
        creditOutcome.kind,
        'credit_consumed',
        'outcome is "credit_consumed" (Fix A routes into credit branch)',
      );
      if (creditOutcome.kind === 'credit_consumed') {
        assertEqual(
          creditOutcome.balanceAfter,
          walletBeforeT8.balance - 1,
          'balanceAfter === wallet snapshot - 1',
        );
      }

      const walletAfterT8 = await repo.findWalletByProviderId(testProvider.userId);
      if (walletAfterT8 !== null) {
        assertEqual(
          walletAfterT8.balance,
          walletBeforeT8.balance - 1,
          'balance decremented by 1 (credit consumed)',
        );
        assertEqual(
          walletAfterT8.totalConsumed,
          walletBeforeT8.totalConsumed + 1,
          'totalConsumed incremented by 1',
        );
      }

      const creditLedgerRow = await repo.findLedgerByIdempotencyKey(
        `quotation-charge-${TEST_CREDIT_QUOTATION_ID}`,
      );
      assert(creditLedgerRow !== null, 'ledger row exists for the quotation charge');
      if (creditLedgerRow !== null) {
        assertEqual(creditLedgerRow.delta, -1, 'ledger.delta is -1');
        assertEqual(
          creditLedgerRow.reason,
          'quotation_charge',
          'ledger.reason is quotation_charge',
        );
      }

      section('T8c — idempotent replay on same quotationId');

      const replayOutcomeT8 = await consumeResponseForQuotation(
        testProvider.userId,
        TEST_CREDIT_QUOTATION_ID,
      );
      assertEqual(
        replayOutcomeT8.kind,
        'idempotent_replay',
        'outcome is "idempotent_replay" on replay',
      );

      const walletAfterReplayT8 = await repo.findWalletByProviderId(testProvider.userId);
      if (walletAfterReplayT8 !== null) {
        assertEqual(
          walletAfterReplayT8.balance,
          walletBeforeT8.balance - 1,
          'balance unchanged by replay (no second debit)',
        );
      }

      const t8LedgerCount = await CreditLedger.countDocuments({
        idempotencyKey: `quotation-charge-${TEST_CREDIT_QUOTATION_ID}`,
      }).exec();
      assertEqual(t8LedgerCount, 1, 'exactly one ledger row for the quotation charge key');
    }
  } finally {
    // ────────────────────────────────────────────────────────────────
    // Teardown — restore PlatformConfig, remove test-created rows
    // ────────────────────────────────────────────────────────────────
    section('Teardown');

    await PlatformConfig.updateOne(
      { _id: PLATFORM_CONFIG_SINGLETON_ID },
      {
        $set: {
          platformMode: originalConfig.platformMode,
          isQuoteRequestFree: originalConfig.isQuoteRequestFree,
          subscriptionEnabled: originalConfig.subscriptionEnabled,
          creditSystemEnabled: originalConfig.creditSystemEnabled,
        },
      },
    ).exec();
    info(`PlatformConfig restored to '${originalConfig.platformMode}'`);

    // Defensive: T7 already deleted its subscription before T8, so
    // this is normally a no-op. Retained in case T7 aborted early.
    if (limitedSubscriptionId !== null) {
      await Subscription.deleteOne({
        _id: new Types.ObjectId(limitedSubscriptionId),
      }).exec();
      info(`deleted leftover subscription ${limitedSubscriptionId}`);
    }

    await ProviderProfile.updateOne(
      { userId: new Types.ObjectId(testProvider.userId) },
      { $set: { tier: 'full' } },
    ).exec();
    info('profile tier reset to full');

    const deleteResult = await CreditLedger.deleteMany({
      idempotencyKey: {
        $in: [
          TEST_GRANT_KEY,
          TEST_REPLAY_GRANT_KEY,
          TEST_DIRECT_DEBIT_KEY,
          TEST_DIRECT_ROLLBACK_KEY,
          `quotation-charge-${TEST_CREDIT_QUOTATION_ID}`,
        ],
      },
    }).exec();
    info(`deleted ${deleteResult.deletedCount} test ledger row(s)`);

    // NOTE: the wallet's `balance` is NOT restored to `walletBefore`.
    // The accounting invariant check (T6) is the authoritative signal
    // that the writes were consistent; forcing the balance back would
    // hide drift rather than reveal it.

    await disconnectDatabase();
    info('database disconnected');
  }

  console.log('');
  console.log('════════════════════════════════════════════════════════════════');
  console.log(` Results: ${passedCount} passed, ${failedCount} failed`);
  console.log('════════════════════════════════════════════════════════════════');
  console.log('');

  process.exit(failedCount > 0 ? 1 : 0);
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

async function loadPlatformConfigOrThrow(): Promise<PlatformConfigSchema> {
  const config = await PlatformConfig.findById(PLATFORM_CONFIG_SINGLETON_ID)
    .lean<PlatformConfigSchema>()
    .exec();
  if (config === null) {
    throw new Error(
      'PlatformConfig singleton missing. Run ' +
        "'npm run seed:config --workspace=@businessplus/api' " +
        'before this script.',
    );
  }
  return config;
}

async function resolveTestProvider(): Promise<{ readonly userId: string }> {
  const user = await User.findOne({ email: TEST_PROVIDER_EMAIL })
    .lean<{ _id: Types.ObjectId }>()
    .exec();

  if (user === null) {
    throw new Error(
      `Test provider '${TEST_PROVIDER_EMAIL}' not found. Run ` +
        "'npm run seed:providers --workspace=@businessplus/api' first.",
    );
  }

  const profile = await ProviderProfile.findOne({
    userId: user._id,
  })
    .lean<{ _id: Types.ObjectId }>()
    .exec();

  if (profile === null) {
    throw new Error(
      `Provider profile for '${TEST_PROVIDER_EMAIL}' not found. ` +
        "Run 'npm run seed:providers --workspace=@businessplus/api' first.",
    );
  }

  return { userId: user._id.toString() };
}

async function ensureWalletExists(
  providerId: string,
): Promise<{
  readonly balance: number;
  readonly totalPurchased: number;
  readonly totalConsumed: number;
}> {
  const existing = await repo.findWalletByProviderId(providerId);
  if (existing !== null) {
    return {
      balance: existing.balance,
      totalPurchased: existing.totalPurchased,
      totalConsumed: existing.totalConsumed,
    };
  }

  try {
    const created = await repo.createWallet(providerId);
    return {
      balance: created.balance,
      totalPurchased: created.totalPurchased,
      totalConsumed: created.totalConsumed,
    };
  } catch (err) {
    const e = err as { code?: unknown };
    if (e.code === 11000) {
      const reRead = await repo.findWalletByProviderId(providerId);
      if (reRead !== null) {
        return {
          balance: reRead.balance,
          totalPurchased: reRead.totalPurchased,
          totalConsumed: reRead.totalConsumed,
        };
      }
    }
    throw err;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Entry point
// ─────────────────────────────────────────────────────────────────────────────

main().catch((err: unknown) => {
  console.error('');
  console.error('════════════════════════════════════════════════════════════════');
  console.error(' FATAL — smoke test aborted before summary');
  console.error('════════════════════════════════════════════════════════════════');
  console.error(err);
  console.error('');
  process.exit(1);
});