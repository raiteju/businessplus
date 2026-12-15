/**
 * @businessplus/api — Phase 12 + 13b smoke test for the notification subsystem
 *
 * One-shot verification script. Drives `sendNotification(job)` directly
 * against the real database for representative payloads covering every
 * notification type declared in `shared-types/src/queues.ts`. Verifies:
 *
 *   - The resolver loads the required entities without throwing.
 *   - The template renders without throwing.
 *   - The dispatcher returns a valid `SendNotificationResult` with a
 *     sensible channel and type.
 *   - The three defensive throws fire on malformed input:
 *       · missing recipient email
 *       · unknown job name
 *       · non-object payload
 *   - (Phase 13b) The preference gate honors channel-level toggles,
 *     per-type overrides, and the transactional bypass.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY WE DRIVE sendNotification DIRECTLY (NOT VIA THE WORKER)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The BullMQ producer / consumer boundary is exercised every time the
 *   worker boots — the notification worker logs `notification.job.*`
 *   lines and any failure surfaces immediately. What the worker boot
 *   does NOT exercise is the resolver logic for every job type; on a
 *   quiet dev DB only one or two types actually fire per run.
 *
 *   This script closes that gap: it calls the exact function the worker
 *   calls, once per type, with a payload built from real fixtures. The
 *   SMTP fallback (see `notification.service.ts` header) makes the
 *   whole pipeline exercisable without an SMTP account.
 *
 * ═════════════════════════════════════════════════════════════════════
 * CHANNEL ASSERTIONS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `SendNotificationResult.channel` is one of:
 *
 *     - `'email'`             — SMTP configured and delivered.
 *     - `'console-fallback'`  — SMTP unconfigured; logged to stdout.
 *     - `'skipped'`           — the resolver determined nothing to send
 *                               (digest with 0 live leads) OR the
 *                               recipient's preferences suppressed the
 *                               send (Phase 13b).
 *
 *   For the twelve non-digest types with no preference override, the
 *   test asserts channel is `'email'` OR `'console-fallback'` — never
 *   `'skipped'`. If SMTP is configured, an actual network failure
 *   surfaces as a thrown error (the resolver propagates), which the
 *   test reports as a failure.
 *
 * ═════════════════════════════════════════════════════════════════════
 * EPHEMERAL PROVIDER — SHARED BY T14 AND T18–T20
 * ═════════════════════════════════════════════════════════════════════
 *
 *   T14 asserts that a provider with zero un-acted leads dispatches
 *   with `channel: 'skipped'`. The naive fixture is a seeded provider
 *   (e.g. `provider3@test.local`) — but seeded providers accumulate
 *   orphan `LeadAssignment` rows across smoke runs, manual testing, and
 *   half-completed teardowns.
 *
 *   T18–T20 exercise the preference gate, which needs a user whose
 *   preference row the test fully controls. Same story: a seeded
 *   provider's row could exist from a prior run.
 *
 *   The fix (introduced in File 9.5 v2) is a run-unique ephemeral User
 *   created by the test itself. T14 uses it for the digest-empty
 *   assertion; T18–T20 reuse the SAME user for the preferences tests,
 *   creating and destroying preference rows around it. Zero state
 *   leaks between runs.
 *
 * ═════════════════════════════════════════════════════════════════════
 * FIXTURE STRATEGY
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Two real seeded users: `customer@test.local` (customer),
 *   `provider1@test.local` (provider) — reused across T1–T13's
 *   assertions that need resolved entities. One QR with two items,
 *   one Quotation, one Review, two LeadAssignments.
 *
 *   One ephemeral provider for T14 + T18–T20. All fixtures created
 *   here are deleted at teardown. ModerationLog rows are NOT touched
 *   (append-only audit).
 *
 * ═════════════════════════════════════════════════════════════════════
 * VERBOSE OUTPUT — DELIBERATE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   In SMTP fallback mode, every `sendEmail` call prints the rendered
 *   email to `console.info`. On a twelve-type run that is roughly 100
 *   lines of email bodies. That is the proof-of-life for the templates;
 *   silencing it would hide the thing being verified.
 *
 *   T18–T20 add three more dispatches — T18 is a skip (no console
 *   output), T19 prints one body, T18b prints one body. Net: 2 more
 *   bodies than the previous run.
 *
 * ═════════════════════════════════════════════════════════════════════
 * HOW TO RUN
 * ═════════════════════════════════════════════════════════════════════
 *
 *   From the repo root:
 *
 *     npx tsx --env-file=./.env \
 *       apps/api/src/scripts/smoke-notification.ts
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
 *     `provider1@test.local` (from `seed-providers`).
 *   - No SMTP credentials required — the fallback path is exercised.
 *   - No Redis required — the enqueue sites are NOT exercised here.
 */

