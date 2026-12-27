/**
 * @businessplus/web -- /admin/providers/[id] (provider detail)
 *
 * The admin console's provider verification detail page. Reads the
 * ProviderProfile by id, renders identity + verification audit +
 * domain fields, and delegates every mutation (verify, reject) to a
 * Client Component (`ProviderActionsPanel`) -- this file stays a
 * pure Server Component.
 *
 * ---------------------------------------------------------------------
 * 404 -> notFound()
 * ---------------------------------------------------------------------
 *
 *   `fetchAdminProviderById` returns null when the id does not
 *   resolve to a document. That null is the "this URL is stale or
 *   wrong" signal -- a link to a deleted profile, a hand-edited
 *   URL, a bookmark after cleanup.
 *
 *   Calling `notFound()` lets Next.js render its standard 404 UI
 *   for this route segment. Every OTHER failure mode from the
 *   fetcher (network, timeout, 5xx, malformed response) propagates
 *   as an ApiError and bubbles to the error boundary -- exactly
 *   the right UI for "the API is unreachable", distinct from
 *   "this provider does not exist". Do not wrap the fetch in a
 *   try/catch; the two failure classes need different UIs and the
 *   framework already routes them correctly. Same discipline as
 *   `admin/users/[id]/page.tsx` and `admin/pages/[id]/page.tsx`.
 *
 * ---------------------------------------------------------------------
 * WHY THE ACTIONS LIVE IN A CLIENT COMPONENT
 * ---------------------------------------------------------------------
 *
 *   The two mutation controls (Verify, Reject) need:
 *
 *     - local state (pending flags per action, confirm dialog open,
 *       rejection reason input, error banner)
 *     - onClick handlers that call Server Actions
 *     - `router.refresh()` after a successful mutation so the
 *       Server Component re-reads the updated provider
 *
 *   None of that is legal in a Server Component. The panel is a
 *   Client Component boundary; this file stays server-only. The
 *   split is deliberate: the whole page does not become a client
 *   bundle just because two buttons need to be interactive.
 *
 *   See `ProviderActionsPanel.tsx` for the client-side mechanics.
 *
 * ---------------------------------------------------------------------
 * WHY <ProviderActionsPanel> IS KEYED ON
 *       `${provider.id}:${provider.verificationStatus}`
 * ---------------------------------------------------------------------
 *
 *   The panel manages local state (confirm-verify open, confirm-
 *   reject open, reason input, pending flag). After a successful
 *   verify or reject, `router.refresh()` re-renders this Server
 *   Component and passes a NEW `provider` prop with a new
 *   verificationStatus -- but React reuses the panel instance
 *   (same tree position, same component type) and does NOT remount
 *   it. Without a key, local UI state can linger across the state
 *   transition -- e.g. a "confirm verify" dialog left open after
 *   the verify action succeeded.
 *
 *   The key forces React to remount the panel when EITHER the
 *   provider identity OR the verification status changes. New key
 *   -> new component instance -> fresh state -> the confirm
 *   dialogs and reason input are guaranteed to reflect the current
 *   server state.
 *
 *   The separator (`:`) is decorative -- `_id` is always 24 hex
 *   characters, so `provider.id + provider.verificationStatus`
 *   would be unambiguous -- but it makes the key self-documenting
 *   when read in devtools.
 *
 *   Same pattern as `admin/users/[id]/page.tsx`'s
 *   `key={`${user.id}:${user.role}`}` on `<UserActionsPanel>`.
 *   Users keyed on identity + role (the mutated thing). Providers
 *   key on identity + verificationStatus (the mutated thing).
 *
 * ---------------------------------------------------------------------
 * TWO SECTIONS: ACCOUNT AND VERIFICATION
 * ---------------------------------------------------------------------
 *
 *   Users detail has one "Account" section. Providers detail has
 *   two, because the domain has two independent state fields:
 *
 *     - Account    -- identity (provider ID, user ID, city), domain
 *                     data (services, rating, completed jobs,
 *                     service radius, location), and timestamps
 *                     (joined, last updated, last lead).
 *
 *     - Verification -- the audit trio (status, verifiedAt,
 *                     verifiedBy) that this slice is the whole
 *                     point of. Rendered as its own section so an
 *                     operator scanning the page finds the
 *                     verification state without parsing a mixed
 *                     list.
 *
 *   The rejection reason, when present, is rendered as a callout
 *   ABOVE the verification grid -- a rejected provider's reason is
 *   the single most important piece of information on the page and
 *   should not be buried in a `dt/dd` row.
 *
 * ---------------------------------------------------------------------
 * CROSS-LINK TO THE USER DETAIL PAGE -- FORWARD ONLY
 * ---------------------------------------------------------------------
 *
 *   The "User ID" row links to `/admin/users/[userId]` -- an
 *   operator viewing a provider often wants to check the underlying
 *   account state (is the user suspended? when did they sign up?).
 *
 *   The REVERSE link (users detail -> provider detail, when a user
 *   is a provider) does NOT exist. `admin/users/[id]/page.tsx`
 *   renders no provider profile link even for provider-role users.
 *   That is tracked as cleanup debt; adding it is a small change
 *   but out of scope for this slice.
 *
 *   If `provider.userId` points at a since-deleted User, the link
 *   still renders -- the user detail page will show its own 404 via
 *   `notFound()`. That is the correct UI: the operator clicked a
 *   link to a resource that no longer exists.
 *
 * ---------------------------------------------------------------------
 * WHY NO `export const dynamic = 'force-dynamic'`
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as `admin/users/[id]/page.tsx` -- a page cannot
 *   be LESS dynamic than its parent layout. `admin/layout.tsx`
 *   reads cookies for the role gate and is already force-dynamic.
 *   The fetch here uses `authedApiFetch` (`cache: 'no-store'`),
 *   which is also sufficient on its own. The explicit export would
 *   be redundant.
 *
 * ---------------------------------------------------------------------
 * WHY NO `generateMetadata`
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as the sibling detail pages -- the admin console
 *   is behind a role gate, search engines cannot reach it, and a
 *   second fetch for a value that only appears in a browser tab is
 *   not worth the cost. See `admin/users/[id]/page.tsx` "WHY NO
 *   generateMetadata" for the full argument.
 *
 * ---------------------------------------------------------------------
 * SERVICES ARE SHOWN AS A COUNT, NOT A LIST
 * ---------------------------------------------------------------------
 *
 *   `AdminProviderView.services` is `readonly string[]` -- a list
 *   of Service ObjectIds, not populated documents. Rendering raw
 *   ObjectIds would be noise. Rendering names would require a
 *   second lookup that this slice does not do.
 *
 *   So the info grid shows the COUNT ("5 services" or "None
 *   declared"). When a follow-up populates service names -- either
 *   via a $lookup in the repository or via a client-side fetch to
 *   /catalog/services?ids=... -- a "Services" section replaces
 *   this row.
 *
 * ---------------------------------------------------------------------
 * TIME AND INITIALS HELPERS ARE NOW IMPORTED
 * ---------------------------------------------------------------------
 *
 *   The `formatDateTime` and `initialsOf` functions used to be
 *   defined locally in this file (and in several siblings). They
 *   were extracted to `lib/format-time.ts` and `lib/initials.ts`
 *   when the copy counts reached the extraction threshold -- the
 *   move is a pure replacement, no behavior change. See those files
 *   for the fallback ladders and the reasoning behind each one.
 *
 *   NOTE: `formatRelativeTime` is deliberately NOT imported. The
 *   detail view has no "relative time" affordance -- an operator
 *   reading a specific profile wants the exact timestamp, not
 *   "3d ago". Every timestamp on this page goes through
 *   `formatDateTime`.
 */

