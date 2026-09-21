/**
 * @businessplus/api — notification service (resolver + dispatcher)
 *
 * Consumes typed notification jobs, resolves display data, renders
 * via the pure templates in `notification.templates.ts`, checks the
 * recipient's notification preferences, and sends via SMTP. Called by
 * the worker's `notification.job.ts` — the API itself never sends a
 * notification inline (that would block the request path for a
 * network call to the mail server).
 *
 * ═════════════════════════════════════════════════════════════════════
 * SMTP FALLBACK — CONSOLE MODE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `env.SMTP_HOST` is optional. When it is empty (the default in dev
 *   and in every environment before SMTP credentials are provisioned),
 *   `getTransporter()` returns `null` and `sendEmail` logs the fully
 *   rendered email to `console.info` and returns `'console-fallback'`.
 *
 *   This is designed behaviour, not an error path. It means:
 *
 *     - The whole pipeline — resolver → template → dispatch — is
 *       exercisable end-to-end without an SMTP account.
 *     - The BullMQ job completes successfully; no retry storm.
 *     - A future phase can add an admin-visible log of "would-have-been
 *       sent" emails without any change to this code.
 *
 *   Detection is `env.SMTP_HOST === undefined || env.SMTP_HOST === ''`.
 *   Whitespace-only counts as unset (trimmed check).
 *
 * ═════════════════════════════════════════════════════════════════════
 * RESULT CHANNELS — 'email' | 'console-fallback' | 'skipped'
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `SendNotificationResult.channel` distinguishes three outcomes:
 *
 *     - `'email'`             — real SMTP delivery (accepted for send).
 *     - `'console-fallback'`  — SMTP unconfigured; logged to stdout.
 *     - `'skipped'`           — the pipeline decided not to send:
 *                               · digest with 0 live leads (resolver
 *                                 returned null), OR
 *                               · recipient's preferences disabled
 *                                 this type/channel (Phase 13b).
 *
 *   The two `'skipped'` sources are semantically identical from the
 *   caller's perspective — nothing was sent. The reason is in the log
 *   line for the digest case and in the preferences row for the
 *   suppression case; the result envelope does not distinguish.
 *
 * ═════════════════════════════════════════════════════════════════════
 * NOTIFICATION PREFERENCES (Phase 13b)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Before dispatching on any channel, `dispatch` reads the recipient's
 *   preferences row and calls `shouldSendOnChannel`. The check runs
 *   ONCE per notification type per recipient — the preferences row is
 *   fetched at dispatch time, not at resolver time, so a resolver that
 *   fails does not pay the preferences round-trip.
 *
 *   PRECEDENCE — PER-TYPE OVERRIDE WINS:
 *
 *     The user's most specific instruction wins. If `perType[type]`
 *     carries a value for the requested channel, that value decides.
 *     Otherwise, the channel-level toggle decides. See the model's
 *     file header "PRECEDENCE — PER-TYPE OVERRIDE WINS" for the full
 *     rationale.
 *
 *   DEFAULTS WHEN NO ROW EXISTS:
 *
 *     Every channel is enabled. A user who has never customized their
 *     preferences receives every notification. This matches Phase 12's
 *     pre-preferences behaviour exactly and makes the migration a
 *     no-op — no existing user's notifications change until they touch
 *     the settings panel.
 *
 *   TRANSACTIONAL BYPASS:
 *
 *     A small set of types (`account_verified`, `password_changed`)
 *     ALWAYS send, regardless of preferences. These are security-
 *     critical — a user who disabled email must still be able to
 *     reset a forgotten password, and a user who disabled email after
 *     signing up must still complete email verification on a fresh
 *     account. Standard practice across the industry; documented in
 *     `ALWAYS_SEND_TYPES` below.
 *
 * ═════════════════════════════════════════════════════════════════════
 * RESOLVE-TIME CONSISTENCY
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The digest payload carries a `leadCount` HINT, but the resolver
 *   re-queries the live un-acted leads at dispatch time. If the count
 *   drops to zero between enqueue and consume (the provider responded,
 *   the system expired the leads), the resolver returns `null` and the
 *   dispatcher records `channel: 'skipped'` — no email goes out.
 *
 *   Same discipline for every other resolver: they read from the DB,
 *   they do not trust a snapshot in the payload. A job delayed by a
 *   queue hiccup must not send a stale notification.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ONE RESOLVE PER JOB — PROMOTION CANDIDATES (Lesson #100)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Each notification job has a `resolve<Name>Data` function. Every
 *   one does direct model reads via `.select(...)` + `.lean<T>()`
 *   against `User`, `QuoteRequest`, `Quotation`, `Review`,
 *   `Subscription`, `LeadAssignment`, `City`. Same posture as Phase
 *   11's `resolveUserDisplay` in `review.service.ts`:
 *
 *     - The `user.repository` / `provider.repository` modules do not
 *       (yet) have dedicated methods for these narrow single-field
 *       lookups.
 *     - Every load is a projection of 1–3 fields, on an indexed key,
 *       in a worker job (not a hot HTTP path).
 *
 *   When the repositories gain proper methods, these functions collapse
 *   into those calls and the direct model imports are removed.
 *
 * ═════════════════════════════════════════════════════════════════════
 * GRACEFUL DEGRADATION — EVERY FIELD HAS A FALLBACK
 * ═════════════════════════════════════════════════════════════════════
 *
 *   A resolver that cannot find a display field returns a sensible
 *   placeholder rather than throwing. The one field a resolver MUST
 *   find is the recipient's email — an email send without a `to`
 *   address is a hard failure. Each resolver throws a clear error in
 *   that specific case.
 *
 *   FALLBACK STRING DISCIPLINE — see `resolveSubscriptionExpiring` /
 *   `resolveSubscriptionExpired` doc comments. Fallback strings are
 *   plain words that read naturally when interpolated into the
 *   template ("current" not "your") — the possessive pronoun comes
 *   from the template, not the fallback value.
 *
 * ═════════════════════════════════════════════════════════════════════
 * NO NOTIFICATION AUDIT COLLECTION
 * ═════════════════════════════════════════════════════════════════════
 *
 *   BullMQ's `failed` / `completed` events already record the forensic
 *   trail for every job attempt. A parallel "notification_logs"
 *   collection would duplicate that with less reliability.
 */

