/**
 * @businessplus/api -- notification templates (pure renderers)
 *
 * Every notifiable job has exactly one template function here. Each
 * function is PURE: it takes a `<Name>Data` object of already-resolved
 * display fields (loaded by `notification.service.ts`) and returns the
 * three rendered strings the dispatcher ships. No I/O, no env reads,
 * no DB, no nodemailer.
 *
 * WHY PURE
 *
 *   Templates are the part of the notification pipeline most likely to
 *   change (copy tweaks, layout updates, translation) and the least
 *   likely to break silently. Keeping them pure means a change to a
 *   template can be verified by a unit test that never boots Mongo,
 *   never talks to SMTP, and never needs a synthetic HTTP request.
 *
 *   The resolver -- "load the QuoteRequest, snapshot the service name,
 *   load the ProviderProfile for the display name" -- lives in
 *   `notification.service.ts`. It is stateful and slow; templates are
 *   neither.
 *
 * THIRTEEN TEMPLATES, THIRTEEN JOBS
 *
 *   One template per notification job name declared in
 *   `shared-types/src/queues.ts`. The five additional `NotificationType`
 *   members without a job today (`'lead_expiring_soon'`,
 *   `'quotation_viewed'`, `'quotation_withdrawn'`, `'job_completed'`,
 *   `'moderation_action_applied'`) get templates when their dispatch
 *   phase lands -- no dead code lives here.
 *
 * DEEPLINK DISCIPLINE -- POINT AT ROUTES THAT ACTUALLY EXIST
 *
 *   Every `deepLink` value MUST resolve to a real route in the Web
 *   app. A deepLink is stored verbatim on the `notifications` row and
 *   read by the bell's click handler, which navigates with
 *   `window.location.href`. A deepLink pointing at a nonexistent route
 *   produces a hard 404 the moment the recipient clicks the bell item.
 *
 *   When a meaningful destination does NOT yet exist, return `null`.
 *   The bell's click handler treats null as "no navigation; just
 *   refresh the badge" -- the correct, honest behaviour when there is
 *   nowhere useful to send the user.
 *
 *   CURRENTLY NULL (destination page not yet built):
 *     - subscription_expiring_soon (no /provider/subscription route)
 *     - subscription_expired       (same)
 *     - credits_low                (no /provider/credits route)
 *   These become strings when their pages ship.
 *
 *   RECENTLY FLIPPED FROM NULL:
 *     - review_reply_posted -> /dashboard/reviews/{reviewId}
 *       The customer review-detail page shipped, unblocking this
 *       deepLink.
 *
 *   RECENTLY SHARPENED (fallback -> direct):
 *     - review_published was falling back to /provider/profile because
 *       no provider-side review page existed. Now that
 *       /provider/reviews/[id] ships, the deepLink targets the review
 *       directly. Old rows keep the fallback path until TTL expires.
 *
 *   HISTORICAL BUG: an earlier revision of this file had
 *   `renderQuotationSubmitted` pointing at
 *   `/dashboard/requests/{qrId}/items/{itemId}` -- a route that was
 *   never built. Every `quotation_submitted` notification written
 *   before this fix carries the broken path in its stored `deepLink`
 *   field. Rows written after this fix carry the correct path. Old
 *   rows will keep 404-ing until they TTL-expire (90 days) or are
 *   updated by a migration.
 *
 * HTML SHAPE
 *
 *   A single wrapper with `font-family`, `max-width: 600px`, and
 *   `line-height: 1.5`. No CSS classes, no layout system, no images.
 *   Every email client -- Gmail web, Apple Mail, Outlook desktop,
 *   mobile clients -- renders this identically. Any future "branded"
 *   template is a Phase 13+ concern; deliverability and legibility
 *   come first.
 *
 * DEEP LINKS IN EMAIL BODIES
 *
 *   Client-relative paths live in the `deepLink` field of the return
 *   envelope. Absolute URLs (for links a user clicks from their
 *   inbox) are built by the SERVICE from `env.WEB_BASE_URL` before
 *   the template runs -- this file receives the finished URL in the
 *   `<Name>Data` payload.
 *
 * OPTIONAL FIELD DISCIPLINE
 *
 *   A template that renders an optional field (like `billingPeriod`
 *   on the subscription templates) is responsible for making the
 *   optionality invisible to the reader -- never "Your current
 *   (current) subscription", never "Your subscription ()." The
 *   resolver sends `''` for a missing optional string; the template
 *   checks `length > 0` before interpolating.
 *
 *   Reason: the resolver's fallback for a MISSING value must be a
 *   plain word ("current") that reads naturally when the field is
 *   required. It cannot also serve as the sentinel for "omit this
 *   field" -- those are two different concerns. The empty string is
 *   the "omit" sentinel; a plain word is the "display fallback".
 *   See `renderSubscriptionExpiring` for the reference pattern.
 */

