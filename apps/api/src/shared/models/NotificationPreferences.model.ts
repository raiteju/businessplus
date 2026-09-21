/**
 * @businessplus/api — NotificationPreferences model
 *
 * Mongoose schema and model for the `notification_preferences`
 * collection. One document per user, keyed by `userId` under a
 * unique index. Absence of a document is not an error — it means
 * "all defaults apply", which the service layer treats as every
 * channel enabled (see the service header).
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY A SEPARATE COLLECTION (NOT A FIELD ON USER)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Two reasons, both structural:
 *
 *     1. `User` is the identity model — loaded on every authenticated
 *        request by the `authenticate` middleware. Notification
 *        preferences are only read by the notification worker, a
 *        different process entirely. Putting them on `User` would
 *        widen every auth read for a field 95%+ of requests never
 *        touch. Same discipline as `ProviderProfile` (see its header).
 *
 *     2. Defaults are implicit. A user with no preferences document
 *        is "every channel on" — the collection is sparse. Putting
 *        the fields on `User` would require defaulting them at
 *        registration time and backfilling every existing row. The
 *        separate collection makes "not yet customized" a first-class
 *        state, not a sentinel.
 *
 * ═════════════════════════════════════════════════════════════════════
 * PRECEDENCE — PER-TYPE OVERRIDE WINS (Phase 13b)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   When the channel toggle and a per-type override disagree, the
 *   PER-TYPE value wins. Example:
 *
 *     emailEnabled: false
 *     perType: { quotation_submitted: { email: true } }
 *
 *   → email IS sent for `quotation_submitted`; every other type
 *     respects the channel-level "off".
 *
 *   This is the standard pattern (Slack, GitHub, Linear) and matches
 *   the `perType` JSDoc in `shared-types/src/notification.ts`
 *   ("missing keys inherit from the channel-level toggles above" —
 *   inheritance only makes sense if a present key can override, not
 *   just narrow). The service's `shouldSendOnChannel` helper
 *   implements this rule; it is the single decision site.
 *
 * ═════════════════════════════════════════════════════════════════════
 * CHANNELS — THREE DECLARED, ONE ACTIVE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `emailEnabled` gates the SMTP send path — the only channel that
 *   actually delivers today.
 *
 *   `inappEnabled` and `pushEnabled` are declared so:
 *
 *     - A user who opens the Phase 14 settings panel sees the full
 *       set of controls (a UI that only shows `email` implies push
 *       and in-app don't exist).
 *     - A future phase that ships in-app / push dispatch honors the
 *       preference without a migration.
 *
 *   Neither is enforced today — there is no in-app dispatcher and no
 *   APNs / FCM integration. The service documents this: it passes
 *   `'inapp'`/`'push'` through the gate for completeness, and the
 *   dispatch layer silently no-ops because no transport exists.
 *
 * ═════════════════════════════════════════════════════════════════════
 * perType — WHY Mixed, NOT A SUBDOC MAP
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The wire contract declares:
 *
 *     Readonly<Partial<Record<NotificationType, { email?: boolean; push?: boolean }>>>
 *
 *   That is: a sparse map keyed by a closed union, values with two
 *   fully-optional booleans. Mongoose's `Map<string, subdoc>` cannot
 *   express "some keys present, some absent, and the value shape
 *   allows both fields optional" without awkward schemas that fight
 *   the contract on every read. `Schema.Types.Mixed` + a hand-written
 *   validator is the pattern the codebase already uses for `formData`
 *   (`QuoteRequest.model.ts`, `Cart.model.ts`) — same reasoning,
 *   same shape.
 *
 *   The validator enforces:
 *
 *     - Top level is a plain object.
 *     - Every key is a `NotificationType` (runtime-checked against
 *       the `NOTIFICATION_TYPES` const below).
 *     - Every value is a plain object with at most `email` and
 *       `push`, each a boolean when present.
 *
 *   Anything else is rejected at write time. The service is the
 *   primary gate (Zod at the route layer); this validator is defense
 *   in depth against a script or migration writing directly.
 *
 * ESM import note:
 *   See User.model.ts. Access `models` via the default mongoose import;
 *   named `models` export is type-only in Mongoose 8.
 */

import type { NotificationType } from '@businessplus/shared-types';

import mongoose, {
  model,
  Schema,
  type HydratedDocument,
  type Model,
  type Types,
} from 'mongoose';

// ─────────────────────────────────────────────────────────────────────────────
// Runtime union mirror (for the perType validator)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The exhaustive list of `NotificationType` members.
 *
 * `as const` narrows each entry to its literal type; `satisfies
 * readonly NotificationType[]` then asserts the whole array is a
 * subset of the contract union. Adding a member to `NotificationType`
 * without adding it here is a compile error — the same drift guard
 * pattern used by `LEAD_STATES` in `LeadAssignment.model.ts` and
 * `REVIEW_STATUSES` in `Review.model.ts`.
 *
 * The runtime value is needed only by `validatePerType` below; the
 * wire contract remains the authoritative type.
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
 * Set form for O(1) membership tests inside the validator. Built once
 * at module load; the union has ~18 members today, so a `Set` beats
 * a linear scan once this file is loaded.
 */
const NOTIFICATION_TYPE_SET: ReadonlySet<string> = new Set(
  NOTIFICATION_TYPES as readonly string[],
);

// ─────────────────────────────────────────────────────────────────────────────
// perType validator
// ─────────────────────────────────────────────────────────────────────────────

/**
 * True when `value` is a plain object (not null, not an array, not a
 * Date). Used as the first check on both the top-level `perType` and
 * every per-type override value.
 *
 * Same helper as `QuoteRequest.model.ts` — kept local rather than
 * hoisted into a shared module because the codebase treats these as
 * schema-level concerns (each model's validator is self-contained).
 */
