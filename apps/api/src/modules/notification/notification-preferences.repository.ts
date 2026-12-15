/**
 * @businessplus/api - notification PREFERENCES repository
 *
 * Pure data access for the `notification_preferences` collection.
 * No authorization, no defaults policy, no precedence logic - those
 * live in `notification.service.ts`. This file's only job is: turn
 * typed inputs into MongoDB operations and return typed results.
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE WAS RENAMED
 * ---------------------------------------------------------------------
 *
 *   It used to be called `notification.repository.ts`. That name
 *   implied it handled the `notifications` collection (the in-app
 *   record the Web bell reads). It never did - it only ever touched
 *   `notification_preferences`. The rename makes the scope honest
 *   and mirrors the codebase pattern: one repository file per
 *   collection, named for its collection.
 *
 *   A sibling file `notification.repository.ts` was created at the
 *   same time to serve the actual notification records.
 *
 * ---------------------------------------------------------------------
 * SCOPE
 * ---------------------------------------------------------------------
 *
 *   One read (`findPreferencesForUser`) and one write
 *   (`upsertPreferences`). The write is an upsert because the model
 *   treats "no row" as "all defaults apply" - a user who has never
 *   opened the settings panel has no row, and the first change they
 *   make creates one.
 *
 * ---------------------------------------------------------------------
 * WHY NESTED $set FOR perType, NOT WHOLE-OBJECT $set
 * ---------------------------------------------------------------------
 *
 *   `perType` is a sparse map. Two clients editing different keys
 *   concurrently - one disabling email for `lead_assigned`, another
 *   enabling push for `quotation_submitted` - MUST NOT clobber each
 *   other. A whole-object `$set: { perType: newValue }` would race:
 *   whichever write lands second wins, and the first client's change
 *   is silently lost.
 *
 *   Nested dot-notation (`$set: { 'perType.lead_assigned.email':
 *   false }`) is a single-key mutation at the storage layer. Two
 *   concurrent nested sets on different keys merge cleanly. Same
 *   reasoning as `$push` for the review `flags[]` array in
 *   `review.repository.ts`.
 *
 * ---------------------------------------------------------------------
 * WHY perTypeClear IS ITS OWN OPERATION
 * ---------------------------------------------------------------------
 *
 *   "Remove my override for `lead_assigned`" is a DELETE of the key,
 *   not a set-to-empty-object. The two are distinguishable at the
 *   storage layer and treated differently by the service:
 *
 *     - `perType['lead_assigned'] = { email: true }`   -> override
 *     - `perType['lead_assigned'] = {}`                 -> no override
 *     - key absent                                      -> no override
 *
 *   Setting `{}` is functionally equivalent to `$unset` for the
 *   service's precedence check, but it leaves a phantom empty object
 *   that accumulates over time and inflates the doc. `$unset` is the
 *   honest mutation; the patch exposes it explicitly so the caller
 *   doesn't have to encode "empty object means delete" as a
 *   convention.
 *
 * ---------------------------------------------------------------------
 * TYPES IMPORT
 * ---------------------------------------------------------------------
 *
 *   `Types` is imported as a VALUE - the read constructs an ObjectId
 *   for the filter, same pattern as `quotation.repository.ts`. See
 *   Lesson #16.
 */

import { Types } from 'mongoose';

import { NotificationPreferences } from '../../shared/models/NotificationPreferences.model';

import type { NotificationPreferencesSchema } from '../../shared/models/NotificationPreferences.model';
import type { NotificationType } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Public types
// -----------------------------------------------------------------------------

/**
 * The shape returned by every read in this file.
 * `NotificationPreferencesSchema` already declares `_id:
 * Types.ObjectId`, and `.lean()` returns the same shape minus
 * hydration methods - so a straight alias is accurate.
 */
export type LeanNotificationPreferences = NotificationPreferencesSchema;

/**
 * A partial update to a user's notification preferences.
 *
 * Every field is optional. The repository only writes what the patch
 * specifies - anything left `undefined` is not touched. This matches
 * the patch semantics of `updateReviewContent` and
 * `updateQuotationStatus`, and makes the merge story (nested `$set`
 * for `perType`) work cleanly.
 *
 * `perTypeSet` and `perTypeClear` operate on independent dimensions:
 * a single patch can set `perType['lead_assigned'].email = false` AND
 * clear `perType['quotation_submitted']` in one atomic write.
 *
 * Callers building a patch from HTTP input must NOT include the same
 * key in both `perTypeSet` and `perTypeClear`. The repository does not
 * guard against it - the resulting MongoDB update would fail with a
 * "conflicting update operators" error, which is a loud, diagnosable
 * failure. The route-layer Zod schema prevents the case at the wire
 * boundary; an internal caller with a malformed patch gets an
 * immediate error rather than silent data loss.
 */
export interface NotificationPreferencesPatch {
  readonly emailEnabled?: boolean;
  readonly inappEnabled?: boolean;
  readonly pushEnabled?: boolean;

  /**
   * Per-type overrides to set or update. Keys are `NotificationType`
   * values; values are objects carrying one or both of `email` /
   * `push`. A field left `undefined` inside the value is not written -
   * the existing override for that field, if any, is preserved.
   */
  readonly perTypeSet?: Readonly<
    Partial<
      Record<
        NotificationType,
        { readonly email?: boolean; readonly push?: boolean }
      >
    >
  >;