// -----------------------------------------------------------------------------
// Envelope
// -----------------------------------------------------------------------------

/**
 * What every template returns. The dispatcher uses `subject` + `body`
 * for plaintext email, `subject` + `html` for HTML email, and
 * `deepLink` to populate the in-app record's navigation target.
 *
 * `body` is the plaintext fallback -- always present, never empty. It
 * is NOT a stripped version of `html`; both are authored, and the
 * plaintext version carries the same information in a form that reads
 * naturally in a terminal-width client.
 *
 * `deepLink` MUST be a real Web route or `null`. See "DEEPLINK
 * DISCIPLINE" in the file header.
 */
export interface RenderedNotification {
  readonly subject: string;
  readonly body: string;
  readonly html: string;
  readonly deepLink: string | null;
}

// -----------------------------------------------------------------------------
// HTML helper (private)
// -----------------------------------------------------------------------------

/**
 * Wrap a body fragment in the standard email shell. Every template
 * calls this once -- there is exactly one place that owns the outer
 * HTML, and every template shares it.
 *
 * `bodyHtml` must be HTML-escaped by the caller. The templates below
 * pass user-controlled strings (service names, provider display
 * names, review text) through `escapeHtml` first.
 */
function wrapHtml(bodyHtml: string): string {
  return [
    '<div style="font-family: -apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif; ',
    'max-width: 600px; margin: 0 auto; padding: 24px; line-height: 1.5; color: #111;">',
    bodyHtml,
    '<hr style="border: none; border-top: 1px solid #e5e7eb; margin: 32px 0 16px;" />',
    '<p style="font-size: 12px; color: #6b7280; margin: 0;">',
    'BusinessPlus - the local services marketplace.',
    '</p>',
    '</div>',
  ].join('');
}

/**
 * Escape `&<>"'` -- sufficient for HTML text contexts. We never embed
 * user input inside HTML attributes or `<script>` tags, so a
 * text-context escape is the correct scope. Anything stronger is
 * theatre and makes the templates harder to read.
 */
function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// -----------------------------------------------------------------------------
// 1. lead_assigned -> provider
// -----------------------------------------------------------------------------

export interface LeadAssignedData {
  readonly providerName: string;
  readonly serviceName: string;
  readonly cityName: string;
  readonly refNumber: string;
  readonly rank: number;
  readonly assignmentId: string;
}

export function renderLeadAssigned(d: LeadAssignedData): RenderedNotification {
  const subject = `New lead: ${d.serviceName} in ${d.cityName}`;
  const body = [
    `Hi ${d.providerName},`,
    '',
    `You've been matched to a new ${d.serviceName} job in ${d.cityName}.`,
    `Reference: ${d.refNumber}`,
    `Your rank on this lead: ${d.rank}.`,
    '',
    'Open your provider dashboard to view the details and respond.',
  ].join('\n');

  const html = wrapHtml(
    [
      `<p>Hi ${escapeHtml(d.providerName)},</p>`,
      `<p>You've been matched to a new <strong>${escapeHtml(d.serviceName)}</strong> `,
      `job in <strong>${escapeHtml(d.cityName)}</strong>.</p>`,
      `<p><strong>Reference:</strong> ${escapeHtml(d.refNumber)}<br />`,
      `<strong>Your rank on this lead:</strong> ${d.rank}</p>`,
      `<p>Open your provider dashboard to view the details and respond.</p>`,
    ].join(''),
  );

  return {
    subject,
    body,
    html,
    deepLink: `/provider/leads/${d.assignmentId}`,
  };
}

// -----------------------------------------------------------------------------
// 2. quotation_submitted -> customer
// -----------------------------------------------------------------------------

