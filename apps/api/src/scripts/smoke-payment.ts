/**
 * @businessplus/api — Phase 10 smoke test for the payment subsystem
 *
 * One-shot verification script. Exercises the webhook fulfillment
 * orchestrator against the real database with fixture-driven
 * synthetic webhook events. Tears down every fixture it creates.
 * Exits non-zero on any assertion failure.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY WE DRIVE processWebhookEvent DIRECTLY (NOT VIA HTTP)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The HTTP webhook receiver (`POST /payments/webhook`) does:
 *     1. Verify signature against PayPal (network round-trip).
 *     2. Insert the event row.
 *     3. Call `processWebhookEvent` inline.
 *
 *   Step 1 requires live PayPal credentials and a registered webhook
 *   endpoint ID. We cannot exercise it in a smoke test without a real
 *   PayPal sandbox account configured with our webhook URL — which
 *   the API's localhost dev instance cannot provide.
 *
 *   Steps 2 and 3 are what this file tests. We insert the WebhookEvent
 *   fixture directly (simulating "already verified and stored"), then
 *   call `processWebhookEvent(webhookId)` — the exact same code path
 *   the HTTP controller reaches after verification.
 *
 *   Coverage gap acknowledged: the HTTP controller itself is not
 *   exercised here. Its logic is 30 lines of plumbing (extract headers,
 *   check rawBody, dispatch). Typecheck confirms it. If a runtime
 *   wiring bug exists in the controller (e.g. wrong header case), it
 *   will surface the first time the endpoint is hit live.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHAT IS VERIFIED
 * ═════════════════════════════════════════════════════════════════════
 *
 *   T1 — Credit purchase fulfillment.
 *   T2 — Idempotent replay (same webhookId).
 *   T3 — Amount integrity failure.
 *   T4 — Refund (no credit clawback).
 *   T5 — Subscription activation.
 *   T6 — Unknown event type (stored, processed, no-op).
 *
 * ═════════════════════════════════════════════════════════════════════
 * FIXTURE HYGIENE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Credit tests use `provider1@test.local` — a wallet is created on
 *   demand and its balance snapshot is captured for assertion.
 *
 *   Subscription tests use `provider3@test.local`. Setup DELETES any
 *   pre-existing active Subscription for that provider so the partial
 *   unique index on `{ providerId, status: 'active' }` cannot collide
 *   with the new one. Teardown deletes our new subscription.
 *
 *   Every fixture is deleted in teardown. WebhookEvent rows are the
 *   exception — they are audit records; deleting them would violate
 *   the append-only discipline of the collection.
 *
 * ═════════════════════════════════════════════════════════════════════
 * TYPE FLOW — WHY THE FIXTURE OBJECT IS CAPTURED AS A CONST
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `fixtures` is declared `let fixtures: Fixtures | null = null` so
 *   the finally block can perform teardown even if `buildFixtures`
 *   throws partway through.
 *
 *   TypeScript's narrowing of a `let` binding is NOT preserved inside
 *   closures (arrow functions passed to `assertThrows`, promise
 *   callbacks). To keep the type system happy inside those closures,
 *   after the assignment we capture a `const built = fixtures`, whose
 *   non-nullable type IS preserved through closure boundaries.
 *
 *   Pattern (pseudo):
 *
 *     let fixtures: Fixtures | null = null;      outer, for teardown
 *     try:
 *       const built = await buildFixtures(...);
 *       fixtures = built;                        assign to outer
 *       ... rest of try uses `built`, which has the non-nullable type
 *           and survives closures.
 *     finally:
 *       if fixtures !== null: teardown
 *
 * ═════════════════════════════════════════════════════════════════════
 * HOW TO RUN
 * ═════════════════════════════════════════════════════════════════════
 *
 *   From the repo root:
 *
 *     npx tsx --env-file=./.env \
 *       apps/api/src/scripts/smoke-payment.ts
 *
 *   Exit code 0 = all assertions passed.
 *   Exit code 1 = at least one assertion failed; see the summary.
 *
 * ═════════════════════════════════════════════════════════════════════
 * PRECONDITIONS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   - `.env` loaded with `MONGODB_URI` + `MONGODB_DB_NAME`.
 *   - Seed accounts exist: `provider1@test.local`,
 *     `provider3@test.local` (from `seed-providers`).
 *   - PlatformConfig singleton exists (`seed:config`).
 *
 *   PayPal credentials are NOT required — this test does not call
 *   PayPal's API.
 *
 * ═════════════════════════════════════════════════════════════════════
 * CONSOLE.LOG EXCEPTION
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Same exception as every other smoke test in this folder: the
 *   codebase's "no console.log" rule governs APPLICATION code. This
 *   is a one-shot verification script whose entire purpose is stdout.
 */