import { Types } from 'mongoose';

import { connectDatabase, disconnectDatabase } from '../config/database';

import { LeadAssignment } from '../shared/models/LeadAssignment.model';
import { NotificationPreferences } from '../shared/models/NotificationPreferences.model';
import { Quotation } from '../shared/models/Quotation.model';
import { QuoteRequest } from '../shared/models/QuoteRequest.model';
import { Review } from '../shared/models/Review.model';
import { User } from '../shared/models/User.model';

import { upsertPreferences } from '../modules/notification/notification-preferences.repository';
import { sendNotification } from '../modules/notification/notification.service';

import type { NotificationType } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

const CUSTOMER_EMAIL = 'customer@test.local';
const PROVIDER_EMAIL = 'provider1@test.local';

const RUN_TAG = Date.now().toString(36).toUpperCase();
const TEST_REF = `REF-Q12-${RUN_TAG}`;

/**
 * Email for the ephemeral "no leads" / preferences test provider.
 * Unique per run so a re-run cannot collide with a leftover User from
 * a crashed previous run.
 */
const SMOKE_EPHEMERAL_EMAIL =
  `smoke-digest-empty-${RUN_TAG.toLowerCase()}@test.local`;

const TEST_CITY_ID = '6aaae34f28f2c7fb254d640f'; // Dubai
const TEST_CITY_NAME = 'Dubai';
const TEST_SERVICE_ID = '6aaaef3a28f2c7fb254dc26e'; // deep cleaning
const TEST_SERVICE_NAME = 'Deep Cleaning';
const TEST_SERVICE_SLUG = 'deep-cleaning';
const TEST_CATEGORY_ID = '6aaa00000000000000000001';

const MS_PER_HOUR = 60 * 60 * 1000;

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
// Fixture types
// ─────────────────────────────────────────────────────────────────────────────

interface Fixtures {
  readonly customerId: string;
  readonly providerId: string;
  readonly digestEmptyProviderId: string;
  readonly qrId: Types.ObjectId;
  readonly item1Id: string;
  readonly item2Id: string;
  readonly quotationId: Types.ObjectId;
  readonly reviewId: Types.ObjectId;
  readonly leadAssignment1Id: Types.ObjectId;
}

