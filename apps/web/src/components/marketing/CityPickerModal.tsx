'use client';

/**
 * @businessplus/web — CityPickerModal
 *
 * Modal that lets the visitor choose their launch-market city. Writes
 * the selection via the `setCity` Server Action (see
 * `../../lib/actions/city.action.ts`), which persists the `bp_city`
 * cookie, revalidates the layout tree, and redirects to `/` so the
 * edge middleware re-runs on a fresh GET with the new cookie visible.
 *
 * ═════════════════════════════════════════════════════════════════════
 * CONTROLLED COMPONENT — STATE LIVES IN THE PARENT
 * ═════════════════════════════════════════════════════════════════════
 *
 *   This modal is CONTROLLED: the parent owns `open`, this component
 *   reads it as a prop and calls `onOpenChange` to request changes.
 *   The modal does NOT own the open/closed state itself.
 *
 *   Why: the trigger button (in `HeroNav`) and the modal are siblings
 *   that must stay in sync. If the modal owned its own `open` state,
 *   the trigger would need a ref to poke it, and the Escape-key
 *   handler inside the modal would need to reach back out to update
 *   the trigger's `aria-expanded`. Controlled state keeps the source
 *   of truth in one place (the parent) and the sync becomes a
 *   byproduct of React's normal rendering.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY A PORTAL (SAME REASON AS HeroNav'S DRAWER)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The hero section has `overflow: hidden` (to clip the skyline SVG)
 *   and may eventually gain a `transform` or `filter` for animation.
 *   Any of those would break a `position: fixed` child — the modal
 *   would be clipped to the hero's bounding box or positioned relative
 *   to a transformed ancestor instead of the viewport.
 *
 *   `createPortal(..., document.body)` sidesteps the entire class of
 *   bug. The modal is rendered at the top level of the DOM, outside
 *   every transformed ancestor. Its `position: fixed` gets a clean
 *   viewport reference frame.
 *
 *   The portal is guarded by a `mounted` flag because `document` is
 *   undefined during SSR. The modal body itself is never rendered
 *   server-side — `open` is always `false` on the server (there's no
 *   state yet). This is the standard SSR-safe portal pattern, same as
 *   `HeroNav`'s drawer.
 *
 * ═════════════════════════════════════════════════════════════════════
 * SERVER ACTION VIA useTransition
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `setCity` is a Server Action (marked `'use server'` in its own
 *   file). Calling it from this Client Component triggers a network
 *   request to the Next.js server, where the action runs, sets the
 *   cookie, revalidates the layout tree, and calls `redirect('/')`.
 *
 *   `useTransition` wraps that call in a React transition so:
 *
 *     1. `isPending` flips to `true` immediately, and the UI can show
 *        a spinner / disable inputs without blocking.
 *     2. Once the action resolves and the revalidation completes,
 *        `isPending` flips back to `false` and React applies the new
 *        server-rendered content atomically — no flash of stale state.
 *
 *   React 19 (which this project uses) supports async functions inside
 *   `startTransition`. The callback returns a promise that React
 *   tracks; the pending flag remains true until it settles.
 *
 * ═════════════════════════════════════════════════════════════════════
 * NEXT_REDIRECT — WHY THE CATCH BLOCK RE-THROWS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `redirect('/')` inside a Server Action works by THROWING a
 *   special error whose `digest` starts with the literal string
 *   `NEXT_REDIRECT`. Next.js's client runtime intercepts that error
 *   AFTER the Server Action's response comes back and converts it
 *   into a client-side navigation to the target URL.
 *
 *   The interception happens OUTSIDE the caller's code — at the RSC
 *   handler boundary, downstream of the `await setCity(...)` line.
 *   If this component wraps that await in a `try`/`catch` and treats
 *   every caught value as a user-facing error, Next.js never sees the
 *   redirect signal. The result: the modal shows the literal string
 *   `NEXT_REDIRECT` as an error message and the page never navigates.
 *
 *   The Next.js docs are explicit about this ("do not wrap redirect
 *   in try/catch"). But we NEED try/catch here — a network failure or
 *   an invalid slug from a hand-crafted request must surface inline
 *   instead of crashing the page through the error boundary.
 *
 *   The fix: catch, inspect the error, and RE-THROW if it is a
 *   `NEXT_REDIRECT` signal. That hands the error back to Next.js's
 *   handler, which does what it was always going to do — navigate.
 *   Every other error still flows to the inline `setError` path.
 *
 *   `isRedirectError(err)` below is the detector. It matches on the
 *   `digest` field rather than the message because Next.js's message
 *   content is not part of the public contract, but the `digest`
 *   prefix is stable (it is used by Next.js's own internal
 *   `isRedirectError` helper).
 *
 *   The `finally` block that clears `pendingSlug` runs on BOTH paths
 *   (re-throw and inline error), so the spinner never gets stuck on a
 *   discarded option even in the redirect case. In practice the
 *   component unmounts on redirect, but the safety net is free.
 *
 *   The `onOpenChange(false)` after `await setCity(slug)` is
 *   technically unreachable at runtime — `redirect()` throws before
 *   the action returns. It is kept defensively so that if a future
 *   revision of `setCity` ever stops redirecting (e.g. returns a
 *   structured result instead), the modal still closes on success
 *   without a change here.
 *
 * ═════════════════════════════════════════════════════════════════════
 * CURRENT CITY — READ FROM COOKIE, NOT PROP
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The modal highlights the currently-selected city with a checkmark.
 *   To know which city that is, it reads the `bp_city` cookie on mount
 *   and on each `open` toggle.
 *
 *   Reading the cookie directly (rather than asking the parent to pass
 *   `currentSlug`) has one advantage: the modal's props stay minimal
 *   (`open` + `onOpenChange`). No prop drilling for a value that the
 *   browser already has.
 *
 *   The cookie is `httpOnly: false` by design (see `city.action.ts`'s
 *   header) precisely so the client can read it. This is a preference
 *   cookie, not a credential — reading it from JS is safe.
 *
 *   When no cookie exists (fresh visitor before they've picked a city),
 *   `currentSlug` is `null` and no option is highlighted. That's
 *   correct — nothing to indicate yet.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHAT THIS COMPONENT DOES NOT DO
 * ═════════════════════════════════════════════════════════════════════
 *
 *   - No "unsupported city" input. The design lists four launch
 *     markets; a user in Saskatoon still sees the four options and
 *     picks the nearest one, or closes the modal and accepts the
 *     default. A "request your city" flow is a future product
 *     decision, not a UI affordance to invent.
 *   - No search / filter within the list. Four options don't need
 *     one. When the city list grows to 20+, this becomes a
 *     typeahead — a follow-up file, not a change to this one.
 *   - No optimistic update. The cookie write must succeed before
 *     the UI shows the new city; a stale-while-revalidate flow here
 *     would let the user see "Dubai" briefly after picking
 *     "Kathmandu". The 200–500ms wait is acceptable for a
 *     preference change.
 */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useTransition,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';

