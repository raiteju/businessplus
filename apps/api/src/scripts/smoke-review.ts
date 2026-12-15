/**
 * @businessplus/api — Phase 11 + 13a smoke test for the review subsystem
 *
 * One-shot verification script. Exercises the full review lifecycle
 * (create → reply → flag → delete → re-create) against the real
 * database with fixture-driven state. Tears down every fixture it
 * creates. Exits non-zero on any assertion failure.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHAT IS VERIFIED
 * ═════════════════════════════════════════════════════════════════════
 *
 *   T1  — Happy-path review creation against a completed + awarded
 *         quotation. Asserts persistence, snapshot fields, and the
 *         ProviderProfile aggregate recompute.
 *   T2  — Duplicate review rejected (422 REVIEW_ALREADY_EXISTS).
 *   T3  — Review on a NOT-yet-completed item rejected
 *         (422 REVIEW_ITEM_NOT_COMPLETED).
 *   T4  — Ownership violation: a foreign caller gets 404 (not 403).
 *   T5  — Customer marks an awarded item complete via
 *         `markItemComplete` — item → 'completed', request rolls up.
 *   T6  — Review on the now-completed item succeeds; aggregate
 *         reflects both reviews.
 *   T7  — Provider reply (first succeeds; second rejected 422
 *         REVIEW_REPLY_ALREADY_EXISTS).
 *   T8  — Provider flag moves the review to 'flagged', drops it
 *         from the aggregate, AND persists the flag record (Phase
 *         13a) — reason, actor, actor role, null note.
 *   T8b — Flag with `reason === 'other'` and no note rejected 422
 *         (Phase 13a — REVIEW_FLAG_NOTE_REQUIRED).
 *   T8c — Flag with a clean note persists the sanitized text
 *         (Phase 13a — moderation passthrough).
 *   T9  — Customer delete moves the review to 'removed', drops from
 *         aggregate, and frees the unique partial index slot on
 *         `quotationId`.
 *   T10 — Re-creating a review on the same quotation succeeds (slot
 *         was freed by T9).
 *   T11 — Public list returns only 'published' reviews (status filter
 *         forced by the service, not the caller).
 *
 * ═════════════════════════════════════════════════════════════════════
 * DIAGNOSTIC BLOCK — LEGACY FROM PHASE 11
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The `DIAG …` block below was added during Phase 11 to isolate a
 *   failure in the `markItemComplete` repository call — the positional
 *   `$` operator in a filter clause silently matched zero documents.
 *   It is retained for now (handoff v15 §23 lists it as a removable
 *   cleanup item, but the removal is a separate scope) and its lines
 *   are harmless. Remove in a future cleanup pass once nothing else
 *   in the review surface is being debugged.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY WE CLEAR PRE-EXISTING REVIEWS AT SETUP
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `ProviderProfile.rating` / `.ratingCount` is a DERIVED CACHE of the
 *   Review collection. The seed scripts set those fields to synthetic
 *   values WITHOUT creating corresponding Review rows — so the first
 *   recompute after our test zeroes the aggregate out. To make the
 *   assertions EXACT (average === 5.0, count === 1) rather than
 *   "moved in the right direction", setup deletes every Review row
 *   for the test provider and resets the aggregate to 0/0. Teardown
 *   restores the snapshot.
 *
 * ═════════════════════════════════════════════════════════════════════
 * KNOWN GAPS (documented, not bugs)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   1. T4 uses `assertThrows` (no code check) — the 404 thrown by
 *      `createReview`'s ownership branch has no `code` field. Adding
 *      a code is a small follow-up (one line per 404 site).
 *
 *   2. `Review.model.ts` declares `providerId` with `ref:
 *      'ProviderProfile'`, but the value actually stored is the
 *      provider's USER _id (matching `Quotation.providerId` and
 *      `QuoteRequest.items[].awardedProviderId`). Mongoose's `ref` is
 *      metadata only; `.populate('providerId')` would fail, but nothing
 *      does that.
 *
 *   3. `customerName` and `providerDisplayName` are STORAGE-only
 *      snapshot fields on `Review.model.ts` — NOT on the wire `Review`
 *      contract. Do not assert on them from this file.
 *
 * ═════════════════════════════════════════════════════════════════════
 * FIXTURE HYGIENE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Uses `customer@test.local` (customer) and `provider1@test.local`
 *   (provider) — both from `seed-providers`. Every QR / Quotation /
 *   Review fixture created here is deleted in the finally block.
 *
 *   `ModerationLog` rows are NOT deleted — they are append-only audit
 *   records (same discipline as smoke-quotation.ts).
 *
 * ═════════════════════════════════════════════════════════════════════
 * HOW TO RUN
 * ═════════════════════════════════════════════════════════════════════
 *
 *   From the repo root:
 *
 *     npx tsx --env-file=./.env \
 *       apps/api/src/scripts/smoke-review.ts
 *
 *   Exit code 0 = all assertions passed.
 *   Exit code 1 = at least one assertion failed; see the summary.
 *
 * ═════════════════════════════════════════════════════════════════════
 * PRECONDITIONS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   - `.env` loaded with `MONGODB_URI` + `MONGODB_DB_NAME`.
 *   - `seed:providers` has run — `customer@test.local` and
 *     `provider1@test.local` exist, and `provider1` has a
 *     ProviderProfile row.
 *   - `seed:config` has run — PlatformConfig singleton exists.
 *
 * ═════════════════════════════════════════════════════════════════════
 * CONSOLE.LOG EXCEPTION
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Same exception as every other smoke test in this folder: the
 *   codebase's "no console.log" rule governs APPLICATION code. This
 *   is a one-shot verification script whose entire purpose is stdout.
 *
 * ESM note:
 *   `Types` is imported as a value — ObjectIds constructed at runtime.
 */