// ─────────────────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  console.log('');
  console.log('════════════════════════════════════════════════════════════════');
  console.log(' Phase 12 + 13b smoke test — notification subsystem');
  console.log('════════════════════════════════════════════════════════════════');

  await connectDatabase();
  info('database connected');

  const customer = await resolveUserByEmail(CUSTOMER_EMAIL);
  info(`test customer: ${CUSTOMER_EMAIL} (userId=${customer.userId})`);

  const provider = await resolveUserByEmail(PROVIDER_EMAIL);
  info(`test provider: ${PROVIDER_EMAIL} (userId=${provider.userId})`);

  // ── Ephemeral provider (T14 + T18–T20) ──
  const ephemeral = await createEphemeralProvider(SMOKE_EPHEMERAL_EMAIL);
  info(
    `ephemeral provider: ${SMOKE_EPHEMERAL_EMAIL} ` +
      `(userId=${ephemeral.userId})`,
  );

  let fixtures: Fixtures | null = null;

  try {
    section('Setup — create test fixtures');
    const built = await buildFixtures(
      customer.userId,
      provider.userId,
      ephemeral.userId,
    );
    fixtures = built;
    info(`QR: ${built.qrId.toString()} (${TEST_REF})`);
    info(`item1: ${built.item1Id}`);
    info(`item2: ${built.item2Id}`);
    info(`quotation: ${built.quotationId.toString()}`);
    info(`review: ${built.reviewId.toString()}`);
    info(`lead assignment (item1): ${built.leadAssignment1Id.toString()}`);

    // ════════════════════════════════════════════════════════════════════
    // T1 — lead_assigned
    // ════════════════════════════════════════════════════════════════════
    section('T1 — notifications.send_lead_assigned');
    await testNotificationType(
      'T1 lead_assigned',
      'notifications.send_lead_assigned',
      {
        leadAssignmentId: built.leadAssignment1Id.toString(),
        quoteRequestId: built.qrId.toString(),
        itemId: built.item1Id,
        providerId: provider.userId,
        rank: 1,
      },
      'lead_assigned',
    );

    // ════════════════════════════════════════════════════════════════════
    // T2 — quotation_submitted
    // ════════════════════════════════════════════════════════════════════
    section('T2 — notifications.send_quotation_submitted');
    await testNotificationType(
      'T2 quotation_submitted',
      'notifications.send_quotation_submitted',
      {
        quotationId: built.quotationId.toString(),
        quoteRequestId: built.qrId.toString(),
        customerId: customer.userId,
      },
      'quotation_submitted',
    );

    // ════════════════════════════════════════════════════════════════════
    // T3 — quotation_accepted
    // ════════════════════════════════════════════════════════════════════
    section('T3 — notifications.send_quotation_accepted');
    await testNotificationType(
      'T3 quotation_accepted',
      'notifications.send_quotation_accepted',
      {
        quotationId: built.quotationId.toString(),
        quoteRequestId: built.qrId.toString(),
        providerId: provider.userId,
      },
      'quotation_accepted',
    );

    // ════════════════════════════════════════════════════════════════════
    // T4 — quotation_rejected
    // ════════════════════════════════════════════════════════════════════
    section('T4 — notifications.send_quotation_rejected');
    await testNotificationType(
      'T4 quotation_rejected',
      'notifications.send_quotation_rejected',
      {
        quotationId: built.quotationId.toString(),
        providerId: provider.userId,
      },
      'quotation_rejected',
    );

    // ════════════════════════════════════════════════════════════════════
    // T5 — review_published
    // ════════════════════════════════════════════════════════════════════
    section('T5 — notifications.send_review_published');
    await testNotificationType(
      'T5 review_published',
      'notifications.send_review_published',
      {
        reviewId: built.reviewId.toString(),
        providerId: provider.userId,
      },
      'review_published',
    );

    // ════════════════════════════════════════════════════════════════════
    // T6 — review_reply
    // ════════════════════════════════════════════════════════════════════
    section('T6 — notifications.send_review_reply');
    await testNotificationType(
      'T6 review_reply',
      'notifications.send_review_reply',
      {
        reviewId: built.reviewId.toString(),
        customerId: customer.userId,
      },
      'review_reply_posted',
    );

    // ════════════════════════════════════════════════════════════════════
    // T7 — subscription_expiring
    // ════════════════════════════════════════════════════════════════════
    section('T7 — notifications.send_subscription_expiring');
    await testNotificationType(
      'T7 subscription_expiring',
      'notifications.send_subscription_expiring',
      {
        subscriptionId: new Types.ObjectId().toString(),
        providerId: provider.userId,
        daysUntilExpiry: 5,
      },
      'subscription_expiring_soon',
    );

    // ════════════════════════════════════════════════════════════════════
    // T8 — subscription_expired
    // ════════════════════════════════════════════════════════════════════
    section('T8 — notifications.send_subscription_expired');
    await testNotificationType(
      'T8 subscription_expired',
      'notifications.send_subscription_expired',
      {
        subscriptionId: new Types.ObjectId().toString(),
        providerId: provider.userId,
      },
      'subscription_expired',
    );

    // ════════════════════════════════════════════════════════════════════
    // T9 — credits_low
    // ════════════════════════════════════════════════════════════════════
    section('T9 — notifications.send_credits_low');
    await testNotificationType(
      'T9 credits_low',
      'notifications.send_credits_low',
      {
        providerId: provider.userId,
        currentBalance: 2,
      },
      'credits_low',
    );

    // ════════════════════════════════════════════════════════════════════
    // T10 — email_verification
    // ════════════════════════════════════════════════════════════════════
    section('T10 — notifications.send_email_verification');
    await testNotificationType(
      'T10 email_verification',
      'notifications.send_email_verification',
      {
        userId: customer.userId,
        email: CUSTOMER_EMAIL,
        verificationToken: 'smoke-test-token-verification',
      },
      'account_verified',
    );

    // ════════════════════════════════════════════════════════════════════
    // T11 — password_reset
    // ════════════════════════════════════════════════════════════════════
    section('T11 — notifications.send_password_reset');
    await testNotificationType(
      'T11 password_reset',
      'notifications.send_password_reset',
      {
        userId: customer.userId,
        email: CUSTOMER_EMAIL,
        resetToken: 'smoke-test-token-reset',
      },
      'password_changed',
    );

    // ════════════════════════════════════════════════════════════════════
    // T12 — welcome
    // ════════════════════════════════════════════════════════════════════
    section('T12 — notifications.send_welcome');
    await testNotificationType(
      'T12 welcome',
      'notifications.send_welcome',
      {
        userId: provider.userId,
        email: PROVIDER_EMAIL,
        role: 'provider',
      },
      'welcome',
    );

    // ════════════════════════════════════════════════════════════════════
    // T13 — lead_digest (with leads)
    // ════════════════════════════════════════════════════════════════════
    section('T13 — notifications.send_lead_digest (with leads)');
    {
      const result = await sendNotification({
        name: 'notifications.send_lead_digest',
        data: {
          providerId: provider.userId,
          cityId: TEST_CITY_ID,
          leadCount: 2,
        },
      });
      assertEqual(result.notificationType, 'lead_digest', 'T13 type');
      assert(
        result.channel === 'email' || result.channel === 'console-fallback',
        'T13 channel is email or console-fallback (has leads)',
      );
      assert(
        result.recipientEmail === PROVIDER_EMAIL,
        'T13 recipient is the provider email',
      );
    }

    // ════════════════════════════════════════════════════════════════════
    // T14 — lead_digest (0 live leads → skipped)
    // ════════════════════════════════════════════════════════════════════
    section('T14 — notifications.send_lead_digest (no leads → skipped)');
    {
      const result = await sendNotification({
        name: 'notifications.send_lead_digest',
        data: {
          providerId: ephemeral.userId,
          cityId: TEST_CITY_ID,
          leadCount: 5, // hint only; resolver re-queries
        },
      });
      assertEqual(result.notificationType, 'lead_digest', 'T14 type');
      assertEqual(
        result.channel,
        'skipped',
        'T14 channel is "skipped" (no live leads)',
      );
      assertEqual(
        result.recipientEmail,
        '',
        'T14 recipient empty for skipped dispatch',
      );
    }

    // ════════════════════════════════════════════════════════════════════
    // T15 — recipient email missing → throws
    // ════════════════════════════════════════════════════════════════════
    section('T15 — missing recipient email throws');
    {
      const ghostProviderId = new Types.ObjectId().toString();
      await assertThrows(
        () =>
          sendNotification({
            name: 'notifications.send_credits_low',
            data: { providerId: ghostProviderId, currentBalance: 1 },
          }),
        'T15 non-existent provider → throws',
      );
    }

    // ════════════════════════════════════════════════════════════════════
    // T16 — unknown job name → throws
    // ════════════════════════════════════════════════════════════════════
    section('T16 — unknown job name throws');
    await assertThrows(
      () =>
        sendNotification({
          name: 'notifications.send_nonexistent',
          data: { anything: true },
        }),
      'T16 unknown job name → throws',
    );

    // ════════════════════════════════════════════════════════════════════
    // T17 — non-object payload → throws
    // ════════════════════════════════════════════════════════════════════
    section('T17 — non-object payload throws');
    await assertThrows(
      () =>
        sendNotification({
          name: 'notifications.send_welcome',
          data: null,
        }),
      'T17 null payload → throws',
    );
    await assertThrows(
      () =>
        sendNotification({
          name: 'notifications.send_welcome',
          data: 'not-an-object',
        }),
      'T17 string payload → throws',
    );

    // ════════════════════════════════════════════════════════════════════
    // T18 — channel-level email disable suppresses a non-transactional
    //       type (Phase 13b)
    // ════════════════════════════════════════════════════════════════════
    //
    // Sets the ephemeral user's `emailEnabled` to false. `credits_low`
    // is non-transactional (not in `ALWAYS_SEND_TYPES`), so the gate
    // suppresses the send. Assertion: channel 'skipped'.
    section('T18 — channel-level email off suppresses non-transactional');

    await upsertPreferences(ephemeral.userId, { emailEnabled: false });

    {
      const result = await sendNotification({
        name: 'notifications.send_credits_low',
        data: { providerId: ephemeral.userId, currentBalance: 1 },
      });
      assertEqual(result.notificationType, 'credits_low', 'T18 type');
      assertEqual(
        result.channel,
        'skipped',
        'T18 channel is "skipped" (channel-level email off)',
      );
      assertEqual(
        result.recipientEmail,
        '',
        'T18 recipient empty for skipped dispatch',
      );
    }

    // ════════════════════════════════════════════════════════════════════
    // T18b — transactional types bypass the channel toggle (Phase 13b)
    // ════════════════════════════════════════════════════════════════════
    //
    // With `emailEnabled: false` still set on the same user, a
    // password-reset dispatch must STILL deliver — the user cannot log
    // in without it. Proves `ALWAYS_SEND_TYPES` is honored.
    section('T18b — transactional type bypasses channel toggle');

    {
      const result = await sendNotification({
        name: 'notifications.send_password_reset',
        data: {
          userId: ephemeral.userId,
          email: SMOKE_EPHEMERAL_EMAIL,
          resetToken: 'smoke-test-token-reset',
        },
      });
      assertEqual(result.notificationType, 'password_changed', 'T18b type');
      assert(
        result.channel === 'email' || result.channel === 'console-fallback',
        'T18b channel is email or console-fallback (transactional bypass)',
      );
      assertEqual(
        result.recipientEmail,
        SMOKE_EPHEMERAL_EMAIL,
        'T18b recipient is the ephemeral email',
      );
    }

    // ════════════════════════════════════════════════════════════════════
    // T19 — per-type override re-enables email despite the channel off
    //       (Phase 13b — Option A: per-type wins)
    // ════════════════════════════════════════════════════════════════════
    //
    // `emailEnabled: false` still set, but `credits_low` now carries
    // an explicit `{ email: true }` override. The override must win —
    // the dispatch goes through.
    section('T19 — per-type override re-enables email');

    await upsertPreferences(ephemeral.userId, {
      perTypeSet: { credits_low: { email: true } },
    });

    {
      const result = await sendNotification({
        name: 'notifications.send_credits_low',
        data: { providerId: ephemeral.userId, currentBalance: 1 },
      });
      assertEqual(result.notificationType, 'credits_low', 'T19 type');
      assert(
        result.channel === 'email' || result.channel === 'console-fallback',
        'T19 channel is email or console-fallback (per-type override wins)',
      );
      assertEqual(
        result.recipientEmail,
        SMOKE_EPHEMERAL_EMAIL,
        'T19 recipient is the ephemeral email',
      );
    }

    // ════════════════════════════════════════════════════════════════════
    // T20 — clearing the override reverts to the channel toggle
    //       (Phase 13b)
    // ════════════════════════════════════════════════════════════════════
    //
    // `perTypeClear: ['credits_low']` removes the override. The
    // channel-level `emailEnabled: false` is once again the deciding
    // factor, so the dispatch is suppressed.
    section('T20 — clearing the per-type override reverts to channel');

    await upsertPreferences(ephemeral.userId, {
      perTypeClear: ['credits_low'],
    });

    {
      const result = await sendNotification({
        name: 'notifications.send_credits_low',
        data: { providerId: ephemeral.userId, currentBalance: 1 },
      });
      assertEqual(result.notificationType, 'credits_low', 'T20 type');
      assertEqual(
        result.channel,
        'skipped',
        'T20 channel is "skipped" (override cleared, channel still off)',
      );
      assertEqual(
        result.recipientEmail,
        '',
        'T20 recipient empty for skipped dispatch',
      );
    }
  } finally {
    // ════════════════════════════════════════════════════════════════════
    // Teardown
    // ════════════════════════════════════════════════════════════════════
    section('Teardown');

    if (fixtures !== null) {
      const delLeads = await LeadAssignment.deleteMany({
        quoteRequestId: fixtures.qrId,
      }).exec();
      info(`deleted ${delLeads.deletedCount} LeadAssignment row(s)`);

      const delReviews = await Review.deleteMany({
        _id: fixtures.reviewId,
      }).exec();
      info(`deleted ${delReviews.deletedCount} Review row(s)`);

      const delQuotations = await Quotation.deleteMany({
        _id: fixtures.quotationId,
      }).exec();
      info(`deleted ${delQuotations.deletedCount} Quotation row(s)`);

      const delQrs = await QuoteRequest.deleteMany({
        _id: fixtures.qrId,
      }).exec();
      info(`deleted ${delQrs.deletedCount} QuoteRequest row(s)`);
    }

    // Delete the ephemeral provider's preferences row (if any were
    // created by T18–T20). Idempotent — a no-op when the file's
    // teardown runs after a fatal abort before any upsert.
    const delEphemeralPrefs = await NotificationPreferences.deleteOne({
      userId: new Types.ObjectId(ephemeral.userId),
    }).exec();
    if (delEphemeralPrefs.deletedCount > 0) {
      info(
        `deleted ${delEphemeralPrefs.deletedCount} ` +
          `NotificationPreferences row(s)`,
      );
    }

    // Delete the ephemeral provider User.
    const delEphemeralUser = await User.deleteOne({
      email: SMOKE_EPHEMERAL_EMAIL,
    }).exec();
    if (delEphemeralUser.deletedCount > 0) {
      info(`deleted ${delEphemeralUser.deletedCount} ephemeral provider row(s)`);
    }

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
// Test helper — one row per notification type
// ─────────────────────────────────────────────────────────────────────────────

async function testNotificationType(
  label: string,
  jobName: string,
  payload: object,
  expectedType: NotificationType,
): Promise<void> {
  const result = await sendNotification({ name: jobName, data: payload });
  assertEqual(result.notificationType, expectedType, `${label} → type`);
  assert(
    result.channel === 'email' || result.channel === 'console-fallback',
    `${label} → channel is email or console-fallback`,
  );
  assert(
    result.recipientEmail.length > 0,
    `${label} → recipientEmail non-empty`,
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Fixture builders
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Create a fresh, ephemeral provider User with a run-unique email.
 *
 * Used by T14 (digest-empty) and T18–T20 (preferences). See the file
 * header for the rationale: seeded providers accumulate state across
 * runs, defeating the tests' "clean precondition" premise.
 */
async function createEphemeralProvider(
  email: string,
): Promise<{ readonly userId: string }> {
  const user = await User.create({
    email,
    // This provider never signs in, so no password is needed.
    passwordHash: null,
    name: 'Smoke Ephemeral Provider',
    role: 'provider',
    status: 'active',
  });
  return { userId: user._id.toString() };
}

async function buildFixtures(
  customerId: string,
  providerId: string,
  digestEmptyProviderId: string,
): Promise<Fixtures> {
  const item1Id = new Types.ObjectId().toString();
  const item2Id = new Types.ObjectId().toString();

  const qr = await QuoteRequest.create({
    refNumber: TEST_REF,
    customerId: new Types.ObjectId(customerId),
    cityId: new Types.ObjectId(TEST_CITY_ID),
    address: {
      streetAddress: 'Notification Smoke St',
      buildingName: null,
      aptNo: null,
      cityId: new Types.ObjectId(TEST_CITY_ID),
      cityName: TEST_CITY_NAME,
      geoPoint: { type: 'Point', coordinates: [55.2708, 25.2048] },
      geocoded: true,
    },
    items: [item1Id, item2Id].map((id) => ({
      id,
      service: {
        serviceId: new Types.ObjectId(TEST_SERVICE_ID),
        serviceName: TEST_SERVICE_NAME,
        serviceSlug: TEST_SERVICE_SLUG,
        categoryId: new Types.ObjectId(TEST_CATEGORY_ID),
        categoryName: 'Cleaning',
        categorySlug: 'cleaning',
        thumbnailPublicId: null,
      },
      formData: {},
      attachmentPublicIds: [],
      schemaVersion: 1,
      status: 'pending',
      quotationCount: 0,
      awardedQuotationId: null,
      awardedProviderId: null,
      awardedAmount: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      awardedAt: null,
      completedAt: null,
      completionSource: null,
      disputedAt: null,
    })),
    status: 'active',
    totalQuotationCount: 0,
    customerNote: null,
    expiresAt: new Date(Date.now() + 30 * 86_400_000),
    firstAwardedAt: null,
    completedAt: null,
    disputedAt: null,
  });

  const quotation = await Quotation.create({
    quoteRequestId: qr._id,
    itemId: new Types.ObjectId(item1Id),
    customerId: qr.customerId,
    refNumber: TEST_REF,
    providerId: new Types.ObjectId(providerId),
    provider: {
      providerId: new Types.ObjectId(providerId),
      businessName: 'Notification Smoke Cleaning Co.',
      avatarPublicId: null,
      rating: 4.8,
      reviewCount: 42,
      completedJobCount: 65,
      verified: true,
    },
    amount: { amountMinor: 25000, currency: 'AED' },
    message: 'I can complete this job.',
    attachmentPublicIds: [],
    estimatedDuration: { value: 1, unit: 'days' },
    proposedStartDate: null,
    inclusions: [],
    exclusions: [],
    validUntil: new Date(Date.now() + 7 * 86_400_000),
    status: 'accepted',
    isBestValue: false,
    viewedAt: null,
    acceptedAt: new Date(),
    rejectedAt: null,
    withdrawnAt: null,
  });

  const review = await Review.create({
    customerId: qr.customerId,
    providerId: new Types.ObjectId(providerId),
    quoteRequestId: qr._id,
    itemId: new Types.ObjectId(item1Id),
    quotationId: quotation._id,
    refNumber: TEST_REF,
    customerName: 'Smoke Test Customer',
    customerAvatarPublicId: null,
    providerDisplayName: 'Notification Smoke Cleaning Co.',
    serviceName: TEST_SERVICE_NAME,
    serviceSlug: TEST_SERVICE_SLUG,
    rating: 5,
    body: 'Excellent work.',
    photoPublicIds: [],
    providerReply: null,
    flags: [],
    status: 'published',
    publishedAt: new Date(),
    disputedAt: null,
    firstEditedAt: null,
  });

  // Both leads on the same QR + provider, but different items. Age 25h
  // so the digest sweep's age threshold is satisfied if this fixture
  // is ever re-used for a sweep test.
  const oldCreatedAt = new Date(Date.now() - 25 * MS_PER_HOUR);

  const [leadAssignment1] = await LeadAssignment.create([
    {
      quoteRequestId: qr._id,
      itemId: new Types.ObjectId(item1Id),
      refNumber: TEST_REF,
      providerId: new Types.ObjectId(providerId),
      cityId: qr.cityId,
      rank: 1,
      score: 1.0,
      distanceMeters: 500,
      tierAtAssignment: 'full',
      state: 'assigned',
      quotationId: null,
      notifiedAt: null,
      viewedAt: null,
      closedAt: null,
      createdAt: oldCreatedAt,
      updatedAt: oldCreatedAt,
    },
  ]);

  if (!leadAssignment1) {
    throw new Error('buildFixtures: LeadAssignment.create returned no document');
  }

  await LeadAssignment.create([
    {
      quoteRequestId: qr._id,
      itemId: new Types.ObjectId(item2Id),
      refNumber: TEST_REF,
      providerId: new Types.ObjectId(providerId),
      cityId: qr.cityId,
      rank: 1,
      score: 1.0,
      distanceMeters: 500,
      tierAtAssignment: 'full',
      state: 'notified',
      quotationId: null,
      notifiedAt: oldCreatedAt,
      viewedAt: null,
      closedAt: null,
      createdAt: oldCreatedAt,
      updatedAt: oldCreatedAt,
    },
  ]);

  // The ephemeral provider id is threaded through for teardown
  // symmetry. `buildFixtures` does NOT create leads or preferences
  // for it — both are created lazily by T14 and T18–T20.
  void digestEmptyProviderId;

  return {
    customerId,
    providerId,
    digestEmptyProviderId,
    qrId: qr._id,
    item1Id,
    item2Id,
    quotationId: quotation._id,
    reviewId: review._id,
    leadAssignment1Id: leadAssignment1._id,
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