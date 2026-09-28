'use client';

/**
 * @businessplus/web - shared notification bell
 *
 * The bell icon + dropdown, extracted from the two header files
 * (ProviderHeader.tsx and MarketingHeader.tsx) where it was
 * duplicated per handoff Known Issue A. Both headers now render
 * this component; the surrounding chrome is all that differs.
 *
 * ---------------------------------------------------------------------
 * CONTROLLED -- isOpen IS A PROP
 * ---------------------------------------------------------------------
 *
 *   The bell itself does NOT own its open/closed state. The parent
 *   owns it. Why: the provider header enforces a single-dropdown
 *   invariant with a state union ('bell' | 'avatar' | null), not two
 *   independent booleans (handoff decision 246). A self-managing
 *   bell would break that invariant.
 *
 *   Parent provides:
 *     isOpen      -- the current state of THIS bell
 *     onToggle    -- called when the trigger button is clicked
 *     onClose     -- called on outside-click, Escape, and after
 *                    any action inside the dropdown completes
 *
 *   The bell owns everything else: the wrapper ref, the outside-click
 *   listener, the Escape listener, the notification-click action
 *   chain, and the mark-all-read action chain.
 *
 * ---------------------------------------------------------------------
 * VARIANTS -- WHY TWO STYLES, NOT ONE
 * ---------------------------------------------------------------------
 *
 *   The bell appears in two visually distinct contexts:
 *
 *     provider  -- the provider header is white; the bell icon is
 *                  dark grey, the badge is red, the trigger is a
 *                  40x40 tile.
 *
 *     marketing -- the marketing utility strip is primary-blue; the
 *                  bell icon and badge are both white, and the
 *                  trigger is a 32x32 tile.
 *
 *   Same behaviour, different surface. A `variant` prop switches
 *   class names and the empty-state body copy; everything else is
 *   shared.
 *
 * ---------------------------------------------------------------------
 * CLICK FLOW -- MARK READ, THEN NAVIGATE
 * ---------------------------------------------------------------------
 *
 *   Clicking a notification:
 *
 *     1. Close the dropdown immediately (perceived responsiveness).
 *     2. Fire markNotificationsRead([id]) -- errors swallowed.
 *     3. If deepLink is a non-empty string, navigate with
 *        `window.location.href` -- a FULL page load, bypassing the
 *        Router Cache, so the destination renders with the fresh
 *        unread count.
 *        If deepLink is null (informational notification with no
 *        meaningful destination), call `router.refresh()` -- the
 *        badge updates, no navigation.
 *
 *   Navigation is the user's actual goal. A failed mark-read is
 *   non-fatal -- the notification will simply appear unread on the
 *   next render. Same posture as the original implementations.
 *
 * ---------------------------------------------------------------------
 * EMPTY-STATE COPY VARIES BY VARIANT
 * ---------------------------------------------------------------------
 *
 *   The two surfaces address different audiences:
 *
 *     provider  -- "New leads, quotations, and updates will show up
 *                  here."  (leads-first)
 *
 *     marketing -- "New quotations, replies, and updates will show up
 *                  here."  (customer-first)
 *
 *   Both are correct for their context; a single generic line would
 *   read wrong on at least one of the two surfaces.
 *
 * ---------------------------------------------------------------------
 * OUTSIDE-CLICK AND ESCAPE ARE COMPONENT-OWNED
 * ---------------------------------------------------------------------
 *
 *   The wrapper ref lives inside this component, so the outside-click
 *   detection has to as well. When a click lands outside the wrapper
 *   (including on the sibling avatar trigger, when there is one), the
 *   component calls `onClose`. The parent does not need its own
 *   listeners for the bell.
 *
 * ---------------------------------------------------------------------
 * VIEW-ALL FOOTER LINK -- viewAllHref
 * ---------------------------------------------------------------------
 *
 *   When `viewAllHref` is a non-empty string, the footer renders an
 *   additional "View all notifications" link pointing at that URL.
 *   The two role surfaces have different inbox URLs:
 *
 *     provider  -> /provider/notifications
 *     marketing -> /notifications
 *
 *   The bell does not know or care which it received; it renders the
 *   link it was handed. Header components supply the role-specific
 *   href. When `viewAllHref` is absent or null, no link is rendered
 *   and the footer keeps its original "Mark all as read"-only shape.
 *
 *   WHY AN ANCHOR, NOT A BUTTON
 *
 *   "Mark all as read" is a `<button>` because it fires a Server
 *   Action and the user stays on the page. "View all notifications"
 *   is an `<a>` because it is navigation -- the browser handles it.
 *   No onClick handler is attached: calling `onClose()` before the
 *   navigation commits would flash the dropdown closed before the
 *   new page paints, which reads as a glitch. The dropdown simply
 *   unmounts as the destination page mounts.
 *
 *   WHY THE FOOTER RENDERS WHEN EITHER CONDITION IS TRUE
 *
 *   The footer used to render only when `hasUnread` was true, because
 *   its sole child was "Mark all as read". Now it renders whenever
 *   there is a "Mark all as read" button OR a "View all" link to
 *   show. A user with zero unread items and a `viewAllHref` still
 *   gets the "View all" exit -- otherwise a fully-read inbox would
 *   be a dead end inside the dropdown.
 *
 * ---------------------------------------------------------------------
 * IMPORTS
 * ---------------------------------------------------------------------
 *
 *   `markNotificationsRead` is a Server Action -- imported from
 *   `lib/actions/notification.action`.
 *   `formatDateTime` is the shared absolute-timestamp helper --
 *   imported from `lib/format`. Keeping it shared means the format
 *   cannot drift between this component and the lists that also use
 *   it (provider leads, customer jobs, provider quotations).
 */

