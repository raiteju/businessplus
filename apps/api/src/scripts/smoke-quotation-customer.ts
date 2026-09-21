/**
 * @businessplus/api — Phase 9 smoke test for the customer-side
 * quotation decision flow.
 *
 * One-shot verification script. Runs against a dev database, exercises
 * the full customer-side surface (view / best-value / reject / accept /
 * list), and tears down every fixture it creates. Exits non-zero on
 * any assertion failure.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHAT IS VERIFIED
 * ═════════════════════════════════════════════════════════════════════
 *
 *   T1. List — quotations for one item of the caller's own QR.
 *
 *   T2. View — `submitted → viewed`, `viewedAt` stamped once. A
 *       repeat view is idempotent and does NOT refresh `viewedAt`.
 *
 *   T3. Best-value toggle — flag flips both ways; `status` unchanged.
 *
 *   T4. Reject — status `rejected`, `rejectedAt` stamped. NO cascade
 *       to the sibling quotations or the LeadAssignments.
 *
 *   T5. Accept — the cascade:
 *         • winner quotation  → `accepted`, `acceptedAt` stamped
 *         • other in-flight   → `rejected` (bulk)
 *         • already-terminal  → untouched
 *         • QR item           → `awarded`, `awardedQuotationId`,
 *                               `awardedProviderId`, `awardedAmount`
 *         • QR status         → `awarded`
 *         • winner assignment → `won`
 *         • loser assignment  → `lost` (only for providers whose bids
 *                               were in-flight at accept time)
 *
 *   T6. Idempotent re-accept — returns the same quotation, zero
 *       additional siblings rejected, no re-cascade.
 *
 *   T7. Ownership — a foreign customer hitting the same quotation
 *       yields 404.
 *
 *   T8. Second accept with a different quotation on an already-awarded
 *       item yields 409 `ITEM_ALREADY_AWARDED`.
 *
 * ═════════════════════════════════════════════════════════════════════
 * DOCUMENTED BEHAVIOR — REJECTED-BID ASSIGNMENTS STAY AT `quoted`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   When a customer rejects a bid directly (`rejectQuotation`), the
 *   bid's `Quotation.status` becomes `rejected`, but the bidder's
 *   `LeadAssignment.state` remains `quoted`. This is intentional:
 *
 *     - `LeadAssignment` tracks the LEAD lifecycle (still open until
 *       awarded or expired).
 *     - `Quotation.status` tracks the BID lifecycle (closed on
 *       rejection).
 *
 *   When a DIFFERENT bid is later accepted, the accept cascade only
 *   transitions assignments whose bids were IN-FLIGHT at accept time.
 *   Rejected-bid assignments stay at `quoted` — a known Phase 9
 *   limitation, documented in `quotation.service.ts` under "SCOPE —
 *   WHAT THIS FILE OWNS". The fix (a `quoted → viewed` back-transition
 *   or a proper `bid_rejected` substate) is a Phase 10 refinement.
 *
 *   T4 and T5 assert this current behavior explicitly so a future
 *   change to the state machine is a deliberate decision, not a
 *   surprise. Any future fix must update both this file AND its
 *   documentation.
 *
 * ═════════════════════════════════════════════════════════════════════
 * FIXTURE DESIGN
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The test does NOT run the matching engine. It constructs fixtures
 *   directly against the models:
 *
 *     1. One QuoteRequest owned by `customer@test.local`, with a
 *        single item.
 *     2. Three Quotations from `provider1/2/3@test.local`, all on that
 *        item, all in `submitted` status.
 *     3. Three LeadAssignments, one per provider, each in state
 *        `quoted` with `quotationId` back-referencing the matching
 *        quotation.
 *
 *   This isolates the customer-side decisions from the matching/
 *   provider-side paths. Those are already verified by
 *   `smoke-quotation.ts` (31/31 passing).
 *
 * ═════════════════════════════════════════════════════════════════════
 * HOW TO RUN
 * ═════════════════════════════════════════════════════════════════════
 *
 *   From the repo root:
 *
 *     npx tsx --env-file=./.env \
 *       apps/api/src/scripts/smoke-quotation-customer.ts
 *
 *   Exit code 0 = all assertions passed.
 *   Exit code 1 = at least one assertion failed; see the summary.
 *
 * ═════════════════════════════════════════════════════════════════════
 * PRECONDITIONS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   - `.env` loaded with `MONGODB_URI` + `MONGODB_DB_NAME`.
 *   - Seed accounts exist: `customer@test.local`,
 *     `provider1/2/3@test.local` (from `seed-admin` + `seed-providers`).
 *   - PlatformConfig singleton exists (`seed:config`).
 *
 *   The test creates and destroys its own QR / LeadAssignment /
 *   Quotation fixtures. It does NOT touch any pre-existing data.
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

import { LeadAssignment } from '../shared/models/LeadAssignment.model';
import { LeadEvent } from '../shared/models/LeadEvent.model';
import {
  PlatformConfig,
  PLATFORM_CONFIG_SINGLETON_ID,
} from '../shared/models/PlatformConfig.model';
import { Quotation } from '../shared/models/Quotation.model';
import { QuoteRequest } from '../shared/models/QuoteRequest.model';
import { User } from '../shared/models/User.model';

import {
  acceptQuotation,
  listQuotationsForItem,
  rejectQuotation,
  toggleBestValue,
  viewQuotation,
} from '../modules/quotation/quotation-customer.service';

import type { PlatformConfigSchema } from '../shared/models/PlatformConfig.model';

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

const TEST_CUSTOMER_EMAIL = 'customer@test.local';
const TEST_PROVIDER_EMAILS = [
  'provider1@test.local',
  'provider2@test.local',
  'provider3@test.local',
] as const;

// Unique per run so a crash mid-teardown does not poison subsequent
// runs via the unique index on `QuoteRequest.refNumber`.
const TEST_REF_NUMBER = `REF-TEST-Q9C-${Date.now()
  .toString(36)
  .toUpperCase()}`;

// Seed-known IDs (handoff §9). Dubai city; deep-cleaning service.
const TEST_CITY_ID = '6aaae34f28f2c7fb254d640f';
const TEST_SERVICE_ID = '6aaaef3a28f2c7fb254dc26e';
const TEST_CATEGORY_ID = '6aaa00000000000000000001';

// Three distinct amounts so the award assertion can pinpoint the
// winner unambiguously.
const QUOTATION_AMOUNTS = [25000, 30000, 35000] as const;

// ─────────────────────────────────────────────────────────────────────────────
// Assertion helpers — same shape as the other smoke tests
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

async function assertThrowsWithCode(
  fn: () => Promise<unknown>,
  expectedCode: string,
  message: string,
): Promise<unknown | null> {
  try {
    await fn();
    fail(
      `${message} — expected throw with code '${expectedCode}', got no throw`,
    );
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
  readonly itemId: string;
  readonly quotationIds: readonly [string, string, string];
  readonly assignmentIds: readonly [
    Types.ObjectId,
    Types.ObjectId,
    Types.ObjectId,
  ];
}

// ─────────────────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  console.log('');
  console.log('════════════════════════════════════════════════════════════════');
  console.log(' Phase 9 smoke test — customer-side quotation flow');
  console.log('════════════════════════════════════════════════════════════════');

  await connectDatabase();
  info('database connected');

  const originalConfig = await loadPlatformConfigOrThrow();
  info(`platformMode snapshot: '${originalConfig.platformMode}'`);

  const customer = await resolveUserByEmail(TEST_CUSTOMER_EMAIL);
  info(`customer: ${TEST_CUSTOMER_EMAIL} (userId=${customer.userId})`);

  const providers = await Promise.all(
    TEST_PROVIDER_EMAILS.map((email) => resolveUserByEmail(email)),
  );
  info(`providers: ${TEST_PROVIDER_EMAILS.join(', ')}`);

  let fixtures: TestFixtures | null = null;

  try {
    // ────────────────────────────────────────────────────────────────
    // Setup
    // ────────────────────────────────────────────────────────────────
    section('Setup — create test fixtures');

    fixtures = await buildFixtures(
      customer.userId,
      [providers[0]!.userId, providers[1]!.userId, providers[2]!.userId],
    );
    info(`QR: ${fixtures.qrId.toString()} (${TEST_REF_NUMBER})`);
    info(`itemId: ${fixtures.itemId}`);
    info(`quotations: A=${fixtures.quotationIds[0]} B=${fixtures.quotationIds[1]} C=${fixtures.quotationIds[2]}`);

    // ────────────────────────────────────────────────────────────────
    // T1 — list
    // ────────────────────────────────────────────────────────────────
    section('T1 — list quotations for item');

    const listed = await listQuotationsForItem(
      fixtures.qrId.toString(),
      fixtures.itemId,
      customer.userId,
    );

    assertEqual(listed.length, 3, 'T1 returned 3 quotations');
    assert(
      listed.every((q) => q.status === 'submitted'),
      'T1 all three quotations start as "submitted"',
    );

    // ────────────────────────────────────────────────────────────────
    // T2 — view (with idempotency check)
    // ────────────────────────────────────────────────────────────────
    section('T2 — mark a quotation as viewed');

    const viewed = await viewQuotation(fixtures.quotationIds[0], customer.userId);
    assertEqual(viewed.status, 'viewed', 'T2 status is "viewed"');
    assert(viewed.viewedAt !== null, 'T2 viewedAt is stamped');

    const viewedAgain = await viewQuotation(
      fixtures.quotationIds[0],
      customer.userId,
    );
    assertEqual(
      viewedAgain.status,
      'viewed',
      'T2 repeat view is idempotent (still "viewed")',
    );
    assertEqual(
      viewedAgain.viewedAt,
      viewed.viewedAt,
      'T2 repeat view does NOT refresh viewedAt',
    );

    // ────────────────────────────────────────────────────────────────
    // T3 — best-value toggle
    // ────────────────────────────────────────────────────────────────
    section('T3 — best-value toggle');

    const bvOn = await toggleBestValue(
      fixtures.quotationIds[1],
      customer.userId,
      true,
    );
    assertEqual(bvOn.isBestValue, true, 'T3 flag set to true');
    assertEqual(bvOn.status, 'submitted', 'T3 status unchanged by toggle');

    const bvOff = await toggleBestValue(
      fixtures.quotationIds[1],
      customer.userId,
      false,
    );
    assertEqual(bvOff.isBestValue, false, 'T3 flag toggled back to false');

    // ────────────────────────────────────────────────────────────────
    // T4 — reject (no cascade)
    // ────────────────────────────────────────────────────────────────
    section('T4 — reject a single quotation (no cascade)');

    const rejected = await rejectQuotation(
      fixtures.quotationIds[1],
      customer.userId,
      'Too expensive',
    );
    assertEqual(rejected.status, 'rejected', 'T4 status is "rejected"');
    assert(rejected.rejectedAt !== null, 'T4 rejectedAt stamped');

    // The rejected bid's assignment should be UNCHANGED — see file
    // header "DOCUMENTED BEHAVIOR".
    const rejectedAssignment = await LeadAssignment.findById(
      fixtures.assignmentIds[1],
    )
      .lean<{ state: string }>()
      .exec();
    if (rejectedAssignment !== null) {
      assertEqual(
        rejectedAssignment.state,
        'quoted',
        'T4 rejected-bid assignment stays "quoted" (documented)',
      );
    } else {
      fail('T4 rejected-bid assignment not readable');
    }

    // Sibling quotations untouched.
    const siblingA = await Quotation.findById(fixtures.quotationIds[0])
      .lean<{ status: string }>()
      .exec();
    const siblingC = await Quotation.findById(fixtures.quotationIds[2])
      .lean<{ status: string }>()
      .exec();
    if (siblingA !== null) {
      assertEqual(siblingA.status, 'viewed', 'T4 sibling A untouched (still "viewed")');
    }
    if (siblingC !== null) {
      assertEqual(siblingC.status, 'submitted', 'T4 sibling C untouched (still "submitted")');
    }

    // ────────────────────────────────────────────────────────────────
    // T5 — accept the winner (cascade)
    // ────────────────────────────────────────────────────────────────
    section('T5 — accept the winner (cascade)');

    const acceptResult = await acceptQuotation(
      fixtures.quotationIds[2],
      customer.userId,
    );
    assertEqual(
      acceptResult.quotation.status,
      'accepted',
      'T5 winner status is "accepted"',
    );
    assert(
      acceptResult.quotation.acceptedAt !== null,
      'T5 winner acceptedAt stamped',
    );
    assertEqual(
      acceptResult.siblingsRejected,
      1,
      'T5 exactly one sibling (A) was bulk-rejected',
    );

    // -- All three quotations' statuses after accept
    const q0 = await Quotation.findById(fixtures.quotationIds[0])
      .lean<{ status: string }>()
      .exec();
    const q1 = await Quotation.findById(fixtures.quotationIds[1])
      .lean<{ status: string }>()
      .exec();
    const q2 = await Quotation.findById(fixtures.quotationIds[2])
      .lean<{ status: string }>()
      .exec();
    if (q0 !== null) {
      assertEqual(q0.status, 'rejected', 'T5 sibling A now "rejected"');
    }
    if (q1 !== null) {
      assertEqual(
        q1.status,
        'rejected',
        'T5 sibling B remains "rejected" (was already)',
      );
    }
    if (q2 !== null) {
      assertEqual(q2.status, 'accepted', 'T5 winner C is "accepted"');
    }

    // -- QR item awarded
    const qr = await QuoteRequest.findById(fixtures.qrId)
      .lean<{
        status: string;
        firstAwardedAt: Date | null;
        items: Array<{
          id: string;
          status: string;
          awardedQuotationId: Types.ObjectId | null;
          awardedProviderId: Types.ObjectId | null;
          awardedAmount: { amountMinor: number } | null;
        }>;
      }>()
      .exec();
    if (qr !== null) {
      assertEqual(qr.status, 'awarded', 'T5 QR status rolled up to "awarded"');
      assert(qr.firstAwardedAt !== null, 'T5 QR firstAwardedAt is stamped');

      const item = qr.items.find((i) => i.id === fixtures!.itemId);
      if (item) {
        assertEqual(item.status, 'awarded', 'T5 QR item status is "awarded"');
        assert(
          item.awardedQuotationId !== null &&
            item.awardedQuotationId.toString() === fixtures.quotationIds[2],
          'T5 item.awardedQuotationId points at the winner',
        );
        assert(
          item.awardedProviderId !== null,
          'T5 item.awardedProviderId is set',
        );
        assert(
          item.awardedAmount !== null &&
            item.awardedAmount.amountMinor === QUOTATION_AMOUNTS[2],
          'T5 item.awardedAmount matches the winner',
        );
      } else {
        fail('T5 item not found on QR');
      }
    } else {
      fail('T5 QR not readable');
    }

    // -- LeadAssignment transitions
    const a0 = await LeadAssignment.findById(fixtures.assignmentIds[0])
      .lean<{ state: string }>()
      .exec();
    const a1 = await LeadAssignment.findById(fixtures.assignmentIds[1])
      .lean<{ state: string }>()
      .exec();
    const a2 = await LeadAssignment.findById(fixtures.assignmentIds[2])
      .lean<{ state: string }>()
      .exec();
    if (a0 !== null) {
      assertEqual(a0.state, 'lost', 'T5 loser A assignment → "lost"');
    }
    if (a1 !== null) {
      assertEqual(
        a1.state,
        'quoted',
        'T5 loser B assignment stays "quoted" (rejected-before-accept — documented)',
      );
    }
    if (a2 !== null) {
      assertEqual(a2.state, 'won', 'T5 winner C assignment → "won"');
    }

    // -- LeadEvent rows
    const wonEventCount = await LeadEvent.countDocuments({
      leadAssignmentId: fixtures.assignmentIds[2],
      toState: 'won',
    }).exec();
    assertEqual(wonEventCount, 1, 'T5 winner LeadEvent "won" written once');

    const lostEventCount = await LeadEvent.countDocuments({
      leadAssignmentId: fixtures.assignmentIds[0],
      toState: 'lost',
    }).exec();
    assertEqual(lostEventCount, 1, 'T5 loser A LeadEvent "lost" written once');

    // ────────────────────────────────────────────────────────────────
    // T6 — idempotent re-accept
    // ────────────────────────────────────────────────────────────────
    section('T6 — idempotent re-accept');

    const reAccept = await acceptQuotation(
      fixtures.quotationIds[2],
      customer.userId,
    );
    assertEqual(
      reAccept.quotation.id,
      fixtures.quotationIds[2],
      'T6 returns the SAME quotation id',
    );
    assertEqual(
      reAccept.siblingsRejected,
      0,
      'T6 no additional siblings rejected',
    );

    // ────────────────────────────────────────────────────────────────
    // T7 — foreign customer 404
    // ────────────────────────────────────────────────────────────────
    section('T7 — foreign customer yields 404');

    const foreignCustomerId = new Types.ObjectId().toString();

    await assertThrowsWithCode(
      () => viewQuotation(fixtures!.quotationIds[0], foreignCustomerId),
      'QUOTATION_NOT_FOUND',
      'T7 foreign view yields QUOTATION_NOT_FOUND',
    );

    await assertThrowsWithCode(
      () => acceptQuotation(fixtures!.quotationIds[2], foreignCustomerId),
      'QUOTATION_NOT_FOUND',
      'T7 foreign accept yields QUOTATION_NOT_FOUND',
    );

    // ────────────────────────────────────────────────────────────────
    // T8 — second accept for a different quotation on awarded item
    // ────────────────────────────────────────────────────────────────
    section('T8 — accept on already-awarded item (409)');

    await assertThrowsWithCode(
      () => acceptQuotation(fixtures!.quotationIds[0], customer.userId),
      'ITEM_ALREADY_AWARDED',
      'T8 second accept for different quotation yields ITEM_ALREADY_AWARDED',
    );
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
      const delEvents = await LeadEvent.deleteMany({
        quoteRequestId: fixtures.qrId,
      }).exec();
      info(`deleted ${delEvents.deletedCount} LeadEvent row(s)`);

      const delAssignments = await LeadAssignment.deleteMany({
        quoteRequestId: fixtures.qrId,
      }).exec();
      info(`deleted ${delAssignments.deletedCount} LeadAssignment row(s)`);

      const delQuotations = await Quotation.deleteMany({
        quoteRequestId: fixtures.qrId,
      }).exec();
      info(`deleted ${delQuotations.deletedCount} Quotation row(s)`);

      const delQr = await QuoteRequest.deleteOne({
        _id: fixtures.qrId,
      }).exec();
      info(`deleted ${delQr.deletedCount} QuoteRequest row(s)`);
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
  customerId: string,
  providerIds: readonly [string, string, string],
): Promise<TestFixtures> {
  const itemId = new Types.ObjectId().toString();

  // ── 1. QR ──
  const qr = await QuoteRequest.create({
    refNumber: TEST_REF_NUMBER,
    customerId: new Types.ObjectId(customerId),
    cityId: new Types.ObjectId(TEST_CITY_ID),
    address: {
      streetAddress: 'Smoke Test Customer Street 1',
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
    items: [
      {
        id: itemId,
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
        status: 'quotations_received',
        quotationCount: 3,
      },
    ],
    status: 'active',
    totalQuotationCount: 3,
    customerNote: null,
    expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
  });

  const qrId = qr._id;
  const validUntil = new Date(Date.now() + 15 * 24 * 60 * 60 * 1000);

  // ── 2. Three quotations (one per provider) ──
  //
  // Built sequentially so each document's `_id` is unambiguously known
  // to the caller — `Quotation.create([...])` returns an array, but a
  // partial failure mid-batch would leave us with an inconsistent set.
  const [qA] = await Quotation.create([
    buildQuotationDoc(
      qrId,
      itemId,
      customerId,
      providerIds[0],
      'Provider One Cleaning',
      QUOTATION_AMOUNTS[0],
      validUntil,
    ),
  ]);
  const [qB] = await Quotation.create([
    buildQuotationDoc(
      qrId,
      itemId,
      customerId,
      providerIds[1],
      'Provider Two Cleaning',
      QUOTATION_AMOUNTS[1],
      validUntil,
    ),
  ]);
  const [qC] = await Quotation.create([
    buildQuotationDoc(
      qrId,
      itemId,
      customerId,
      providerIds[2],
      'Provider Three Cleaning',
      QUOTATION_AMOUNTS[2],
      validUntil,
    ),
  ]);

  if (!qA || !qB || !qC) {
    throw new Error(
      'buildFixtures: Quotation.create returned no documents. Unreachable.',
    );
  }

  // ── 3. Three LeadAssignments (one per provider) in state `quoted` ──
  const [aA] = await LeadAssignment.create([
    buildAssignmentDoc(qrId, itemId, providerIds[0], qA._id, 1),
  ]);
  const [aB] = await LeadAssignment.create([
    buildAssignmentDoc(qrId, itemId, providerIds[1], qB._id, 2),
  ]);
  const [aC] = await LeadAssignment.create([
    buildAssignmentDoc(qrId, itemId, providerIds[2], qC._id, 3),
  ]);

  if (!aA || !aB || !aC) {
    throw new Error(
      'buildFixtures: LeadAssignment.create returned no documents. Unreachable.',
    );
  }

  return {
    qrId,
    itemId,
    quotationIds: [
      qA._id.toString(),
      qB._id.toString(),
      qC._id.toString(),
    ],
    assignmentIds: [aA._id, aB._id, aC._id],
  };
}

/**
 * Build the document payload for one test quotation. Extracted to
 * avoid a 40-line duplicated literal per call site.
 */