import { setCity } from '../../lib/actions/city.action';
import { LAUNCH_CITIES } from '../../lib/cities';

import styles from './CityPickerModal.module.css';

// ─────────────────────────────────────────────────────────────────────────────
// Public props
// ─────────────────────────────────────────────────────────────────────────────

export interface CityPickerModalProps {
  /**
   * Whether the modal is currently open. Controlled by the parent —
   * see "CONTROLLED COMPONENT" in the file header.
   */
  readonly open: boolean;

  /**
   * Called when the modal wants to change its `open` state — on
   * backdrop click, Escape key, the close button, or after a
   * successful city selection.
   */
  readonly onOpenChange: (open: boolean) => void;
}

// ─────────────────────────────────────────────────────────────────────────────
// Module-private helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Detect a Next.js redirect signal.
 *
 * `redirect()` from a Server Action throws an object with a `digest`
 * field whose value starts with the literal `NEXT_REDIRECT`. The
 * exact format is `NEXT_REDIRECT;<type>;<url>;<statusCode>;` —
 * matching on the prefix is what Next.js's own internal
 * `isRedirectError` helper does, and it is the documented stable
 * contract (the `message` field is not).
 *
 * Also matches `NEXT_NOT_FOUND` because `notFound()` uses the same
 * mechanism and the same re-throw requirement. If a future Server
 * Action call in this file ever calls `notFound()`, the same re-throw
 * pattern works without a change here.
 *
 * Type-narrowed defensively — a `catch` block's variable is
 * `unknown` and could be anything. Not every thrown value is an
 * `Error`, and not every `Error` has a `digest`.
 */
function isRedirectError(err: unknown): boolean {
  if (err === null || typeof err !== 'object') {
    return false;
  }
  const digest = (err as { digest?: unknown }).digest;
  if (typeof digest !== 'string') {
    return false;
  }
  return digest.startsWith('NEXT_REDIRECT') || digest.startsWith('NEXT_NOT_FOUND');
}

// ─────────────────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────────────────

