/**
 * @businessplus/web — quote request submit form
 *
 * The interactive form on `/cart/submit`. Renders the address picker
 * (with inline add and delete), the optional customer note, and the
 * Submit button. On success it swaps to an inline confirmation view
 * showing the customer's `refNumber`.
 *
 * ═════════════════════════════════════════════════════════════════════
 * SCOPE — WHAT THIS COMPONENT OWNS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Owns:
 *     - Address selection (radio list, filtered to the cart's city)
 *     - Inline "add a new address" form
 *     - Inline "delete this address" flow with per-row confirm
 *     - Customer note field (optional, capped at 1000 chars)
 *     - Submit / pending state
 *     - Field-level + general error rendering for all three forms
 *     - Success confirmation view (refNumber + "View my jobs" CTA)
 *
 *   Does NOT own:
 *     - Fetching addresses. The Server Component does that and passes
 *       them down as a prop.
 *     - Reading the cart. The Server Component passes `cartCityId`.
 *     - Redirect after success. The success view replaces the form
 *       inline — see "SUCCESS — INLINE, NOT NAVIGATE" below.
 *
 * ═════════════════════════════════════════════════════════════════════
 * INLINE ADDRESS MANAGEMENT — ADD AND DELETE ON THE SUBMIT PAGE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Address management lives where customers USE their addresses,
 *   not on a separate account page. Same pattern as Amazon,
 *   Thumbtack, Angi, TaskRabbit — the checkout/submit screen is the
 *   only place an address needs to be added or removed.
 *
 *   Two flows, both inline, both documented below:
 *
 *     ADD    — a "+ Add a new address" button below the radio list
 *              reveals a white sub-card with the create form. See
 *              "INLINE ADDRESS FORM" further down.
 *
 *     DELETE — a small × button on the right of each address row.
 *              Clicking × swaps the button for a "Cancel / Delete"
 *              confirm pair ON THE SAME ROW. Nothing else moves.
 *              See "INLINE DELETE FLOW" below.
 *
 * ═════════════════════════════════════════════════════════════════════
 * INLINE DELETE FLOW — WHY THE CONFIRM LIVES ON THE ROW
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Deleting an address is destructive and irreversible. It deserves
 *   a confirmation. But the pattern we chose — per-row inline
 *   confirm, not a modal — is deliberate:
 *
 *     1. A confirm modal on a commit screen is jarring. It steals
 *        focus, adds a backdrop, and requires the customer to
 *        navigate a new layer for what is a small decision.
 *
 *     2. The scope of the confirmation is inherently local — "delete
 *        THIS address" — so the confirmation should be local too.
 *        Rendering it on the row makes the target unambiguous.
 *
 *     3. The customer can abandon by clicking another row's × (which
 *        moves the confirm there), by clicking outside (which
 *        reverts), or by clicking Cancel. No lost context.
 *
 *   Only one row can be in the confirming state at a time. Clicking
 *   a second row's × moves the confirm — it doesn't stack.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY THE × BUTTON SITS OUTSIDE THE ROW'S <label>
 * ═════════════════════════════════════════════════════════════════════
 *
 *   In the previous revision, each address row was a single `<label>`
 *   wrapping both the radio input and the address summary. That was
 *   correct for a pure-selection row — clicking anywhere on the row
 *   selects the radio, because browsers forward label clicks to
 *   their contained input.
 *
 *   Adding a × button INSIDE that label would be a bug: clicking
 *   the × would also toggle the radio. Every delete click would
 *   select the row it was deleting.
 *
 *   So the row structure is now:
 *
 *     <div class="addressRow">
 *       <label class="addressOption">   ← clickable: selects radio
 *         <input type="radio" ... />
 *         <AddressSummary />
 *       </label>
 *       <div class="addressActions">    ← sibling of the label
 *         <button>×</button>
 *         --OR--
 *         <button>Cancel</button>
 *         <button>Delete</button>
 *       </div>
 *     </div>
 *
 *   The label keeps its full-row click target for selection. The
 *   actions column is a sibling, so clicking × never touches the
 *   radio.
 *
 * ═════════════════════════════════════════════════════════════════════
 * AUTO-RESELECT AFTER DELETE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   After a successful delete:
 *
 *     - The address is removed from the local list.
 *     - If it was the SELECTED address, `setAddressId(null)` clears
 *       the selection.
 *     - The `useEffect` (see "DEFAULT SELECTION" below) then picks
 *       the next default (or the first usable) from what remains.
 *     - If it was the customer's LAST address, `hasNoUsableAddresses`
 *       flips to true and the add-address form auto-opens with the
 *       empty-state message.
 *
 *   No dead selection. No manual reselect. The state machine handles
 *   every case.
 *
 * ═════════════════════════════════════════════════════════════════════
 * DEFAULT SELECTION — WHY A `useEffect`, NOT JUST `useState`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The customer's default address (or the first usable one) should
 *   be preselected. The naive pattern —
 *
 *       const [addressId, setAddressId] = useState(defaultAddress?.id ?? null);
 *
 *   — only works when `addresses` is populated on the FIRST render.
 *   Two scenarios break it:
 *
 *     1. The parent Server Component's `fetchAddresses()` returns an
 *        empty array on the first pass (session hydration race, cold
 *        cache, or 401 on the very first attempt) and the populated
 *        array arrives on a subsequent render. The `useState`
 *        initializer does NOT re-run — `addressId` stays `null`.
 *
 *     2. `router.refresh()` after a cart or address mutation
 *        re-renders the tree with new props. The Client Component
 *        does not remount — it gets new props on the same instance —
 *        so the `useState` initializer still does not re-run.
 *
 *   The fix is a `useEffect` that runs on every change to
 *   `addressId`, `localAddresses`, and `cartCityId`: if `addressId`
 *   is null and at least one usable address exists, set it. Once set,
 *   the effect no-ops on subsequent renders — it never clobbers a
 *   user's explicit choice.
 *
 * ═════════════════════════════════════════════════════════════════════
 * LOCAL ADDRESS STATE — WHY WE COPY THE PROP
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The `addresses` prop is the initial source of truth. On first
 *   render, we copy it into `useState<readonly Address[]>`.
 *
 *   When `createAddress` or `deleteAddress` succeeds, we mutate the
 *   LOCAL copy — WITHOUT waiting for a `router.refresh()`. The
 *   refresh still fires (so the layout tree invalidates and other
 *   listings show the change on the next navigation), but the
 *   customer sees the picker update instantly.
 *
 * ═════════════════════════════════════════════════════════════════════
 * SUCCESS — INLINE, NOT NAVIGATE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   On successful submit, this component swaps to a confirmation
 *   view. It does NOT navigate. See the previous revision's reasoning
 *   — unchanged.
 *
 * ═════════════════════════════════════════════════════════════════════
 * PENDING STATE — `useState`, NOT `useTransition`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Same reasoning as `ServiceQuoteForm.tsx` and
 *   `CartItemRemoveButton.tsx`: `useTransition`'s pending state is
 *   tied to the concurrent re-render scheduled by `revalidatePath`,
 *   and in Next.js 16 it does not reliably settle. Three independent
 *   `useState<boolean>` flags — `isSubmitting`, `isAddingAddress`,
 *   `isDeletingId` — keep each flow's pending state reliable and
 *   independent.
 */

