/**
 * @businessplus/api — Phase 9 smoke test for the quotation submission
 * flow.
 *
 * One-shot verification script. Runs against a dev database, exercises
 * the full `createQuotation` service path (validation → moderation →
 * insert → back-fill → entitlement charge → counters → state
 * transition), and tears down every fixture it creates. Exits non-zero
 * on any assertion failure.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHAT IS VERIFIED
 * ═════════════════════════════════════════════════════════════════════
 *
 *   T1. Happy-path submission in launch mode — outcome is a
 *       `Quotation` with `status: 'submitted'` and the expected fields
 *       (providerId, customerId, amount, refNumber, validUntil).
 *
 *   T2. Side effects of T1 —
 *         • Quotation row is persisted with matching provider snapshot.
 *         • QR counters bumped: `totalQuotationCount === 1`,
 *           `items[0].quotationCount === 1`, `items[0].status ===
 *           'quotations_received'`.
 *         • LeadAssignment transitioned `viewed → quoted` and its
 *           `quotationId` now points at the new quotation.
 *         • LeadEvent row exists for the `viewed → quoted` transition
 *           with `actorType: 'provider'`.
 *         • ModerationLog row is back-filled with
 *           `entityType: 'quotation'` and `entityId: { quotation._id }`.
 *         • Wallet balance is UNCHANGED (launch mode → full tier
 *           → no charge).
 *
 *   T3. Idempotent retry — a second submission for the same
 *       (QR, item) returns the EXISTING quotation rather than throwing
 *       or inserting a duplicate. Exactly one Quotation row exists for
 *       the triple.
 *
 *   T4. Error path — submission for an item the provider is not
 *       assigned to yields 404 `LEAD_NOT_FOUND` (not 403 — ownership
 *       discipline).
 *
 *   T5. Error path — submission with a `validUntil` in the past
 *       yields 400 `INVALID_INPUT` before any DB write.
 *
 *   T6. Monetized credit path — with `platformMode: 'monetized'` and
 *       `isQuoteRequestFree: false`, a submission on a fresh
 *       assignment consumes exactly one credit: wallet balance drops
 *       by 1, a `quotation_charge` ledger row is written with
 *       idempotencyKey `quotation-charge-{quotationId}`.
 *
 * ═════════════════════════════════════════════════════════════════════
 * KNOWN INTEGRATION GAP — T3 WILL FAIL ON CURRENT CODE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `applyStateTransition` (in `matching.service.ts`) writes `state`,
 *   `notifiedAt`, `viewedAt`, `closedAt` — but does NOT carry a
 *   `quotationId` into the patch, even though the repository's
 *   `UpdateAssignmentStateInput` supports it. As a result,
 *   `LeadAssignment.quotationId` stays `null` after a successful
 *   submission, and the idempotent-retry branch in
 *   `createQuotation` step 6 never fires. A second submission from
 *   the same provider hits step 8 with `state: 'quoted'` and throws
 *   422 `LEAD_NOT_RESPONDABLE`.
 *
 *   T3 verifies the CORRECT behavior (idempotent replay). It will
 *   fail with the current code, which is the point — a smoke test
 *   that never fails is a smoke test that isn't sharp enough.
 *
 *   The fix ships in a follow-up file: a small addition to
 *   `quotation.service.ts` that calls
 *   `matchingRepo.updateAssignmentState({ id, toState: 'quoted',
 *   quotationId })` immediately after the transition. This uses the
 *   repository API as shipped — no change to `matching.service.ts`.
 *
 * ═════════════════════════════════════════════════════════════════════
 * HOW TO RUN
 * ═════════════════════════════════════════════════════════════════════
 *
 *   From the repo root:
 *
 *     npx tsx --env-file=./.env \
 *       apps/api/src/scripts/smoke-quotation.ts
 *
 *   Exit code 0 = all assertions passed.
 *   Exit code 1 = at least one assertion failed; see the summary.
 *
 * ═════════════════════════════════════════════════════════════════════
 * PRECONDITIONS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   - `.env` loaded with `MONGODB_URI` + `MONGODB_DB_NAME`.
 *   - Provider seeds have run: `provider1@test.local` exists.
 *   - PlatformConfig singleton exists: `seed:config` has run.
 *   - The test creates and destroys its own QR / LeadAssignment
 *     fixtures. It does NOT touch existing quote requests or
 *     assignments.
 *
 * ═════════════════════════════════════════════════════════════════════
 * CONSOLE.LOG EXCEPTION
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The codebase rule is "no console.log — use console.warn/error or
 *   an injected logger". That rule governs APPLICATION code. This is
 *   a one-shot verification script whose entire purpose is stdout;
 *   the seed scripts and smoke-credits.ts establish the same
 *   precedent.
 *
 * ESM note:
 *   `Types` is imported as a value because this file constructs
 *   ObjectIds at runtime.
 */