import { Types } from 'mongoose';
import nodemailer, { type Transporter } from 'nodemailer';

import { env } from '../../config/env';

import { LeadAssignment } from '../../shared/models/LeadAssignment.model';
import { Quotation } from '../../shared/models/Quotation.model';
import { QuoteRequest } from '../../shared/models/QuoteRequest.model';
import { Review } from '../../shared/models/Review.model';
import { Subscription } from '../../shared/models/Subscription.model';
import { User } from '../../shared/models/User.model';

import { findPreferencesForUser } from './notification.repository';

import {
  renderCreditsLow,
  renderEmailVerification,
  renderLeadAssigned,
  renderLeadDigest,
  renderPasswordReset,
  renderQuotationAccepted,
  renderQuotationRejected,
  renderQuotationSubmitted,
  renderReviewPublished,
  renderReviewReply,
  renderSubscriptionExpired,
  renderSubscriptionExpiring,
  renderWelcome,
  type LeadDigestItem,
  type RenderedNotification,
} from './notification.templates';

import type { LeanNotificationPreferences } from './notification.repository';
import type {
  NotificationType,
  SendCreditsLowJob,
  SendEmailVerificationJob,
  SendLeadAssignedJob,
  SendLeadDigestJob,
  SendPasswordResetJob,
  SendQuotationAcceptedJob,
  SendQuotationRejectedJob,
  SendQuotationSubmittedJob,
  SendReviewPublishedJob,
  SendReviewReplyJob,
  SendSubscriptionExpiredJob,
  SendSubscriptionExpiringJob,
  SendWelcomeJob,
} from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Public types
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A notification job as received by the dispatcher. Intentionally
 * decoupled from BullMQ's `Job` type so this service is testable
 * without a queue, and so the worker's job file owns the BullMQ
 * boundary.
 */
export interface NotificationJob {
  readonly name: string;
  readonly data: unknown;
}

/**
 * The outcome of one dispatch. `channel` distinguishes a real SMTP
 * send from the console fallback AND from a resolver/preference skip
 * — useful for debugging "did the email actually leave the building?".
 */