export function CityPickerModal({ open, onOpenChange }: CityPickerModalProps) {
  const [mounted, setMounted] = useState(false);
  const [currentSlug, setCurrentSlug] = useState<string | null>(null);
  const [pendingSlug, setPendingSlug] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  // Portal requires `document` — only available after mount.
  useEffect(() => {
    setMounted(true);
  }, []);

  // Read the current city slug from the cookie each time the modal
  // opens. See "CURRENT CITY" in the file header.
  useEffect(() => {
    if (!open) {
      return;
    }
    const match = document.cookie.match(/(?:^|;\s*)bp_city=([^;]+)/);
    setCurrentSlug(match?.[1] !== undefined ? decodeURIComponent(match[1]) : null);
    setError(null);
    setPendingSlug(null);
  }, [open]);

  // Close handler — blocked while a transition is in flight so the
  // user can't dismiss the modal mid-action and leave the cookie
  // write racing against an unmounted tree.
  const close = useCallback(() => {
    if (isPending) {
      return;
    }
    onOpenChange(false);
  }, [isPending, onOpenChange]);

  // Escape closes.
  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        close();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, close]);

  // Body scroll lock while open.
  useEffect(() => {
    if (!open) {
      return;
    }
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  // Move focus into the dialog on open.
  useEffect(() => {
    if (!open) {
      return;
    }
    closeButtonRef.current?.focus();
  }, [open]);

  // Simple focus trap — same pattern as `HeroNav`'s drawer.
  const handleDialogKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.key !== 'Tab') {
        return;
      }
      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      );
      if (!focusable || focusable.length === 0) {
        return;
      }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const active = document.activeElement;

      if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    },
    [],
  );

  // Select a city — calls the Server Action inside a transition.
  //
  // See "NEXT_REDIRECT — WHY THE CATCH BLOCK RE-THROWS" in the file
  // header for the full rationale. The short version: `setCity`
  // internally calls `redirect('/')`, which throws a special
  // `NEXT_REDIRECT` error. Next.js intercepts that error at the RSC
  // handler boundary to trigger navigation — but only if the caller
  // doesn't swallow it first. So the catch block detects and re-throws
  // the redirect signal, and handles everything else inline.
  const handleSelect = useCallback(
    (slug: string) => {
      if (isPending) {
        return;
      }
      setPendingSlug(slug);
      setError(null);

      startTransition(async () => {
        try {
          await setCity(slug);
          // Unreachable at runtime — `setCity` always redirects, and
          // `redirect()` throws before the action returns. Kept so
          // that if a future revision of `setCity` ever stops
          // redirecting, the modal still closes cleanly on success.
          onOpenChange(false);
        } catch (err) {
          // Hand the redirect/notFound signal back to Next.js. This
          // re-throw is what makes the navigation actually happen —
          // see the file header section "NEXT_REDIRECT".
          if (isRedirectError(err)) {
            throw err;
          }
          setError(
            err instanceof Error
              ? err.message
              : 'Could not change city. Please try again.',
          );
        } finally {
          // Runs on both paths (re-throw and inline error). The
          // component unmounts on redirect, but keeping this
          // unconditional means the spinner can never get stuck if
          // the redirect is ever replaced by a structured return.
          setPendingSlug(null);
        }
      });
    },
    [isPending, onOpenChange],
  );

  if (!mounted || !open) {
    return null;
  }

  return createPortal(
    <div className={styles.layer} role="presentation">
      {/* Backdrop — clickable to close. aria-hidden because it's
          purely decorative; the close button is the accessible exit. */}
      <div className={styles.backdrop} onClick={close} aria-hidden="true" />

      <div
        ref={dialogRef}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="city-picker-title"
        onKeyDown={handleDialogKeyDown}
      >
        <header className={styles.header}>
          <h2 id="city-picker-title" className={styles.title}>
            Choose your city
          </h2>
          <button
            ref={closeButtonRef}
            type="button"
            className={styles.close}
            onClick={close}
            disabled={isPending}
            aria-label="Close"
          >
            <CloseIcon />
          </button>
        </header>

        <p className={styles.subtitle}>
          We&rsquo;ll show services and providers available in the city you pick.
        </p>

        <ul className={styles.list}>
          {LAUNCH_CITIES.map((city) => {
            const isCurrent = city.slug === currentSlug;
            const isThisPending = pendingSlug === city.slug;

            return (
              <li key={city.slug}>
                <button
                  type="button"
                  className={`${styles.option} ${
                    isCurrent ? styles.optionCurrent : ''
                  }`}
                  onClick={() => handleSelect(city.slug)}
                  disabled={isPending}
                  aria-current={isCurrent ? 'true' : undefined}
                >
                  <span className={styles.optionText}>
                    <span className={styles.optionName}>{city.name}</span>
                    <span className={styles.optionCountry}>{city.countryCode}</span>
                  </span>
                  <span className={styles.optionIndicator} aria-hidden="true">
                    {isThisPending ? (
                      <SpinnerIcon />
                    ) : isCurrent ? (
                      <CheckIcon />
                    ) : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>

        {error !== null && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
      </div>
    </div>,
    document.body,
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Inline icons (Lucide paths, MIT)
// ─────────────────────────────────────────────────────────────────────────────

function CloseIcon() {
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
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

/**
 * Simple 3/4-arc spinner. The arc's `stroke-dasharray` creates the
 * gap; rotation is applied via CSS (see `.spinner` in the module)
 * so the `prefers-reduced-motion` override can disable the animation
 * without changing the SVG structure.
 */
function SpinnerIcon() {
  return (
    <svg
      className={styles.spinner}
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" opacity="0.25" />
      <path d="M21 12a9 9 0 0 0-9-9" />
    </svg>
  );
}