  /**
   * Per-type overrides to remove entirely. Each key becomes an
   * `$unset` at the storage layer. Use this when the user resets a
   * type back to "inherit from the channel toggle".
   */
  readonly perTypeClear?: readonly NotificationType[];
}

// -----------------------------------------------------------------------------
// Reads
// -----------------------------------------------------------------------------

/**
 * Fetch a user's notification preferences, or `null` when they have
 * never customized anything.
 *
 * A `null` return is NOT an error - it is the default state. Every
 * existing user has no preferences row until they change a setting,
 * and the service interprets `null` as "every channel enabled", which
 * matches Phase 12's behavior exactly.
 *
 * Returns `null` for an invalid `userId` - same defensive pattern as
 * `findQuotationById` and `findWalletByProviderId`. A malformed id
 * cannot match a stored row anyway; treating it as "not found" avoids
 * a Mongoose cast error leaking to the caller.
 */
export async function findPreferencesForUser(
  userId: string,
): Promise<LeanNotificationPreferences | null> {
  if (!Types.ObjectId.isValid(userId)) {
    return null;
  }
  return NotificationPreferences.findOne({
    userId: new Types.ObjectId(userId),
  })
    .lean<LeanNotificationPreferences | null>()
    .exec();
}

// -----------------------------------------------------------------------------
// Writes
// -----------------------------------------------------------------------------

/**
 * Upsert a user's notification preferences.
 *
 * Atomic: a single `findOneAndUpdate` with `upsert: true`. The
 * `setDefaultsOnInsert: true` option applies the schema's channel
 * defaults on the insert path - so a user whose FIRST change is
 * "disable email for lead_assigned" lands a document with
 * `emailEnabled: true, inappEnabled: true, pushEnabled: true` and a
 * single per-type override, not a document with unset channels.
 *
 * Returns the post-write document, or `null` when the patch was empty
 * (nothing to write) AND the user has no existing row. An empty patch
 * on an existing row returns the current document - the caller gets a
 * consistent shape without a no-op write.
 *
 * Invalid `userId` returns null - same posture as the read. A malformed
 * id cannot match or insert a row.
 *
 * -------------------------------------------------------------------
 * NESTED $set CONSTRUCTION
 * -------------------------------------------------------------------
 *
 *   `perTypeSet` produces one `$set` entry per leaf field:
 *
 *     perTypeSet: { lead_assigned: { email: false } }
 *       |
 *       v
 *     $set: { 'perType.lead_assigned.email': false }
 *
 *   The intermediate object levels are never wholesale-replaced. Two
 *   concurrent patches touching different per-type keys merge safely -
 *   see the file header "WHY NESTED $set FOR perType".
 *
 *   `perTypeClear` produces one `$unset` entry per key:
 *
 *     perTypeClear: ['lead_assigned']
 *       |
 *       v
 *     $unset: { 'perType.lead_assigned': '' }
 *
 *   The empty-string value is MongoDB's convention for `$unset` - the
 *   value is ignored; only the key matters.
 */
export async function upsertPreferences(
  userId: string,
  patch: NotificationPreferencesPatch,
): Promise<LeanNotificationPreferences | null> {
  if (!Types.ObjectId.isValid(userId)) {
    return null;
  }

  const $set: Record<string, unknown> = {};
  const $unset: Record<string, ''> = {};

  if (patch.emailEnabled !== undefined) {
    $set.emailEnabled = patch.emailEnabled;
  }
  if (patch.inappEnabled !== undefined) {
    $set.inappEnabled = patch.inappEnabled;
  }
  if (patch.pushEnabled !== undefined) {
    $set.pushEnabled = patch.pushEnabled;
  }

  if (patch.perTypeSet !== undefined) {
    for (const type of Object.keys(patch.perTypeSet) as NotificationType[]) {
      const override = patch.perTypeSet[type];
      if (override === undefined) {
        continue;
      }
      if (override.email !== undefined) {
        $set[`perType.${type}.email`] = override.email;
      }
      if (override.push !== undefined) {
        $set[`perType.${type}.push`] = override.push;
      }
    }
  }

  if (patch.perTypeClear !== undefined) {
    for (const type of patch.perTypeClear) {
      $unset[`perType.${type}`] = '';
    }
  }

  const hasSet = Object.keys($set).length > 0;
  const hasUnset = Object.keys($unset).length > 0;

  if (!hasSet && !hasUnset) {
    // No-op patch. Return the current doc (may be null). Guards
    // against an empty update document, which MongoDB rejects.
    return findPreferencesForUser(userId);
  }

  const update: Record<string, unknown> = {};
  if (hasSet) {
    update.$set = $set;
  }
  if (hasUnset) {
    update.$unset = $unset;
  }

  return NotificationPreferences.findOneAndUpdate(
    { userId: new Types.ObjectId(userId) },
    update,
    {
      upsert: true,
      returnDocument: 'after',
      setDefaultsOnInsert: true,
    },
  )
    .lean<LeanNotificationPreferences | null>()
    .exec();
}