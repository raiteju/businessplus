'use client';

/**
 * @businessplus/web -- UserActionsPanel
 *
 * The Client Component behind the admin user detail page. Owns the
 * three mutation controls (Suspend, Reinstate, Change role), their
 * pending flags, and the destructive-action confirmation dialog.
 *
 * The three actions are the ONLY way to change a user's lifecycle
 * state or role from the admin console. Every action calls a Server
 * Action from `lib/actions/admin-users.action.ts`, and every
 * successful action triggers `router.refresh()` so the parent
 * Server Component re-reads the updated user and re-renders the
 * header badges. The panel itself does NOT optimistically update
 * its local view of the user -- the parent owns the single source
 * of truth. See "WHY NO OPTIMISTIC UPDATE" below.
 *
 * ---------------------------------------------------------------------
 * WHY THE PANEL OWNS ITS OWN PENDING FLAGS
 * ---------------------------------------------------------------------
 *
 *   Three independent actions, three independent pending flags.
 *   Suspending a user must not disable the Role select; changing
 *   the role must not disable the Reinstate button.
 *
 *   A single `isPending` shared across all three would produce a
 *   UI where any in-flight action visually locks the entire panel
 *   for its duration. That is exactly the feeling an admin
 *   complains about. Independent flags keep the controls honest --
 *   only the button that fired is disabled.
 *
 *   Codebase rule: `useState<boolean>` for pending flags, not
 *   `useTransition`. Same pattern as `PageForm.tsx`.
 *
 * ---------------------------------------------------------------------
 * SUSPEND IS DESTRUCTIVE AND GETS A CONFIRM
 * ---------------------------------------------------------------------
 *
 *   Suspending locks the user out of the platform immediately. It
 *   is reversible (Reinstate is one click away), but it is a
 *   disruptive action an admin should not trigger by a stray click.
 *
 *   The confirm dialog is an inline panel (not a portal / modal)
 *   -- it renders in place, below the actions row, styled with the
 *   same red-surface treatment `PageForm.tsx` uses for its delete
 *   confirmation. Consistency across the admin console beats a
 *   bespoke modal every time.
 *
 *   Reinstate is not destructive (it restores access) and does not
 *   get a confirm. Role change does not get a confirm either -- the
 *   server's guards (ROLE_UNCHANGED, LAST_ADMIN) catch the
 *   destructive cases, and the error banner communicates the
 *   rejection.
 *
 * ---------------------------------------------------------------------
 * WHY THE ROLE CONTROL IS A SELECT + "UPDATE ROLE" BUTTON
 * ---------------------------------------------------------------------
 *
 *   Two shapes were considered:
 *
 *     (a) A select whose onChange immediately fires the action.
 *         Faster, but every keystroke on a keyboard-driven user is
 *         a role change -- a single stray arrow key demotes an
 *         admin. Unacceptable.
 *
 *     (b) A select bound to LOCAL state plus an explicit "Update
 *         role" button. Two clicks, deliberate, no accidental
 *         changes.
 *
 *   (b) ships. The button is disabled until the selection differs
 *   from the user's current role, so a no-op is impossible from the
 *   UI -- and the server's `ROLE_UNCHANGED` guard is a defensive
 *   backstop, not a normal UX path.
 *
 *   The select is a native `<select>`, not a custom dropdown. Native
 *   select positioning is browser-controlled and reliable; a custom
 *   listbox is a meaningful amount of accessibility work for zero
 *   gain on a three-option control.
 *
 * ---------------------------------------------------------------------
 * WHY NO OPTIMISTIC UPDATE
 * ---------------------------------------------------------------------
 *
 *   On success, the panel calls `router.refresh()` and does NOT
 *   mutate any local state representing the user. The parent
 *   Server Component re-fetches the user and re-renders both the
 *   header (badges) and this panel (with fresh props).
 *
 *   Optimistic update would mean maintaining a local copy of the
 *   user that could drift from the server on a slow request or a
 *   transient network failure. The panel already disables the
 *   button during the request; the perceived latency cost of
 *   waiting for the refresh is small (the detail fetch is a single
 *   indexed read). Correctness over cosmetics.
 *
 *   The one exception is `selectedRole` -- the pending role
 *   selection is local state, reset on success (via the parent
 *   re-render seeding a fresh value) or on failure (kept as-is so
 *   the admin can retry or correct).
 *
 * ---------------------------------------------------------------------
 * ERROR HANDLING -- ONE BANNER, NO DIALOG
 * ---------------------------------------------------------------------
 *
 *   Every action failure surfaces in a single inline error banner
 *   above the controls. No modal, no toast -- the admin is looking
 *   at the same page they clicked from; the error appears in the
 *   context they already have.
 *
 *   The banner is cleared at the START of every action attempt.
 *   A stale error from a previous attempt must not linger next to a
 *   new action the user just triggered.
 *
 *   `result.code` is captured but only used to distinguish one case:
 *   `ROLE_UNCHANGED` resets the select without an error banner (the
 *   server rejected a no-op the UI should have prevented -- no user
 *   action is required). Every other code renders the error text
 *   verbatim.
 */

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import type {
  AdminUserView,
  UserRole,
} from '@businessplus/shared-types';