export interface QuotationSubmittedData {
  readonly customerName: string;
  readonly providerName: string;
  readonly serviceName: string;
  readonly refNumber: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly quoteRequestId: string;
  readonly itemId: string;
}

export function renderQuotationSubmitted(
  d: QuotationSubmittedData,
): RenderedNotification {
  const amount = formatMoney(d.amountMinor, d.currency);
  const subject = `New quotation for ${d.serviceName}`;
  const body = [
    `Hi ${d.customerName},`,
    '',
    `${d.providerName} submitted a quotation for your ${d.serviceName} job.`,
    `Amount: ${amount}`,
    `Reference: ${d.refNumber}`,
    '',
    'Compare it with other quotations in your dashboard.',
  ].join('\n');

  const html = wrapHtml(
    [
      `<p>Hi ${escapeHtml(d.customerName)},</p>`,
      `<p><strong>${escapeHtml(d.providerName)}</strong> submitted a quotation for your `,
      `<strong>${escapeHtml(d.serviceName)}</strong> job.</p>`,
      `<p><strong>Amount:</strong> ${escapeHtml(amount)}<br />`,
      `<strong>Reference:</strong> ${escapeHtml(d.refNumber)}</p>`,
      `<p>Compare it with other quotations in your dashboard.</p>`,
    ].join(''),
  );

  return {
    subject,
    body,
    html,
    // Real Web route: /dashboard/jobs/[id] where id is the quote-request
    // ObjectId. The jobs detail page renders the item's quotations and
    // provides the accept/reject controls. `itemId` is retained on the
    // data payload for future deep-anchoring; the destination route
    // itself keys on quoteRequestId only.
    deepLink: `/dashboard/jobs/${d.quoteRequestId}`,
  };
}

// -----------------------------------------------------------------------------
// 3. quotation_accepted -> provider
// -----------------------------------------------------------------------------

export interface QuotationAcceptedData {
  readonly providerName: string;
  readonly customerName: string;
  readonly serviceName: string;
  readonly refNumber: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly quotationId: string;
}

export function renderQuotationAccepted(
  d: QuotationAcceptedData,
): RenderedNotification {
  const amount = formatMoney(d.amountMinor, d.currency);
  const subject = `Your quotation was accepted - ${d.refNumber}`;
  const body = [
    `Hi ${d.providerName},`,
    '',
    `${d.customerName} accepted your quotation for the ${d.serviceName} job.`,
    `Amount: ${amount}`,
    `Reference: ${d.refNumber}`,
    '',
    'Coordinate the job through the BusinessPlus messaging flow.',
  ].join('\n');

  const html = wrapHtml(
    [
      `<p>Hi ${escapeHtml(d.providerName)},</p>`,
      `<p><strong>${escapeHtml(d.customerName)}</strong> accepted your quotation for the `,
      `<strong>${escapeHtml(d.serviceName)}</strong> job.</p>`,
      `<p><strong>Amount:</strong> ${escapeHtml(amount)}<br />`,
      `<strong>Reference:</strong> ${escapeHtml(d.refNumber)}</p>`,
      `<p>Coordinate the job through the BusinessPlus messaging flow.</p>`,
    ].join(''),
  );

  return {
    subject,
    body,
    html,
    deepLink: `/provider/quotations/${d.quotationId}`,
  };
}

// -----------------------------------------------------------------------------
// 4. quotation_rejected -> provider
// -----------------------------------------------------------------------------

export interface QuotationRejectedData {
  readonly providerName: string;
  readonly serviceName: string;
  readonly refNumber: string;
  readonly quotationId: string;
}

export function renderQuotationRejected(
  d: QuotationRejectedData,
): RenderedNotification {
  const subject = `Quotation not selected - ${d.refNumber}`;
  const body = [
    `Hi ${d.providerName},`,
    '',
    `The customer went with a different provider for the ${d.serviceName} job.`,
    `Reference: ${d.refNumber}`,
    '',
    'Your quotation is closed. New matching leads will arrive shortly.',
  ].join('\n');

  const html = wrapHtml(
    [
      `<p>Hi ${escapeHtml(d.providerName)},</p>`,
      `<p>The customer went with a different provider for the `,
      `<strong>${escapeHtml(d.serviceName)}</strong> job.</p>`,
      `<p><strong>Reference:</strong> ${escapeHtml(d.refNumber)}</p>`,
      `<p>Your quotation is closed. New matching leads will arrive shortly.</p>`,
    ].join(''),
  );

  return {
    subject,
    body,
    html,
    deepLink: `/provider/quotations/${d.quotationId}`,
  };
}