'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';

import type { Address } from '@businessplus/shared-types';

import { createAddress, deleteAddress } from '../../lib/actions/address.action';
import { submitQuoteRequest } from '../../lib/actions/quote-request.action';

import styles from './SubmitQuoteRequest.module.css';

// ─────────────────────────────────────────────────────────────────────────────
// Props
// ─────────────────────────────────────────────────────────────────────────────

export interface SubmitQuoteRequestProps {
  /**
   * The current user's saved addresses. Fetched by the Server
   * Component via `fetchAddresses()`.
   *
   * Treated as the INITIAL value only. After mount, the component
   * keeps a local copy in state so newly-created addresses can be
   * prepended and deleted addresses removed without waiting for a
   * router.refresh() round-trip.
   */
  readonly addresses: readonly Address[];

  /**
   * The cart's city ID. Used to filter the address list to addresses
   * the server will accept, and as the `cityId` for any address
   * created via the inline form.
   */
  readonly cartCityId: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────────────────

export function SubmitQuoteRequest({
  addresses,
  cartCityId,
}: SubmitQuoteRequestProps) {
  const router = useRouter();

  // ── Local address list — initial prop + add/delete mutations ──
  const [localAddresses, setLocalAddresses] =
    useState<readonly Address[]>(addresses);

  // Only addresses in the cart's city are selectable.
  const usableAddresses = localAddresses.filter(
    (a) => a.cityId === cartCityId,
  );
  const hasNoUsableAddresses = usableAddresses.length === 0;

  // ── Submit-form state ──
  const [addressId, setAddressId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<readonly string[] | null>(
    null,
  );
  const [successRef, setSuccessRef] = useState<string | null>(null);

  // ── Add-address-form state ──
  const [showAddForm, setShowAddForm] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [newStreet, setNewStreet] = useState('');
  const [newBuilding, setNewBuilding] = useState('');
  const [newApt, setNewApt] = useState('');
  const [newIsDefault, setNewIsDefault] = useState(false);
  const [isAddingAddress, setIsAddingAddress] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [addFieldErrors, setAddFieldErrors] = useState<
    readonly string[] | null
  >(null);

  // ── Delete-address state ──
  //
  // `confirmingDeleteId` is the id of the address whose row is
  // currently showing the Cancel/Delete pair. Only one row can be in
  // the confirming state at a time — clicking another row's × moves
  // the confirm rather than stacking.
  //
  // `deletingId` is the id of the address whose DELETE request is
  // currently in flight. Only one at a time (the confirm UI enforces
  // this — you can't click Delete on two rows simultaneously).
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(
    null,
  );
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // ── Sync default selection whenever addresses arrive or change ──
  useEffect(() => {
    if (addressId !== null) {
      return;
    }
    const usable = localAddresses.filter((a) => a.cityId === cartCityId);
    const fallback = usable.find((a) => a.isDefault) ?? usable[0];
    if (fallback !== undefined) {
      setAddressId(fallback.id);
    }
  }, [addressId, localAddresses, cartCityId]);

  // The add form auto-opens when there is nothing to select.
  const isAddFormVisible = showAddForm || hasNoUsableAddresses;

  // ── Submit handler ──
  async function handleSubmit(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();

    if (isSubmitting || addressId === null) {
      return;
    }

    setIsSubmitting(true);
    setError(null);
    setFieldErrors(null);

    try {
      const trimmedNote = note.trim();
      const result = await submitQuoteRequest({
        addressId,
        ...(trimmedNote.length > 0 ? { customerNote: trimmedNote } : {}),
      });

      if (!result.success) {
        if (result.errors !== undefined && result.errors.length > 0) {
          setFieldErrors(result.errors);
        } else {
          setError(result.message);
        }
        return;
      }

      setSuccessRef(result.refNumber);
      router.refresh();
    } finally {
      setIsSubmitting(false);
    }
  }

  // ── Add-address handler ──
  async function handleAddAddress(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();

    if (isAddingAddress) {
      return;
    }

    const trimmedStreet = newStreet.trim();
    if (trimmedStreet.length === 0) {
      setAddFieldErrors(['Street address is required.']);
      return;
    }

    setIsAddingAddress(true);
    setAddError(null);
    setAddFieldErrors(null);

    try {
      const trimmedLabel = newLabel.trim();
      const trimmedBuilding = newBuilding.trim();
      const trimmedApt = newApt.trim();

      const result = await createAddress({
        ...(trimmedLabel.length > 0 ? { label: trimmedLabel } : {}),
        streetAddress: trimmedStreet,
        ...(trimmedBuilding.length > 0
          ? { buildingName: trimmedBuilding }
          : {}),
        ...(trimmedApt.length > 0 ? { aptNo: trimmedApt } : {}),
        cityId: cartCityId,
        isDefault: newIsDefault,
      });

      if (!result.success) {
        if (result.errors !== undefined && result.errors.length > 0) {
          setAddFieldErrors(result.errors);
        } else {
          setAddError(result.message);
        }
        return;
      }

      // Success. Prepend, auto-select, collapse, reset fields.
      setLocalAddresses((prev) => [result.address, ...prev]);
      setAddressId(result.address.id);
      setShowAddForm(false);
      setNewLabel('');
      setNewStreet('');
      setNewBuilding('');
      setNewApt('');
      setNewIsDefault(false);

      router.refresh();
    } finally {
      setIsAddingAddress(false);
    }
  }

  // ── Cancel add ──
  function handleCancelAdd(): void {
    setShowAddForm(false);
    setAddError(null);
    setAddFieldErrors(null);
  }

  // ── Delete: enter confirming state on a row ──
  function handleDeleteClick(id: string): void {
    if (deletingId !== null) {
      return;
    }
    setDeleteError(null);
    setConfirmingDeleteId(id);
  }

  // ── Delete: cancel the confirming state ──
  function handleCancelDelete(): void {
    if (deletingId !== null) {
      return;
    }
    setConfirmingDeleteId(null);
    setDeleteError(null);
  }

  // ── Delete: confirm + fire the action ──
  async function handleConfirmDelete(id: string): Promise<void> {
    if (deletingId !== null) {
      return;
    }

    setDeletingId(id);
    setDeleteError(null);

    try {
      const result = await deleteAddress(id);

      if (!result.success) {
        setDeleteError(result.message);
        return;
      }

      // Success. Remove from local list; clear the confirming state.
      setLocalAddresses((prev) => prev.filter((a) => a.id !== id));
      setConfirmingDeleteId(null);

      // If the deleted address was the selected one, clear the
      // selection so the useEffect picks the next default.
      if (addressId === id) {
        setAddressId(null);
      }

      router.refresh();
    } finally {
      setDeletingId(null);
    }
  }

  // ── Success view — replaces everything on completion ──
  if (successRef !== null) {
    return <SuccessView refNumber={successRef} />;
  }

  // ── Main render ──
  return (
    <div className={styles.form}>
      {/* ═══ Address section ═══ */}
      <fieldset
        className={styles.fieldset}
        disabled={isSubmitting || isAddingAddress || deletingId !== null}
      >
        <legend className={styles.legend}>Job location</legend>

        {usableAddresses.length > 0 && (
          <div className={styles.addressList}>
            {usableAddresses.map((address) => {
              const isConfirming = confirmingDeleteId === address.id;
              const isDeleting = deletingId === address.id;

              return (
                <div key={address.id} className={styles.addressRow}>
                  {/* ── Selectable region ── */}
                  <label className={styles.addressOption}>
                    <input
                      type="radio"
                      name="addressId"
                      value={address.id}
                      checked={addressId === address.id}
                      onChange={() => {
                        setAddressId(address.id);
                      }}
                      className={styles.radio}
                      disabled={isConfirming || isDeleting}
                    />
                    <AddressSummary address={address} />
                  </label>

                  {/* ── Actions region — sibling of the label so
                         clicking × never toggles the radio ── */}
                  <div className={styles.addressActions}>
                    {isConfirming ? (
                      <>
                        <button
                          type="button"
                          onClick={handleCancelDelete}
                          className={styles.cancelDeleteBtn}
                          disabled={isDeleting}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void handleConfirmDelete(address.id);
                          }}
                          className={styles.confirmDeleteBtn}
                          disabled={isDeleting}
                        >
                          {isDeleting ? 'Deleting…' : 'Delete'}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          handleDeleteClick(address.id);
                        }}
                        className={styles.deleteBtn}
                        aria-label={`Delete address ${address.label ?? address.streetAddress}`}
                        disabled={deletingId !== null}
                      >
                        ×
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {deleteError !== null && (
          <div role="alert" className={styles.errorBox}>
            <p className={styles.errorTitle}>{deleteError}</p>
          </div>
        )}

        {!isAddFormVisible && (
          <button
            type="button"
            onClick={() => {
              setShowAddForm(true);
            }}
            className={styles.addAddressBtn}
          >
            + Add a new address
          </button>
        )}
      </fieldset>

      {/* ═══ Inline add-address form ═══ */}
      {isAddFormVisible && (
        <form onSubmit={handleAddAddress} className={styles.addForm}>
          {hasNoUsableAddresses && (
            <p className={styles.addFormNote}>
              {addresses.length === 0
                ? 'Add a job location to submit your request.'
                : "None of your saved addresses are in this cart's city. Add one below."}
            </p>
          )}

          <div className={styles.field}>
            <label htmlFor="newLabel" className={styles.fieldLabel}>
              Label <span className={styles.optional}>(optional)</span>
            </label>
            <input
              id="newLabel"
              type="text"
              className={styles.input}
              value={newLabel}
              onChange={(event) => {
                setNewLabel(event.target.value);
              }}
              placeholder="Home, Office, Mum's place…"
              maxLength={80}
              disabled={isAddingAddress}
            />
          </div>

          <div className={styles.field}>
            <label htmlFor="newStreet" className={styles.fieldLabel}>
              Street address
            </label>
            <input
              id="newStreet"
              type="text"
              className={styles.input}
              value={newStreet}
              onChange={(event) => {
                setNewStreet(event.target.value);
              }}
              placeholder="123 Marina Walk"
              maxLength={200}
              disabled={isAddingAddress}
            />
          </div>

          <div className={styles.fieldGrid}>
            <div className={styles.field}>
              <label htmlFor="newBuilding" className={styles.fieldLabel}>
                Building{' '}
                <span className={styles.optional}>(optional)</span>
              </label>
              <input
                id="newBuilding"
                type="text"
                className={styles.input}
                value={newBuilding}
                onChange={(event) => {
                  setNewBuilding(event.target.value);
                }}
                placeholder="Marina Tower A"
                maxLength={120}
                disabled={isAddingAddress}
              />
            </div>

            <div className={styles.field}>
              <label htmlFor="newApt" className={styles.fieldLabel}>
                Apt / Unit <span className={styles.optional}>(optional)</span>
              </label>
              <input
                id="newApt"
                type="text"
                className={styles.input}
                value={newApt}
                onChange={(event) => {
                  setNewApt(event.target.value);
                }}
                placeholder="2201"
                maxLength={40}
                disabled={isAddingAddress}
              />
            </div>
          </div>

          <label className={styles.checkboxRow}>
            <input
              type="checkbox"
              checked={newIsDefault}
              onChange={(event) => {
                setNewIsDefault(event.target.checked);
              }}
              className={styles.checkbox}
              disabled={isAddingAddress}
            />
            <span>Set as my default address</span>
          </label>

          {addFieldErrors !== null && (
            <div role="alert" className={styles.errorBox}>
              <p className={styles.errorTitle}>
                Please review the following:
              </p>
              <ul className={styles.errorList}>
                {addFieldErrors.map((err, index) => (
                  <li key={index}>{err}</li>
                ))}
              </ul>
            </div>
          )}

          {addError !== null && (
            <div role="alert" className={styles.errorBox}>
              <p className={styles.errorTitle}>{addError}</p>
            </div>
          )}

          <div className={styles.addFormActions}>
            {!hasNoUsableAddresses && (
              <button
                type="button"
                onClick={handleCancelAdd}
                className={styles.cancelBtn}
                disabled={isAddingAddress}
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              className={styles.saveAddressBtn}
              disabled={
                isAddingAddress || newStreet.trim().length === 0
              }
            >
              {isAddingAddress ? 'Saving…' : 'Save & use this address'}
            </button>
          </div>
        </form>
      )}

      {/* ═══ Note + Submit — only when there's a selected address ═══ */}
      {!hasNoUsableAddresses && (
        <form onSubmit={handleSubmit} className={styles.submitBlock}>
          <div className={styles.field}>
            <label htmlFor="customerNote" className={styles.fieldLabel}>
              Additional details{' '}
              <span className={styles.optional}>(optional)</span>
            </label>
            <textarea
              id="customerNote"
              name="customerNote"
              className={styles.textarea}
              rows={4}
              maxLength={1000}
              placeholder="Anything providers should know about the job?"
              value={note}
              onChange={(event) => {
                setNote(event.target.value);
              }}
              disabled={isSubmitting}
            />
            <p className={styles.helperText}>
              Shared with the providers who quote your request. Contact
              details are redacted automatically.
            </p>
          </div>

          {fieldErrors !== null && (
            <div role="alert" className={styles.errorBox}>
              <p className={styles.errorTitle}>
                Please review the following and try again:
              </p>
              <ul className={styles.errorList}>
                {fieldErrors.map((err, index) => (
                  <li key={index}>{err}</li>
                ))}
              </ul>
            </div>
          )}

          {error !== null && (
            <div role="alert" className={styles.errorBox}>
              <p className={styles.errorTitle}>{error}</p>
            </div>
          )}

          <button
            type="submit"
            className={styles.submitBtn}
            disabled={isSubmitting}
          >
            {isSubmitting ? 'Posting…' : 'Submit Quote Request'}
          </button>
        </form>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Address summary — label + street line
// ─────────────────────────────────────────────────────────────────────────────

function AddressSummary({ address }: { readonly address: Address }) {
  const parts: string[] = [address.streetAddress];
  if (address.buildingName !== null && address.buildingName.length > 0) {
    parts.push(address.buildingName);
  }
  if (address.aptNo !== null && address.aptNo.length > 0) {
    parts.push(address.aptNo);
  }

  return (
    <span className={styles.addressSummary}>
      {address.label !== null && address.label.length > 0 && (
        <span className={styles.addressLabel}>{address.label}</span>
      )}
      <span className={styles.addressLine}>{parts.join(' · ')}</span>
    </span>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Success view — replaces everything after a successful submit
// ─────────────────────────────────────────────────────────────────────────────

function SuccessView({ refNumber }: { readonly refNumber: string }) {
  return (
    <div className={styles.successState}>
      <div aria-hidden="true" className={styles.successBadge}>
        ✓
      </div>
      <h2 className={styles.successTitle}>Quote request posted</h2>
      <p className={styles.successBody}>
        Providers in your city are being matched to your request now.
        You&rsquo;ll see their quotes on your dashboard.
      </p>
      <div className={styles.refBox}>
        <span className={styles.refLabel}>Reference</span>
        <span className={styles.refValue}>{refNumber}</span>
      </div>
      <a href="/dashboard" className={styles.successCta}>
        View my jobs
      </a>
    </div>
  );
}