import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';

import { ProviderActionsPanel } from '../../../../../components/admin/ProviderActionsPanel';
import { LocalTime } from '../../../../../components/shared/LocalTime';
import { initialsOf } from '../../../../../lib/initials';
import { fetchAdminProviderById } from '../../../../../lib/admin-providers';

import styles from './page.module.css';

import type {
  AdminProviderView,
  ProviderStatus,
  ProviderVerificationStatus,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Route props
// -----------------------------------------------------------------------------

/**
 * Next.js 16 route props for a dynamic segment. `params` is a
 * Promise that resolves to the segment's typed payload; awaiting it
 * inside the component body is the current App Router contract.
 * Same shape as `admin/users/[id]/page.tsx`.
 */
interface ProviderDetailRouteProps {
  readonly params: Promise<{ readonly id: string }>;
}

// -----------------------------------------------------------------------------
// Route
// -----------------------------------------------------------------------------

export default async function ProviderDetailRoute({
  params,
}: ProviderDetailRouteProps) {
  const { id } = await params;

  const provider = await fetchAdminProviderById(id);

  if (provider === null) {
    notFound();
  }

  return (
    <div className={styles.wrapper}>
      <header className={styles.header}>
        <Link href="/admin/providers" className={styles.backLink}>
          <span aria-hidden="true">&larr;</span> Providers
        </Link>

        <div className={styles.identity}>
          <ProviderAvatarLarge
            name={provider.name}
            email={provider.email}
            avatarUrl={provider.avatarUrl}
          />
          <div className={styles.identityText}>
            <h1 className={styles.name}>{provider.name}</h1>
            <p className={styles.email}>{provider.email}</p>
            <div className={styles.badges}>
              <VerificationBadge status={provider.verificationStatus} />
              <ProviderStatusBadge status={provider.status} />
              <span className={styles.cityBadge}>{provider.cityName}</span>
            </div>
          </div>
        </div>
      </header>

      {/* -- Rejection callout (only when rejected) -- */}
      {provider.verificationStatus === 'rejected' &&
        provider.verificationRejectedReason !== null && (
          <aside
            className={styles.rejectionCallout}
            aria-label="Rejection reason"
          >
            <h2 className={styles.rejectionTitle}>
              Rejection reason
            </h2>
            <p className={styles.rejectionText}>
              {provider.verificationRejectedReason}
            </p>
          </aside>
        )}

      {/* -- Account section -- */}
      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Account</h2>
        <dl className={styles.infoGrid}>
          <InfoRow
            label="Provider ID"
            value={provider.id}
            mono
          />
          <InfoRow
            label="User ID"
            value={provider.userId}
            mono
            linkHref={`/admin/users/${provider.userId}`}
          />
          <InfoRow label="City" value={provider.cityName} />
          <InfoRow
            label="Services"
            value={formatServicesCount(provider.services.length)}
          />
          <InfoRow
            label="Rating"
            value={formatRating(
              provider.rating,
              provider.ratingCount,
            )}
          />
          <InfoRow
            label="Completed jobs"
            value={String(provider.completedJobs)}
          />
          <InfoRow
            label="Service radius"
            value={formatServiceRadius(provider.serviceRadiusKm)}
          />
          <InfoRow
            label="Location"
            value={formatCoordinates(provider.location)}
            mono
          />
          <InfoRow
            label="Joined"
            value={<LocalTime iso={provider.createdAt} format="admin" />}
          />
          <InfoRow
            label="Last updated"
            value={<LocalTime iso={provider.updatedAt} format="admin" />}
          />
          <InfoRow
            label="Last lead"
            value={
              provider.lastLeadAt !== null
                ? <LocalTime iso={provider.lastLeadAt} format="admin" />
                : 'Never'
            }
          />
        </dl>
      </section>

      {/* -- Verification section -- */}
      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Verification</h2>
        <dl className={styles.infoGrid}>
          <InfoRow
            label="Status"
            value={verificationLabel(provider.verificationStatus)}
          />
          <InfoRow
            label="Verified at"
            value={
              provider.verifiedAt !== null
                ? <LocalTime iso={provider.verifiedAt} format="admin" />
                : '—'
            }
          />
          <InfoRow
            label="Verified by"
            value={provider.verifiedByName ?? '—'}
          />
        </dl>
      </section>

      <ProviderActionsPanel
        key={`${provider.id}:${provider.verificationStatus}`}
        provider={provider}
      />
    </div>
  );
}

// -----------------------------------------------------------------------------
// Sub-components
// -----------------------------------------------------------------------------

/**
 * Larger avatar for the detail header -- 56px, with the same
 * initials fallback the list uses. Inlined here rather than shared
 * with the list's avatar because the sizes, spacing, and roles
 * differ enough that a shared component would need a `size` prop
 * for two callers. Extract if a third appears.
 */
function ProviderAvatarLarge({
  name,
  email,
  avatarUrl,
}: {
  readonly name: string;
  readonly email: string;
  readonly avatarUrl: string | null;
}) {
  if (avatarUrl !== null) {
    return (
      // Plain <img> -- same rationale as the list page's avatar.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={avatarUrl}
        alt=""
        className={styles.avatarLarge}
        width={56}
        height={56}
      />
    );
  }

  return (
    <span className={styles.avatarLargeFallback} aria-hidden="true">
      {initialsOf(name, email)}
    </span>
  );
}

/**
 * Info-grid row. Same shape as the users detail page's `InfoRow`,
 * extended with an optional `linkHref`. When `linkHref` is set, the
 * value is wrapped in a `<Link>` -- used for the "User ID" row that
 * cross-links to the user detail page. Mono is preserved on the
 * link so the ObjectId shape stays readable.
 */
function InfoRow({
  label,
  value,
  mono = false,
  linkHref,
}: {
  readonly label: string;
  readonly value: ReactNode;
  readonly mono?: boolean;
  readonly linkHref?: string;
}) {
  const valueClass = mono ? styles.infoValueMono : styles.infoValue;

  return (
    <div className={styles.infoRow}>
      <dt className={styles.infoLabel}>{label}</dt>
      <dd className={valueClass}>
        {linkHref !== undefined ? (
          <Link href={linkHref} className={styles.infoLink}>
            {value}
          </Link>
        ) : (
          value
        )}
      </dd>
    </div>
  );
}

function VerificationBadge({
  status,
}: {
  readonly status: ProviderVerificationStatus;
}) {
  const className =
    status === 'verified'
      ? styles.verificationBadgeVerified
      : status === 'rejected'
        ? styles.verificationBadgeRejected
        : styles.verificationBadgePending;

  return (
    <span className={`${styles.verificationBadge} ${className}`}>
      {verificationLabel(status)}
    </span>
  );
}

function ProviderStatusBadge({
  status,
}: {
  readonly status: ProviderStatus;
}) {
  const className =
    status === 'active'
      ? styles.statusBadgeActive
      : status === 'paused'
        ? styles.statusBadgePaused
        : styles.statusBadgeSuspended;

  return (
    <span className={`${styles.statusBadge} ${className}`}>
      {providerStatusLabel(status)}
    </span>
  );
}

// -----------------------------------------------------------------------------
// Helpers -- label mapping
// -----------------------------------------------------------------------------

/**
 * Operator-facing label for a verification status. Same vocabulary
 * the list page uses; kept as a local copy rather than extracted
 * because the two surfaces will not always want the same string
 * ("Pending" in a tab strip, "Awaiting review" on a detail badge).
 * If they converge, extract.
 */
function verificationLabel(
  status: ProviderVerificationStatus,
): string {
  if (status === 'verified') {
    return 'Verified';
  }
  if (status === 'rejected') {
    return 'Rejected';
  }
  return 'Pending';
}

/**
 * Operator-facing label for an availability status. Same vocabulary
 * the list page uses.
 */
function providerStatusLabel(status: ProviderStatus): string {
  if (status === 'active') {
    return 'Active';
  }
  if (status === 'paused') {
    return 'Paused';
  }
  return 'Suspended';
}

// -----------------------------------------------------------------------------
// Helpers -- value formatting
// -----------------------------------------------------------------------------

/**
 * Render the services count as a human phrase. `services` is an
 * array of ObjectIds in the wire shape; rendering the raw ids would
 * be noise, and rendering names would need a second lookup. Count
 * only for this slice -- see the file header "SERVICES ARE SHOWN AS
 * A COUNT, NOT A LIST".
 */
function formatServicesCount(count: number): string {
  if (count === 0) {
    return 'None declared';
  }
  if (count === 1) {
    return '1 service';
  }
  return `${count} services`;
}

/**
 * Render the rating. When `ratingCount === 0`, returns "No reviews
 * yet" -- an unreviewed provider is not "rated 0", they simply have
 * no reviews, and the two states must not be conflated in the
 * operator's mental model.
 */
function formatRating(rating: number, ratingCount: number): string {
  if (ratingCount === 0) {
    return 'No reviews yet';
  }
  return `${rating.toFixed(1)} (${ratingCount} review${ratingCount === 1 ? '' : 's'})`;
}

/**
 * Render the service radius. `null` means "use the city's default
 * radius" -- surfaced as text so the operator sees the intent
 * rather than a null.
 */
function formatServiceRadius(km: number | null): string {
  if (km === null) {
    return 'City default';
  }
  return `${km} km`;
}

/**
 * Render the GeoJSON coordinates as "longitude, latitude" in a form
 * that reads as a coordinate pair, not an array. GeoJSON mandates
 * longitude-first; flipping here would silently mislead the
 * operator who copies a coordinate pair into a map tool.
 */
function formatCoordinates(location: AdminProviderView['location']): string {
  const [lng, lat] = location.coordinates;
  return `${lng}, ${lat}`;
}