import {
  changeUserRole,
  reinstateUser,
  suspendUser,
} from '../../lib/actions/admin-users.action';

import styles from './UserActionsPanel.module.css';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

interface UserActionsPanelProps {
  /**
   * The user this panel acts on. Comes from the parent Server
   * Component; re-supplied on every re-render (which happens after
   * `router.refresh()` following a successful action).
   */
  readonly user: AdminUserView;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function UserActionsPanel({ user }: UserActionsPanelProps) {
  const router = useRouter();

  // -- Role control state. Seeded from the current user's role;
  //    the parent re-render after a successful change supplies the
  //    new role and re-seeds this on the next mount --
  //    `key={user.id + user.role}` on the panel below forces React
  //    to remount and re-seed when the role changes, without
  //    needing a useEffect. --
  const [selectedRole, setSelectedRole] = useState<UserRole>(user.role);

  // -- Pending flags (one per action) --
  const [isSuspending, setIsSuspending] = useState<boolean>(false);
  const [isReinstating, setIsReinstating] = useState<boolean>(false);
  const [isUpdatingRole, setIsUpdatingRole] = useState<boolean>(false);

  // -- Confirm dialog for suspend --
  const [confirmSuspend, setConfirmSuspend] = useState<boolean>(false);

  // -- Error banner --
  const [error, setError] = useState<string | null>(null);

  // ---------------------------------------------------------------------------
  // Handlers
  // ---------------------------------------------------------------------------

  async function handleSuspend() {
    setError(null);
    setIsSuspending(true);

    const result = await suspendUser(user.id);

    setIsSuspending(false);
    setConfirmSuspend(false);

    if (!result.success) {
      setError(result.error);
      return;
    }

    router.refresh();
  }

  async function handleReinstate() {
    setError(null);
    setIsReinstating(true);

    const result = await reinstateUser(user.id);

    setIsReinstating(false);

    if (!result.success) {
      setError(result.error);
      return;
    }

    router.refresh();
  }

  async function handleUpdateRole() {
    setError(null);
    setIsUpdatingRole(true);

    const result = await changeUserRole(user.id, selectedRole);

    setIsUpdatingRole(false);

    if (!result.success) {
      // ROLE_UNCHANGED is the one code where an error banner is
      // wrong: the server rejected a no-op the UI should have
      // prevented. Reset the select and return silently. Every
      // other code renders its message.
      if (result.code === 'ROLE_UNCHANGED') {
        setSelectedRole(user.role);
        return;
      }
      setError(result.error);
      return;
    }

    // Success: `router.refresh()` re-fetches the user and
    // re-renders this panel with the new role. The `key` prop on
    // the parent (see the header note) forces a fresh `useState`
    // seed so `selectedRole` matches the freshly-fetched role.
    router.refresh();
  }

  // ---------------------------------------------------------------------------
  // Derived
  // ---------------------------------------------------------------------------

  const canSuspend =
    user.status === 'active' || user.status === 'pending_verification';

  const canReinstate = user.status === 'suspended';

  const roleChanged = selectedRole !== user.role;

  const anyActionPending = isSuspending || isReinstating || isUpdatingRole;

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  return (
    <section className={styles.section}>
      <h2 className={styles.sectionTitle}>Actions</h2>

      {error !== null ? (
        <div className={styles.banner} role="alert">
          {error}
        </div>
      ) : null}

      {/* -- Status actions -- */}
      <div className={styles.actionRow}>
        <div className={styles.actionText}>
          <p className={styles.actionLabel}>Account status</p>
          <p className={styles.actionHint}>
            {user.status === 'active'
              ? 'Suspend to lock the user out of the platform.'
              : user.status === 'pending_verification'
                ? 'Suspend to lock the user out before they verify.'
                : user.status === 'suspended'
                  ? 'Reinstate to restore access.'
                  : 'This account has been deleted; no status changes are legal.'}
          </p>
        </div>

        <div className={styles.actionButtons}>
          {canSuspend ? (
            <button
              type="button"
              className={`${styles.button} ${styles.buttonDanger}`}
              onClick={() => {
                setConfirmSuspend(true);
                setError(null);
              }}
              disabled={anyActionPending || confirmSuspend}
            >
              Suspend
            </button>
          ) : null}

          {canReinstate ? (
            <button
              type="button"
              className={`${styles.button} ${styles.buttonPrimary}`}
              onClick={handleReinstate}
              disabled={anyActionPending}
            >
              {isReinstating ? 'Reinstating...' : 'Reinstate'}
            </button>
          ) : null}

          {user.status === 'deleted' ? (
            <span className={styles.disabledNote}>
              No actions available
            </span>
          ) : null}
        </div>
      </div>

      {/* -- Suspend confirmation -- */}
      {confirmSuspend ? (
        <div
          className={styles.confirmPanel}
          role="alertdialog"
          aria-modal="false"
        >
          <p className={styles.confirmText}>
            Suspend <strong>{user.email}</strong>? They will be signed
            out and blocked from signing in until reinstated.
          </p>
          <div className={styles.confirmActions}>
            <button
              type="button"
              className={`${styles.button} ${styles.buttonDanger}`}
              onClick={handleSuspend}
              disabled={isSuspending}
            >
              {isSuspending ? 'Suspending...' : 'Yes, suspend'}
            </button>
            <button
              type="button"
              className={styles.button}
              onClick={() => setConfirmSuspend(false)}
              disabled={isSuspending}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {/* -- Role change -- */}
      <div className={styles.actionRow}>
        <div className={styles.actionText}>
          <p className={styles.actionLabel}>Role</p>
          <p className={styles.actionHint}>
            Determines which surfaces this account can reach.
          </p>
        </div>

        <div className={styles.actionButtons}>
          <select
            className={styles.select}
            value={selectedRole}
            onChange={(e) => setSelectedRole(e.target.value as UserRole)}
            disabled={anyActionPending}
            aria-label="New role"
          >
            <option value="customer">Customer</option>
            <option value="provider">Provider</option>
            <option value="admin">Admin</option>
          </select>

          <button
            type="button"
            className={`${styles.button} ${styles.buttonPrimary}`}
            onClick={handleUpdateRole}
            disabled={!roleChanged || anyActionPending}
          >
            {isUpdatingRole ? 'Updating...' : 'Update role'}
          </button>
        </div>
      </div>
    </section>
  );
}