import { Types } from 'mongoose';

import { connectDatabase, disconnectDatabase } from '../config/database';

import { CreditLedger } from '../shared/models/CreditLedger.model';
import { LeadAssignment } from '../shared/models/LeadAssignment.model';
import { LeadEvent } from '../shared/models/LeadEvent.model';
import {
  PlatformConfig,
  PLATFORM_CONFIG_SINGLETON_ID,
} from '../shared/models/PlatformConfig.model';
import { Quotation } from '../shared/models/Quotation.model';
import { QuoteRequest } from '../shared/models/QuoteRequest.model';
import { User } from '../shared/models/User.model';

import { createQuotation } from '../modules/quotation/quotation.service';
import { grantCredits } from '../modules/subscription/subscription.service';
import * as subRepo from '../modules/subscription/subscription.repository';

import type { PlatformConfigSchema } from '../shared/models/PlatformConfig.model';
import type { Quotation as WireQuotation } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

const TEST_PROVIDER_EMAIL = 'provider1@test.local';

// A unique refNumber per run so a crash mid-teardown does not poison
// subsequent runs via the unique index on `refNumber`.
const TEST_REF_NUMBER = `REF-TEST-Q9-${Date.now()
  .toString(36)
  .toUpperCase()}`;

// Seed-known IDs (from handoff §9). Any valid ObjectId would satisfy
// the model validators, but using real ones keeps the fixture
// realistic and lets a human inspect it without confusion.
const TEST_CITY_ID = '6aaae34f28f2c7fb254d640f'; // Dubai
const TEST_SERVICE_ID = '6aaaef3a28f2c7fb254dc26e'; // deep cleaning
const TEST_CATEGORY_ID = '6aaa00000000000000000001'; // placeholder

// Fresh credit ledger key for T6. Namespaced and per-run so replays
// against a shared dev DB do not collide.
const T6_GRANT_KEY = `smoke-q9-grant-${Date.now().toString(36)}`;
const T6_GRANT_AMOUNT = 5;

// ─────────────────────────────────────────────────────────────────────────────
// Assertion helpers — same shape as smoke-credits.ts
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

/**
 * Assert that an async function throws an error whose `code` field
 * matches the expected code. Returns the thrown error for further
 * inspection. If it does not throw, or throws with the wrong code,
 * the assertion fails.
 */
