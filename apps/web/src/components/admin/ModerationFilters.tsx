/**
 * @businessplus/web -- admin moderation filter panel
 *
 * Renders the four non-status filter axes the API supports on
 * `GET /admin/moderation`:
 *
 *   - action       (ModerationAction)
 *   - surface      (ModerationSurface)
 *   - maxSeverity  (ModerationSeverity)
 *   - userId       (Mongo ObjectId string)
 *
 * The `status` axis (pending | reviewed | all) is NOT rendered here
 * -- it lives in `page.tsx` as a tab row above this panel. The two
 * are deliberately separate UI idioms: status is a top-level
 * navigation (three tabs, mutually exclusive), while the four axes
 * below are refinements (chips + a free-form field) that further
 * narrow the already-chosen status view.
 *
 * ---------------------------------------------------------------------
 * WHY A SERVER COMPONENT
 * ---------------------------------------------------------------------
 *
 *   Every interaction here is either:
 *
 *     1. A NAVIGATION. The chips are `<Link>`s whose hrefs carry
 *        the full filter state plus one changed axis. Clicking a
 *        chip is a URL change, not a state mutation.
 *
 *     2. A FORM SUBMISSION. The userId field is a plain
 *        `<form action="/admin/moderation" method="GET">`. No
 *        JavaScript required; the browser serializes the hidden
 *        inputs + the text field into a query string and navigates.
 *
 *   Neither needs client state. Rendering as a Server Component
 *   means the page's own RSC tree stays the single source of truth
 *   for filter state (URL search params), and there is no
 *   hydration or refetch boundary to reason about.
 *
 *   Same posture as the status tabs in `page.tsx`.
 *
 * ---------------------------------------------------------------------
 * WHY SINGLE-SELECT PER AXIS
 * ---------------------------------------------------------------------
 *
 *   `AdminModerationListQuery` declares each filter as a scalar
 *   (`status?: string`, `action?: ModerationAction`, etc.). There
 *   is no comma-separated multi-value form on the wire, and
 *   inventing one here would push a URL-shape decision into the
 *   client that the API would then need to accept.
 *
 *   Single-select also matches the operator's mental model: "show
 *   me flagged entries" is the common case; "show me flagged OR
 *   redacted entries" is rare enough that two passes through the
 *   queue are acceptable.
 *
 * ---------------------------------------------------------------------
 * WHY EACH CHIP CARRIES THE FULL STATE
 * ---------------------------------------------------------------------
 *
 *   A chip's href is NOT `?action=flagged` -- it is the FULL current
 *   filter state with `action` overridden. This matters because
 *   the axes compose: if the operator is on `status=reviewed` and
 *   clicks the `flagged` action chip, the resulting URL is
 *   `?status=reviewed&action=flagged`, not `?action=flagged`.
 *
 *   Losing the other axes on every chip click would force the
 *   operator to re-click the status tab on every filter change --
 *   a "did the URL keep my state?" bug disguised as a UI feel
 *   issue.
 *
 *   `buildHref` below is the single function that encodes this.
 *
 * ---------------------------------------------------------------------
 * WHY DEFAULTS ARE OMITTED FROM THE URL
 * ---------------------------------------------------------------------
 *
 *   Three URLs render the same view:
 *
 *     /admin/moderation
 *     /admin/moderation?status=pending
 *     /admin/moderation?status=pending&action=&surface=
 *
 *   Only the first is canonical. `buildHref` never writes a
 *   default-valued param:
 *
 *     - status is written only when it is NOT 'pending'
 *     - action/surface/maxSeverity are written only when non-null
 *     - userId is written only when it is a non-empty string
 *
 *   This keeps bookmarked URLs short, makes the canonical
 *   "no filters" state a bare path, and avoids the classic "empty
 *   string vs missing key" ambiguity that bites URL-driven
 *   filters. Same discipline as `lib/admin-moderation.ts`'s
 *   query serialization -- the panel and the fetcher agree that
 *   "absent" means "use the API's default".
 *
 * ---------------------------------------------------------------------
 * WHY userId IS A FORM, NOT A CHIP ROW
 * ---------------------------------------------------------------------
 *
 *   The other three axes are CLOSED unions -- four, nine, and three
 *   values respectively. Chips are the right UI for a fixed small
 *   set: one click, no submit, no keyboard.
 *
 *   `userId` is an OPEN set -- every user in the platform. It
 *   cannot be rendered as chips without paginating the user list
 *   inside the filter panel, which is a different (and larger)
 *   surface. A single text input plus an Apply button is the
 *   correct shape: paste an ObjectId, submit, land on the filtered
 *   view.
 *
 *   The API validates the format (24-hex ObjectId regex); a bad
 *   value returns 422, not a silent empty list. The client does not
 *   duplicate that validation -- same discipline as the country
 *   code field on `CountryForm`.
 *
 * ---------------------------------------------------------------------
 * WHY LABELS ARE DEFINED LOCALLY
 * ---------------------------------------------------------------------
 *
 *   The wire unions (`ModerationAction`, `ModerationSurface`,
 *   `ModerationSeverity`) are identifier-shaped strings designed
 *   for the API, not for operators. Rendering `quote_request_note`
 *   in the UI would be hostile. The three `Record<Union, string>`
 *   maps below translate each member to its display label.
 *
 *   No shared label map exists in the codebase today -- each
 *   surface that displays these unions owns its own labels. If one
 *   lands later (e.g. in shared-config), this file becomes the
 *   import site; the maps are already the right shape for that
 *   migration.
 *
 * ---------------------------------------------------------------------
 * ACCESSIBILITY
 * ---------------------------------------------------------------------
 *
 *   - The whole panel is a `<section aria-label="Moderation filters">`
 *     so screen readers can jump straight to it.
 *
 *   - Each chip row has a visible `<span>` label ("Action",
 *     "Surface", "Severity", "User ID"). These are not
 *     `<legend>`/`<fieldset>` because the rows are not form
 *     controls -- they are link groups. The visible label plus the
 *     `aria-current="true"` on the active chip is sufficient.
 *
 *   - The active chip is marked `aria-current="true"`, NOT
 *     `aria-current="page"`. `"page"` is reserved for the status
 *     tabs in `page.tsx` (which change the top-level view);
 *     `"true"` is the correct value for a selection within a view.
 *
 *   - The userId `<input>` is bound to its `<label>` via
 *     `htmlFor`/`id`. The `id` is namespaced (`moderation-userId`)
 *     so a future `<UserPicker>` on the same page does not collide.
 */