import { useCallback, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';

import type { Notification } from '@businessplus/shared-types';

import { markNotificationsRead } from '../../lib/actions/notification.action';
import { formatDateTime } from '../../lib/format';

import styles from './NotificationBell.module.css';

// -----------------------------------------------------------------------------
// Public types
// -----------------------------------------------------------------------------

/**
 * Which surface this bell is rendering on. Drives two style branches
 * (button + badge) and the empty-state body copy. Everything else is
 * identical between the two.
 */
export type NotificationBellVariant = 'provider' | 'marketing';

// -----------------------------------------------------------------------------
// Public props
// -----------------------------------------------------------------------------

export interface NotificationBellProps {
  /**
   * `'provider'` renders the dark-on-white trigger used in the
   * provider header. `'marketing'` renders the white-on-blue trigger
   * used in the marketing header's utility strip.
   */
  readonly variant: NotificationBellVariant;

  /**
   * Is THIS bell's dropdown currently open? The parent owns this
   * value so it can enforce a one-dropdown-at-a-time invariant with
   * the sibling avatar menu.
   */
  readonly isOpen: boolean;

  /**
   * Called when the trigger button is clicked. The parent decides
   * whether toggling the bell should close the avatar (and vice
   * versa) by mutating its own state union.
   */
  readonly onToggle: () => void;

  /**
   * Called when the bell should close WITHOUT the trigger being
   * clicked -- outside-click, Escape, or after an in-dropdown
   * action completes. The parent sets its `isOpen` prop to `false`
   * in response.
   */
  readonly onClose: () => void;

  /**
   * Unread count. Drives the badge (nothing rendered at 0) and the
   * "Mark all as read" footer (nothing rendered at 0).
   */
  readonly unreadCount: number;

  /**
   * The notifications to render in the dropdown list. Slicing to the
   * "most recent N" is the layout's job (the parent passes an
   * already-limited list); this component renders all of them.
   */
  readonly notifications: readonly Notification[];

  /**
   * Destination for a "View all notifications" footer link. When
   * absent, null, or empty, no link is rendered and the footer keeps
   * its original "Mark all as read"-only shape.
   *
   * The two role surfaces pass different hrefs:
   *   provider  -> /provider/notifications
   *   marketing -> /notifications
   *
   * See "VIEW-ALL FOOTER LINK" in the file header for why the
   * component does not default this value.
   */
  readonly viewAllHref?: string | null;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function NotificationBell({
  variant,
  isOpen,
  onToggle,
  onClose,
  unreadCount,
  notifications,
  viewAllHref,
}: NotificationBellProps) {
  const router = useRouter();

  const wrapperRef = useRef<HTMLDivElement>(null);

  // -- Outside-click + Escape -- close this bell via onClose. --

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node;
      const inside = wrapperRef.current?.contains(target) === true;
      if (!inside) {
        onClose();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  // -- Click a notification: close, mark read, navigate. --

  const handleNotificationClick = useCallback(
    async (notification: Notification): Promise<void> => {
      onClose();

      try {
        await markNotificationsRead([notification.id]);
      } catch {
        // Non-fatal -- the navigation is what the user actually
        // cares about. The badge will catch up on the next render.
      }

      if (
        notification.deepLink !== null &&
        notification.deepLink.length > 0
      ) {
        // Full page load -- bypasses the Router Cache so the
        // destination renders with the fresh unread count.
        window.location.href = notification.deepLink;
      } else {
        // No meaningful destination -- refresh in place. The badge
        // updates; the user stays where they are.
        router.refresh();
      }
    },
    [onClose, router],
  );

  // -- Mark all as read: fire the action, close, refresh. --

  const handleMarkAllRead = useCallback(async (): Promise<void> => {
    try {
      await markNotificationsRead();
    } catch {
      // Non-fatal -- same posture as a single click.
    }
    onClose();
    router.refresh();
  }, [onClose, router]);

  // -- Derived --

  const hasUnread = unreadCount > 0;
  const badgeText = unreadCount > 99 ? '99+' : String(unreadCount);

  const hasViewAll =
    viewAllHref !== undefined &&
    viewAllHref !== null &&
    viewAllHref.length > 0;

  const showFooter = hasUnread || hasViewAll;

  const wrapperClass = styles.wrapper;
  const buttonClass =
    variant === 'provider'
      ? `${styles.button} ${styles.buttonProvider}`
      : `${styles.button} ${styles.buttonMarketing}`;
  const badgeClass =
    variant === 'provider'
      ? `${styles.badge} ${styles.badgeProvider}`
      : `${styles.badge} ${styles.badgeMarketing}`;

  const emptyBody =
    variant === 'provider'
      ? 'New leads, quotations, and updates will show up here.'
      : 'New quotations, replies, and updates will show up here.';

  return (
    <div ref={wrapperRef} className={wrapperClass}>
      <button
        type="button"
        onClick={onToggle}
        className={buttonClass}
        aria-label={
          hasUnread
            ? `Notifications (${unreadCount} unread)`
            : 'Notifications'
        }
        aria-haspopup="menu"
        aria-expanded={isOpen}
      >
        <BellIcon />
        {hasUnread && (
          <span className={badgeClass} aria-hidden="true">
            {badgeText}
          </span>
        )}
      </button>

      {isOpen && (
        <div
          className={styles.dropdown}
          role="menu"
          aria-label="Notifications"
        >
          <div className={styles.header}>
            <span className={styles.title}>Notifications</span>
            {hasUnread && (
              <span className={styles.count}>{unreadCount} new</span>
            )}
          </div>

          {notifications.length === 0 ? (
            <div className={styles.empty}>
              <p className={styles.emptyTitle}>
                You&rsquo;re all caught up
              </p>
              <p className={styles.emptyBody}>{emptyBody}</p>
            </div>
          ) : (
            <ul className={styles.list}>
              {notifications.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    className={styles.item}
                    onClick={() => {
                      void handleNotificationClick(n);
                    }}
                    role="menuitem"
                  >
                    <span className={styles.itemTitle}>{n.title}</span>
                    <span className={styles.itemBody}>{n.body}</span>
                    <span className={styles.itemTime}>
                      {formatDateTime(n.createdAt)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {showFooter && (
            <div className={styles.footer}>
              {hasUnread && (
                <button
                  type="button"
                  className={styles.footerButton}
                  onClick={() => {
                    void handleMarkAllRead();
                  }}
                >
                  Mark all as read
                </button>
              )}
              {hasViewAll && (
                <a
                  href={viewAllHref ?? undefined}
                  className={styles.viewAllLink}
                >
                  View all notifications
                </a>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Icons
// -----------------------------------------------------------------------------

function BellIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
  );
}