import { Types } from 'mongoose';

import { connectDatabase, disconnectDatabase } from '../config/database';

import { ProviderProfile } from '../shared/models/ProviderProfile.model';
import { Quotation } from '../shared/models/Quotation.model';
import { QuoteRequest } from '../shared/models/QuoteRequest.model';
import { Review } from '../shared/models/Review.model';
import { User } from '../shared/models/User.model';

import * as quoteRequestService from '../modules/quote-request/quote-request.service';
import * as reviewService from '../modules/review/review.service';

import type { Review as WireReview } from '@businessplus/shared-types';
import type { ProviderProfileSchema } from '../shared/models/ProviderProfile.model';

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

const CUSTOMER_EMAIL = 'customer@test.local';
const PROVIDER_EMAIL = 'provider1@test.local';

const RUN_TAG = Date.now().toString(36).toUpperCase();

// QuoteRequest refNumber is minlength 4, maxlength 40. `REF-Q11A-` + tag
// lands well inside the bound.
const REF_A = `REF-Q11A-${RUN_TAG}`;
const REF_B = `REF-Q11B-${RUN_TAG}`;

// Seed-known IDs. Using real ones keeps fixtures realistic.
const TEST_CITY_ID = '6aaae34f28f2c7fb254d640f'; // Dubai
const TEST_SERVICE_ID = '6aaaef3a28f2c7fb254dc26e'; // deep cleaning
const TEST_CATEGORY_ID = '6aaa00000000000000000001'; // placeholder

// ─────────────────────────────────────────────────────────────────────────────
// Assertion helpers — same shape as smoke-quotation.ts / smoke-payment.ts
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

interface Fixtures {
  readonly customerId: string;
  readonly providerId: string;
  readonly qrAId: Types.ObjectId;
  readonly qrBId: Types.ObjectId;
  readonly itemAId: string;
  readonly itemBId: string;
  readonly quotationAId: Types.ObjectId;
  readonly quotationBId: Types.ObjectId;
}

interface ProviderProfileSnapshot {
  readonly rating: number;
  readonly ratingCount: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  console.log('');
  console.log('════════════════════════════════════════════════════════════════');
  console.log(' Phase 11 + 13a smoke test — review subsystem');
  console.log('════════════════════════════════════════════════════════════════');

  await connectDatabase();
  info('database connected');

  const customer = await resolveUserByEmail(CUSTOMER_EMAIL);
  info(`test customer: ${CUSTOMER_EMAIL} (userId=${customer.userId})`);

  const provider = await resolveUserByEmail(PROVIDER_EMAIL);
  info(`test provider: ${PROVIDER_EMAIL} (userId=${provider.userId})`);

  // ── ProviderProfile baseline ──
  const originalProfile = await loadProviderProfileOrThrow(provider.userId);
  const snapshot: ProviderProfileSnapshot = {
    rating: originalProfile.rating,
    ratingCount: originalProfile.ratingCount,
  };
  info(
    `ProviderProfile snapshot: rating=${snapshot.rating}, ` +
      `ratingCount=${snapshot.ratingCount}`,
  );

  // Delete any pre-existing reviews for this provider so the aggregate
  // starts at a known state. On a fresh dev DB this is a no-op.
  const clearedReviews = await Review.deleteMany({
    providerId: new Types.ObjectId(provider.userId),
  }).exec();
  info(`cleared ${clearedReviews.deletedCount} pre-existing review(s)`);

