/**
 * @businessplus/api -- admin-service-area service
 *
 * Domain layer for the per-city availability toggle on a service.
 * Sits between the repository (which owns the two-hop join against
 * cities + countries) and the controller (HTTP adapter).
 *
 * Responsibilities:
 *
 *   1. Verify the PARENT service exists before any area operation.
 *      Gives the caller a clean 404 for "the service is gone" --
 *      distinct from the SERVICE_AREA_NOT_FOUND that means "the row
 *      is gone or belongs to a different service".
 *   2. Translate repository `null` returns into typed domain errors.
 *   3. Map `EnrichedServiceArea` (repository shape, Date timestamps)
 *      into `AdminServiceAreaView` (wire shape, ISO strings). The
 *      repository does the join; this layer does the stringification.
 *
 * ---------------------------------------------------------------------
 * ONE ERROR CLASS, TWO CODES -- NOW AN ApiError SUBCLASS
 * ---------------------------------------------------------------------
 *
 *   `AdminServiceAreaError` carries a `code` string. The two codes
 *   this slice throws are:
 *
 *     - `SERVICE_NOT_FOUND`      -- the parent service does not
 *                                   exist (or was deleted between
 *                                   the request and this layer).
 *     - `SERVICE_AREA_NOT_FOUND` -- the area row does not exist OR
 *                                   belongs to a different service.
 *                                   The two cases are deliberately
 *                                   indistinguishable to the caller.
 *
 *   This file is the FIFTH migrated service in the errorHandler
 *   migration tracked in `errorHandler.ts` "TRACKED FOLLOW-UP".
 *   The FIRST was `admin-city.service.ts`, the SECOND was
 *   `admin-country.service.ts`, the THIRD was
 *   `admin-category.service.ts`, the FOURTH was
 *   `admin-service.service.ts`. This slice follows the identical
 *   pattern.
 *
 *   BEFORE: `AdminServiceAreaError extends Error`, carrying a
 *   machine-readable `code` field but NO `statusCode`. The service
 *   threw these; the controller's errorHandler mapped the code to a
 *   status via the shared `DOMAIN_ERROR_STATUS` table. Adding a
 *   code without adding a status produced a runtime warn and a
 *   500 fallback.
 *
 *   AFTER: `AdminServiceAreaError extends ApiError`. The status is
 *   baked into the instance at construction via the local
 *   `SERVICE_AREA_ERROR_STATUS` map, typed
 *   `Record<AdminServiceAreaErrorCode, number>` so an incomplete map
 *   is a COMPILE error rather than a runtime fallback. The
 *   errorHandler's first branch (`err instanceof ApiError`) catches
 *   these instances.
 *
 *   THE CODE UNION IS UNCHANGED. Every throw site still says
 *   `new AdminServiceAreaError('SERVICE_NOT_FOUND', msg)` -- the
 *   constructor signature `(code, message)` is preserved. Only the
 *   class's parent and internals changed.
 *
 *   IMPORTANT: `SERVICE_NOT_FOUND` is REUSED from
 *   `admin-service.service.ts` -- same code string, same HTTP
 *   status (404). Lesson #435 documents the discipline: reuse code
 *   STRINGS across services even when the error CLASS differs.
 *   `errorHandler.ts` maps by code string; the class is a
 *   module-local detail. Because this service is now migrated, the
 *   shared `DOMAIN_ERROR_STATUS` map can no longer need the
 *   `SERVICE_NOT_FOUND` entry either -- the previously-migrated
 *   `admin-service.service.ts` is no longer emitting it via the
 *   bare-Error path, and this slice now handles it internally.
 *
 * ---------------------------------------------------------------------
 * WHY THE PARENT SERVICE CHECK EXISTS
 * ---------------------------------------------------------------------
 *
 *   Every function in this file takes a `serviceId` (the parent) in
 *   addition to a per-row id. Two reasons:
 *
 *     1. OWNERSHIP SCOPING (on the write and single-read paths). The
 *        repository scopes by BOTH ids; a foreign area id returns
 *        `null`, which this layer maps to SERVICE_AREA_NOT_FOUND.
 *        Same ownership-via-404 discipline as `admin-media` and
 *        every other admin slice.
 *
 *     2. UX DISTINCTION (on the list path). If the service itself
 *        does not exist, "the service has no areas yet" is a
 *        misleading error -- the caller is asking about a service
 *        that isn't there. The check gives a clear SERVICE_NOT_FOUND
 *        rather than an empty list.
 *
 *   The check is a single `Service.exists({ _id })` -- an
 *   index-covered `_id` probe, cheap. Cheaper than joining the
 *   Service into every area row (which would multiply the join cost
 *   by the row count for a field that is the same on every row).
 *
 *   ON THE LIST PATH, the alternative is to skip the check and
 *   return `[]` for both "nonexistent service" and "service with
 *   no areas". The caller cannot distinguish, and a stale bookmark
 *   to a deleted service would render an empty grid rather than a
 *   404. That is worse UX and worse observability. The check stays.
 *
 * ---------------------------------------------------------------------
 * WHY SAME-VALUE TOGGLING PASSES THROUGH
 * ---------------------------------------------------------------------
 *
 *   `setAreaPaused(areaId, serviceId, false)` when the row is
 *   already `false` is a LEGAL no-op that writes `updatedAt`. This
 *   matches the repository's documented posture (see
 *   `admin-service-area.repository.ts` "THE IDEMPOTENT CASE").
 *
 *   The alternative -- load-and-compare in the service, short-circuit
 *   if unchanged -- adds a read for one fewer write, and produces an
 *   ambiguous result ("did it update or not?"). The same-value
 *   toggle is a legitimate "confirm this state" action; the
 *   `updatedAt` bump is the audit trail.
 *
 *   If a future consumer needs "only write if changed" semantics,
 *   that is a new function with an explicit name
 *   (`setAreaPausedIfChanged`), not a silent behaviour change to
 *   this one.
 *
 * ---------------------------------------------------------------------
 * NO AUDIT ACTOR
 * ---------------------------------------------------------------------
 *
 *   Unlike `admin-moderation.service.reviewModeration` and
 *   `admin-media.service.deleteMediaById` -- which accept an
 *   `_actorUserId` reserved for a future audit trail -- this service
 *   does NOT carry that reservation. The `ServiceArea` model has no
 *   audit field; no slice is planned to add one. If an audit trail
 *   becomes a requirement, it lands as a new collection, not as a
 *   signature change here.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - Does NOT create ServiceArea rows. The create-time fan-out
 *     (`admin-service.service.ts` "THE CREATE FAN-OUT -- ORCHESTRATION")
 *     is the only writer for new rows. This slice toggles existing
 *     rows.
 *   - Does NOT delete ServiceArea rows. The service cascade is the
 *     only deleter. A standalone "remove availability" action is a
 *     bigger semantic decision (does it erase `activeSince`? are
 *     there orders referencing the row?) and is deferred, if ever
 *     needed.
 *   - Does NOT change `activeSince`. The field is stamped at
 *     fan-out time and is not user-editable. Backdating an
 *     `activeSince` is a migration, not a UI action.
 */