async function assertThrowsWithCode(
  fn: () => Promise<unknown>,
  expectedCode: string,
  message: string,
): Promise<unknown | null> {
  try {
    await fn();
    fail(`${message} — expected throw with code '${expectedCode}', got no throw`);
    return null;
  } catch (err) {
    const e = err as { code?: unknown; message?: unknown };
    if (e.code === expectedCode) {
      pass(message);
      return err;
    }
    fail(
      `${message} — expected code '${expectedCode}', got ` +
        `'${String(e.code)}' (${String(e.message)})`,
    );
    return err;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Fixture types
// ─────────────────────────────────────────────────────────────────────────────

interface TestFixtures {
  readonly qrId: Types.ObjectId;
  readonly itemIds: readonly [string, string, string];
  readonly assignmentId0: Types.ObjectId;
  readonly assignmentId1: Types.ObjectId;
}

// ─────────────────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  console.log('');
  console.log('════════════════════════════════════════════════════════════════');
  console.log(' Phase 9 smoke test — quotation submission flow');
  console.log('════════════════════════════════════════════════════════════════');

  await connectDatabase();
  info('database connected');

  const originalConfig = await loadPlatformConfigOrThrow();
  info(`platformMode snapshot: '${originalConfig.platformMode}'`);

  const providerUser = await resolveTestProvider();
  info(`test provider: ${TEST_PROVIDER_EMAIL} (userId=${providerUser.userId})`);

  await ensureWalletExists(providerUser.userId);
  const walletSnapshotBefore = await subRepo.findWalletByProviderId(
    providerUser.userId,
  );
  info(
    `wallet snapshot: balance=${walletSnapshotBefore?.balance ?? 0}, ` +
      `purchased=${walletSnapshotBefore?.totalPurchased ?? 0}, ` +
      `consumed=${walletSnapshotBefore?.totalConsumed ?? 0}`,
  );

  let fixtures: TestFixtures | null = null;

  try {
    // ────────────────────────────────────────────────────────────────
    // Setup — build fixtures
    // ────────────────────────────────────────────────────────────────
    section('Setup — create test fixtures');

    fixtures = await buildFixtures(providerUser.userId);
    info(`QR: ${fixtures.qrId.toString()} (${TEST_REF_NUMBER})`);
    info(`itemIds[0]: ${fixtures.itemIds[0]} (assignment for T1/T2/T3)`);
    info(`itemIds[1]: ${fixtures.itemIds[1]} (assignment for T6)`);
    info(`itemIds[2]: ${fixtures.itemIds[2]} (no assignment — for T4)`);

    // ────────────────────────────────────────────────────────────────
    // T1 — happy-path submission (launch mode)
    // ────────────────────────────────────────────────────────────────
    section('T1 — happy-path submission (launch mode → full_tier)');

    const t1Quotation: WireQuotation = await createQuotation(
      providerUser.userId,
      {
        quoteRequestId: fixtures.qrId.toString(),
        itemId: fixtures.itemIds[0],
        amountMinor: 25000,
        message:
          'I can complete this deep cleaning tomorrow morning. ' +
          'All equipment and materials included.',
        validUntil: futureIsoDate(30),
      },
    );

    assertEqual(t1Quotation.status, 'submitted', 'T1 outcome status is "submitted"');
    assertEqual(
      t1Quotation.quoteRequestId,
      fixtures.qrId.toString(),
      'T1 quotation references the test QR',
    );
    assertEqual(
      t1Quotation.itemId,
      fixtures.itemIds[0],
      'T1 quotation references item[0]',
    );
    assertEqual(
      t1Quotation.providerId,
      providerUser.userId,
      'T1 quotation providerId matches',
    );
    assertEqual(t1Quotation.amount.amountMinor, 25000, 'T1 amount is 25000 minor');
    assertEqual(t1Quotation.refNumber, TEST_REF_NUMBER, 'T1 refNumber matches QR');

    // ────────────────────────────────────────────────────────────────
    // T2 — side effects of T1
    // ────────────────────────────────────────────────────────────────
    section('T2 — side effects of T1');

    // -- Quotation row is persisted
    const t2QuotationRow = await Quotation.findById(t1Quotation.id).exec();
    assert(t2QuotationRow !== null, 'T2 Quotation row exists in DB');

    // -- QR counters bumped
    const t2Qr = await QuoteRequest.findById(fixtures.qrId)
      .lean<{
        totalQuotationCount: number;
        items: Array<{
          id: string;
          quotationCount: number;
          status: string;
        }>;
      }>()
      .exec();
    if (t2Qr !== null) {
      assertEqual(t2Qr.totalQuotationCount, 1, 'T2 QR.totalQuotationCount === 1');
      const item0 = t2Qr.items.find((i) => i.id === fixtures!.itemIds[0]);
      if (item0) {
        assertEqual(item0.quotationCount, 1, 'T2 items[0].quotationCount === 1');
        assertEqual(
          item0.status,
          'quotations_received',
          'T2 items[0].status === "quotations_received"',
        );
      } else {
        fail('T2 items[0] not found in QR');
      }
    } else {
      fail('T2 QR not readable');
    }

    // -- LeadAssignment transitioned
    const t2Assignment0 = await LeadAssignment.findById(
      fixtures.assignmentId0,
    )
      .lean<{
        state: string;
        quotationId: Types.ObjectId | null;
      }>()
      .exec();
    if (t2Assignment0 !== null) {
      assertEqual(t2Assignment0.state, 'quoted', 'T2 assignment state === "quoted"');
      // ⚠ KNOWN GAP — this is the assertion that fails on current code.
      // See the file header ("KNOWN INTEGRATION GAP").
      assert(
        t2Assignment0.quotationId !== null &&
          t2Assignment0.quotationId.toString() === t1Quotation.id,
        'T2 assignment.quotationId points at the new quotation',
      );
    } else {
      fail('T2 assignment[0] not readable');
    }

    // -- LeadEvent row exists for viewed → quoted
    const t2Event = await LeadEvent.findOne({
      leadAssignmentId: fixtures.assignmentId0,
      toState: 'quoted',
    })
      .lean<{ fromState: string; actorType: string }>()
      .exec();
    assert(t2Event !== null, 'T2 LeadEvent row exists for the transition');
    if (t2Event !== null) {
      assertEqual(t2Event.fromState, 'viewed', 'T2 event fromState === "viewed"');
      assertEqual(t2Event.actorType, 'provider', 'T2 event actorType === "provider"');
    }

    // -- ModerationLog back-filled
    const t2Log = await (
      await import('../shared/models/ModerationLog.model')
    ).ModerationLog.findOne({
      entityType: 'quotation',
      entityId: t1Quotation.id,
    })
      .lean<{ action: string; surface: string }>()
      .exec();
    assert(t2Log !== null, 'T2 ModerationLog back-filled with quotation id');
    if (t2Log !== null) {
      assertEqual(t2Log.action, 'allowed', 'T2 moderation action === "allowed"');
      assertEqual(
        t2Log.surface,
        'quotation_message',
        'T2 moderation surface === "quotation_message"',
      );
    }

    // -- Wallet balance UNCHANGED (launch = full tier = no-op)
    const t2Wallet = await subRepo.findWalletByProviderId(providerUser.userId);
    if (t2Wallet !== null && walletSnapshotBefore !== null) {
      assertEqual(
        t2Wallet.balance,
        walletSnapshotBefore.balance,
        'T2 wallet balance UNCHANGED (full_tier no-op)',
      );
    }

    // -- No credit ledger row created for the quotation charge
    const t2LedgerRows = await CreditLedger.countDocuments({
      idempotencyKey: `quotation-charge-${t1Quotation.id}`,
    }).exec();
    assertEqual(
      t2LedgerRows,
      0,
      'T2 no ledger row created for full_tier submission',
    );

    // ────────────────────────────────────────────────────────────────
    // T3 — idempotent retry
    // ────────────────────────────────────────────────────────────────
    section('T3 — idempotent retry on same (QR, item)');

    const t3Quotation: WireQuotation = await createQuotation(
      providerUser.userId,
      {
        quoteRequestId: fixtures.qrId.toString(),
        itemId: fixtures.itemIds[0],
        amountMinor: 25000,
        message:
          'I can complete this deep cleaning tomorrow morning. ' +
          'All equipment and materials included.',
        validUntil: futureIsoDate(30),
      },
    );

    assertEqual(
      t3Quotation.id,
      t1Quotation.id,
      'T3 returns the SAME quotation id (idempotent)',
    );

    const t3QuotationCount = await Quotation.countDocuments({
      quoteRequestId: fixtures.qrId,
      itemId: new Types.ObjectId(fixtures.itemIds[0]),
      providerId: new Types.ObjectId(providerUser.userId),
    }).exec();
    assertEqual(t3QuotationCount, 1, 'T3 exactly one Quotation row for the triple');

    // ────────────────────────────────────────────────────────────────
    // T4 — error path: provider not assigned to item
    // ────────────────────────────────────────────────────────────────
    section('T4 — error path: provider not assigned to item');

    await assertThrowsWithCode(
      () =>
        createQuotation(providerUser.userId, {
          quoteRequestId: fixtures!.qrId.toString(),
          itemId: fixtures!.itemIds[2],
          amountMinor: 25000,
          message: 'Any content — should never reach the DB.',
          validUntil: futureIsoDate(30),
        }),
      'LEAD_NOT_FOUND',
      'T4 unassigned item yields LEAD_NOT_FOUND',
    );

    // ────────────────────────────────────────────────────────────────
    // T5 — error path: validUntil in the past
    // ────────────────────────────────────────────────────────────────
    section('T5 — error path: validUntil in the past');

    await assertThrowsWithCode(
      () =>
        createQuotation(providerUser.userId, {
          quoteRequestId: fixtures!.qrId.toString(),
          itemId: fixtures!.itemIds[0],
          amountMinor: 25000,
          message: 'Any content.',
          validUntil: pastIsoDate(1),
        }),
      'INVALID_INPUT',
      'T5 past validUntil yields INVALID_INPUT',
    );

    // ────────────────────────────────────────────────────────────────
    // T6 — monetized credit path (integration with Phase 8.4)
    // ────────────────────────────────────────────────────────────────
    section('T6 — monetized credit path (fresh assignment)');

    // Flip PlatformConfig to monetized for the duration of T6.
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
    info('PlatformConfig flipped to monetized');

    // Grant fresh credits so the charge has something to debit.
    const grant = await grantCredits(
      providerUser.userId,
      T6_GRANT_AMOUNT,
      'admin_adjustment',
      T6_GRANT_KEY,
      null,
      null,
    );
    assertEqual(grant.kind, 'granted', 'T6 credit grant succeeded');

    const walletBeforeT6 = await subRepo.findWalletByProviderId(
      providerUser.userId,
    );
    if (walletBeforeT6 === null) {
      fail('T6 aborted — wallet missing after grant (unreachable)');
    } else {
      const t6Quotation = await createQuotation(providerUser.userId, {
        quoteRequestId: fixtures.qrId.toString(),
        itemId: fixtures.itemIds[1],
        amountMinor: 30000,
        message:
          'I can also handle this one. Same crew, same standards.',
        validUntil: futureIsoDate(30),
      });

      assertEqual(
        t6Quotation.status,
        'submitted',
        'T6 outcome status is "submitted"',
      );

      // Wallet charged by exactly 1 credit.
      const walletAfterT6 = await subRepo.findWalletByProviderId(
        providerUser.userId,
      );
      if (walletAfterT6 !== null) {
        assertEqual(
          walletAfterT6.balance,
          walletBeforeT6.balance - 1,
          'T6 wallet balance decremented by 1',
        );
        assertEqual(
          walletAfterT6.totalConsumed,
          walletBeforeT6.totalConsumed + 1,
          'T6 totalConsumed incremented by 1',
        );
      }

      // Ledger row written for the charge.
      const t6Ledger = await CreditLedger.findOne({
        idempotencyKey: `quotation-charge-${t6Quotation.id}`,
      })
        .lean<{ delta: number; reason: string }>()
        .exec();
      assert(t6Ledger !== null, 'T6 CreditLedger row exists for the charge');
      if (t6Ledger !== null) {
        assertEqual(t6Ledger.delta, -1, 'T6 ledger delta === -1');
        assertEqual(
          t6Ledger.reason,
          'quotation_charge',
          'T6 ledger reason === "quotation_charge"',
        );
      }
    }
  } finally {
    // ────────────────────────────────────────────────────────────────
    // Teardown
    // ────────────────────────────────────────────────────────────────
    section('Teardown');

    // Restore PlatformConfig.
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

    // Delete test-created rows.
    if (fixtures !== null) {
      const delEvents = await LeadEvent.deleteMany({
        quoteRequestId: fixtures.qrId,
      }).exec();
      info(`deleted ${delEvents.deletedCount} LeadEvent row(s)`);

      const delQuotations = await Quotation.deleteMany({
        quoteRequestId: fixtures.qrId,
      }).exec();
      info(`deleted ${delQuotations.deletedCount} Quotation row(s)`);

      const delAssignments = await LeadAssignment.deleteMany({
        quoteRequestId: fixtures.qrId,
      }).exec();
      info(`deleted ${delAssignments.deletedCount} LeadAssignment row(s)`);

      const delQr = await QuoteRequest.deleteOne({
        _id: fixtures.qrId,
      }).exec();
      info(`deleted ${delQr.deletedCount} QuoteRequest row(s)`);

      // Clean the T6 grant ledger row.
      const delGrantLedger = await CreditLedger.deleteMany({
        idempotencyKey: T6_GRANT_KEY,
      }).exec();
      info(`deleted ${delGrantLedger.deletedCount} grant ledger row(s)`);
    }

    // NOTE: the wallet's `balance` is NOT restored. Same discipline as
    // smoke-credits.ts — the accounting invariant is the authoritative
    // signal; forcing the balance back would hide drift rather than
    // reveal it. If a pristine dev DB is required, wipe the
    // `credit_*` collections and re-seed.
    //
    // NOTE: ModerationLog rows are NOT deleted. They are audit records;
    // removing them would violate their append-only contract. On a dev
    // DB they accumulate harmlessly.

    await disconnectDatabase();
    info('database disconnected');
  }

  // ────────────────────────────────────────────────────────────────
  // Summary
  // ────────────────────────────────────────────────────────────────
  console.log('');
  console.log('════════════════════════════════════════════════════════════════');
  console.log(` Results: ${passedCount} passed, ${failedCount} failed`);
  console.log('════════════════════════════════════════════════════════════════');
  console.log('');

  if (failedCount > 0) {
    console.log(' NOTE: T2/T3 failures are the KNOWN INTEGRATION GAP');
    console.log(' documented in this file\'s header — the fix ships next turn');
    console.log(' as a small addition to quotation.service.ts. Other failures');
    console.log(' are genuine defects and warrant investigation.');
    console.log('');
  }

  process.exit(failedCount > 0 ? 1 : 0);
}

// ─────────────────────────────────────────────────────────────────────────────
// Fixture builders
// ─────────────────────────────────────────────────────────────────────────────

async function buildFixtures(providerUserId: string): Promise<TestFixtures> {
  const itemId0 = new Types.ObjectId().toString();
  const itemId1 = new Types.ObjectId().toString();
  const itemId2 = new Types.ObjectId().toString();

  const qr = await QuoteRequest.create({
    refNumber: TEST_REF_NUMBER,
    customerId: new Types.ObjectId(providerUserId),
    cityId: new Types.ObjectId(TEST_CITY_ID),
    address: {
      streetAddress: 'Smoke Test Street 1',
      buildingName: null,
      aptNo: null,
      cityId: new Types.ObjectId(TEST_CITY_ID),
      cityName: 'Dubai',
      geoPoint: {
        type: 'Point',
        coordinates: [55.2708, 25.2048],
      },
      geocoded: true,
    },
    items: [itemId0, itemId1, itemId2].map((id) => ({
      id,
      service: {
        serviceId: new Types.ObjectId(TEST_SERVICE_ID),
        serviceName: 'Deep Cleaning',
        serviceSlug: 'deep-cleaning',
        categoryId: new Types.ObjectId(TEST_CATEGORY_ID),
        categoryName: 'Cleaning',
        categorySlug: 'cleaning',
        thumbnailPublicId: null,
      },
      formData: {},
      attachmentPublicIds: [],
      schemaVersion: 1,
      status: 'pending',
    })),
    status: 'active',
    totalQuotationCount: 0,
    customerNote: null,
    expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
  });

  // Create one assignment per item[0] and items[1]. items[2] is
  // deliberately left unassigned for T4.
  const [assignment0] = await LeadAssignment.create([
    {
      quoteRequestId: qr._id,
      itemId: new Types.ObjectId(itemId0),
      refNumber: qr.refNumber,
      providerId: new Types.ObjectId(providerUserId),
      cityId: qr.cityId,
      rank: 1,
      score: 1.0,
      distanceMeters: 500,
      tierAtAssignment: 'full',
      state: 'viewed',
      quotationId: null,
    },
  ]);

  const [assignment1] = await LeadAssignment.create([
    {
      quoteRequestId: qr._id,
      itemId: new Types.ObjectId(itemId1),
      refNumber: qr.refNumber,
      providerId: new Types.ObjectId(providerUserId),
      cityId: qr.cityId,
      rank: 1,
      score: 1.0,
      distanceMeters: 500,
      tierAtAssignment: 'full',
      state: 'viewed',
      quotationId: null,
    },
  ]);

  if (!assignment0 || !assignment1) {
    throw new Error(
      'buildFixtures: LeadAssignment.create returned no documents. ' +
        'This should be unreachable.',
    );
  }

  return {
    qrId: qr._id,
    itemIds: [itemId0, itemId1, itemId2] as const,
    assignmentId0: assignment0._id,
    assignmentId1: assignment1._id,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Input helpers
// ─────────────────────────────────────────────────────────────────────────────

function futureIsoDate(daysAhead: number): string {
  return new Date(
    Date.now() + daysAhead * 24 * 60 * 60 * 1000,
  ).toISOString();
}

function pastIsoDate(daysAgo: number): string {
  return new Date(
    Date.now() - daysAgo * 24 * 60 * 60 * 1000,
  ).toISOString();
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

async function resolveTestProvider(): Promise<{
  readonly userId: string;
}> {
  const user = await User.findOne({ email: TEST_PROVIDER_EMAIL })
    .lean<{ _id: Types.ObjectId }>()
    .exec();
  if (user === null) {
    throw new Error(
      `Test provider '${TEST_PROVIDER_EMAIL}' not found. Run ` +
        "'npm run seed:providers --workspace=@businessplus/api' first.",
    );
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
    // Race lost — the wallet exists now.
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