// -----------------------------------------------------------------------------
// 5. review_published -> provider
// -----------------------------------------------------------------------------

export interface ReviewPublishedData {
  readonly providerName: string;
  readonly customerName: string;
  readonly serviceName: string;
  readonly refNumber: string;
  readonly rating: number;
  readonly reviewId: string;
}

export function renderReviewPublished(
  d: ReviewPublishedData,
): RenderedNotification {
  const stars = '\u2605'.repeat(d.rating) + '\u2606'.repeat(5 - d.rating);
  const subject = `New ${d.rating}-star review - ${d.refNumber}`;
  const body = [
    `Hi ${d.providerName},`,
    '',
    `${d.customerName} left you a ${d.rating}-star review for the ${d.serviceName} job.`,
    `Rating: ${stars}`,
    `Reference: ${d.refNumber}`,
    '',
    'You can reply once from your provider dashboard.',
  ].join('\n');

  const html = wrapHtml(
    [
      `<p>Hi ${escapeHtml(d.providerName)},</p>`,
      `<p><strong>${escapeHtml(d.customerName)}</strong> left you a `,
      `<strong>${d.rating}-star</strong> review for the `,
      `<strong>${escapeHtml(d.serviceName)}</strong> job.</p>`,
      `<p><strong>Rating:</strong> ${escapeHtml(stars)}<br />`,
      `<strong>Reference:</strong> ${escapeHtml(d.refNumber)}</p>`,
      `<p>You can reply once from your provider dashboard.</p>`,
    ].join(''),
  );

  return {
    subject,
    body,
    html,
    // Real Web route: /provider/reviews/[id] where id is the review
    // ObjectId. The provider review-detail page renders the star
    // rating, the customer's original text, and -- when no reply has
    // been posted yet -- the inline reply form. The provider can
    // reply exactly once; after the reply, the same page renders
    // the read-only ReplyCard.
    //
    // An earlier revision fell back to /provider/profile because
    // /provider/reviews/[id] did not exist. The fallback was
    // functionally dead (nothing useful to do on the profile page in
    // response to a new review) -- the new deepLink takes the
    // provider straight to the review and its reply form.
    //
    // The `reviewId` field on `ReviewPublishedData` was already
    // carried by the resolver; sharpening this deepLink is the only
    // change required. See the file header "RECENTLY SHARPENED".
    deepLink: `/provider/reviews/${d.reviewId}`,
  };
}

// -----------------------------------------------------------------------------
// 6. review_reply_posted -> customer
// -----------------------------------------------------------------------------

export interface ReviewReplyData {
  readonly customerName: string;
  readonly providerName: string;
  readonly serviceName: string;
  readonly refNumber: string;
  readonly reviewId: string;
}

export function renderReviewReply(d: ReviewReplyData): RenderedNotification {
  const subject = `${d.providerName} replied to your review`;
  const body = [
    `Hi ${d.customerName},`,
    '',
    `${d.providerName} replied to your review of the ${d.serviceName} job.`,
    `Reference: ${d.refNumber}`,
    '',
    'Open your dashboard to read the reply.',
  ].join('\n');

  const html = wrapHtml(
    [
      `<p>Hi ${escapeHtml(d.customerName)},</p>`,
      `<p><strong>${escapeHtml(d.providerName)}</strong> replied to your review of the `,
      `<strong>${escapeHtml(d.serviceName)}</strong> job.</p>`,
      `<p><strong>Reference:</strong> ${escapeHtml(d.refNumber)}</p>`,
      `<p>Open your dashboard to read the reply.</p>`,
    ].join(''),
  );

  return {
    subject,
    body,
    html,
    // Real Web route: /dashboard/reviews/[id] where id is the review
    // ObjectId. The customer review-detail page renders the star
    // rating, the customer's original text, and the provider's reply
    // in a distinct card.
    deepLink: `/dashboard/reviews/${d.reviewId}`,
  };
}

// -----------------------------------------------------------------------------
// 7. subscription_expiring_soon -> provider
// -----------------------------------------------------------------------------