import * as repo from './admin-service-area.repository';

import { ApiError } from '../../shared/core/ApiError';
import { Service } from '../../shared/models/Service.model';

import type { AdminServiceAreaView } from '@businessplus/shared-types';
import type { EnrichedServiceArea } from './admin-service-area.repository';

// -----------------------------------------------------------------------------
// Domain error
// -----------------------------------------------------------------------------

/**
 * The complete set of error codes this service can emit. Every code
 * must have an entry in `SERVICE_AREA_ERROR_STATUS` below -- the map
 * is a total `Record<AdminServiceAreaErrorCode, number>`, so an
 * incomplete map is a compile error.
 */
export type AdminServiceAreaErrorCode =
  | 'SERVICE_NOT_FOUND'
  | 'SERVICE_AREA_NOT_FOUND';

/**
 * Code -> HTTP status. Exhaustive by type: adding a code to the
 * union without adding a status here fails to compile. This is the
 * local replacement for the central `DOMAIN_ERROR_STATUS` table
 * previously consulted by `errorHandler.ts` for these two codes.
 */
const SERVICE_AREA_ERROR_STATUS: Readonly<
  Record<AdminServiceAreaErrorCode, number>
> = {
  SERVICE_NOT_FOUND: 404,
  SERVICE_AREA_NOT_FOUND: 404,
};

/**
 * Service-layer error. Extends `ApiError` so it carries its own
 * `statusCode` at construction -- `errorHandler`'s
 * `err instanceof ApiError` branch catches it.
 *
 * The constructor signature is deliberately preserved from the
 * pre-migration shape: `(code, message)`. Every throw site in this
 * file is byte-identical to before the migration. Only the class's
 * parent and internals changed -- see "ONE ERROR CLASS, TWO CODES"
 * in the file header.
 *
 * `SERVICE_NOT_FOUND` is the same code string
 * `admin-service.service.ts` uses. The two errors have DIFFERENT
 * classes (`AdminServiceError` vs `AdminServiceAreaError`) but the
 * SAME code string, because the HTTP status is identical (404) and
 * the semantic is identical ("the service you named does not
 * exist"). Lesson #435.
 */
export class AdminServiceAreaError extends ApiError {
  constructor(code: AdminServiceAreaErrorCode, message: string) {
    super(message, {
      statusCode: SERVICE_AREA_ERROR_STATUS[code],
      code,
      // Domain errors are business-rule violations, always raised
      // deliberately. Same posture as the `DOMAIN_ERROR_STATUS`
      // branch's `isOperational: true` in the pre-migration
      // errorHandler.
      isOperational: true,
    });
    this.name = 'AdminServiceAreaError';
  }
}