import Link from 'next/link';

import type {
  AdminModerationStatusFilter,
  ModerationAction,
  ModerationSeverity,
  ModerationSurface,
} from '@businessplus/shared-types';

import styles from './ModerationFilters.module.css';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

/**
 * The current filter state. Every field maps 1:1 to a query param
 * on `GET /admin/moderation`.
 *
 * `status` is included even though this component does not render a
 * status control -- the chips need it to preserve the tab selection
 * when building hrefs.
 *
 * The three enum axes are `X | null`: `null` means "no filter on
 * this axis" (the chip row's "All" / "Any" chip is active).
 * `userId` is `string | null` for the same reason.
 */
interface ModerationFiltersProps {
  readonly status: AdminModerationStatusFilter;
  readonly action: ModerationAction | null;
  readonly surface: ModerationSurface | null;
  readonly maxSeverity: ModerationSeverity | null;
  readonly userId: string | null;
}

/**
 * Alias for the filter state inside this module. Separate from
 * `ModerationFiltersProps` so a future prop addition (e.g. a
 * `disabled` flag) does not require widening the state alias.
 */
interface FilterState {
  readonly status: AdminModerationStatusFilter;
  readonly action: ModerationAction | null;
  readonly surface: ModerationSurface | null;
  readonly maxSeverity: ModerationSeverity | null;
  readonly userId: string | null;
}