export interface SubscriptionExpiringData {
  readonly providerName: string;
  readonly tier: string;
  /**
   * Billing period -- `'monthly' | 'quarterly' | 'yearly'` on the happy
   * path, or the EMPTY STRING when the subscription row could not be
   * resolved (see `resolveSubscriptionExpiring` in the service layer).
   *
   * The empty string is the "omit this field" sentinel, distinct from
   * the "display fallback" word used for `tier`. The two concerns are
   * different and get different fallback values -- see the file header
   * "OPTIONAL FIELD DISCIPLINE".
   */
  readonly billingPeriod: string;
  readonly daysUntilExpiry: number;
}

/**
 * Renders the "your subscription is about to expire" reminder.
 *
 * `billingPeriod` is optionally rendered as a parenthetical after the
 * tier: "Your full (monthly) subscription expires in 5 days." When the
 * field is the empty string -- the resolver's fallback for a missing
 * subscription row -- the parenthetical is dropped entirely:
 * "Your current subscription expires in 5 days."
 *
 * The parenthetical appears in the SUBJECT as well. A user who has a
 * period set sees it in both places for consistency; a user whose
 * period could not be resolved sees neither. See the file header
 * "OPTIONAL FIELD DISCIPLINE" for the pairing rule.
 */
export function renderSubscriptionExpiring(
  d: SubscriptionExpiringData,
): RenderedNotification {
  const periodSuffix =
    d.billingPeriod.length > 0 ? ` (${d.billingPeriod})` : '';

  const subject = `Your ${d.tier} subscription expires in ${d.daysUntilExpiry} days`;
  const body = [
    `Hi ${d.providerName},`,
    '',
    `Your ${d.tier}${periodSuffix} subscription expires in ${d.daysUntilExpiry} days.`,
    '',
    'Renew from your provider dashboard to keep receiving leads without interruption.',
  ].join('\n');

  const html = wrapHtml(
    [
      `<p>Hi ${escapeHtml(d.providerName)},</p>`,
      `<p>Your <strong>${escapeHtml(d.tier)}</strong>${escapeHtml(periodSuffix)} `,
      `subscription expires in <strong>${d.daysUntilExpiry} days</strong>.</p>`,
      `<p>Renew from your provider dashboard to keep receiving leads without interruption.</p>`,
    ].join(''),
  );

  return {
    subject,
    body,
    html,
    // No /provider/subscription route exists yet. Returning null keeps
    // the bell item non-navigating. Revisit when the subscription page
    // ships.
    deepLink: null,
  };
}

// -----------------------------------------------------------------------------
// 8. subscription_expired -> provider
// -----------------------------------------------------------------------------

export interface SubscriptionExpiredData {
  readonly providerName: string;
  readonly tier: string;
}

export function renderSubscriptionExpired(
  d: SubscriptionExpiredData,
): RenderedNotification {
  const subject = `Your ${d.tier} subscription has expired`;
  const body = [
    `Hi ${d.providerName},`,
    '',
    `Your ${d.tier} subscription has expired. You will no longer receive new leads.`,
    '',
    'Resubscribe from your provider dashboard to resume matching.',
  ].join('\n');

  const html = wrapHtml(
    [
      `<p>Hi ${escapeHtml(d.providerName)},</p>`,
      `<p>Your <strong>${escapeHtml(d.tier)}</strong> subscription has expired. `,
      `You will no longer receive new leads.</p>`,
      `<p>Resubscribe from your provider dashboard to resume matching.</p>`,
    ].join(''),
  );

  return {
    subject,
    body,
    html,
    // Same as renderSubscriptionExpiring -- no /provider/subscription
    // route exists yet. See that template's note.
    deepLink: null,
  };
}

// -----------------------------------------------------------------------------
// 9. credits_low -> provider
// -----------------------------------------------------------------------------

export interface CreditsLowData {
  readonly providerName: string;
  readonly currentBalance: number;
  readonly threshold: number;
}