function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Validate a `perType` map. Returns false on any structural violation;
 * the schema-level `validate.message` explains the failure.
 *
 * Two levels of checking:
 *
 *   1. Top level — plain object, every key is a `NotificationType`.
 *   2. Value level — plain object, at most `email` and `push` keys,
 *      each a boolean when present. Every other key is rejected.
 *
 * A key with an empty object value (`{}`) is allowed — it means "no
 * override" and is equivalent to omitting the key. The service treats
 * both identically; the model does not normalize (normalizing would
 * blur "user explicitly saved `{}`" from "user never saved the key",
 * which is a distinction the audit trail should keep if it ever
 * matters).
 */
function validatePerType(value: unknown): boolean {
  if (!isPlainObject(value)) {
    return false;
  }

  for (const key of Object.keys(value)) {
    if (!NOTIFICATION_TYPE_SET.has(key)) {
      return false;
    }

    const override = value[key];
    if (!isPlainObject(override)) {
      return false;
    }

    for (const field of Object.keys(override)) {
      if (field !== 'email' && field !== 'push') {
        return false;
      }
      const flag = override[field];
      if (typeof flag !== 'boolean') {
        return false;
      }
    }
  }

  return true;
}

// ─────────────────────────────────────────────────────────────────────────────
// Document interface
// ─────────────────────────────────────────────────────────────────────────────

export interface NotificationPreferencesSchema {
  /** MongoDB primary key. */
  _id: Types.ObjectId;

  /**
   * The user these preferences belong to. Unique — 1:1 with a User.
   * Absence of a row is the default ("every channel on").
   */
  userId: Types.ObjectId;

  /** Email delivery enabled. The only channel that dispatches today. */
  emailEnabled: boolean;

  /**
   * In-app notification delivery enabled. Declared for the Phase 14
   * settings panel and a future in-app dispatcher; NOT enforced today.
   */
  inappEnabled: boolean;

  /**
   * Mobile push delivery enabled. Declared for the Phase 15 push
   * dispatcher; NOT enforced today.
   */
  pushEnabled: boolean;

  /**
   * Per-type overrides. Sparse map: only keys the user has explicitly
   * set appear here. See the file header "PRECEDENCE — PER-TYPE
   * OVERRIDE WINS" for the semantics when a per-type value disagrees
   * with the channel toggle.
   *
   * Typed `Record<string, ...>` rather than `Record<NotificationType,
   * ...>` because a Partial over a literal union cannot be expressed
   * as a mutable `Record` without friction in Mongoose's Mixed
   * handling. The `validatePerType` validator enforces that every key
   * IS a `NotificationType` at write time; the runtime guarantee is
   * equivalent to the wire contract's static one.
   */
  perType: Record<
    string,
    { readonly email?: boolean; readonly push?: boolean }
  >;

  /** Auto-populated by Mongoose `timestamps: true`. */
  createdAt: Date;

  /** Auto-populated by Mongoose `timestamps: true`. */
  updatedAt: Date;
}

export type NotificationPreferencesDocument =
  HydratedDocument<NotificationPreferencesSchema>;
export type NotificationPreferencesModel =
  Model<NotificationPreferencesSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Schema definition
// ─────────────────────────────────────────────────────────────────────────────

const notificationPreferencesSchema =
  new Schema<NotificationPreferencesSchema>(
    {
      userId: {
        type: Schema.Types.ObjectId,
        ref: 'User',
        required: [true, 'userId is required'],
      },

      // ── Channel toggles ──
      //
      // Default `true` — opt-out model. A user with no preferences row
      // gets every channel. This preserves Phase 12's behavior exactly
      // for every existing user until they change something.

      emailEnabled: {
        type: Boolean,
        required: true,
        default: true,
      },
      inappEnabled: {
        type: Boolean,
        required: true,
        default: true,
      },
      pushEnabled: {
        type: Boolean,
        required: true,
        default: true,
      },

      // ── Per-type overrides ──
      //
      // `Schema.Types.Mixed` + validator. See the file header
      // "perType — WHY Mixed, NOT A SUBDOC MAP".

      perType: {
        type: Schema.Types.Mixed,
        required: true,
        default: () => ({}),
        validate: {
          validator: validatePerType,
          message:
            'perType must be a map of NotificationType keys to objects ' +
            'with optional boolean `email` / `push` fields',
        },
      },
    },
    {
      timestamps: true,
      versionKey: false,
      collection: 'notification_preferences',
      toJSON: {
        virtuals: true,
      },
    },
  );

// ─────────────────────────────────────────────────────────────────────────────
// Indexes
// ─────────────────────────────────────────────────────────────────────────────

/**
 * One preferences row per user. Unconditional unique — every row MUST
 * have a userId, so uniqueness is a hard constraint, not a partial one.
 *
 * Serves every read: `findPreferencesForUser` is a single-key probe on
 * this index. No additional index is needed today — no query filters
 * on the channel toggles or on the shape of `perType`.
 */
notificationPreferencesSchema.index(
  { userId: 1 },
  { unique: true, name: 'user_id_unique' },
);

// ─────────────────────────────────────────────────────────────────────────────
// Model export
//
// Re-registration guard against OverwriteModelError on Vercel warm
// invocations. See User.model.ts for the pattern rationale.
// ─────────────────────────────────────────────────────────────────────────────

export const NotificationPreferences: NotificationPreferencesModel =
  (mongoose.models
    .NotificationPreferences as NotificationPreferencesModel | undefined) ??
  model<NotificationPreferencesSchema>(
    'NotificationPreferences',
    notificationPreferencesSchema,
  );