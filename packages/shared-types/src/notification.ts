/**
 * Notification contracts.
 *
 * Notifications are delivered through three channels — in-app, email,
 * and mobile push — and are driven by domain events. This file
 * defines the shapes for each, plus user preferences and device
 * token registration.
 *
 * PHASE 12 ADDITIONS
 *
 *   `'welcome'` and `'lead_digest'` added to `NotificationType`.
 *
 *   `'welcome'` closed the last gap between the JobName union in
 *   `queues.ts` and the domain type: every other notification job
 *   already had a matching domain type.
 *
 *   `'lead_digest'` is a distinct notification KIND — a summary of a
 *   provider's un-acted leads, not a single domain event. It needs
 *   its own union member so (a) the dispatch switch can key on it,
 *   (b) user preferences can suppress it independently of per-lead
 *   notifications, and (c) the future in-app record can label it.
 *
 * JOB ↔ TYPE MAPPING
 *
 *   Every notification job in `queues.ts` maps to exactly one
 *   `NotificationType`. The mapping is enforced as an exhaustive
 *   `switch` in `modules/notification/notification.service.ts` — a
 *   runtime value is deliberately NOT stored here, because
 *   `shared-types` is zero-runtime by contract (§3 folder tree).
 *
 *     notifications.send_lead_assigned          → 'lead_assigned'
 *     notifications.send_quotation_submitted    → 'quotation_submitted'
 *     notifications.send_quotation_accepted     → 'quotation_accepted'
 *     notifications.send_quotation_rejected     → 'quotation_rejected'
 *     notifications.send_review_published       → 'review_published'
 *     notifications.send_review_reply           → 'review_reply_posted'
 *     notifications.send_subscription_expiring  → 'subscription_expiring_soon'
 *     notifications.send_subscription_expired   → 'subscription_expired'
 *     notifications.send_credits_low            → 'credits_low'
 *     notifications.send_email_verification     → 'account_verified'
 *     notifications.send_password_reset         → 'password_changed'
 *     notifications.send_welcome                → 'welcome'
 *     notifications.send_lead_digest            → 'lead_digest'
 *
 *   The remaining `NotificationType` members
 *   (`'lead_expiring_soon'`, `'quotation_viewed'`, `'quotation_withdrawn'`,
 *   `'job_completed'`, `'moderation_action_applied'`) are domain events
 *   with no current dispatch job. They will be wired as those phases
 *   land — the union is intentionally broader than today's `JobName`.
 */

// ─────────────────────────────────────────────────────────────
// Types and channels
// ─────────────────────────────────────────────────────────────

/**
 * Every notifiable domain event.
 *
 * Adding a new type means:
 *   1. Extending this union.
 *   2. Adding a template in
 *      `apps/api/src/modules/notification/notification.templates.ts`.
 *   3. Wiring the dispatch in
 *      `apps/api/src/modules/notification/notification.service.ts`.
 */
export type NotificationType =
  | 'lead_assigned'
  | 'lead_expiring_soon'
  | 'lead_digest'
  | 'quotation_submitted'
  | 'quotation_viewed'
  | 'quotation_accepted'
  | 'quotation_rejected'
  | 'quotation_withdrawn'
  | 'job_completed'
  | 'review_published'
  | 'review_reply_posted'
  | 'subscription_expiring_soon'
  | 'subscription_expired'
  | 'credits_low'
  | 'account_verified'
  | 'password_changed'
  | 'moderation_action_applied'
  | 'welcome';

/**
 * Delivery channels.
 */
export type NotificationChannel = 'inapp' | 'email' | 'push';

// ─────────────────────────────────────────────────────────────
// Notification document
// ─────────────────────────────────────────────────────────────

/**
 * An in-app notification record.
 *
 * Every notification is stored regardless of channel. Even if the
 * user disabled email and push, an `inapp` record is created so the
 * header bell badge reflects reality.
 */
export interface Notification {
  readonly id: string;
  readonly userId: string;
  readonly type: NotificationType;

  /**
   * Short title rendered as the bold line in the notification list.
   */
  readonly title: string;

  /**
   * One- or two-sentence body.
   */
  readonly body: string;

  /**
   * Deep link the client should navigate to when the notification
   * is tapped. App-relative (e.g., `/dashboard/jobs/REF-JB0001`).
   * Null if there's no meaningful destination.
   */
  readonly deepLink: string | null;

  /**
   * Arbitrary structured data for programmatic rendering. Shape
   * varies by `type` — never trusted for anything security-sensitive.
   */
  readonly data: Record<string, unknown>;

  /**
   * Which channels this notification was sent through. Useful for
   * debugging "I didn't get the email" issues — we can prove whether
   * email was attempted.
   */
  readonly channelsSent: readonly NotificationChannel[];

  /**
   * When the user marked it as read. Null if unread.
   */
  readonly readAt: string | null;

  readonly createdAt: string;
}

// ─────────────────────────────────────────────────────────────
// Device tokens (mobile push)
// ─────────────────────────────────────────────────────────────

/**
 * A push-notification device token.
 *
 * One document per (user, device) pair. When a user logs out, the
 * token is deleted. When a push fails with a "token unregistered"
 * error, the token is removed automatically.
 */
export interface DeviceToken {
  readonly id: string;
  readonly userId: string;
  readonly platform: 'ios' | 'android';

  /**
   * The APNs or FCM token issued to the device. Opaque string.
   */
  readonly token: string;

  /**
   * Last time we successfully delivered a push to this token. Used
   * to prune stale tokens older than 90 days.
   */
  readonly lastSeenAt: string;

  readonly createdAt: string;
  readonly updatedAt: string;
}

// ─────────────────────────────────────────────────────────────
// User preferences
// ─────────────────────────────────────────────────────────────

/**
 * Per-user notification preferences.
 *
 * The dispatcher consults these before sending. A `false` value
 * for a channel suppresses delivery on that channel for every
 * notification type.
 */
export interface NotificationPreferences {
  readonly userId: string;
  readonly inappEnabled: boolean;
  readonly emailEnabled: boolean;
  readonly pushEnabled: boolean;

  /**
   * Per-type overrides. Keys are `NotificationType` values; missing
   * keys inherit from the channel-level toggles above.
   *
   * Example:
   * ```json
   * {
   *   "quotation_submitted": { "email": true, "push": true },
   *   "lead_expiring_soon":  { "email": false, "push": true }
   * }
   * ```
   */
  readonly perType: Readonly<
    Partial<
      Record<NotificationType, { email?: boolean; push?: boolean }>
    >
  >;

  readonly updatedAt: string;
}

// ─────────────────────────────────────────────────────────────
// Input DTOs
// ─────────────────────────────────────────────────────────────

/**
 * Request body for `POST /notifications/device-tokens`.
 */
export interface RegisterDeviceTokenInput {
  readonly platform: 'ios' | 'android';
  readonly token: string;
}

/**
 * Request body for `PATCH /notifications/preferences`.
 */
export interface UpdateNotificationPreferencesInput {
  readonly inappEnabled?: boolean;
  readonly emailEnabled?: boolean;
  readonly pushEnabled?: boolean;
  readonly perType?: Readonly<
    Partial<
      Record<NotificationType, { email?: boolean; push?: boolean }>
    >
  >;
}

/**
 * Request body for `POST /notifications/mark-read`.
 */
export interface MarkNotificationsReadInput {
  /**
   * Specific notification IDs to mark as read. If empty or omitted,
   * all unread notifications are marked read.
   */
  readonly ids?: readonly string[];
}