import { Types } from 'mongoose';

import { connectDatabase, disconnectDatabase } from '../config/database';

import { CreditLedger } from '../shared/models/CreditLedger.model';
import { Order } from '../shared/models/Order.model';
import { PaymentTransaction } from '../shared/models/PaymentTransaction.model';
import {
  PlatformConfig,
  PLATFORM_CONFIG_SINGLETON_ID,
} from '../shared/models/PlatformConfig.model';
import { Subscription } from '../shared/models/Subscription.model';
import { User } from '../shared/models/User.model';
import { WebhookEvent } from '../shared/models/WebhookEvent.model';

import { processWebhookEvent } from '../modules/payment/paypal-webhook.service';
import * as paymentRepo from '../modules/payment/payment.repository';
import * as subRepo from '../modules/subscription/subscription.repository';

import type { PlatformConfigSchema } from '../shared/models/PlatformConfig.model';

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

const CREDIT_PROVIDER_EMAIL = 'provider1@test.local';
const SUBSCRIPTION_PROVIDER_EMAIL = 'provider3@test.local';

const TEST_CURRENCY = 'AED';
const TEST_PACK_SIZE = 25;
const TEST_PACK_AMOUNT_MINOR = 11000; // matches CREDIT_PACKS[25]
const TEST_SUBSCRIPTION_AMOUNT_MINOR = 9900; // matches SUBSCRIPTION_PRICING.full.monthly

const RUN_TAG = Date.now().toString(36).toUpperCase();
const PAYPAL_ORDER_ID = `PP-ORDER-${RUN_TAG}`;
const PAYPAL_CAPTURE_ID = `PP-CAP-${RUN_TAG}`;
const PAYPAL_REFUND_ID = `PP-REF-${RUN_TAG}`;
const PAYPAL_SUBSCRIPTION_ID = `PP-SUB-${RUN_TAG}`;
const MISMATCH_ORDER_ID = `PP-ORDER-BAD-${RUN_TAG}`;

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

