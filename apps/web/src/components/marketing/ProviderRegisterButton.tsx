'use client';

/**
 * @businessplus/web -- provider-register button
 *
 * Client Component that opens the shared auth modal in provider-
 * register mode. Used on the `/become-a-provider` marketing page as
 * every CTA on that page -- hero, pricing card, and final band -- so
 * the modal is reached through one consistent, typed path.
 *
 * ---------------------------------------------------------------------
 * WHY A DEDICATED COMPONENT
 * ---------------------------------------------------------------------
 *
 *   The `useAuthModal()` hook can only be called from a Client
 *   Component. The `/become-a-provider` page is a Server Component
 *   (static copy, no interactivity, zero JS shipped). That leaves
 *   one small island of client-side behavior -- the CTA -- which
 *   this file provides.
 *
 *   Inlining the hook in three separate buttons inside the page
 *   would require the page itself to be a Client Component, which
 *   would bundle the entire marketing copy into the JS payload.
 *   Extracting the button keeps the boundary at exactly the
 *   interactive surface.
 *
 * ---------------------------------------------------------------------
 * STYLING -- OWNED BY THE CONSUMER
 * ---------------------------------------------------------------------
 *
 *   `className` is a required prop. The button renders a bare
 *   `<button type="button">` with the class the caller provides.
 *   No internal stylesheet.
 *
 *   Rationale: the same button is rendered in three different visual
 *   contexts on the same page (hero CTA on white, pricing CTA inside
 *   a card, CTA on a blue final band). Each context needs a different
 *   look. A `variant` enum here would either not cover all three or
 *   would silently drift from the page's design tokens the moment a
 *   designer tweaks one of them.
 *
 *   The page's `page.module.css` owns the button classes. This
 *   component is a behavior wrapper, not a design system primitive.
 *   If it later gets reused across pages with shared styling needs,
 *   promote it to accept a `variant` prop with its own module.
 *
 * ---------------------------------------------------------------------
 * `type="button"` -- MANDATORY
 * ---------------------------------------------------------------------
 *
 *   The default `type` for a `<button>` inside a form is `"submit"`.
 *   If this component is ever rendered inside a form (e.g. a future
 *   newsletter signup in the footer), an unset type would trigger
 *   form submission on click. `type="button"` is explicit and safe
 *   everywhere.
 *
 *   Same rule already applied in `AuthModal.tsx`'s close button and
 *   `QuotationCard.tsx`'s action buttons.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DELIBERATELY DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No loading state. Opening the modal is synchronous -- it sets
 *     three pieces of Context state and mounts the modal. There is no
 *     async boundary, so no pending flag is needed.
 *
 *   - No `disabled` prop. The trigger is always actionable. If a
 *     future page needs to gate the CTA (e.g. "registrations closed"),
 *     add the prop at that time rather than speculating now.
 *
 *   - No icon. Iconography is a design decision per context; the
 *     consumer can wrap the label in whatever markup it needs. An
 *     `<svg>` slot prop here would complicate the API for a benefit
 *     that has not materialized.
 */

import { useAuthModal } from './AuthModalProvider';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

interface ProviderRegisterButtonProps {
  /**
   * Button text. Passed by the consumer so the three CTAs on the
   * provider page can carry different copy ("Start earning now",
   * "Create your free account", etc.) without three separate
   * components.
   */
  readonly label: string;

  /**
   * Class from the consumer's CSS module. Required -- the consumer
   * owns the visual treatment (see "STYLING" in the file header).
   */
  readonly className: string;

  /**
   * Optional ARIA label override. Defaults to `label` (the button's
   * visible text). Set this only when the visible label alone would
   * be ambiguous to a screen reader -- e.g. a repeated "Start earning"
   * that appears three times on the same page.
   */
  readonly ariaLabel?: string;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function ProviderRegisterButton({
  label,
  className,
  ariaLabel,
}: ProviderRegisterButtonProps) {
  const { openProviderRegister } = useAuthModal();

  return (
    <button
      type="button"
      onClick={openProviderRegister}
      className={className}
      aria-label={ariaLabel ?? label}
    >
      {label}
    </button>
  );
}