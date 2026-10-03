'use client';

/**
 * @businessplus/web -- ServiceAreaPanel
 *
 * The per-city availability toggle for one service. Renders a
 * country-grouped grid of checkboxes; each row is one city the
 * service could be available in. Checking a row unpauses the
 * service there; unchecking pauses it.
 *
 * ---------------------------------------------------------------------
 * WHERE THIS RENDERS
 * ---------------------------------------------------------------------
 *
 *   On the service detail page (`/admin/services/[id]`), below the
 *   service form. The page is a Server Component: it fetches the
 *   areas once via `fetchAdminServiceAreas` and passes them in as
 *   `initialAreas`. After mount, this panel owns its own working
 *   copy -- see "UNCONTROLLED COMPONENT" below.
 *
 * ---------------------------------------------------------------------
 * THE POLARITY INVERSION -- THE ONLY PLACE IT LIVES
 * ---------------------------------------------------------------------
 *
 *   The wire carries `isPaused: boolean`, matching the model. The
 *   model's semantics are NEGATIVE: the row exists because the
 *   service IS available here; the flag HIDES it.
 *
 *   The UI's checkbox is POSITIVE: checked means "available here",
 *   which is the mental model the operator brings to a toggle grid.
 *   The inversion happens at exactly ONE expression:
 *
 *     checked={!area.isPaused}
 *
 *   Everything else in this file -- the state shape, the handler
 *   arguments, the error messages -- uses the wire's polarity
 *   verbatim. Do not introduce an `isAvailable` shadow field on the
 *   component state; a second representation of the same boolean is
 *   how the ambiguity gets reintroduced.
 *
 *   See `packages/shared-types/src/admin-service-area.ts` "THE
 *   THREE-STATE SEMANTICS OF isPaused (OR IS IT TWO?)" for the full
 *   reasoning on why the wire keeps the model's polarity.
 *
 * ---------------------------------------------------------------------
 * UNCONTROLLED COMPONENT
 * ---------------------------------------------------------------------
 *
 *   The panel receives `initialAreas` ONCE and owns the working copy
 *   from then on. The parent (the service detail page) does not
 *   re-supply `initialAreas` and does not read the panel's state
 *   back out.
 *
 *   This is deliberately NOT a controlled component like
 *   `ServiceMediaManager`. The difference:
 *
 *     ServiceMediaManager -- controlled -- because the parent form
 *       needs the media array for its own dirty check and submits
 *       it in the PATCH body. The panel has NO such coupling; its
 *       mutations go through their own Server Actions immediately,
 *       not through the parent form.
 *
 *   The consequence: if the parent ever did re-render with new
 *   `initialAreas`, the panel would ignore them (React's `useState`
 *   initializer runs once). That is correct behaviour -- the panel
 *   is the authority on the state it just mutated. If a future
 *   requirement demands external control, the panel gets a `key`
 *   prop derived from the parent (Lesson #397) rather than an
 *   internal `useEffect` sync.
 *
 * ---------------------------------------------------------------------
 * OPTIMISTIC FLIP WITH PER-ROW REVERT
 * ---------------------------------------------------------------------
 *
 *   When the operator clicks a row:
 *
 *     1. Capture the row's ORIGINAL `isPaused` at click time.
 *     2. Optimistically flip the row's `isPaused` in local state.
 *     3. Fire the Server Action (`pauseServiceArea` or
 *        `unpauseServiceArea`).
 *     4. On failure, revert ONLY that row's `isPaused` to the
 *        captured original.
 *     5. On success, replace the row with the server-returned view
 *        (which carries a fresh `updatedAt`).
 *
 *   THE "ONLY THAT ROW" DETAIL MATTERS. The naive alternative --
 *   snapshotting the whole `areas` array before the click and
 *   restoring it on failure -- corrupts concurrent toggles: if the
 *   operator flips row A (which succeeds) and then row B (which
 *   fails), the whole-array revert would un-flip A too.
 *
 *   Capturing the row's own prior state and reverting only that
 *   row makes each toggle independent. A grid with twenty rows can
 *   handle twenty concurrent toggles without any of them
 *   interfering with each other.
 *
 *   No `useTransition` -- the pending state is tracked per row
 *   (`pendingIds`) because the panel needs to disable only the row
 *   that is in flight, not the whole grid. `useTransition` gives a
 *   global `isPending` which would be too coarse.
 *
 * ---------------------------------------------------------------------
 * PER-ROW ERROR SURFACE, NOT A TOP-LEVEL BANNER
 * ---------------------------------------------------------------------
 *
 *   A failed toggle on one row renders a small inline error under
 *   that row only. The top-level banner is reserved for
 *   infrastructure failures (a network error that re-threw past the
 *   Server Action's error handling -- see
 *   `admin-service-areas.action.ts` "FAILURE SHAPE").
 *
 *   Reason: an operator flipping through ten cities should not have
 *   one failed city block their perception of the other nine. The
 *   failed row reverts visibly, carries its message inline, and the
 *   rest of the grid stays legible.
 *
 * ---------------------------------------------------------------------
 * COUNTRY GROUPING
 * ---------------------------------------------------------------------
 *
 *   Rows are grouped by country, sorted by country name then city
 *   name (the API already sorted; the grouping preserves insertion
 *   order). The country heading shows the city count in parentheses.
 *
 *   Why group now, at ten cities: because the shape is what the
 *   panel needs at FIFTY. Retrofitting a flat list into a grouped
 *   list later would touch every row's layout, the checkbox
 *   spacing, and every consumer's mental model. Grouping today
 *   costs one `Map` and one wrapper element.
 *
 *   If the platform ever reaches ONE HUNDRED cities with no
 *   operators in most of them, the next step is a "show only
 *   countries with active rows" filter -- not more nesting.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS PANEL DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - Does NOT create area rows. The create-time fan-out owns that
 *     (see `admin-service.service.ts` "THE CREATE FAN-OUT --
 *     ORCHESTRATION"). An empty grid means the fan-out did not
 *     complete -- the empty state names the recovery action.
 *   - Does NOT delete area rows. Removal is a bigger semantic
 *     decision (does it erase `activeSince`? are there historical
 *     orders referencing the row?) and is deferred.
 *   - Does NOT edit `activeSince`. Stamped at fan-out, not
 *     user-editable.
 *   - Does NOT bulk-toggle. The "pause all of Nepal" workflow is
 *     real but belongs in a bulk-actions slice; here the operator
 *     flips rows one at a time.
 *   - Does NOT filter or search. Ten rows do not need them.
 */