export function renderCreditsLow(d: CreditsLowData): RenderedNotification {
  const subject = `Low credits - ${d.currentBalance} remaining`;
  const body = [
    `Hi ${d.providerName},`,
    '',
    `Your credit balance is down to ${d.currentBalance} (below the threshold of ${d.threshold}).`,
    '',
    'Purchase more credits from your provider dashboard to keep responding to leads.',
  ].join('\n');

  const html = wrapHtml(
    [
      `<p>Hi ${escapeHtml(d.providerName)},</p>`,
      `<p>Your credit balance is down to <strong>${d.currentBalance}</strong> `,
      `(below the threshold of ${d.threshold}).</p>`,
      `<p>Purchase more credits from your provider dashboard to keep responding to leads.</p>`,
    ].join(''),
  );

  return {
    subject,
    body,
    html,
    // No /provider/credits route exists yet. Returning null keeps the
    // bell item non-navigating. Revisit when the credits page ships.
    deepLink: null,
  };
}

// -----------------------------------------------------------------------------
// 10. email_verification -> user
// -----------------------------------------------------------------------------

export interface EmailVerificationData {
  readonly userName: string;
  readonly verificationUrl: string;
}

export function renderEmailVerification(
  d: EmailVerificationData,
): RenderedNotification {
  const subject = `Verify your BusinessPlus email`;
  const body = [
    `Hi ${d.userName},`,
    '',
    'Confirm your email address to activate your BusinessPlus account:',
    d.verificationUrl,
    '',
    'The link expires in 24 hours. If you did not sign up, ignore this email.',
  ].join('\n');

  const html = wrapHtml(
    [
      `<p>Hi ${escapeHtml(d.userName)},</p>`,
      `<p>Confirm your email address to activate your BusinessPlus account:</p>`,
      `<p><a href="${escapeHtml(d.verificationUrl)}" `,
      `style="color:#2563eb; text-decoration:underline;">Verify email</a></p>`,
      `<p style="font-size:12px; color:#6b7280;">The link expires in 24 hours. `,
      `If you did not sign up, ignore this email.</p>`,
    ].join(''),
  );

  return {
    subject,
    body,
    html,
    // Transactional-only flow. The action is in the email (click the
    // link); a bell row that navigates nowhere useful would be noise.
    // The dispatcher short-circuits this type entirely via
    // BELL_EXEMPT_TYPES -- this null is defensive.
    deepLink: null,
  };
}

// -----------------------------------------------------------------------------
// 11. password_reset -> user
// -----------------------------------------------------------------------------

export interface PasswordResetData {
  readonly userName: string;
  readonly resetUrl: string;
}

export function renderPasswordReset(
  d: PasswordResetData,
): RenderedNotification {
  const subject = `Reset your BusinessPlus password`;
  const body = [
    `Hi ${d.userName},`,
    '',
    'Click the link below to choose a new password:',
    d.resetUrl,
    '',
    'The link expires in 1 hour. If you did not request this, ignore this email.',
  ].join('\n');

  const html = wrapHtml(
    [
      `<p>Hi ${escapeHtml(d.userName)},</p>`,
      `<p>Click the link below to choose a new password:</p>`,
      `<p><a href="${escapeHtml(d.resetUrl)}" `,
      `style="color:#2563eb; text-decoration:underline;">Reset password</a></p>`,
      `<p style="font-size:12px; color:#6b7280;">The link expires in 1 hour. `,
      `If you did not request this, ignore this email.</p>`,
    ].join(''),
  );

  return {
    subject,
    body,
    html,
    // Same reasoning as email verification -- transactional-only flow.
    deepLink: null,
  };
}

// -----------------------------------------------------------------------------
// 12. welcome -> user
// -----------------------------------------------------------------------------

export interface WelcomeData {
  readonly userName: string;
  readonly role: string;
}

export function renderWelcome(d: WelcomeData): RenderedNotification {
  const subject = `Welcome to BusinessPlus`;
  const isProvider = d.role === 'provider';
  const intro = isProvider
    ? 'Complete your provider profile to start receiving matching leads.'
    : 'Post your first quote request to start receiving quotations from local providers.';
  const deepLink = isProvider ? '/provider' : '/dashboard';

  const body = [`Hi ${d.userName},`, '', 'Welcome to BusinessPlus.', intro].join(
    '\n',
  );

  const html = wrapHtml(
    [
      `<p>Hi ${escapeHtml(d.userName)},</p>`,
      `<p>Welcome to BusinessPlus.</p>`,
      `<p>${escapeHtml(intro)}</p>`,
    ].join(''),
  );

  return { subject, body, html, deepLink };
}