async function assertThrows(
  fn: () => Promise<unknown>,
  message: string,
): Promise<unknown | null> {
  try {
    await fn();
    fail(`${message} — expected throw, got no throw`);
    return null;
  } catch (err) {
    pass(message);
    return err;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Fixture record
// ─────────────────────────────────────────────────────────────────────────────

interface Fixtures {
  readonly creditOrderId: Types.ObjectId;
  readonly mismatchOrderId: Types.ObjectId;
  readonly captureTransactionId: Types.ObjectId;
  readonly webhookCompletedId: Types.ObjectId;
  readonly webhookMismatchId: Types.ObjectId;
  readonly webhookRefundId: Types.ObjectId;
  readonly webhookUnknownId: Types.ObjectId;
  readonly subscriptionOrderId: Types.ObjectId;
  readonly webhookSubscriptionId: Types.ObjectId;
  createdSubscriptionId: Types.ObjectId | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  console.log('');
  console.log('════════════════════════════════════════════════════════════════');
  console.log(' Phase 10 smoke test — payment fulfillment via webhook');
  console.log('════════════════════════════════════════════════════════════════');

  await connectDatabase();
  info('database connected');

  const originalConfig = await loadPlatformConfigOrThrow();
  info(`platformMode snapshot: '${originalConfig.platformMode}'`);

  const creditProvider = await resolveUserByEmail(CREDIT_PROVIDER_EMAIL);
  info(
    `credit provider: ${CREDIT_PROVIDER_EMAIL} (userId=${creditProvider.userId})`,
  );

  const subProvider = await resolveUserByEmail(SUBSCRIPTION_PROVIDER_EMAIL);
  info(
    `subscription provider: ${SUBSCRIPTION_PROVIDER_EMAIL} (userId=${subProvider.userId})`,
  );

  await ensureWalletExists(creditProvider.userId);
  const walletBefore = await subRepo.findWalletByProviderId(
    creditProvider.userId,
  );
  info(
    `credit provider wallet: balance=${walletBefore?.balance ?? 0}, ` +
      `purchased=${walletBefore?.totalPurchased ?? 0}, ` +
      `consumed=${walletBefore?.totalConsumed ?? 0}`,
  );

  const clearedSub = await clearActiveSubscriptionForProvider(
    subProvider.userId,
  );
  if (clearedSub !== null) {
    info(`cleared pre-existing active subscription ${clearedSub}`);
  }

  let fixtures: Fixtures | null = null;

  try {
    section('Setup — create test fixtures');

    const built = await buildFixtures(
      creditProvider.userId,
      subProvider.userId,
    );
    fixtures = built;

    info(`credit order: ${built.creditOrderId.toString()}`);
    info(`mismatch order: ${built.mismatchOrderId.toString()}`);
    info(`subscription order: ${built.subscriptionOrderId.toString()}`);

    // ────────────────────────────────────────────────────────────────
    // T1 — credit purchase fulfillment
    // ────────────────────────────────────────────────────────────────
    section('T1 — credit purchase fulfillment (PAYMENT.CAPTURE.COMPLETED)');

    await processWebhookEvent(built.webhookCompletedId.toString());

    const walletAfterT1 = await subRepo.findWalletByProviderId(
      creditProvider.userId,
    );
    if (walletAfterT1 !== null && walletBefore !== null) {
      assertEqual(
        walletAfterT1.balance,
        walletBefore.balance + TEST_PACK_SIZE,
        `T1 wallet.balance += ${TEST_PACK_SIZE}`,
      );
      assertEqual(
        walletAfterT1.totalPurchased,
        walletBefore.totalPurchased + TEST_PACK_SIZE,
        'T1 wallet.totalPurchased += pack size',
      );
    } else {
      fail('T1 wallet unreadable after processing');
    }

    const orderT1 = await paymentRepo.findOrderById(
      built.creditOrderId.toString(),
    );
    if (orderT1 !== null) {
      assertEqual(
        orderT1.status,
        'fulfilled',
        'T1 Order.status === "fulfilled"',
      );
      assert(orderT1.paidAt !== null, 'T1 Order.paidAt stamped');
      assert(orderT1.fulfilledAt !== null, 'T1 Order.fulfilledAt stamped');
      assert(
        orderT1.fulfillmentReferenceId !== null,
        'T1 Order.fulfillmentReferenceId points at the wallet',
      );
    } else {
      fail('T1 order unreadable');
    }

    const ledgerKey = `paypal-order-${built.creditOrderId.toString()}`;
    const ledgerRow = await CreditLedger.findOne({ idempotencyKey: ledgerKey })
      .lean<{ delta: number; reason: string; providerId: Types.ObjectId }>()
      .exec();
    assert(ledgerRow !== null, 'T1 CreditLedger row exists for the order');
    if (ledgerRow !== null) {
      assertEqual(
        ledgerRow.delta,
        TEST_PACK_SIZE,
        'T1 ledger.delta is pack size',
      );
      assertEqual(
        ledgerRow.reason,
        'purchase',
        'T1 ledger.reason is "purchase"',
      );
    }

    const whCompleted = await WebhookEvent.findById(built.webhookCompletedId)
      .lean<{
        processed: boolean;
        processedAt: Date | null;
        relatedOrderId: Types.ObjectId | null;
        processingError: string | null;
      }>()
      .exec();
    if (whCompleted !== null) {
      assertEqual(whCompleted.processed, true, 'T1 WebhookEvent processed');
      assert(
        whCompleted.processedAt !== null,
        'T1 WebhookEvent processedAt stamped',
      );
      assertEqual(
        whCompleted.processingError,
        null,
        'T1 WebhookEvent has no error',
      );
      assert(
        whCompleted.relatedOrderId !== null &&
          whCompleted.relatedOrderId.toString() ===
            built.creditOrderId.toString(),
        'T1 WebhookEvent.relatedOrderId correlates',
      );
    } else {
      fail('T1 webhook event unreadable');
    }

    // ────────────────────────────────────────────────────────────────
    // T2 — idempotent replay
    // ────────────────────────────────────────────────────────────────
    section('T2 — idempotent replay (same webhookId)');

    const walletBeforeT2 = await subRepo.findWalletByProviderId(
      creditProvider.userId,
    );

    await processWebhookEvent(built.webhookCompletedId.toString());

    const walletAfterT2 = await subRepo.findWalletByProviderId(
      creditProvider.userId,
    );
    if (walletAfterT2 !== null && walletBeforeT2 !== null) {
      assertEqual(
        walletAfterT2.balance,
        walletBeforeT2.balance,
        'T2 wallet balance UNCHANGED after replay',
      );
    }

    const ledgerCountT2 = await CreditLedger.countDocuments({
      idempotencyKey: ledgerKey,
    }).exec();
    assertEqual(
      ledgerCountT2,
      1,
      'T2 exactly one CreditLedger row for the order',
    );

    // ────────────────────────────────────────────────────────────────
    // T3 — amount mismatch
    // ────────────────────────────────────────────────────────────────
    section('T3 — amount mismatch fails processing');

    const walletBeforeT3 = await subRepo.findWalletByProviderId(
      creditProvider.userId,
    );

    await assertThrows(
      () => processWebhookEvent(built.webhookMismatchId.toString()),
      'T3 amount mismatch throws',
    );

    const whMismatch = await WebhookEvent.findById(built.webhookMismatchId)
      .lean<{
        processed: boolean;
        processingError: string | null;
      }>()
      .exec();
    if (whMismatch !== null) {
      assertEqual(
        whMismatch.processed,
        false,
        'T3 WebhookEvent stays unprocessed',
      );
      assert(
        whMismatch.processingError !== null &&
          whMismatch.processingError.includes('amount mismatch'),
        'T3 WebhookEvent.processingError mentions amount mismatch',
      );
    } else {
      fail('T3 webhook event unreadable');
    }

    const walletAfterT3 = await subRepo.findWalletByProviderId(
      creditProvider.userId,
    );
    if (walletAfterT3 !== null && walletBeforeT3 !== null) {
      assertEqual(
        walletAfterT3.balance,
        walletBeforeT3.balance,
        'T3 wallet balance UNCHANGED',
      );
    }

    // ────────────────────────────────────────────────────────────────
    // T4 — refund
    // ────────────────────────────────────────────────────────────────
    section('T4 — refund (PAYMENT.CAPTURE.REFUNDED)');

    await processWebhookEvent(built.webhookRefundId.toString());

    const orderT4 = await paymentRepo.findOrderById(
      built.creditOrderId.toString(),
    );
    if (orderT4 !== null) {
      assertEqual(orderT4.status, 'refunded', 'T4 Order.status === "refunded"');
      assert(orderT4.refundedAt !== null, 'T4 Order.refundedAt stamped');
    } else {
      fail('T4 order unreadable');
    }

    const walletAfterT4 = await subRepo.findWalletByProviderId(
      creditProvider.userId,
    );
    if (walletAfterT4 !== null && walletAfterT3 !== null) {
      assertEqual(
        walletAfterT4.balance,
        walletAfterT3.balance,
        'T4 wallet balance UNCHANGED (no automatic clawback)',
      );
    }

    // ────────────────────────────────────────────────────────────────
    // T5 — subscription activation
    // ────────────────────────────────────────────────────────────────
    section('T5 — subscription activation (BILLING.SUBSCRIPTION.ACTIVATED)');

    await processWebhookEvent(built.webhookSubscriptionId.toString());

    const newSub = await subRepo.findActiveSubscription(subProvider.userId);
    assert(newSub !== null, 'T5 active Subscription row created');
    if (newSub !== null) {
      assertEqual(newSub.tier, 'full', 'T5 Subscription.tier === "full"');
      assertEqual(
        newSub.billingPeriod,
        'monthly',
        'T5 Subscription.billingPeriod === "monthly"',
      );
      assertEqual(
        newSub.paypalSubscriptionId,
        PAYPAL_SUBSCRIPTION_ID,
        'T5 Subscription.paypalSubscriptionId matches',
      );
      assertEqual(
        newSub.responseLimit,
        null,
        'T5 full tier has null responseLimit',
      );

      fixtures.createdSubscriptionId = newSub._id;
    }

    const orderT5 = await paymentRepo.findOrderById(
      built.subscriptionOrderId.toString(),
    );
    if (orderT5 !== null) {
      assertEqual(
        orderT5.status,
        'fulfilled',
        'T5 Order.status === "fulfilled"',
      );
      assertEqual(
        orderT5.kind,
        'subscription',
        'T5 Order.kind === "subscription"',
      );
    } else {
      fail('T5 order unreadable');
    }

    // ────────────────────────────────────────────────────────────────
    // T6 — unknown event type
    // ────────────────────────────────────────────────────────────────
    section('T6 — unknown event type is stored and processed with no-op');

    await processWebhookEvent(built.webhookUnknownId.toString());

    const whUnknown = await WebhookEvent.findById(built.webhookUnknownId)
      .lean<{
        processed: boolean;
        relatedOrderId: Types.ObjectId | null;
        relatedSubscriptionId: Types.ObjectId | null;
        processingError: string | null;
      }>()
      .exec();
    if (whUnknown !== null) {
      assertEqual(whUnknown.processed, true, 'T6 WebhookEvent processed');
      assertEqual(
        whUnknown.relatedOrderId,
        null,
        'T6 WebhookEvent has null relatedOrderId',
      );
      assertEqual(
        whUnknown.relatedSubscriptionId,
        null,
        'T6 WebhookEvent has null relatedSubscriptionId',
      );
      assertEqual(
        whUnknown.processingError,
        null,
        'T6 WebhookEvent has no error',
      );
    } else {
      fail('T6 webhook event unreadable');
    }
  } finally {
    // ────────────────────────────────────────────────────────────────
    // Teardown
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

    if (fixtures !== null) {
      if (fixtures.createdSubscriptionId !== null) {
        await Subscription.deleteOne({
          _id: fixtures.createdSubscriptionId,
        }).exec();
        info('deleted test subscription');
      }

      const delTx = await PaymentTransaction.deleteMany({
        orderId: {
          $in: [
            fixtures.creditOrderId,
            fixtures.mismatchOrderId,
            fixtures.subscriptionOrderId,
          ],
        },
      }).exec();
      info(`deleted ${delTx.deletedCount} PaymentTransaction row(s)`);

      const delOrders = await Order.deleteMany({
        _id: {
          $in: [
            fixtures.creditOrderId,
            fixtures.mismatchOrderId,
            fixtures.subscriptionOrderId,
          ],
        },
      }).exec();
      info(`deleted ${delOrders.deletedCount} Order row(s)`);

      const delLedger = await CreditLedger.deleteMany({
        idempotencyKey: {
          $in: [`paypal-order-${fixtures.creditOrderId.toString()}`],
        },
      }).exec();
      info(`deleted ${delLedger.deletedCount} CreditLedger row(s)`);
    }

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
// Fixture builders
// ─────────────────────────────────────────────────────────────────────────────

async function buildFixtures(
  creditProviderId: string,
  subProviderId: string,
): Promise<Fixtures> {
  const creditOrder = await Order.create({
    userId: new Types.ObjectId(creditProviderId),
    guestEmail: null,
    kind: 'credit_purchase',
    status: 'pending',
    items: [
      {
        id: new Types.ObjectId().toString(),
        description: `${TEST_PACK_SIZE}-credit pack`,
        quantity: 1,
        unitPrice: {
          amountMinor: TEST_PACK_AMOUNT_MINOR,
          currency: TEST_CURRENCY,
        },
        subtotal: {
          amountMinor: TEST_PACK_AMOUNT_MINOR,
          currency: TEST_CURRENCY,
        },
        referenceType: 'credit_pack',
        referenceId: String(TEST_PACK_SIZE),
      },
    ],
    total: { amountMinor: TEST_PACK_AMOUNT_MINOR, currency: TEST_CURRENCY },
    paymentProvider: 'paypal',
    paypalOrderId: PAYPAL_ORDER_ID,
    fulfillmentReferenceId: null,
    paidAt: null,
    fulfilledAt: null,
    refundedAt: null,
  });

  const captureTransaction = await PaymentTransaction.create({
    orderId: creditOrder._id,
    type: 'capture',
    status: 'completed',
    amount: { amountMinor: TEST_PACK_AMOUNT_MINOR, currency: TEST_CURRENCY },
    paypalTransactionId: PAYPAL_CAPTURE_ID,
    providerPayload: {},
    failureReason: null,
    idempotencyKey: `paypal-create-order-${creditOrder._id.toString()}`,
  });

  const mismatchOrder = await Order.create({
    userId: new Types.ObjectId(creditProviderId),
    guestEmail: null,
    kind: 'credit_purchase',
    status: 'pending',
    items: [
      {
        id: new Types.ObjectId().toString(),
        description: `${TEST_PACK_SIZE}-credit pack`,
        quantity: 1,
        unitPrice: {
          amountMinor: TEST_PACK_AMOUNT_MINOR,
          currency: TEST_CURRENCY,
        },
        subtotal: {
          amountMinor: TEST_PACK_AMOUNT_MINOR,
          currency: TEST_CURRENCY,
        },
        referenceType: 'credit_pack',
        referenceId: String(TEST_PACK_SIZE),
      },
    ],
    total: { amountMinor: TEST_PACK_AMOUNT_MINOR, currency: TEST_CURRENCY },
    paymentProvider: 'paypal',
    paypalOrderId: MISMATCH_ORDER_ID,
    fulfillmentReferenceId: null,
    paidAt: null,
    fulfilledAt: null,
    refundedAt: null,
  });

  const subscriptionOrder = await Order.create({
    userId: new Types.ObjectId(subProviderId),
    guestEmail: null,
    kind: 'subscription',
    status: 'pending',
    items: [
      {
        id: new Types.ObjectId().toString(),
        description: 'full tier — monthly',
        quantity: 1,
        unitPrice: {
          amountMinor: TEST_SUBSCRIPTION_AMOUNT_MINOR,
          currency: TEST_CURRENCY,
        },
        subtotal: {
          amountMinor: TEST_SUBSCRIPTION_AMOUNT_MINOR,
          currency: TEST_CURRENCY,
        },
        referenceType: 'subscription_tier',
        referenceId: 'full:monthly',
      },
    ],
    total: {
      amountMinor: TEST_SUBSCRIPTION_AMOUNT_MINOR,
      currency: TEST_CURRENCY,
    },
    paymentProvider: 'paypal',
    paypalOrderId: PAYPAL_SUBSCRIPTION_ID,
    fulfillmentReferenceId: null,
    paidAt: null,
    fulfilledAt: null,
    refundedAt: null,
  });

  const whCompleted = await WebhookEvent.create({
    paypalEventId: `EVT-CAP-${RUN_TAG}`,
    eventType: 'PAYMENT.CAPTURE.COMPLETED',
    payload: buildCaptureCompletedPayload(
      PAYPAL_CAPTURE_ID,
      PAYPAL_ORDER_ID,
      TEST_PACK_AMOUNT_MINOR,
      TEST_CURRENCY,
    ),
    relatedOrderId: null,
    relatedSubscriptionId: null,
    processed: false,
    processedAt: null,
    processingError: null,
    receivedAt: new Date(),
  });

  const whMismatch = await WebhookEvent.create({
    paypalEventId: `EVT-CAP-BAD-${RUN_TAG}`,
    eventType: 'PAYMENT.CAPTURE.COMPLETED',
    payload: buildCaptureCompletedPayload(
      `PP-CAP-BAD-${RUN_TAG}`,
      MISMATCH_ORDER_ID,
      99999,
      TEST_CURRENCY,
    ),
    relatedOrderId: null,
    relatedSubscriptionId: null,
    processed: false,
    processedAt: null,
    processingError: null,
    receivedAt: new Date(),
  });

  const whRefund = await WebhookEvent.create({
    paypalEventId: `EVT-REF-${RUN_TAG}`,
    eventType: 'PAYMENT.CAPTURE.REFUNDED',
    payload: {
      id: `EVT-REF-${RUN_TAG}`,
      event_type: 'PAYMENT.CAPTURE.REFUNDED',
      resource: {
        id: PAYPAL_REFUND_ID,
        supplementary_data: {
          related_ids: {
            capture_id: PAYPAL_CAPTURE_ID,
          },
        },
      },
    },
    relatedOrderId: null,
    relatedSubscriptionId: null,
    processed: false,
    processedAt: null,
    processingError: null,
    receivedAt: new Date(),
  });

  const whSubscription = await WebhookEvent.create({
    paypalEventId: `EVT-SUB-${RUN_TAG}`,
    eventType: 'BILLING.SUBSCRIPTION.ACTIVATED',
    payload: {
      id: `EVT-SUB-${RUN_TAG}`,
      event_type: 'BILLING.SUBSCRIPTION.ACTIVATED',
      resource: {
        id: PAYPAL_SUBSCRIPTION_ID,
        status: 'ACTIVE',
      },
    },
    relatedOrderId: null,
    relatedSubscriptionId: null,
    processed: false,
    processedAt: null,
    processingError: null,
    receivedAt: new Date(),
  });

  const whUnknown = await WebhookEvent.create({
    paypalEventId: `EVT-UNK-${RUN_TAG}`,
    eventType: 'PAYMENT.SALE.COMPLETED',
    payload: {
      id: `EVT-UNK-${RUN_TAG}`,
      event_type: 'PAYMENT.SALE.COMPLETED',
      resource: {
        id: `SALE-${RUN_TAG}`,
      },
    },
    relatedOrderId: null,
    relatedSubscriptionId: null,
    processed: false,
    processedAt: null,
    processingError: null,
    receivedAt: new Date(),
  });

  return {
    creditOrderId: creditOrder._id,
    mismatchOrderId: mismatchOrder._id,
    captureTransactionId: captureTransaction._id,
    webhookCompletedId: whCompleted._id,
    webhookMismatchId: whMismatch._id,
    webhookRefundId: whRefund._id,
    webhookUnknownId: whUnknown._id,
    subscriptionOrderId: subscriptionOrder._id,
    webhookSubscriptionId: whSubscription._id,
    createdSubscriptionId: null,
  };
}

function buildCaptureCompletedPayload(
  captureId: string,
  orderId: string,
  amountMinor: number,
  currency: string,
): Record<string, unknown> {
  const major = Math.floor(amountMinor / 100);
  const minor = amountMinor % 100;
  const decimal = `${major}.${minor.toString().padStart(2, '0')}`;
  return {
    resource: {
      id: captureId,
      supplementary_data: {
        related_ids: {
          order_id: orderId,
        },
      },
      amount: {
        value: decimal,
        currency_code: currency,
      },
    },
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Loader helpers
// ─────────────────────────────────────────────────────────────────────────────

async function loadPlatformConfigOrThrow(): Promise<PlatformConfigSchema> {
  const config = await PlatformConfig.findById(PLATFORM_CONFIG_SINGLETON_ID)
    .lean<PlatformConfigSchema>()
    .exec();
  if (config === null) {
    throw new Error(
      'PlatformConfig singleton missing. Run ' +
        "'npm run seed:config --workspace=@businessplus/api' first.",
    );
  }
  return config;
}

async function resolveUserByEmail(
  email: string,
): Promise<{ readonly userId: string }> {
  const user = await User.findOne({ email })
    .lean<{ _id: Types.ObjectId }>()
    .exec();
  if (user === null) {
    throw new Error(`User '${email}' not found. Run seed:providers first.`);
  }
  return { userId: user._id.toString() };
}

async function ensureWalletExists(providerId: string): Promise<void> {
  const existing = await subRepo.findWalletByProviderId(providerId);
  if (existing !== null) {
    return;
  }
  try {
    await subRepo.createWallet(providerId);
  } catch (err) {
    const e = err as { code?: unknown };
    if (e.code !== 11000) {
      throw err;
    }
  }
}

async function clearActiveSubscriptionForProvider(
  providerId: string,
): Promise<string | null> {
  const existing = await subRepo.findActiveSubscription(providerId);
  if (existing === null) {
    return null;
  }
  await Subscription.deleteOne({ _id: existing._id }).exec();
  return existing._id.toString();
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