import { useState } from 'react';

import {
  pauseServiceArea,
  unpauseServiceArea,
} from '../../lib/actions/admin-service-areas.action';

import styles from './ServiceAreaPanel.module.css';

import type { AdminServiceAreaView } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

export interface ServiceAreaPanelProps {
  /**
   * The parent service id. Every toggle targets
   * `.../admin/services/:serviceId/areas/:areaId/pause` (or
   * `/unpause`).
   */
  readonly serviceId: string;

  /**
   * The initial list of area rows, seeded from the Server Component.
   * Consumed ONCE -- see "UNCONTROLLED COMPONENT" in the file header.
   * The panel makes its own working copy; the parent does not
   * re-supply this prop.
   */
  readonly initialAreas: readonly AdminServiceAreaView[];
}

// -----------------------------------------------------------------------------
// Grouping helper
// -----------------------------------------------------------------------------

interface CountryGroup {
  readonly countryName: string;
  readonly countryCode: string;
  readonly areas: readonly AdminServiceAreaView[];
}

/**
 * Group area rows by their country, preserving the API's sort order
 * (country name, then city name) within the groups.
 *
 * The `Map` preserves insertion order, so groups appear in the order
 * their first row appeared in the sorted input. A country whose
 * rows appear together in the input (which they always do, since
 * the API sorted by country first) produces exactly one group.
 *
 * The key is `CODE:Name` rather than just `CODE` because a data
 * anomaly could theoretically produce two rows with the same code
 * but different names (a country rename in flight). Collapsing them
 * under `CODE` alone would silently merge them. This is defensive,
 * not expected -- but the cost is one string concatenation.
 */