// -----------------------------------------------------------------------------
// Storage -> wire mapper
// -----------------------------------------------------------------------------

/**
 * Map the repository's enriched row (Date timestamps) to the wire
 * shape (ISO strings).
 *
 * This is the ONE place in the slice that crosses from storage to
 * wire. The repository did the join and shaped the fields; this
 * mapper only stringifies the three Date fields (the four ObjectIds
 * arrive already as strings from the repository).
 *
 * Not exported -- the wire contract belongs to shared-types; the
 * enriched shape belongs to the repository. Exposing this would
 * tempt callers to leak one into the other.
 */
function toView(row: EnrichedServiceArea): AdminServiceAreaView {
  return {
    id: row.id,
    serviceId: row.serviceId,
    cityId: row.cityId,
    cityName: row.cityName,
    citySlug: row.citySlug,
    cityCountryName: row.cityCountryName,
    cityCountryCode: row.cityCountryCode,
    cityIsActive: row.cityIsActive,
    isPaused: row.isPaused,
    activeSince: row.activeSince.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

// -----------------------------------------------------------------------------
// Shared guard
// -----------------------------------------------------------------------------

/**
 * Verify the parent service exists. Throws `SERVICE_NOT_FOUND` when
 * it does not.
 *
 * Uses `Service.exists({ _id })` rather than `findById().select('_id')`
 * because existence is all we need -- no document is loaded, the
 * query is a single index probe, and the return value is a boolean
 * not a document. Same pattern `admin-service.service.ts` uses for
 * its category check.
 */
async function assertServiceExists(serviceId: string): Promise<void> {
  const exists = await Service.exists({ _id: serviceId });
  if (exists === null) {
    throw new AdminServiceAreaError(
      'SERVICE_NOT_FOUND',
      `Service ${serviceId} was not found.`,
    );
  }
}

// -----------------------------------------------------------------------------
// Reads
// -----------------------------------------------------------------------------

/**
 * Every area row for one service, in enriched wire shape, sorted by
 * country then city.
 *
 * Throws `SERVICE_NOT_FOUND` when the parent service does not exist
 * -- see "WHY THE PARENT SERVICE CHECK EXISTS" in the file header.
 * Otherwise returns the (possibly empty) list.
 *
 * A service with NO areas yet returns `[]` -- the natural state of a
 * freshly-created service whose create-time fan-out has not
 * completed, or a service whose market set has been reduced to zero
 * active cities. The panel renders an empty grid.
 */
export async function listAreasForService(
  serviceId: string,
): Promise<readonly AdminServiceAreaView[]> {
  await assertServiceExists(serviceId);

  const rows = await repo.listAreasForService(serviceId);
  return rows.map(toView);
}

/**
 * One area row, scoped by BOTH its own id AND its parent service's
 * id.
 *
 * Throws:
 *   - `SERVICE_NOT_FOUND`      -- the parent service does not exist.
 *   - `SERVICE_AREA_NOT_FOUND` -- no row with that areaId under that
 *                                 service (no row, foreign row, or
 *                                 malformed id -- indistinguishable
 *                                 by design).
 */
export async function getAreaById(
  areaId: string,
  serviceId: string,
): Promise<AdminServiceAreaView> {
  await assertServiceExists(serviceId);

  const row = await repo.findAreaByIdAndServiceId(areaId, serviceId);
  if (row === null) {
    throw new AdminServiceAreaError(
      'SERVICE_AREA_NOT_FOUND',
      `Service area ${areaId} was not found for service ${serviceId}.`,
    );
  }

  return toView(row);
}

// -----------------------------------------------------------------------------
// Writes
// -----------------------------------------------------------------------------

/**
 * Set the pause state on one area row, scoped by BOTH ids.
 *
 * See "WHY SAME-VALUE TOGGLING PASSES THROUGH" in the file header for
 * the idempotent-case rationale.
 *
 * Throws:
 *   - `SERVICE_NOT_FOUND`      -- the parent service does not exist.
 *   - `SERVICE_AREA_NOT_FOUND` -- no row with that areaId under that
 *                                 service.
 *
 * On success, returns the enriched wire view reflecting the new
 * state (and the fresh `updatedAt`).
 */
export async function setAreaPaused(
  areaId: string,
  serviceId: string,
  isPaused: boolean,
): Promise<AdminServiceAreaView> {
  await assertServiceExists(serviceId);

  const updated = await repo.setAreaPaused(areaId, serviceId, isPaused);
  if (updated === null) {
    throw new AdminServiceAreaError(
      'SERVICE_AREA_NOT_FOUND',
      `Service area ${areaId} was not found for service ${serviceId}.`,
    );
  }

  return toView(updated);
}