// -----------------------------------------------------------------------------
// Chip axis definitions
// -----------------------------------------------------------------------------

/**
 * `ModerationAction` members in display order. Chosen order matches
 * the pipeline's progression (content got through -> content was
 * modified -> content was refused -> content was set aside), which
 * is how an operator thinks about the queue when scanning.
 */
const ACTION_VALUES: readonly ModerationAction[] = [
  'allowed',
  'redacted',
  'rejected',
  'flagged',
];

const ACTION_LABELS: Record<ModerationAction, string> = {
  allowed: 'Allowed',
  redacted: 'Redacted',
  rejected: 'Rejected',
  flagged: 'Flagged',
};

/**
 * `ModerationSurface` members in display order. Grouped by the
 * domain they belong to (quote request -> quotation -> review ->
 * provider -> address -> support), which matches how the surfaces
 * appear in the platform's information architecture.
 */
const SURFACE_VALUES: readonly ModerationSurface[] = [
  'quote_request_note',
  'quote_request_form',
  'quotation_message',
  'review_body',
  'review_reply',
  'review_comment',
  'provider_profile_bio',
  'address_notes',
  'support_message',
];

const SURFACE_LABELS: Record<ModerationSurface, string> = {
  quote_request_note: 'Quote request note',
  quote_request_form: 'Quote request form',
  quotation_message: 'Quotation message',
  review_body: 'Review body',
  review_reply: 'Review reply',
  review_comment: 'Review comment',
  provider_profile_bio: 'Provider profile bio',
  address_notes: 'Address notes',
  support_message: 'Support message',
};

/**
 * `ModerationSeverity` members in severity order (low -> high).
 * The direction matches the mental model: an operator scanning left
 * to right reads least-urgent to most-urgent.
 */
const SEVERITY_VALUES: readonly ModerationSeverity[] = [
  'low',
  'medium',
  'high',
];

const SEVERITY_LABELS: Record<ModerationSeverity, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
};

// -----------------------------------------------------------------------------
// URL builder
// -----------------------------------------------------------------------------

/**
 * Build the canonical `/admin/moderation?...` href for a filter
 * state. Defaults are omitted -- see the file header "WHY DEFAULTS
 * ARE OMITTED FROM THE URL".
 *
 * The order of params matches `lib/admin-moderation.ts`'s
 * serialization order (status, action, surface, maxSeverity,
 * userId) so URLs produced by chips and URLs produced by the
 * fetcher look identical when logged side-by-side.
 *
 * When no non-default value is present, returns the bare path
 * `/admin/moderation` -- no trailing `?`, no empty params.
 */
function buildHref(next: FilterState): string {
  const params = new URLSearchParams();

  if (next.status !== 'pending') {
    params.set('status', next.status);
  }
  if (next.action !== null) {
    params.set('action', next.action);
  }
  if (next.surface !== null) {
    params.set('surface', next.surface);
  }
  if (next.maxSeverity !== null) {
    params.set('maxSeverity', next.maxSeverity);
  }
  if (next.userId !== null && next.userId.length > 0) {
    params.set('userId', next.userId);
  }

  const qs = params.toString();
  return qs.length > 0 ? `/admin/moderation?${qs}` : '/admin/moderation';
}

/**
 * Compose the className for a chip. Active chips get the modifier
 * class; inactive chips get only the base class. Exported as a
 * helper (module-private) so the three chip rows cannot drift on
 * this detail.
 */
function chipClass(active: boolean): string {
  return `${styles.chip ?? ''} ${active ? styles.chipActive ?? '' : ''}`.trim();
}

// -----------------------------------------------------------------------------
// Panel
// -----------------------------------------------------------------------------

/**
 * Render the filter panel. See the file header for the design
 * rationale on every axis.
 *
 * The component is pure: given a filter state, it renders the same
 * markup. Every click is a URL navigation; there is no internal
 * state and no client-side data fetch.
 */