function groupByCountry(
  areas: readonly AdminServiceAreaView[],
): readonly CountryGroup[] {
  const map = new Map<string, CountryGroup>();

  for (const area of areas) {
    const key = `${area.cityCountryCode}:${area.cityCountryName}`;
    const existing = map.get(key);
    if (existing !== undefined) {
      map.set(key, {
        countryName: existing.countryName,
        countryCode: existing.countryCode,
        areas: [...existing.areas, area],
      });
    } else {
      map.set(key, {
        countryName: area.cityCountryName,
        countryCode: area.cityCountryCode,
        areas: [area],
      });
    }
  }

  return Array.from(map.values());
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function ServiceAreaPanel({
  serviceId,
  initialAreas,
}: ServiceAreaPanelProps) {
  // Working copy of the area list. Updated optimistically on toggle;
  // reverted per-row on failure. See "OPTIMISTIC FLIP WITH PER-ROW
  // REVERT" in the file header.
  const [areas, setAreas] = useState<readonly AdminServiceAreaView[]>(
    initialAreas,
  );

  // Ids of rows whose Server Action is currently in flight. Used to
  // disable only those rows' checkboxes, not the whole grid.
  const [pendingIds, setPendingIds] = useState<readonly string[]>([]);

  // Per-row error messages, keyed by area id. Cleared on the next
  // click of the same row. See "PER-ROW ERROR SURFACE" in the file
  // header.
  const [rowErrors, setRowErrors] = useState<ReadonlyMap<string, string>>(
    new Map(),
  );

  // Top-level banner, reserved for infrastructure failures (the
  // Server Action re-threw a non-ApiError). Cleared on the next
  // successful toggle of any row.
  const [topError, setTopError] = useState<string | null>(null);

  // ── Toggle handler ─────────────────────────────────────────────────────

  async function handleToggle(area: AdminServiceAreaView): Promise<void> {
    if (pendingIds.includes(area.id)) {
      // Guard: a click on a row that is already in flight is a no-op.
      // The checkbox is `disabled` during flight, but a
      // double-click on a slow connection can beat the re-render.
      return;
    }

    // The wire's polarity is NEGATIVE (`isPaused: true` means
    // hidden). The checkbox is POSITIVE (checked means available).
    // Compute the NEXT state in the wire's polarity so the state
    // mutation below stays honest -- no shadow fields.
    const nextPaused = !area.isPaused;
    const originalPaused = area.isPaused;

    setTopError(null);
    setAreas((current) =>
      current.map((row) =>
        row.id === area.id ? { ...row, isPaused: nextPaused } : row,
      ),
    );
    setPendingIds((prev) => [...prev, area.id]);
    setRowErrors((prev) => {
      const next = new Map(prev);
      next.delete(area.id);
      return next;
    });

    try {
      const result = nextPaused
        ? await pauseServiceArea(area.id, serviceId)
        : await unpauseServiceArea(area.id, serviceId);

      if (!result.success) {
        // Revert ONLY this row, to the state captured at click time.
        // See "OPTIMISTIC FLIP WITH PER-ROW REVERT" in the file
        // header for why a whole-array revert would be wrong.
        setAreas((current) =>
          current.map((row) =>
            row.id === area.id ? { ...row, isPaused: originalPaused } : row,
          ),
        );
        setRowErrors((prev) => {
          const next = new Map(prev);
          next.set(area.id, result.error);
          return next;
        });
        return;
      }

      // Success: replace the row with the server-returned view. It
      // carries a fresh `updatedAt` and any denormalization the
      // server may have refreshed. We already optimistically flipped
      // `isPaused`; this overwrite keeps the rest of the row in
      // sync with the source of truth.
      setAreas((current) =>
        current.map((row) => (row.id === area.id ? result.area : row)),
      );
    } catch (err) {
      // Reaches here only for a non-ApiError throw inside the Server
      // Action (network failure, timeout). Revert the row and
      // surface a top-level banner -- an infrastructure failure is
      // not a per-row concern.
      setAreas((current) =>
        current.map((row) =>
          row.id === area.id ? { ...row, isPaused: originalPaused } : row,
        ),
      );
      setTopError(
        err instanceof Error
          ? `Update failed: ${err.message}`
          : 'Update failed. Please try again.',
      );
    } finally {
      setPendingIds((prev) => prev.filter((id) => id !== area.id));
    }
  }

  // ── Render ─────────────────────────────────────────────────────────────

  if (areas.length === 0) {
    return (
      <div className={styles.root}>
        <div className={styles.emptyState}>
          <p className={styles.emptyTitle}>No cities configured</p>
          <p className={styles.emptyBody}>
            This service has no city availability rows. This usually
            means the create-time fan-out did not complete, or the
            service was created before any city was active. Saving the
            service form will re-run the fan-out for every active city.
          </p>
        </div>
      </div>
    );
  }

  const groups = groupByCountry(areas);

  return (
    <div className={styles.root}>
      {topError !== null && (
        <div className={styles.errorBanner} role="alert">
          {topError}
        </div>
      )}

      {groups.map((group) => (
        <CountryGroupView
          key={`${group.countryCode}:${group.countryName}`}
          group={group}
          pendingIds={pendingIds}
          rowErrors={rowErrors}
          onToggle={(area) => {
            void handleToggle(area);
          }}
        />
      ))}

      <p className={styles.helper}>
        Paused cities keep the service hidden until you unpause them.
        The underlying availability row is preserved -- pausing does
        not erase when the service started being offered there.
      </p>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Country group
// -----------------------------------------------------------------------------

interface CountryGroupViewProps {
  readonly group: CountryGroup;
  readonly pendingIds: readonly string[];
  readonly rowErrors: ReadonlyMap<string, string>;
  readonly onToggle: (area: AdminServiceAreaView) => void;
}

function CountryGroupView({
  group,
  pendingIds,
  rowErrors,
  onToggle,
}: CountryGroupViewProps) {
  const countLabel =
    group.areas.length === 1
      ? '1 city'
      : `${group.areas.length} cities`;

  return (
    <section className={styles.countryGroup}>
      <header className={styles.countryHeader}>
        <h3 className={styles.countryName}>{group.countryName}</h3>
        <span className={styles.countryCode}>{group.countryCode}</span>
        <span className={styles.countryCount}>{countLabel}</span>
      </header>

      <ul className={styles.rowList}>
        {group.areas.map((area) => (
          <AreaRow
            key={area.id}
            area={area}
            pending={pendingIds.includes(area.id)}
            error={rowErrors.get(area.id) ?? null}
            onToggle={() => onToggle(area)}
          />
        ))}
      </ul>
    </section>
  );
}

// -----------------------------------------------------------------------------
// Area row
// -----------------------------------------------------------------------------

interface AreaRowProps {
  readonly area: AdminServiceAreaView;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onToggle: () => void;
}

function AreaRow({ area, pending, error, onToggle }: AreaRowProps) {
  // THE ONE POLARITY INVERSION. See "THE POLARITY INVERSION" in the
  // file header. Everywhere else in this file uses `isPaused`
  // verbatim.
  const checked = !area.isPaused;

  const rowClassName =
    error !== null
      ? `${styles.row} ${styles.rowError}`
      : pending
        ? `${styles.row} ${styles.rowPending}`
        : styles.row;

  return (
    <li className={rowClassName}>
      <label className={styles.checkboxLabel}>
        <input
          type="checkbox"
          className={styles.checkbox}
          checked={checked}
          onChange={onToggle}
          disabled={pending}
          aria-label={
            checked
              ? `Pause service in ${area.cityName}`
              : `Unpause service in ${area.cityName}`
          }
        />
        <span className={styles.cityName}>{area.cityName}</span>

        {!area.cityIsActive && (
          <span
            className={styles.cityInactiveBadge}
            title="This city is inactive on the platform. Unpausing the service here will not make it visible to customers until the city is reactivated."
          >
            City inactive
          </span>
        )}
      </label>

      {pending && (
        <span className={styles.rowSpinner} aria-hidden="true">
          Saving...
        </span>
      )}

      {error !== null && (
        <p className={styles.rowErrorMessage} role="alert">
          {error}
        </p>
      )}
    </li>
  );
}