function buildQuotationDoc(
  qrId: Types.ObjectId,
  itemId: string,
  customerId: string,
  providerId: string,
  businessName: string,
  amountMinor: number,
  validUntil: Date,
): Record<string, unknown> {
  return {
    quoteRequestId: qrId,
    itemId: new Types.ObjectId(itemId),
    customerId: new Types.ObjectId(customerId),
    refNumber: TEST_REF_NUMBER,
    providerId: new Types.ObjectId(providerId),
    provider: {
      providerId: new Types.ObjectId(providerId),
      businessName,
      avatarPublicId: null,
      rating: 4.8,
      reviewCount: 120,
      completedJobCount: 145,
      verified: false,
    },
    amount: { amountMinor, currency: 'AED' },
    message: `Test bid from ${businessName}.`,
    attachmentPublicIds: [],
    estimatedDurationDays: 1,
    proposedStartDate: null,
    inclusions: [],
    exclusions: [],
    validUntil,
    status: 'submitted',
    isBestValue: false,
    viewedAt: null,
    acceptedAt: null,
    rejectedAt: null,
    withdrawnAt: null,
  };
}

/**
 * Build the document payload for one test LeadAssignment. Placed in
 * state `quoted` with `quotationId` set so the state machine can
 * legally transition it to `won` or `lost` during the accept cascade.
 */
function buildAssignmentDoc(
  qrId: Types.ObjectId,
  itemId: string,
  providerId: string,
  quotationId: Types.ObjectId,
  rank: number,
): Record<string, unknown> {
  return {
    quoteRequestId: qrId,
    itemId: new Types.ObjectId(itemId),
    refNumber: TEST_REF_NUMBER,
    providerId: new Types.ObjectId(providerId),
    cityId: new Types.ObjectId(TEST_CITY_ID),
    rank,
    score: 1.0 - (rank - 1) * 0.1,
    distanceMeters: 500 + (rank - 1) * 100,
    tierAtAssignment: 'full',
    state: 'quoted',
    quotationId,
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
    throw new Error(
      `User '${email}' not found. Run the appropriate seed first ` +
        '(seed-admin + seed-providers).',
    );
  }
  return { userId: user._id.toString() };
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