export function ModerationFilters({
  status,
  action,
  surface,
  maxSeverity,
  userId,
}: ModerationFiltersProps) {
  const state: FilterState = { status, action, surface, maxSeverity, userId };

  return (
    <section className={styles.filterPanel} aria-label="Moderation filters">
      {/* ── Action ────────────────────────────────────────────── */}
      <div className={styles.chipRow}>
        <span className={styles.chipLabel}>Action</span>
        <Link
          href={buildHref({ ...state, action: null })}
          className={chipClass(action === null)}
          aria-current={action === null ? 'true' : undefined}
        >
          All
        </Link>
        {ACTION_VALUES.map((value) => {
          const isActive = value === action;
          return (
            <Link
              key={value}
              href={buildHref({ ...state, action: value })}
              className={chipClass(isActive)}
              aria-current={isActive ? 'true' : undefined}
            >
              {ACTION_LABELS[value]}
            </Link>
          );
        })}
      </div>

      {/* ── Surface ───────────────────────────────────────────── */}
      <div className={styles.chipRow}>
        <span className={styles.chipLabel}>Surface</span>
        <Link
          href={buildHref({ ...state, surface: null })}
          className={chipClass(surface === null)}
          aria-current={surface === null ? 'true' : undefined}
        >
          All
        </Link>
        {SURFACE_VALUES.map((value) => {
          const isActive = value === surface;
          return (
            <Link
              key={value}
              href={buildHref({ ...state, surface: value })}
              className={chipClass(isActive)}
              aria-current={isActive ? 'true' : undefined}
            >
              {SURFACE_LABELS[value]}
            </Link>
          );
        })}
      </div>

      {/* ── Max severity ──────────────────────────────────────── */}
      <div className={styles.chipRow}>
        <span className={styles.chipLabel}>Severity</span>
        <Link
          href={buildHref({ ...state, maxSeverity: null })}
          className={chipClass(maxSeverity === null)}
          aria-current={maxSeverity === null ? 'true' : undefined}
        >
          Any
        </Link>
        {SEVERITY_VALUES.map((value) => {
          const isActive = value === maxSeverity;
          return (
            <Link
              key={value}
              href={buildHref({ ...state, maxSeverity: value })}
              className={chipClass(isActive)}
              aria-current={isActive ? 'true' : undefined}
            >
              {SEVERITY_LABELS[value]}
            </Link>
          );
        })}
      </div>

      {/* ── User ID (form) ────────────────────────────────────── */}
      <form
        className={styles.userForm}
        action="/admin/moderation"
        method="GET"
      >
        {/*
         * Hidden inputs carry the current chip selections through
         * the GET submission. The userId is the ONLY field the
         * operator types; every other axis is preserved verbatim.
         *
         * Defaults are conditionally omitted -- same rule as
         * `buildHref`. An empty hidden input would land in the URL
         * as `?status=` and override the page's default.
         */}
        {status !== 'pending' ? (
          <input type="hidden" name="status" value={status} />
        ) : null}
        {action !== null ? (
          <input type="hidden" name="action" value={action} />
        ) : null}
        {surface !== null ? (
          <input type="hidden" name="surface" value={surface} />
        ) : null}
        {maxSeverity !== null ? (
          <input type="hidden" name="maxSeverity" value={maxSeverity} />
        ) : null}

        <label htmlFor="moderation-userId" className={styles.chipLabel}>
          User ID
        </label>
        <input
          id="moderation-userId"
          type="text"
          name="userId"
          defaultValue={userId ?? ''}
          placeholder="Mongo ObjectId (24 hex chars)"
          autoComplete="off"
          spellCheck={false}
          className={styles.userInput}
        />
        <button type="submit" className={styles.userSubmit}>
          Apply
        </button>
        {userId !== null && userId.length > 0 ? (
          <Link
            href={buildHref({ ...state, userId: null })}
            className={styles.userClear}
          >
            Clear
          </Link>
        ) : null}
      </form>
    </section>
  );
}