export interface SendNotificationResult {
  readonly notificationType: NotificationType;
  readonly channel: 'email' | 'console-fallback' | 'skipped';
  readonly recipientEmail: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Notification preference gate (Phase 13b)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Types that ALWAYS send, regardless of the user's preferences.
 *
 * These are security-critical flows. A user who disabled email must
 * still be able to reset a forgotten password, and a fresh account
 * must still verify its email address. Standard practice across the
 * industry (Slack, GitHub, Stripe all bypass preferences for the
 * same category).
 *
 * A type is added here with intent — the comment on each entry says
 * WHY. If a type is transactionally important but not security-
 * critical (e.g. a payment receipt), that is a judgment call and the
 * right answer is usually "let the user opt in", not "bypass".
 */
const ALWAYS_SEND_TYPES: ReadonlySet<NotificationType> = new Set([
  // Email verification for a fresh account.
  'account_verified',
  // Password reset link — the user cannot log in without it.
  'password_changed',
]);

/**
 * Decide whether to send a notification on a given channel for a
 * given recipient.
 *
 * PRECEDENCE (Option A — per-type override wins):
 *
 *   1. `ALWAYS_SEND_TYPES` — bypass everything, return true.
 *   2. No preferences row (`prefs === null`) — every channel on,
 *      return true. Matches the model's defaults.
 *   3. Per-type override present for the requested channel —
 *      return the override value. This is where "email off, but
 *      turn on for quotation_submitted" wins over the channel
 *      toggle.
 *   4. No applicable override — return the channel-level toggle.
 *
 * The channel argument is `'email' | 'push' | 'inapp'` to leave room
 * for a future push/in-app dispatcher to reuse this exact decision
 * function. Today only `'email'` is passed at the call site in
 * `dispatch`.
 */
function shouldSendOnChannel(
  prefs: LeanNotificationPreferences | null,
  type: NotificationType,
  channel: 'email' | 'push' | 'inapp',
): boolean {
  // (1) Transactional bypass.
  if (ALWAYS_SEND_TYPES.has(type)) {
    return true;
  }

  // (2) No preferences row → every channel on.
  if (prefs === null) {
    return true;
  }

  // (3) Per-type override for this channel, if present.
  const override = prefs.perType[type];
  if (override !== undefined) {
    if (channel === 'email' && override.email !== undefined) {
      return override.email;
    }
    if (channel === 'push' && override.push !== undefined) {
      return override.push;
    }
    // `inapp` has no per-type override field in the current contract.
    // Future contract additions would extend this block.
  }

  // (4) Channel-level toggle.
  if (channel === 'email') {
    return prefs.emailEnabled;
  }
  if (channel === 'push') {
    return prefs.pushEnabled;
  }
  return prefs.inappEnabled;
}

// ─────────────────────────────────────────────────────────────────────────────
// SMTP transporter (lazy, cached)
// ─────────────────────────────────────────────────────────────────────────────

let cachedTransporter: Transporter | null = null;
let transporterResolved = false;

/**
 * Return the process-wide nodemailer transporter, or `null` when SMTP
 * is not configured. Lazy so that module import does not open a
 * socket, and cached so multiple dispatches reuse the same pooled
 * connection.
 *
 * The `transporterResolved` flag distinguishes "not yet resolved"
 * from "resolved and intentionally null" — without it, a fallback-mode
 * deployment would rebuild the null check on every call, which is
 * cheap but obscures the intent.
 */
function getTransporter(): Transporter | null {
  if (transporterResolved) {
    return cachedTransporter;
  }
  transporterResolved = true;

  const host = env.SMTP_HOST?.trim() ?? '';
  if (host.length === 0) {
    cachedTransporter = null;
    return null;
  }

  const hasCredentials =
    env.SMTP_USER !== undefined &&
    env.SMTP_USER.length > 0 &&
    env.SMTP_PASS !== undefined &&
    env.SMTP_PASS.length > 0;

  cachedTransporter = nodemailer.createTransport({
    host,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    auth: hasCredentials
      ? { user: env.SMTP_USER as string, pass: env.SMTP_PASS as string }
      : undefined,
  });

  return cachedTransporter;
}

/**
 * Send the rendered notification to `to`. Returns the channel used:
 * `'email'` when SMTP actually delivered (or accepted for delivery),
 * `'console-fallback'` when SMTP is unconfigured.
 *
 * A thrown error from `transporter.sendMail` propagates — the calling
 * BullMQ job will retry per the producer's policy. Same discipline as
 * `matching.job.ts`: transient (network) failures throw, permanent
 * failures return a stub.
 */
async function sendEmail(
  to: string,
  rendered: RenderedNotification,
): Promise<'email' | 'console-fallback'> {
  const transporter = getTransporter();

  if (transporter === null) {
    // Fallback mode — see the module header "SMTP FALLBACK".
    console.info(
      '[notification] SMTP not configured; would send:\n' +
        `  to: ${to}\n` +
        `  subject: ${rendered.subject}\n` +
        `  body:\n${rendered.body}`,
    );
    return 'console-fallback';
  }

  await transporter.sendMail({
    from: env.MAIL_FROM,
    to,
    subject: rendered.subject,
    text: rendered.body,
    html: rendered.html,
  });

  return 'email';
}

// ─────────────────────────────────────────────────────────────────────────────
// Payload narrowing helper
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Cast an unknown payload to the declared type for the given job name.
 * A non-object payload is a producer bug — the enqueue site shipped
 * `undefined` instead of the typed shape. Fail loudly rather than
 * silently produce a broken notification.
 */
function asPayload<T>(jobName: string, data: unknown): T {
  if (data === null || typeof data !== 'object') {
    throw new Error(
      `notification: job '${jobName}' has a non-object payload ` +
        `(received: ${typeof data})`,
    );
  }
  return data as T;
}

// ─────────────────────────────────────────────────────────────────────────────
// Resolvers — one per notification job
// ─────────────────────────────────────────────────────────────────────────────

interface ResolvedNotification {
  readonly to: string;
  readonly rendered: RenderedNotification;
}

/** Throw a clear error when the recipient's email is missing. */
function requireEmail(
  email: string | null | undefined,
  entity: string,
): string {
  if (email === undefined || email === null || email.length === 0) {
    throw new Error(
      `notification: recipient email is missing for ${entity}`,
    );
  }
  return email;
}

// ── 1. lead_assigned ───────────────────────────────────────────────────────

async function resolveLeadAssigned(
  p: SendLeadAssignedJob,
): Promise<ResolvedNotification> {
  const [qr, provider] = await Promise.all([
    QuoteRequest.findById(p.quoteRequestId)
      .select('refNumber address items')
      .lean<{
        refNumber?: string;
        address?: { cityName?: string };
        items?: Array<{
          id: string;
          service: { serviceName: string };
        }>;
      } | null>(),
    User.findById(p.providerId)
      .select('name email')
      .lean<{ name?: string; email?: string } | null>(),
  ]);

  const item = qr?.items?.find((it) => it.id === p.itemId);

  return {
    to: requireEmail(provider?.email, `provider ${p.providerId}`),
    rendered: renderLeadAssigned({
      providerName: provider?.name ?? 'there',
      serviceName: item?.service.serviceName ?? 'service',
      cityName: qr?.address?.cityName ?? 'your city',
      refNumber: qr?.refNumber ?? 'N/A',
      rank: p.rank,
      assignmentId: p.leadAssignmentId,
    }),
  };
}

// ── 2. quotation_submitted ─────────────────────────────────────────────────

async function resolveQuotationSubmitted(
  p: SendQuotationSubmittedJob,
): Promise<ResolvedNotification> {
  const [quotation, customer, qr] = await Promise.all([
    Quotation.findById(p.quotationId)
      .select('refNumber amount itemId provider')
      .lean<{
        refNumber?: string;
        amount?: { amountMinor: number; currency: string };
        itemId?: Types.ObjectId;
        provider?: { businessName?: string };
      } | null>(),
    User.findById(p.customerId)
      .select('name email')
      .lean<{ name?: string; email?: string } | null>(),
    QuoteRequest.findById(p.quoteRequestId)
      .select('items')
      .lean<{
        items?: Array<{ id: string; service: { serviceName: string } }>;
      } | null>(),
  ]);

  const item = qr?.items?.find(
    (it) => it.id === quotation?.itemId?.toString(),
  );

  return {
    to: requireEmail(customer?.email, `customer ${p.customerId}`),
    rendered: renderQuotationSubmitted({
      customerName: customer?.name ?? 'there',
      providerName: quotation?.provider?.businessName ?? 'A provider',
      serviceName: item?.service.serviceName ?? 'your service',
      refNumber: quotation?.refNumber ?? 'N/A',
      amountMinor: quotation?.amount?.amountMinor ?? 0,
      currency: quotation?.amount?.currency ?? 'AED',
      quoteRequestId: p.quoteRequestId,
      itemId: quotation?.itemId?.toString() ?? '',
    }),
  };
}

// ── 3. quotation_accepted ──────────────────────────────────────────────────

async function resolveQuotationAccepted(
  p: SendQuotationAcceptedJob,
): Promise<ResolvedNotification> {
  const [quotation, provider, qr] = await Promise.all([
    Quotation.findById(p.quotationId)
      .select('refNumber amount itemId')
      .lean<{
        refNumber?: string;
        amount?: { amountMinor: number; currency: string };
        itemId?: Types.ObjectId;
      } | null>(),
    User.findById(p.providerId)
      .select('name email')
      .lean<{ name?: string; email?: string } | null>(),
    QuoteRequest.findById(p.quoteRequestId)
      .select('customerId items')
      .lean<{
        customerId?: Types.ObjectId;
        items?: Array<{ id: string; service: { serviceName: string } }>;
      } | null>(),
  ]);

  const item = qr?.items?.find(
    (it) => it.id === quotation?.itemId?.toString(),
  );

  const customerUser =
    qr?.customerId !== undefined
      ? await User.findById(qr.customerId)
          .select('name')
          .lean<{ name?: string } | null>()
      : null;

  return {
    to: requireEmail(provider?.email, `provider ${p.providerId}`),
    rendered: renderQuotationAccepted({
      providerName: provider?.name ?? 'there',
      customerName: customerUser?.name ?? 'A customer',
      serviceName: item?.service.serviceName ?? 'the job',
      refNumber: quotation?.refNumber ?? 'N/A',
      amountMinor: quotation?.amount?.amountMinor ?? 0,
      currency: quotation?.amount?.currency ?? 'AED',
      quotationId: p.quotationId,
    }),
  };
}

// ── 4. quotation_rejected ──────────────────────────────────────────────────

async function resolveQuotationRejected(
  p: SendQuotationRejectedJob,
): Promise<ResolvedNotification> {
  const [quotation, provider] = await Promise.all([
    Quotation.findById(p.quotationId)
      .select('refNumber itemId quoteRequestId')
      .lean<{
        refNumber?: string;
        itemId?: Types.ObjectId;
        quoteRequestId?: Types.ObjectId;
      } | null>(),
    User.findById(p.providerId)
      .select('name email')
      .lean<{ name?: string; email?: string } | null>(),
  ]);

  let serviceName = 'the job';
  const qrId = quotation?.quoteRequestId?.toString();
  const itemId = quotation?.itemId?.toString();
  if (qrId !== undefined && itemId !== undefined) {
    const fullQr = await QuoteRequest.findById(qrId)
      .select('items')
      .lean<{
        items?: Array<{ id: string; service: { serviceName: string } }>;
      } | null>();
    const item = fullQr?.items?.find((it) => it.id === itemId);
    serviceName = item?.service.serviceName ?? serviceName;
  }

  return {
    to: requireEmail(provider?.email, `provider ${p.providerId}`),
    rendered: renderQuotationRejected({
      providerName: provider?.name ?? 'there',
      serviceName,
      refNumber: quotation?.refNumber ?? 'N/A',
      quotationId: p.quotationId,
    }),
  };
}

// ── 5. review_published ────────────────────────────────────────────────────

async function resolveReviewPublished(
  p: SendReviewPublishedJob,
): Promise<ResolvedNotification> {
  const [review, provider] = await Promise.all([
    Review.findById(p.reviewId)
      .select('refNumber serviceName customerName rating')
      .lean<{
        refNumber?: string;
        serviceName?: string;
        customerName?: string;
        rating?: number;
      } | null>(),
    User.findById(p.providerId)
      .select('name email')
      .lean<{ name?: string; email?: string } | null>(),
  ]);

  return {
    to: requireEmail(provider?.email, `provider ${p.providerId}`),
    rendered: renderReviewPublished({
      providerName: provider?.name ?? 'there',
      customerName: review?.customerName ?? 'A customer',
      serviceName: review?.serviceName ?? 'the job',
      refNumber: review?.refNumber ?? 'N/A',
      rating: review?.rating ?? 0,
      reviewId: p.reviewId,
    }),
  };
}

// ── 6. review_reply_posted ─────────────────────────────────────────────────

async function resolveReviewReply(
  p: SendReviewReplyJob,
): Promise<ResolvedNotification> {
  const [review, customer] = await Promise.all([
    Review.findById(p.reviewId)
      .select('refNumber serviceName providerDisplayName')
      .lean<{
        refNumber?: string;
        serviceName?: string;
        providerDisplayName?: string;
      } | null>(),
    User.findById(p.customerId)
      .select('name email')
      .lean<{ name?: string; email?: string } | null>(),
  ]);

  return {
    to: requireEmail(customer?.email, `customer ${p.customerId}`),
    rendered: renderReviewReply({
      customerName: customer?.name ?? 'there',
      providerName: review?.providerDisplayName ?? 'The provider',
      serviceName: review?.serviceName ?? 'the job',
      refNumber: review?.refNumber ?? 'N/A',
      reviewId: p.reviewId,
    }),
  };
}

// ── 7. subscription_expiring_soon ──────────────────────────────────────────

/**
 * FALLBACK STRING DISCIPLINE: the fallbacks here are plain words that
 * read naturally when interpolated into the template's subject and
 * body. The template adds the possessive pronoun ("Your …"), so the
 * fallback must NOT carry one — `'current'` reads as
 * "Your current subscription", while `'your'` would read as
 * "Your your subscription".
 *
 * `billingPeriod` falls back to the empty string, not a word — the
 * template conditionally renders the parenthetical `(…)` only when
 * the period is non-empty. See `renderSubscriptionExpiring`'s doc
 * comment in `notification.templates.ts` for the pairing.
 */
async function resolveSubscriptionExpiring(
  p: SendSubscriptionExpiringJob,
): Promise<ResolvedNotification> {
  const [subscription, provider] = await Promise.all([
    Subscription.findById(p.subscriptionId)
      .select('tier billingPeriod')
      .lean<{ tier?: string; billingPeriod?: string } | null>(),
    User.findById(p.providerId)
      .select('name email')
      .lean<{ name?: string; email?: string } | null>(),
  ]);

  return {
    to: requireEmail(provider?.email, `provider ${p.providerId}`),
    rendered: renderSubscriptionExpiring({
      providerName: provider?.name ?? 'there',
      tier: subscription?.tier ?? 'current',
      billingPeriod: subscription?.billingPeriod ?? '',
      daysUntilExpiry: p.daysUntilExpiry,
    }),
  };
}

// ── 8. subscription_expired ────────────────────────────────────────────────

/**
 * Same fallback discipline as `resolveSubscriptionExpiring` — `'current'`
 * for `tier` (not `'your'`), so the template's "Your ${tier} subscription
 * has expired" reads cleanly on the missing-row path.
 */
async function resolveSubscriptionExpired(
  p: SendSubscriptionExpiredJob,
): Promise<ResolvedNotification> {
  const [subscription, provider] = await Promise.all([
    Subscription.findById(p.subscriptionId)
      .select('tier')
      .lean<{ tier?: string } | null>(),
    User.findById(p.providerId)
      .select('name email')
      .lean<{ name?: string; email?: string } | null>(),
  ]);

  return {
    to: requireEmail(provider?.email, `provider ${p.providerId}`),
    rendered: renderSubscriptionExpired({
      providerName: provider?.name ?? 'there',
      tier: subscription?.tier ?? 'current',
    }),
  };
}

// ── 9. credits_low ─────────────────────────────────────────────────────────

async function resolveCreditsLow(
  p: SendCreditsLowJob,
): Promise<ResolvedNotification> {
  const provider = await User.findById(p.providerId)
    .select('name email')
    .lean<{ name?: string; email?: string } | null>();

  return {
    to: requireEmail(provider?.email, `provider ${p.providerId}`),
    rendered: renderCreditsLow({
      providerName: provider?.name ?? 'there',
      currentBalance: p.currentBalance,
      threshold: 3,
    }),
  };
}

// ── 10. account_verified (email_verification) ──────────────────────────────

async function resolveEmailVerification(
  p: SendEmailVerificationJob,
): Promise<ResolvedNotification> {
  const user = await User.findById(p.userId)
    .select('name')
    .lean<{ name?: string } | null>();

  const verificationUrl =
    `${env.WEB_BASE_URL}/verify-email?token=` +
    encodeURIComponent(p.verificationToken);

  return {
    to: p.email,
    rendered: renderEmailVerification({
      userName: user?.name ?? 'there',
      verificationUrl,
    }),
  };
}

// ── 11. password_changed (password_reset) ──────────────────────────────────

async function resolvePasswordReset(
  p: SendPasswordResetJob,
): Promise<ResolvedNotification> {
  const user = await User.findById(p.userId)
    .select('name')
    .lean<{ name?: string } | null>();

  const resetUrl =
    `${env.WEB_BASE_URL}/reset-password?token=` +
    encodeURIComponent(p.resetToken);

  return {
    to: p.email,
    rendered: renderPasswordReset({
      userName: user?.name ?? 'there',
      resetUrl,
    }),
  };
}

// ── 12. welcome ────────────────────────────────────────────────────────────

async function resolveWelcome(
  p: SendWelcomeJob,
): Promise<ResolvedNotification> {
  const user = await User.findById(p.userId)
    .select('name')
    .lean<{ name?: string } | null>();

  return {
    to: p.email,
    rendered: renderWelcome({
      userName: user?.name ?? 'there',
      role: p.role,
    }),
  };
}

// ── 13. lead_digest ────────────────────────────────────────────────────────

interface DigestLeadLean {
  readonly _id: Types.ObjectId;
  readonly quoteRequestId: Types.ObjectId;
  readonly itemId: Types.ObjectId;
  readonly refNumber: string;
  readonly rank: number;
  readonly createdAt: Date;
}

/**
 * Phase 12 digest resolver. Can return `null` to signal "nothing to
 * send" — see the file header "RESOLVE-TIME CONSISTENCY".
 */
async function resolveLeadDigest(
  p: SendLeadDigestJob,
): Promise<ResolvedNotification | null> {
  const provider = await User.findById(p.providerId)
    .select('name email')
    .lean<{ name?: string; email?: string } | null>();
  const recipientEmail = requireEmail(
    provider?.email,
    `provider ${p.providerId}`,
  );

  let cityName = 'your city';
  if (p.cityId !== null) {
    const { City } = await import('../../shared/models/City.model');
    const city = await City.findById(p.cityId)
      .select('name')
      .lean<{ name?: string } | null>();
    cityName = city?.name ?? cityName;
  }

  const leadFilter: Record<string, unknown> = {
    providerId: new Types.ObjectId(p.providerId),
    state: { $in: ['assigned', 'notified', 'viewed'] },
  };
  if (p.cityId !== null) {
    leadFilter.cityId = new Types.ObjectId(p.cityId);
  }

  const leads = await LeadAssignment.find(leadFilter)
    .sort({ createdAt: -1 })
    .limit(20)
    .select('_id quoteRequestId itemId refNumber rank createdAt')
    .lean<DigestLeadLean[]>()
    .exec();

  if (leads.length === 0) {
    return null;
  }

  const qrIds = Array.from(
    new Set(leads.map((l) => l.quoteRequestId.toString())),
  ).map((s) => new Types.ObjectId(s));

  const qrs = await QuoteRequest.find({ _id: { $in: qrIds } })
    .select('_id items')
    .lean<
      Array<{
        _id: Types.ObjectId;
        items: Array<{ id: string; service: { serviceName: string } }>;
      }>
    >()
    .exec();

  const qrMap = new Map<string, (typeof qrs)[number]>();
  for (const qr of qrs) {
    qrMap.set(qr._id.toString(), qr);
  }

  const digestItems: LeadDigestItem[] = [];
  for (const lead of leads) {
    const qr = qrMap.get(lead.quoteRequestId.toString());
    if (!qr) {
      continue;
    }
    const item = qr.items.find((it) => it.id === lead.itemId.toString());
    if (!item) {
      continue;
    }
    digestItems.push({
      serviceName: item.service.serviceName,
      refNumber: lead.refNumber,
      rank: lead.rank,
      assignedAtIso: lead.createdAt.toISOString(),
    });
  }

  if (digestItems.length === 0) {
    return null;
  }

  return {
    to: recipientEmail,
    rendered: renderLeadDigest({
      providerName: provider?.name ?? 'there',
      cityName,
      leads: digestItems,
    }),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Dispatcher
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Dispatch one notification job. Resolves the recipient + display
 * data, checks preferences, renders the template, sends via SMTP
 * (or console fallback).
 *
 * Unknown job names throw — they indicate a producer bug (something
 * enqueued on the wrong queue, or a job name misspelled at the site).
 * A silent no-op would let such a bug ship undetected. Same discipline
 * as `matching.job.ts`'s `matchingProcessor`.
 */
export async function sendNotification(
  job: NotificationJob,
): Promise<SendNotificationResult> {
  switch (job.name) {
    case 'notifications.send_lead_assigned': {
      const payload = asPayload<SendLeadAssignedJob>(job.name, job.data);
      const resolved = await resolveLeadAssigned(payload);
      return dispatch(payload.providerId, 'lead_assigned', resolved);
    }
    case 'notifications.send_quotation_submitted': {
      const payload = asPayload<SendQuotationSubmittedJob>(job.name, job.data);
      const resolved = await resolveQuotationSubmitted(payload);
      return dispatch(payload.customerId, 'quotation_submitted', resolved);
    }
    case 'notifications.send_quotation_accepted': {
      const payload = asPayload<SendQuotationAcceptedJob>(job.name, job.data);
      const resolved = await resolveQuotationAccepted(payload);
      return dispatch(payload.providerId, 'quotation_accepted', resolved);
    }
    case 'notifications.send_quotation_rejected': {
      const payload = asPayload<SendQuotationRejectedJob>(job.name, job.data);
      const resolved = await resolveQuotationRejected(payload);
      return dispatch(payload.providerId, 'quotation_rejected', resolved);
    }
    case 'notifications.send_review_published': {
      const payload = asPayload<SendReviewPublishedJob>(job.name, job.data);
      const resolved = await resolveReviewPublished(payload);
      return dispatch(payload.providerId, 'review_published', resolved);
    }
    case 'notifications.send_review_reply': {
      const payload = asPayload<SendReviewReplyJob>(job.name, job.data);
      const resolved = await resolveReviewReply(payload);
      return dispatch(payload.customerId, 'review_reply_posted', resolved);
    }
    case 'notifications.send_subscription_expiring': {
      const payload = asPayload<SendSubscriptionExpiringJob>(
        job.name,
        job.data,
      );
      const resolved = await resolveSubscriptionExpiring(payload);
      return dispatch(
        payload.providerId,
        'subscription_expiring_soon',
        resolved,
      );
    }
    case 'notifications.send_subscription_expired': {
      const payload = asPayload<SendSubscriptionExpiredJob>(
        job.name,
        job.data,
      );
      const resolved = await resolveSubscriptionExpired(payload);
      return dispatch(payload.providerId, 'subscription_expired', resolved);
    }
    case 'notifications.send_credits_low': {
      const payload = asPayload<SendCreditsLowJob>(job.name, job.data);
      const resolved = await resolveCreditsLow(payload);
      return dispatch(payload.providerId, 'credits_low', resolved);
    }
    case 'notifications.send_email_verification': {
      const payload = asPayload<SendEmailVerificationJob>(job.name, job.data);
      const resolved = await resolveEmailVerification(payload);
      return dispatch(payload.userId, 'account_verified', resolved);
    }
    case 'notifications.send_password_reset': {
      const payload = asPayload<SendPasswordResetJob>(job.name, job.data);
      const resolved = await resolvePasswordReset(payload);
      return dispatch(payload.userId, 'password_changed', resolved);
    }
    case 'notifications.send_welcome': {
      const payload = asPayload<SendWelcomeJob>(job.name, job.data);
      const resolved = await resolveWelcome(payload);
      return dispatch(payload.userId, 'welcome', resolved);
    }
    case 'notifications.send_lead_digest': {
      const payload = asPayload<SendLeadDigestJob>(job.name, job.data);
      const resolved = await resolveLeadDigest(payload);
      // Digest resolver can no-op — see file header "RESOLVE-TIME
      // CONSISTENCY".
      if (resolved === null) {
        return {
          notificationType: 'lead_digest',
          channel: 'skipped',
          recipientEmail: '',
        };
      }
      return dispatch(payload.providerId, 'lead_digest', resolved);
    }
    default:
      throw new Error(
        `notification: unknown job name '${job.name}'. ` +
          `This indicates a producer bug — check the enqueue call site.`,
      );
  }
}

/**
 * Gate on preferences, then send.
 *
 * Reads the recipient's preferences row once. If the channel is
 * suppressed, returns `{ channel: 'skipped' }` without touching SMTP
 * — the mail server is not contacted and no log line is written (the
 * result envelope carries the signal). See the file header
 * "NOTIFICATION PREFERENCES (Phase 13b)".
 *
 * `userId` is the recipient, not the actor. For `lead_assigned`, for
 * example, the recipient is the provider; the actor is the customer
 * who submitted the quote request. The preferences are the
 * RECIPIENT's, always.
 */
async function dispatch(
  userId: string,
  type: NotificationType,
  resolved: ResolvedNotification,
): Promise<SendNotificationResult> {
  const prefs: LeanNotificationPreferences | null =
    await findPreferencesForUser(userId);

  if (!shouldSendOnChannel(prefs, type, 'email')) {
    return {
      notificationType: type,
      channel: 'skipped',
      recipientEmail: '',
    };
  }

  const channel = await sendEmail(resolved.to, resolved.rendered);
  return {
    notificationType: type,
    channel,
    recipientEmail: resolved.to,
  };
}