  await ProviderProfile.updateOne(
    { userId: new Types.ObjectId(provider.userId) },
    { $set: { rating: 0, ratingCount: 0 } },
  ).exec();
  info('ProviderProfile aggregate reset to 0/0');

  let fixtures: Fixtures | null = null;

  try {
    // ────────────────────────────────────────────────────────────────
    // Setup — build fixtures
    // ────────────────────────────────────────────────────────────────
    section('Setup — create test fixtures');

    const built = await buildFixtures(customer.userId, provider.userId);
    fixtures = built;

    info(`QR_A: ${built.qrAId.toString()} (${REF_A}) — item COMPLETED`);
    info(`QR_B: ${built.qrBId.toString()} (${REF_B}) — item AWARDED`);
    info(`Quotation_A: ${built.quotationAId.toString()} (accepted)`);
    info(`Quotation_B: ${built.quotationBId.toString()} (accepted)`);

    // ────────────────────────────────────────────────────────────────
    // DIAGNOSTIC — legacy from Phase 11
    // (see file header "DIAGNOSTIC BLOCK — LEGACY FROM PHASE 11")
    // ────────────────────────────────────────────────────────────────
    info(`DIAG caller customer.userId = '${customer.userId}'`);
    info(`DIAG built.qrBId = '${built.qrBId.toString()}'`);
    info(`DIAG built.itemBId = '${built.itemBId}'`);

    const diagQrBItems = await QuoteRequest.findById(built.qrBId)
      .lean<{
        _id: Types.ObjectId;
        items: Array<{ id: string; status: string; awardedAt: Date | null }>;
      } | null>()
      .exec();
    if (diagQrBItems !== null) {
      info(`DIAG QR_B.items.length = ${diagQrBItems.items.length}`);
      for (const it of diagQrBItems.items) {
        info(
          `DIAG   item id='${it.id}' status='${it.status}' ` +
            `awardedAt=${it.awardedAt === null ? 'null' : it.awardedAt.toISOString()}`,
        );
      }
    }

    // ────────────────────────────────────────────────────────────────
    // T1 — happy-path review creation (on the completed item)
    // ────────────────────────────────────────────────────────────────
    section('T1 — happy-path review creation');

    const t1Review: WireReview = await reviewService.createReview(
      customer.userId,
      {
        quotationId: built.quotationAId.toString(),
        rating: 5,
        body: 'Excellent work — spotless apartment, arrived on time.',
      },
    );

    assertEqual(t1Review.status, 'published', 'T1 status === "published"');
    assertEqual(t1Review.rating, 5, 'T1 rating === 5');
    assertEqual(
      t1Review.quotationId,
      built.quotationAId.toString(),
      'T1 quotationId matches',
    );
    assertEqual(
      t1Review.quoteRequestId,
      built.qrAId.toString(),
      'T1 quoteRequestId matches',
    );
    assertEqual(t1Review.providerId, provider.userId, 'T1 providerId matches');
    assertEqual(t1Review.customerId, customer.userId, 'T1 customerId matches');
    assertEqual(t1Review.refNumber, REF_A, 'T1 refNumber matches QR_A');
    assertEqual(
      t1Review.serviceName,
      'Deep Cleaning',
      'T1 serviceName snapshot',
    );
    assertEqual(
      t1Review.serviceSlug,
      'deep-cleaning',
      'T1 serviceSlug snapshot',
    );
    // Note: `customerName` / `providerDisplayName` are STORAGE-only
    // snapshot fields on Review.model.ts — they are deliberately NOT
    // exposed on the wire contract (see shared-types/review.ts).
    assertEqual(t1Review.hasProviderReply, false, 'T1 hasProviderReply === false');
    assertEqual(t1Review.providerReply, null, 'T1 providerReply === null');

    // -- ProviderProfile aggregate recompute
    const profileAfterT1 = await loadProviderProfileOrThrow(provider.userId);
    assertEqual(profileAfterT1.rating, 5, 'T1 ProviderProfile.rating === 5');
    assertEqual(
      profileAfterT1.ratingCount,
      1,
      'T1 ProviderProfile.ratingCount === 1',
    );

    // -- Public list contains the published review
    const publicListT1 = await reviewService.listProviderReviews(
      provider.userId,
      { page: 1, pageSize: 10 },
    );
    assertEqual(publicListT1.totalItems, 1, 'T1 public list has 1 review');
    assertEqual(
      publicListT1.items[0]?.id,
      t1Review.id,
      'T1 public list contains our review',
    );

    // ────────────────────────────────────────────────────────────────
    // T2 — duplicate rejected
    // ────────────────────────────────────────────────────────────────
    section('T2 — duplicate review rejected');

    await assertThrowsWithCode(
      () =>
        reviewService.createReview(customer.userId, {
          quotationId: built.quotationAId.toString(),
          rating: 4,
          body: 'Second attempt should be rejected.',
        }),
      'REVIEW_ALREADY_EXISTS',
      'T2 duplicate yields REVIEW_ALREADY_EXISTS',
    );

    // ────────────────────────────────────────────────────────────────
    // T3 — review on not-yet-completed item rejected
    // ────────────────────────────────────────────────────────────────
    section('T3 — review on not-yet-completed item rejected');

    await assertThrowsWithCode(
      () =>
        reviewService.createReview(customer.userId, {
          quotationId: built.quotationBId.toString(),
          rating: 5,
          body: 'Should be rejected — item is only "awarded".',
        }),
      'REVIEW_ITEM_NOT_COMPLETED',
      'T3 awarded-but-not-completed yields REVIEW_ITEM_NOT_COMPLETED',
    );

    // ────────────────────────────────────────────────────────────────
    // T4 — ownership violation
    // ────────────────────────────────────────────────────────────────
    section('T4 — ownership violation (foreign caller → 404)');

    await assertThrows(
      () =>
        reviewService.createReview(provider.userId, {
          quotationId: built.quotationBId.toString(),
          rating: 5,
          body: 'Should never succeed.',
        }),
      'T4 foreign caller yields a 404 throw',
    );

    // ────────────────────────────────────────────────────────────────
    // T5 — customer marks item complete via service
    // ────────────────────────────────────────────────────────────────
    section('T5 — customer marks item complete');

    await quoteRequestService.markItemComplete(
      built.qrBId.toString(),
      built.itemBId,
      customer.userId,
    );

    const qrBAfterT5 = await QuoteRequest.findById(built.qrBId)
      .lean<{
        status: string;
        completedAt: Date | null;
        items: Array<{
          id: string;
          status: string;
          completedAt: Date | null;
          completionSource: string | null;
        }>;
      }>()
      .exec();

    if (qrBAfterT5 !== null) {
      const itemB = qrBAfterT5.items.find((i) => i.id === built.itemBId);
      assert(itemB !== undefined, 'T5 item_B found on QR_B');
      if (itemB) {
        assertEqual(itemB.status, 'completed', 'T5 item_B.status === "completed"');
        assert(itemB.completedAt !== null, 'T5 item_B.completedAt stamped');
        assertEqual(
          itemB.completionSource,
          'customer',
          'T5 item_B.completionSource === "customer"',
        );
      }
      assertEqual(
        qrBAfterT5.status,
        'completed',
        'T5 QR_B rolled up to "completed"',
      );
      assert(
        qrBAfterT5.completedAt !== null,
        'T5 QR_B.completedAt stamped',
      );
    } else {
      fail('T5 QR_B unreadable');
    }

    // ────────────────────────────────────────────────────────────────
    // T6 — review succeeds on the now-completed item
    // ────────────────────────────────────────────────────────────────
    section('T6 — review on now-completed item succeeds');

    const t6Review: WireReview = await reviewService.createReview(
      customer.userId,
      {
        quotationId: built.quotationBId.toString(),
        rating: 4,
        body: 'Good work overall — one corner missed.',
      },
    );

    assertEqual(t6Review.status, 'published', 'T6 status === "published"');
    assertEqual(t6Review.rating, 4, 'T6 rating === 4');

    const profileAfterT6 = await loadProviderProfileOrThrow(provider.userId);
    assertEqual(
      profileAfterT6.ratingCount,
      2,
      'T6 ProviderProfile.ratingCount === 2',
    );
    assertEqual(
      profileAfterT6.rating,
      4.5,
      'T6 ProviderProfile.rating === 4.5 (avg of 5 and 4)',
    );

    // ────────────────────────────────────────────────────────────────
    // T7 — provider reply (one per review)
    // ────────────────────────────────────────────────────────────────
    section('T7 — provider reply (one per review)');

    const t7Reviewed: WireReview = await reviewService.replyToReview(
      provider.userId,
      t1Review.id,
      { body: 'Thank you — glad you are happy with the service!' },
    );

    assert(t7Reviewed.providerReply !== null, 'T7 providerReply populated');
    assertEqual(t7Reviewed.hasProviderReply, true, 'T7 hasProviderReply === true');
    if (t7Reviewed.providerReply !== null) {
      assertEqual(
        t7Reviewed.providerReply.body,
        'Thank you — glad you are happy with the service!',
        'T7 reply body stored',
      );
      assertEqual(
        t7Reviewed.providerReply.providerId,
        provider.userId,
        'T7 reply.providerId matches',
      );
    }

    await assertThrowsWithCode(
      () =>
        reviewService.replyToReview(provider.userId, t1Review.id, {
          body: 'Second reply attempt.',
        }),
      'REVIEW_REPLY_ALREADY_EXISTS',
      'T7 second reply yields REVIEW_REPLY_ALREADY_EXISTS',
    );

    // ────────────────────────────────────────────────────────────────
    // T8 — provider flag (persistence + aggregate drop)  ← Phase 13a
    // ────────────────────────────────────────────────────────────────
    section('T8 — provider flag (persistence)');

    await reviewService.flagReview(
      provider.userId,
      'provider',
      t1Review.id,
      { reason: 'false_information' },
    );

    // Wide projection: T8 asserts BOTH the status transition (Phase 11)
    // and the flag record (Phase 13a). The `flags` array is loaded
    // with the parent — one query, one read.
    const t8Flagged = await Review.findById(t1Review.id)
      .lean<{
        status: string;
        publishedAt: Date | null;
        flags: Array<{
          _id: Types.ObjectId;
          flaggerId: Types.ObjectId;
          flaggerRole: string;
          reason: string;
          note: string | null;
          createdAt: Date;
        }>;
      }>()
      .exec();

    if (t8Flagged !== null) {
      // ── Phase 11 assertions — unchanged ──
      assertEqual(t8Flagged.status, 'flagged', 'T8 status === "flagged"');
      assertEqual(
        t8Flagged.publishedAt,
        null,
        'T8 publishedAt cleared on flag',
      );

      // ── Phase 13a assertions — the flag RECORD is persisted ──
      assertEqual(
        t8Flagged.flags.length,
        1,
        'T8 flags.length === 1 (one flag persisted)',
      );
      const t8Flag = t8Flagged.flags[0];
      if (t8Flag !== undefined) {
        assertEqual(
          t8Flag.reason,
          'false_information',
          'T8 flags[0].reason matches the input',
        );
        assertEqual(
          t8Flag.flaggerId.toString(),
          provider.userId,
          'T8 flags[0].flaggerId is the provider',
        );
        assertEqual(
          t8Flag.flaggerRole,
          'provider',
          'T8 flags[0].flaggerRole === "provider"',
        );
        assertEqual(
          t8Flag.note,
          null,
          'T8 flags[0].note is null (no note supplied)',
        );
        assert(
          t8Flag.createdAt instanceof Date,
          'T8 flags[0].createdAt stamped',
        );
      } else {
        fail('T8 flags[0] missing from array');
      }
    } else {
      fail('T8 review unreadable');
    }

    const profileAfterT8 = await loadProviderProfileOrThrow(provider.userId);
    assertEqual(
      profileAfterT8.ratingCount,
      1,
      'T8 ProviderProfile.ratingCount dropped to 1',
    );
    assertEqual(
      profileAfterT8.rating,
      4,
      'T8 ProviderProfile.rating === 4 (only review_B counts)',
    );

    // -- Public list excludes the flagged review
    const publicListT8 = await reviewService.listProviderReviews(
      provider.userId,
      { page: 1, pageSize: 10 },
    );
    assertEqual(
      publicListT8.totalItems,
      1,
      'T8 public list still has 1 (flagged review excluded)',
    );
    assertEqual(
      publicListT8.items[0]?.id,
      t6Review.id,
      'T8 public list contains only review_B',
    );

    // ────────────────────────────────────────────────────────────────
    // T8b — `reason === 'other'` without a note → 422  ← Phase 13a
    // ────────────────────────────────────────────────────────────────
    //
    // The route-layer Zod schema enforces "note required when reason
    // is 'other'" at the wire boundary. The service re-checks so an
    // internal caller cannot bypass. This test drives the SERVICE
    // directly (not the HTTP endpoint), so it exercises the
    // service-level guard — the Zod path is covered by the routes
    // file's own schema.
    //
    // Uses t6Review (still 'published') — t1Review is already
    // 'flagged' from T8 and would fail the "only published can be
    // flagged" guard before reaching the note check.
    section('T8b — reason "other" without note → 422');

    await assertThrowsWithCode(
      () =>
        reviewService.flagReview(
          provider.userId,
          'provider',
          t6Review.id,
          { reason: 'other' },
        ),
      'REVIEW_FLAG_NOTE_REQUIRED',
      'T8b "other" without note yields REVIEW_FLAG_NOTE_REQUIRED',
    );

    // The failed attempt must NOT have moved the review's status —
    // validation runs BEFORE any write fires. See the flagReview
    // doc comment on write ordering.
    const t8bAfter = await Review.findById(t6Review.id)
      .lean<{ status: string; flags: unknown[] } | null>()
      .exec();
    if (t8bAfter !== null) {
      assertEqual(
        t8bAfter.status,
        'published',
        'T8b review stays published after the rejected flag',
      );
      assertEqual(
        t8bAfter.flags.length,
        0,
        'T8b no flag appended on the rejected attempt',
      );
    } else {
      fail('T8b review unreadable');
    }

    // ────────────────────────────────────────────────────────────────
    // T8c — flag with a note persists the sanitized text  ← Phase 13a
    // ────────────────────────────────────────────────────────────────
    //
    // Same actor + review as T8b — but this time with a note. The
    // note is clean (no contact info) so the moderation pipeline
    // returns 'allowed' and stores the sanitized text unchanged.
    section('T8c — flag with a clean note persists the note');

    await reviewService.flagReview(
      provider.userId,
      'provider',
      t6Review.id,
      { reason: 'other', note: 'Rating does not match the work performed.' },
    );

    const t8cAfter = await Review.findById(t6Review.id)
      .lean<{
        status: string;
        flags: Array<{
          reason: string;
          note: string | null;
          flaggerId: Types.ObjectId;
          flaggerRole: string;
        }>;
      } | null>()
      .exec();

    if (t8cAfter !== null) {
      assertEqual(
        t8cAfter.status,
        'flagged',
        'T8c status transitioned to "flagged"',
      );
      assertEqual(
        t8cAfter.flags.length,
        1,
        'T8c one flag appended',
      );
      const t8cFlag = t8cAfter.flags[0];
      if (t8cFlag !== undefined) {
        assertEqual(
          t8cFlag.reason,
          'other',
          'T8c flags[0].reason === "other"',
        );
        assertEqual(
          t8cFlag.note,
          'Rating does not match the work performed.',
          'T8c flags[0].note persisted (clean note round-trips)',
        );
        assertEqual(
          t8cFlag.flaggerId.toString(),
          provider.userId,
          'T8c flags[0].flaggerId is the provider',
        );
      } else {
        fail('T8c flags[0] missing from array');
      }
    } else {
      fail('T8c review unreadable');
    }

    // T8c dropped t6Review from the aggregate too. Reset expectations
    // so T9 below (which asserts aggregate 0 after removing the last
    // published review) has a clean start.
    const profileAfterT8c = await loadProviderProfileOrThrow(provider.userId);
    assertEqual(
      profileAfterT8c.ratingCount,
      0,
      'T8c ProviderProfile.ratingCount dropped to 0',
    );
    assertEqual(
      profileAfterT8c.rating,
      0,
      'T8c ProviderProfile.rating === 0',
    );

    // ────────────────────────────────────────────────────────────────
    // T9 — customer delete frees the unique slot
    // ────────────────────────────────────────────────────────────────
    //
    // t6Review is now 'flagged' (not 'removed'); the customer can
    // still soft-delete their own review from any non-removed state.
    // The unique partial index on `quotationId` filters on
    // `status !== 'removed'`, so both 'flagged' and 'removed' matter
    // for the "can I re-review?" test in T10.
    section('T9 — customer delete (soft)');

    await reviewService.deleteOwnReview(customer.userId, t6Review.id);

    const t9Removed = await Review.findById(t6Review.id)
      .lean<{ status: string; publishedAt: Date | null }>()
      .exec();
    if (t9Removed !== null) {
      assertEqual(t9Removed.status, 'removed', 'T9 status === "removed"');
      assertEqual(
        t9Removed.publishedAt,
        null,
        'T9 publishedAt cleared on delete',
      );
    } else {
      fail('T9 review unreadable');
    }

    // ────────────────────────────────────────────────────────────────
    // T10 — re-create review on the same quotation (unique slot freed)
    // ────────────────────────────────────────────────────────────────
    section('T10 — re-create review on the same quotation');

    const t10Review: WireReview = await reviewService.createReview(
      customer.userId,
      {
        quotationId: built.quotationBId.toString(),
        rating: 3,
        body: 'Revised review after the deleted one.',
      },
    );

    assertEqual(t10Review.status, 'published', 'T10 status === "published"');
    assertEqual(t10Review.rating, 3, 'T10 rating === 3');
    assert(
      t10Review.id !== t6Review.id,
      'T10 new review has a different id than the removed one',
    );

    const profileAfterT10 = await loadProviderProfileOrThrow(provider.userId);
    assertEqual(
      profileAfterT10.rating,
      3,
      'T10 ProviderProfile.rating === 3 (only the new review)',
    );
    assertEqual(
      profileAfterT10.ratingCount,
      1,
      'T10 ProviderProfile.ratingCount === 1',
    );

    // ────────────────────────────────────────────────────────────────
    // T11 — public list only returns published
    // ────────────────────────────────────────────────────────────────
    section('T11 — public list status filter');

    // At this point: A is 'flagged', B_original is 'removed', B_new is
    // 'published'. The public list must contain exactly B_new.
    const publicListT11 = await reviewService.listProviderReviews(
      provider.userId,
      { page: 1, pageSize: 10 },
    );

    assertEqual(
      publicListT11.totalItems,
      1,
      'T11 public list has exactly 1 published review',
    );
    assertEqual(
      publicListT11.items[0]?.id,
      t10Review.id,
      'T11 public list contains only the new published review',
    );

    // Private list (customer's own) sees all non-removed
    const privateListT11 = await reviewService.listMyReviews(customer.userId, {
      page: 1,
      pageSize: 10,
    });
    assert(
      privateListT11.totalItems >= 1,
      'T11 private list returns at least the published review',
    );
  } finally {
    // ────────────────────────────────────────────────────────────────
    // Teardown
    // ────────────────────────────────────────────────────────────────
    section('Teardown');

    if (fixtures !== null) {
      const delReviews = await Review.deleteMany({
        providerId: new Types.ObjectId(fixtures.providerId),
      }).exec();
      info(`deleted ${delReviews.deletedCount} Review row(s)`);

      const delQuotations = await Quotation.deleteMany({
        quoteRequestId: { $in: [fixtures.qrAId, fixtures.qrBId] },
      }).exec();
      info(`deleted ${delQuotations.deletedCount} Quotation row(s)`);

      const delQrs = await QuoteRequest.deleteMany({
        _id: { $in: [fixtures.qrAId, fixtures.qrBId] },
      }).exec();
      info(`deleted ${delQrs.deletedCount} QuoteRequest row(s)`);

      // Restore the ProviderProfile snapshot. This OVERWRITES whatever
      // the recompute left behind — the seed's rating was synthetic
      // anyway.
      await ProviderProfile.updateOne(
        { userId: new Types.ObjectId(fixtures.providerId) },
        { $set: { rating: snapshot.rating, ratingCount: snapshot.ratingCount } },
      ).exec();
      info(
        `ProviderProfile restored to rating=${snapshot.rating}, ` +
          `ratingCount=${snapshot.ratingCount}`,
      );
    }

    // NOTE: ModerationLog rows are NOT deleted (append-only audit).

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

  process.exit(failedCount > 0 ? 1 : 0);
}

// ─────────────────────────────────────────────────────────────────────────────
// Fixture builders
// ─────────────────────────────────────────────────────────────────────────────

async function buildFixtures(
  customerId: string,
  providerId: string,
): Promise<Fixtures> {
  const itemAId = new Types.ObjectId().toString();
  const itemBId = new Types.ObjectId().toString();

  const qrA = await QuoteRequest.create({
    refNumber: REF_A,
    customerId: new Types.ObjectId(customerId),
    cityId: new Types.ObjectId(TEST_CITY_ID),
    address: {
      streetAddress: 'Smoke Test Street A',
      buildingName: null,
      aptNo: null,
      cityId: new Types.ObjectId(TEST_CITY_ID),
      cityName: 'Dubai',
      geoPoint: { type: 'Point', coordinates: [55.2708, 25.2048] },
      geocoded: true,
    },
    items: [
      {
        id: itemAId,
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
        status: 'completed',
        quotationCount: 1,
        awardedQuotationId: null,
        awardedProviderId: new Types.ObjectId(providerId),
        awardedAmount: { amountMinor: 25000, currency: 'AED' },
        createdAt: new Date(Date.now() - 5 * 86_400_000),
        updatedAt: new Date(),
        awardedAt: new Date(Date.now() - 3 * 86_400_000),
        completedAt: new Date(Date.now() - 1 * 86_400_000),
        completionSource: 'customer',
        disputedAt: null,
      },
    ],
    status: 'completed',
    totalQuotationCount: 1,
    customerNote: null,
    expiresAt: new Date(Date.now() + 30 * 86_400_000),
    firstAwardedAt: new Date(Date.now() - 3 * 86_400_000),
    completedAt: new Date(Date.now() - 1 * 86_400_000),
    disputedAt: null,
  });

  const qrB = await QuoteRequest.create({
    refNumber: REF_B,
    customerId: new Types.ObjectId(customerId),
    cityId: new Types.ObjectId(TEST_CITY_ID),
    address: {
      streetAddress: 'Smoke Test Street B',
      buildingName: null,
      aptNo: null,
      cityId: new Types.ObjectId(TEST_CITY_ID),
      cityName: 'Dubai',
      geoPoint: { type: 'Point', coordinates: [55.2708, 25.2048] },
      geocoded: true,
    },
    items: [
      {
        id: itemBId,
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
        status: 'awarded',
        quotationCount: 1,
        awardedQuotationId: null,
        awardedProviderId: new Types.ObjectId(providerId),
        awardedAmount: { amountMinor: 25000, currency: 'AED' },
        createdAt: new Date(Date.now() - 5 * 86_400_000),
        updatedAt: new Date(),
        awardedAt: new Date(Date.now() - 1 * 86_400_000),
        completedAt: null,
        completionSource: null,
        disputedAt: null,
      },
    ],
    status: 'awarded',
    totalQuotationCount: 1,
    customerNote: null,
    expiresAt: new Date(Date.now() + 30 * 86_400_000),
    firstAwardedAt: new Date(Date.now() - 1 * 86_400_000),
    completedAt: null,
    disputedAt: null,
  });

  const quotationA = await Quotation.create({
    quoteRequestId: qrA._id,
    itemId: new Types.ObjectId(itemAId),
    customerId: qrA.customerId,
    refNumber: REF_A,
    providerId: new Types.ObjectId(providerId),
    provider: {
      providerId: new Types.ObjectId(providerId),
      businessName: 'Smoke Test Cleaning Co.',
      avatarPublicId: null,
      rating: 5,
      reviewCount: 100,
      completedJobCount: 120,
      verified: true,
    },
    amount: { amountMinor: 25000, currency: 'AED' },
    message: 'I will complete the job.',
    attachmentPublicIds: [],
    estimatedDuration: { value: 1, unit: 'days' },
    proposedStartDate: null,
    inclusions: [],
    exclusions: [],
    validUntil: new Date(Date.now() + 7 * 86_400_000),
    status: 'accepted',
    isBestValue: false,
    viewedAt: null,
    acceptedAt: new Date(Date.now() - 3 * 86_400_000),
    rejectedAt: null,
    withdrawnAt: null,
  });

  await QuoteRequest.updateOne(
    { _id: qrA._id, 'items.id': itemAId },
    { $set: { 'items.$.awardedQuotationId': quotationA._id } },
  ).exec();

  const quotationB = await Quotation.create({
    quoteRequestId: qrB._id,
    itemId: new Types.ObjectId(itemBId),
    customerId: qrB.customerId,
    refNumber: REF_B,
    providerId: new Types.ObjectId(providerId),
    provider: {
      providerId: new Types.ObjectId(providerId),
      businessName: 'Smoke Test Cleaning Co.',
      avatarPublicId: null,
      rating: 5,
      reviewCount: 100,
      completedJobCount: 120,
      verified: true,
    },
    amount: { amountMinor: 25000, currency: 'AED' },
    message: 'I will complete the job.',
    attachmentPublicIds: [],
    estimatedDuration: { value: 1, unit: 'days' },
    proposedStartDate: null,
    inclusions: [],
    exclusions: [],
    validUntil: new Date(Date.now() + 7 * 86_400_000),
    status: 'accepted',
    isBestValue: false,
    viewedAt: null,
    acceptedAt: new Date(Date.now() - 1 * 86_400_000),
    rejectedAt: null,
    withdrawnAt: null,
  });

  await QuoteRequest.updateOne(
    { _id: qrB._id, 'items.id': itemBId },
    { $set: { 'items.$.awardedQuotationId': quotationB._id } },
  ).exec();

  return {
    customerId,
    providerId,
    qrAId: qrA._id,
    qrBId: qrB._id,
    itemAId,
    itemBId,
    quotationAId: quotationA._id,
    quotationBId: quotationB._id,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Loader helpers
// ─────────────────────────────────────────────────────────────────────────────

async function resolveUserByEmail(
  email: string,
): Promise<{ readonly userId: string }> {
  const user = await User.findOne({ email })
    .lean<{ _id: Types.ObjectId }>()
    .exec();
  if (user === null) {
    throw new Error(
      `User '${email}' not found. Run ` +
        "'npm run seed:providers --workspace=@businessplus/api' first.",
    );
  }
  return { userId: user._id.toString() };
}

async function loadProviderProfileOrThrow(
  userId: string,
): Promise<ProviderProfileSchema> {
  const profile = await ProviderProfile.findOne({
    userId: new Types.ObjectId(userId),
  })
    .lean<ProviderProfileSchema | null>()
    .exec();
  if (profile === null) {
    throw new Error(
      `ProviderProfile for userId=${userId} not found. Run ` +
        "'npm run seed:providers --workspace=@businessplus/api' first.",
    );
  }
  return profile;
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