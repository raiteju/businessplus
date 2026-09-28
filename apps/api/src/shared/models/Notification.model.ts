/**
 * @businessplus/api - Notification model
 *
 * Mongoose schema and model for the `notifications` collection. One
 * document per notification per recipient. This is the third channel
 * the wire contract in shared-types/src/notification.ts describes:
 *
 *     "Every notification is stored regardless of channel. Even if
 *     the user disabled email and push, an inapp record is created so
 *     the header bell badge reflects reality."
 *
 * The email dispatcher in notification.service.ts writes to this
 * collection on every dispatch where shouldSendOnChannel(..., 'inapp')
 * returns true. The Web bell reads from here.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS MODEL IS NOT
 * ---------------------------------------------------------------------
 *
 *   This is NOT an email audit log. BullMQ's completed / failed events
 *   already carry that trail (see the "NO NOTIFICATION AUDIT
 *   COLLECTION" section of notification.service.ts). A notification
 *   document here means "the recipient should see a bell entry" - it
 *   does NOT mean "an email was sent." The `channelsSent` array is the
 *   only field that records delivery channel, and it is informational,
 *   not authoritative.
 *
 * ---------------------------------------------------------------------
 * WHY A SEPARATE COLLECTION
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as NotificationPreferences: `User` is loaded on
 *   every authenticated request; notifications are user-scoped data
 *   that only the recipient's bell reads. Splitting keeps every auth
 *   read narrow, and keeps the `notifications` collection write-heavy
 *   without touching the identity model.
 *
 * ---------------------------------------------------------------------
 * TTL - 90 DAYS
 * ---------------------------------------------------------------------
 *
 *   A TTL index on `createdAt` deletes documents 90 days after
 *   creation, read or unread. Rationale: a 90-day-old bell entry is
 *   noise for any plausible use case (the lead has resolved, the
 *   review window has closed, the subscription has renewed or lapsed).
 *   The industry pattern (Stripe, Thumbtack, GitHub) is 60-90 days.
 *
 *   If a future requirement emerges to keep unread notifications
 *   longer than read ones, refine this to a partialFilterExpression
 *   on `readAt` plus a computed `expiresAt` field. Do not over-engineer
 *   today.
 *
 * ---------------------------------------------------------------------
 * NOTIFICATION_TYPES DUPLICATION
 * ---------------------------------------------------------------------
 *
 *   The runtime array of NotificationType literals is declared locally
 *   with a `satisfies` guard. NotificationPreferences.model.ts declares
 *   its own copy for its validator. The duplication is deliberate -
 *   each model file owns its own runtime enum surface, matching the
 *   codebase pattern for DURATION_UNITS, IN_FLIGHT_STATUSES,
 *   LEAD_STATES, and REVIEW_STATUSES. A shared helper module would
 *   couple unrelated models through a single export surface for no
 *   gain.
 *
 * ESM import note:
 *   See User.model.ts. Access `models` via the default mongoose
 *   import; named `models` export is type-only in Mongoose 8.
 */

import type {
  NotificationChannel,
  NotificationType,
} from '@businessplus/shared-types';

import mongoose, {
  model,
  Schema,
  type HydratedDocument,
  type Model,
  type Types,
} from 'mongoose';

// -----------------------------------------------------------------------------
// Runtime union mirrors (for schema validators)
// -----------------------------------------------------------------------------

/**
 * The exhaustive list of NotificationType members.
 *
 * `as const` narrows each entry to its literal type; `satisfies
 * readonly NotificationType[]` asserts the whole array is a subset of
 * the contract union. Adding a member to NotificationType without
 * adding it here is a compile error.
 *
 * The runtime value is needed only by the schema enum below; the wire
 * contract remains the authoritative type.
 */
export const NOTIFICATION_TYPES = [
  'lead_assigned',
  'lead_expiring_soon',
  'lead_digest',
  'quotation_submitted',
  'quotation_viewed',
  'quotation_accepted',
  'quotation_rejected',
  'quotation_withdrawn',
  'job_completed',
  'review_published',
  'review_reply_posted',
  'subscription_expiring_soon',
  'subscription_expired',
  'credits_low',
  'account_verified',
  'password_changed',
  'moderation_action_applied',
  'welcome',
] as const satisfies readonly NotificationType[];

/**
 * The exhaustive list of NotificationChannel members.
 *
 * Used by the `channelsSent` array element validator below. Same
 * `satisfies` drift guard as NOTIFICATION_TYPES.
 */
export const NOTIFICATION_CHANNELS = [
  'inapp',
  'email',
  'push',
] as const satisfies readonly NotificationChannel[];

// -----------------------------------------------------------------------------
// Document interface
// -----------------------------------------------------------------------------

export interface NotificationSchema {
  /** MongoDB primary key. */
  _id: Types.ObjectId;

  /**
   * The recipient. Always the user the notification is meant for -
   * not the actor. For 'lead_assigned', the actor is the customer
   * who submitted the quote request; the recipient is the provider.
   */
  userId: Types.ObjectId;