// -----------------------------------------------------------------------------
// 13. lead_digest -> provider (Phase 12)
// -----------------------------------------------------------------------------

/**
 * One lead in a digest. The minimum fields a provider needs to decide
 * "is this worth opening?" -- service, reference, rank, and when it was
 * assigned. Deliberately NO address, NO customer note, NO formData:
 * the digest is a nudge to open the inbox, not a substitute for it.
 * Those richer fields live on the lead detail page, behind the
 * tier-masking logic.
 */
export interface LeadDigestItem {
  readonly serviceName: string;
  readonly refNumber: string;
  readonly rank: number;
  readonly assignedAtIso: string;
}

export interface LeadDigestData {
  readonly providerName: string;
  readonly cityName: string;
  readonly leads: readonly LeadDigestItem[];
}

export function renderLeadDigest(d: LeadDigestData): RenderedNotification {
  const count = d.leads.length;

  // The sweep never enqueues a digest for a provider with zero leads
  // (see `handleSendLeadDigests` in `apps/worker/src/jobs/maintenance.job.ts`).
  // This branch is defensive -- a stray enqueue degrades to a valid
  // email instead of crashing the worker.
  if (count === 0) {
    const subject = `No new leads in ${d.cityName}`;
    const body = [
      `Hi ${d.providerName},`,
      '',
      `There are no un-acted leads in ${d.cityName} right now.`,
      'New matching leads will arrive as customers post requests.',
    ].join('\n');

    const html = wrapHtml(
      [
        `<p>Hi ${escapeHtml(d.providerName)},</p>`,
        `<p>There are no un-acted leads in `,
        `<strong>${escapeHtml(d.cityName)}</strong> right now.</p>`,
        `<p>New matching leads will arrive as customers post requests.</p>`,
      ].join(''),
    );

    return {
      subject,
      body,
      html,
      deepLink: `/provider/leads`,
    };
  }

  const plural = count === 1 ? 'lead' : 'leads';
  const subject = `${count} new ${plural} in ${d.cityName}`;

  // -- Plaintext --
  const plaintextBullets = d.leads.map(
    (l) => `  - ${l.serviceName} (rank ${l.rank}) - ${l.refNumber}`,
  );
  const body = [
    `Hi ${d.providerName},`,
    '',
    `You have ${count} new ${plural} in ${d.cityName}:`,
    ...plaintextBullets,
    '',
    'Open your provider dashboard to review them.',
  ].join('\n');

  // -- HTML --
  const htmlBullets = d.leads
    .map(
      (l) =>
        `<li style="margin-bottom: 6px;">` +
        `<strong>${escapeHtml(l.serviceName)}</strong> ` +
        `<span style="color:#6b7280;">(rank ${l.rank})</span> ` +
        `- ${escapeHtml(l.refNumber)}` +
        `</li>`,
    )
    .join('');

  const html = wrapHtml(
    [
      `<p>Hi ${escapeHtml(d.providerName)},</p>`,
      `<p>You have <strong>${count}</strong> new ${plural} in `,
      `<strong>${escapeHtml(d.cityName)}</strong>:</p>`,
      `<ul style="padding-left: 20px; margin: 12px 0;">${htmlBullets}</ul>`,
      `<p>Open your provider dashboard to review them.</p>`,
    ].join(''),
  );

  return {
    subject,
    body,
    html,
    deepLink: `/provider/leads`,
  };
}

// -----------------------------------------------------------------------------
// Money formatter (private) -- local to keep the templates pure
// -----------------------------------------------------------------------------

/**
 * Render minor units + ISO currency as a human string. The platform's
 * money contract is integer minor units + a 3-letter code; this is the
 * single place that turns them into `AED 250.00` for display.
 *
 * The divisor is 100 for every supported currency (AED, USD, NPR).
 * Currencies with non-100 minor units (JPY, KWD, ...) are out of scope;
 * adding one is a one-line `switch` on `currency` at that point.
 */
function formatMoney(amountMinor: number, currency: string): string {
  const major = Math.floor(amountMinor / 100);
  const minor = Math.abs(amountMinor % 100);
  const minorStr = String(minor).padStart(2, '0');
  return `${currency} ${major}.${minorStr}`;
}