  /** The domain event type. See NotificationType in shared-types. */
  type: NotificationType;

  /** Short title - the bold line in the bell dropdown. */
  title: string;

  /** One- or two-sentence body. Rendered as the second line. */
  body: string;

  /**
   * App-relative path the bell navigates to on click
   * (e.g. `/provider/leads/abc123`). Null when there is no meaningful
   * destination (a purely informational notification).
   *
   * Comes from the template's `deepLink` field - the templates were
   * written with this field in mind, so most already return a
   * sensible path.
   */
  deepLink: string | null;

  /**
   * Arbitrary structured payload for programmatic rendering. Shape
   * varies by `type`. Never trusted for anything security-sensitive -
   * it is a display convenience, not a source of truth.
   */
  data: Record<string, unknown>;

  /**
   * Which channels this notification was sent through on the
   * dispatch that created it. Typically `['inapp']` for a bell row,
   * or `['inapp', 'email']` when email also succeeded in the same
   * dispatch. Informational - the bell renders regardless.
   */
  channelsSent: NotificationChannel[];

  /**
   * When the recipient marked this as read. Null means unread. The
   * bell badge counts documents where `readAt === null`.
   */
  readAt: Date | null;

  /** Auto-populated by Mongoose `timestamps: true`. */
  createdAt: Date;

  /** Auto-populated by Mongoose `timestamps: true`. */
  updatedAt: Date;
}

export type NotificationDocument = HydratedDocument<NotificationSchema>;
export type NotificationModel = Model<NotificationSchema>;

// -----------------------------------------------------------------------------
// Schema definition
// -----------------------------------------------------------------------------

const notificationSchema = new Schema<NotificationSchema>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'userId is required'],
    },

    type: {
      type: String,
      required: [true, 'type is required'],
      enum: {
        values: NOTIFICATION_TYPES as unknown as string[],
        message: `type must be one of: ${NOTIFICATION_TYPES.join(', ')}`,
      },
    },

    title: {
      type: String,
      required: [true, 'title is required'],
      trim: true,
      maxlength: [200, 'title must be at most 200 characters'],
    },

    body: {
      type: String,
      required: [true, 'body is required'],
      trim: true,
      maxlength: [1000, 'body must be at most 1000 characters'],
    },

    deepLink: {
      type: String,
      default: null,
      maxlength: [500, 'deepLink must be at most 500 characters'],
    },

    data: {
      type: Schema.Types.Mixed,
      required: true,
      default: () => ({}),
    },

    // Array of constrained strings. Mongoose validates each element
    // against the enum - no custom validator function needed.
    channelsSent: {
      type: [
        {
          type: String,
          enum: {
            values: NOTIFICATION_CHANNELS as unknown as string[],
            message: `channelsSent entries must be one of: ${NOTIFICATION_CHANNELS.join(', ')}`,
          },
        },
      ],
      required: true,
      default: () => [],
    },

    readAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: 'notifications',
    toJSON: {
      virtuals: true,
    },
  },
);

// -----------------------------------------------------------------------------
// Indexes
// -----------------------------------------------------------------------------

/**
 * Unread lookups: "how many unread for this user?" and "mark all
 * unread as read."
 *
 * A partial index (only `readAt: null`) would be tighter on disk but
 * forces a second index for the "read history" query. The full
 * compound handles both filters - `readAt: null` AND `readAt:
 * { $ne: null }` - with a single index. At our scale the difference
 * is negligible; one index is simpler to reason about.
 */
notificationSchema.index(
  { userId: 1, readAt: 1 },
  { name: 'user_read_state' },
);

/**
 * Default list ordering: newest first, per user. Covers the primary
 * bell dropdown query - `find({ userId }).sort({ createdAt: -1 })`.
 */
notificationSchema.index(
  { userId: 1, createdAt: -1 },
  { name: 'user_recent' },
);

/**
 * Per-type filter, e.g. "show me all my lead_assigned notifications."
 * Not used by the initial bell, but the wire contract and the domain
 * imply the need - shipping the index now costs nothing and avoids a
 * migration later.
 */
notificationSchema.index(
  { userId: 1, type: 1, createdAt: -1 },
  { name: 'user_type_recent' },
);

/**
 * TTL: delete documents 90 days after creation. See the file header
 * "TTL - 90 DAYS" for the rationale.
 *
 * MongoDB applies TTL via a background sweep that runs roughly every
 * 60 seconds. Deletions are not instantaneous but the drift is
 * irrelevant for a bell - a 90-day-old notification lingering for an
 * extra minute is invisible.
 */
notificationSchema.index(
  { createdAt: 1 },
  {
    name: 'ttl_90d',
    expireAfterSeconds: 90 * 24 * 60 * 60,
  },
);

// -----------------------------------------------------------------------------
// Model export
//
// Re-registration guard against OverwriteModelError on Vercel warm
// invocations. See User.model.ts for the pattern rationale.
// -----------------------------------------------------------------------------

export const Notification: NotificationModel =
  (mongoose.models.Notification as NotificationModel | undefined) ??
  model<NotificationSchema>('Notification', notificationSchema);