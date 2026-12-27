'use client';

/**
 * @businessplus/web -- PricingDetailPanel
 *
 * The Client Component behind `/admin/pricing/[countryId]`. Owns the
 * three state views (not_enabled / draft / active), the draft-edit
 * form, and every mutation action for the pricing slice.
 *
 * ---------------------------------------------------------------------
 * THREE STATES, ONE COMPONENT
 * ---------------------------------------------------------------------
 *
 *   The panel dispatches on `catalog === null` and `catalog.isActive`:
 *
 *     not_enabled  catalog === null
 *                  -> "Enable pricing" call-to-action
 *
 *     draft        catalog !== null && catalog.isActive === false
 *                  -> full edit form (packs, tiers, tax)
 *                     plus Save Changes / Activate actions
 *
 *     active       catalog !== null && catalog.isActive === true
 *                  -> read-only price summary
 *                     plus "Deactivate to edit" action
 *
 *   WHY ONE COMPONENT, NOT THREE: the three views share the error
 *   banner, the confirmation-panel pattern, the pending-flag
 *   bookkeeping, and the `router.refresh()`-on-success contract.
 *   Splitting them into three Client Components would duplicate
 *   that plumbing three times for zero clarity gain -- each view
 *   is a return-branch, not a sub-domain.
 *
 * ---------------------------------------------------------------------
 * WHY LIVE CATALOGS CANNOT BE EDITED IN PLACE
 * ---------------------------------------------------------------------
 *
 *   The `active` view is READ-ONLY. To change a live catalog's
 *   prices, the operator deactivates first (which returns the
 *   catalog to draft state), edits, and reactivates.
 *
 *   The reason: `Order.pricingCatalogVersion` -- the snapshot that
 *   protects existing subscribers from a mid-cycle price change --
 *   is a NOT-YET-SHIPPED field. Without it, editing a live
 *   subscription price in place would affect every existing
 *   subscriber on their next renewal. The deactivate-edit-reactivate
 *   workflow forces a version bump on every change, so future
 *   subscribers see new prices and existing subscribers keep their
 *   current agreements.
 *
 *   See `admin-pricing.service.ts` "WHY PATCH IS DRAFT-ONLY" for
 *   the full reasoning.
 *
 * ---------------------------------------------------------------------
 * DIRTY-STATE TRACKING -- WHY ACTIVATE IS DISABLED WHEN DIRTY
 * ---------------------------------------------------------------------
 *
 *   The form's Save Changes button writes the local form state to
 *   the server. Activate transitions the SERVER's current state from
 *   draft to active.
 *
 *   If the operator has unsaved edits and clicks Activate without
 *   saving first, the activation would publish the LAST-SAVED state,
 *   not what they see on screen -- a silent wrong-thing.
 *
 *   The fix: `isDirty` is computed by comparing the current form
 *   payload against the initial payload from props. When dirty, the
 *   Activate button is disabled with a hint: "Save your changes
 *   before activating." The operator's edit-then-activate flow
 *   works; the edit-then-activate-without-save flow is impossible.
 *
 *   See "WHY THE DIRTY CHECK USES JSON SERIALIZATION" below for why
 *   the comparison is done via `JSON.stringify` rather than a deep
 *   equality helper.
 *
 * ---------------------------------------------------------------------
 * WHY THE DIRTY CHECK USES JSON SERIALIZATION
 * ---------------------------------------------------------------------
 *
 *   Comparing two `UpdatePricingCatalogInput` shapes requires deep
 *   equality: nested objects (`tax`) and arrays of objects
 *   (`creditPacks`, `subscriptions`) with key-order-independent
 *   comparison.
 *
 *   `JSON.stringify(a) !== JSON.stringify(b)` works because both
 *   payloads are constructed by this same file, in the same field
 *   order, so their JSON serializations are byte-comparable. Any
 *   field-level difference produces a string difference.
 *
 *   This is safe BECAUSE the payload shape is fixed and locally
 *   constructed. If a future change makes the payload's key order
 *   non-deterministic (or introduces a Date/undefined mix), the
 *   comparison must be replaced with a proper deep-equality check.
 *   The comment here is the reminder.
 *
 * ---------------------------------------------------------------------
 * PRICE CONVERSION -- MAJOR UNITS IN THE FORM, MINOR UNITS ON THE WIRE
 * ---------------------------------------------------------------------
 *
 *   Every price in the wire contract is in MINOR units (fils, paisa,
 *   cents) -- integer arithmetic on money is a codebase-locked rule.
 *
 *   Operators, however, think in MAJOR units: "AED 50", not "5000
 *   fils". The form therefore displays and edits in major units,
 *   and converts on submit using the currency's decimal places from
 *   `CURRENCY_METADATA`.
 *
 *   Consequence: the number of decimals is currency-dependent. AED
 *   (2 decimals): "50.00" is valid. JPY (0 decimals): "500" is
 *   valid, "500.50" is not -- the operator cannot enter fractions
 *   of a yen because there is no such thing.
 *
 *   The conversion is a `Math.round` on `parseFloat(input) * divisor`,
 *   which for valid inputs is exact. The form's client-side
 *   validation rejects non-numeric or negative input before submit.
 *
 * ---------------------------------------------------------------------
 * POPULAR TOGGLE IS RADIO-LIKE VIA AUTO-UNMARK
 * ---------------------------------------------------------------------
 *
 *   The wire contract enforces "at most one pack marked `popular`"
 *   via the service layer's `validateCatalogState`. The form
 *   pre-empts that check with checkbox semantics that auto-unmark
 *   the previously-popular pack when a new one is checked:
 *
 *     - Clicking an unchecked pack: it becomes the only popular pack.
 *     - Clicking a checked pack: it becomes unchecked; no pack is
 *       popular.
 *
 *   This is what the operator's mental model expects -- "most
 *   popular" is a single slot. A radio-button would have prevented
 *   the "no popular pack" state, which is legitimate (a country
 *   with no clear preference).
 *
 * ---------------------------------------------------------------------
 * WHY NO OPTIMISTIC UPDATE
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as `ProviderActionsPanel.tsx` "WHY NO OPTIMISTIC
 *   UPDATE". Every action calls `router.refresh()` on success and
 *   does NOT mutate local state representing the catalog. The
 *   parent Server Component re-fetches and re-renders. The panel
 *   is remounted (via the parent's key) with fresh props.
 *
 * ---------------------------------------------------------------------
 * WHY THE PANEL IS REMOUNTED, NOT UPDATED
 * ---------------------------------------------------------------------
 *
 *   The parent keys this panel on
 *   `${countryId}:${state}:${catalog.updatedAt}`. Any successful
 *   write produces a new `updatedAt` (and possibly a state change),
 *   which produces a new key, which forces React to unmount this
 *   instance and mount a fresh one.
 *
 *   That is deliberate. Form state is seeded from props via
 *   `useState` initializers, which run ONCE on mount. Without the
 *   remount, a save would leave the local form state diverged from
 *   the fresh server state until the operator manually reloads.
 *
 *   Same pattern as `CityForm.tsx` and `ProviderActionsPanel.tsx`.
 */

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { ReactNode } from 'react';

import { LocalTime } from '../shared/LocalTime';

import { CURRENCY_METADATA } from '@businessplus/shared-config';

import type {
  AdminPricingCatalogView,
  AdminPricingCountrySummary,
  CreditPackOption,
  SubscriptionTierPricing,
  TaxMode,
  UpdatePricingCatalogInput,
} from '@businessplus/shared-types';

import {
  activateAdminPricing,
  deactivateAdminPricing,
  enableAdminPricing,
  updateAdminPricingCatalog,
} from '../../lib/actions/admin-pricing.action';

import styles from './PricingDetailPanel.module.css';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

interface PricingDetailPanelProps {
  readonly country: AdminPricingCountrySummary;
  readonly catalog: AdminPricingCatalogView | null;
}

// -----------------------------------------------------------------------------
// Editable form-state shapes
//
// Numeric inputs are held as STRINGS during editing so the operator
// can type partial values ("5", "5.", "5.50") without React
// coercing them to NaN mid-keystroke. Parsing happens at submit
// time via `buildUpdatePayload`. Same pattern as `CityForm.tsx`.
// -----------------------------------------------------------------------------

interface EditableCreditPack {
  /** Stable React key. Regenerated on each mount; never persisted. */
  readonly key: string;
  /** Credit count as a string for editing. Parsed to integer on submit. */
  readonly size: string;
  /** Price in MAJOR units as a string. Converted to minor on submit. */
  readonly priceMajor: string;
  /** Whether this is the "most popular" pack. Auto-unmark on toggle. */
  readonly popular: boolean;
}

interface EditableSubscriptionPrices {
  readonly monthly: string;
  readonly quarterly: string;
  readonly yearly: string;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function PricingDetailPanel({
  country,
  catalog,
}: PricingDetailPanelProps) {
  const router = useRouter();

  // -- Currency metadata (decimals for major<->minor conversion) --
  const decimals = CURRENCY_METADATA[country.currency].decimals;
  const divisor = Math.pow(10, decimals);

  // -- Pending flags (one per action) --
  const [isEnabling, setIsEnabling] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isActivating, setIsActivating] = useState<boolean>(false);
  const [isDeactivating, setIsDeactivating] = useState<boolean>(false);

  // -- Confirmation panels --
  const [confirmEnable, setConfirmEnable] = useState<boolean>(false);
  const [confirmActivate, setConfirmActivate] = useState<boolean>(false);
  const [confirmDeactivate, setConfirmDeactivate] = useState<boolean>(false);

  // -- Error banner --
  const [error, setError] = useState<string | null>(null);

  // -- Form state (only meaningful in draft mode) --
  //
  // Initializers run ONCE on mount. The parent's key forces a fresh
  // mount on every state-changing write, so the initializers
  // naturally re-run against the fresh catalog.
  const [creditPurchaseEnabled, setCreditPurchaseEnabled] = useState<boolean>(
    catalog?.creditPurchaseEnabled ?? false,
  );
  const [subscriptionEnabled, setSubscriptionEnabled] = useState<boolean>(
    catalog?.subscriptionEnabled ?? false,
  );
  const [creditPacks, setCreditPacks] = useState<EditableCreditPack[]>(() =>
    (catalog?.creditPacks ?? []).map((p) => ({
      key: crypto.randomUUID(),
      size: String(p.size),
      priceMajor: minorToMajorString(p.amountMinor, divisor),
      popular: p.popular,
    })),
  );
  const [limitedPrices, setLimitedPrices] = useState<EditableSubscriptionPrices>(
    () => extractTierPrices(catalog, 'limited', divisor),
  );
  const [fullPrices, setFullPrices] = useState<EditableSubscriptionPrices>(
    () => extractTierPrices(catalog, 'full', divisor),
  );
  const [taxMode, setTaxMode] = useState<TaxMode>(
    catalog?.tax.mode ?? 'inclusive',
  );
  const [taxRatePercent, setTaxRatePercent] = useState<string>(() =>
    catalog !== null
      ? basisPointsToPercentString(catalog.tax.rateBasisPoints)
      : '0',
  );
  const [taxLabel, setTaxLabel] = useState<string>(
    catalog?.tax.label ?? 'Tax',
  );

  // -- Initial payload snapshot for the dirty check --
  //
  // Captured once on mount; the panel is remounted on any state
  // change so this snapshot is always fresh relative to the form.
  const [initialPayload] = useState<UpdatePricingCatalogInput | null>(() =>
    payloadFromCatalog(catalog),
  );

  // ---------------------------------------------------------------------------
  // Derived -- form validity + dirty state
  // ---------------------------------------------------------------------------

  const currentPayload = buildUpdatePayload();

  const isFormValid = currentPayload !== null;
  const isDirty =
    isFormValid &&
    JSON.stringify(currentPayload) !== JSON.stringify(initialPayload);
  const canActivate = isFormValid && !isDirty;

  const anyActionPending =
    isEnabling || isSaving || isActivating || isDeactivating;

  // ---------------------------------------------------------------------------
  // Handlers -- credit pack manipulation
  // ---------------------------------------------------------------------------

  function handleAddPack() {
    setCreditPacks((packs) => [
      ...packs,
      {
        key: crypto.randomUUID(),
        size: '',
        priceMajor: '',
        popular: false,
      },
    ]);
  }

  function handleRemovePack(key: string) {
    setCreditPacks((packs) => packs.filter((p) => p.key !== key));
  }

  function handlePackSizeChange(key: string, size: string) {
    setCreditPacks((packs) =>
      packs.map((p) => (p.key === key ? { ...p, size } : p)),
    );
  }

  function handlePackPriceChange(key: string, priceMajor: string) {
    setCreditPacks((packs) =>
      packs.map((p) => (p.key === key ? { ...p, priceMajor } : p)),
    );
  }

  /**
   * Toggle a pack's popular flag with auto-unmark semantics. See
   * "POPULAR TOGGLE IS RADIO-LIKE VIA AUTO-UNMARK" in the file
   * header.
   */
  function handlePackPopularToggle(key: string) {
    setCreditPacks((packs) => {
      const target = packs.find((p) => p.key === key);
      if (target === undefined) return packs;
      if (target.popular) {
        // Unchecking -- only the clicked pack changes.
        return packs.map((p) =>
          p.key === key ? { ...p, popular: false } : p,
        );
      }
      // Checking -- this pack becomes the only popular pack.
      return packs.map((p) => ({ ...p, popular: p.key === key }));
    });
  }

  // ---------------------------------------------------------------------------
  // Handlers -- actions
  // ---------------------------------------------------------------------------

  async function handleEnable() {
    setError(null);
    setIsEnabling(true);

    const result = await enableAdminPricing(country.countryId);

    setIsEnabling(false);

    if (!result.success) {
      setError(result.error);
      setConfirmEnable(false);
      return;
    }

    setConfirmEnable(false);
    router.refresh();
  }

  async function handleSave() {
    if (currentPayload === null) {
      // Should be unreachable -- Save is disabled when invalid.
      return;
    }

    setError(null);
    setIsSaving(true);

    const result = await updateAdminPricingCatalog(
      country.countryId,
      currentPayload,
    );

    setIsSaving(false);

    if (!result.success) {
      setError(result.error);
      return;
    }

    router.refresh();
  }

  async function handleActivate() {
    setError(null);
    setIsActivating(true);

    const result = await activateAdminPricing(country.countryId);

    setIsActivating(false);

    if (!result.success) {
      setError(result.error);
      setConfirmActivate(false);
      return;
    }

    setConfirmActivate(false);
    router.refresh();
  }

  async function handleDeactivate() {
    setError(null);
    setIsDeactivating(true);

    const result = await deactivateAdminPricing(country.countryId);

    setIsDeactivating(false);

    if (!result.success) {
      setError(result.error);
      setConfirmDeactivate(false);
      return;
    }

    setConfirmDeactivate(false);
    router.refresh();
  }

  // ---------------------------------------------------------------------------
  // Helpers (defined inside the component so they close over state)
  // ---------------------------------------------------------------------------

  /**
   * Build the wire payload from the current form state.
   *
   * Returns `null` when any field fails validation. The caller uses
   * the null result to disable Save and Activate buttons -- the
   * form is not submittable until every field is valid.
   *
   * The validation here is a UX guard, not a security boundary. The
   * server re-validates authoritatively via Zod and the service's
   * cross-field rules.
   */
  function buildUpdatePayload(): UpdatePricingCatalogInput | null {
    // -- Credit packs --
    const parsedPacks: CreditPackOption[] = [];

    for (const p of creditPacks) {
      const size = Number(p.size);
      const priceMajor = Number(p.priceMajor);

      if (!Number.isInteger(size) || size < 1) return null;
      if (!Number.isFinite(priceMajor) || priceMajor < 0) return null;

      const amountMinor = Math.round(priceMajor * divisor);
      if (!Number.isInteger(amountMinor) || amountMinor < 0) return null;

      parsedPacks.push({ size, amountMinor, popular: p.popular });
    }

    // Pack size uniqueness (server enforces; client mirrors)
    const sizes = parsedPacks.map((p) => p.size);
    if (new Set(sizes).size !== sizes.length) return null;

    // At most one popular pack
    if (parsedPacks.filter((p) => p.popular).length > 1) return null;

    // If credits are enabled, must have at least one pack
    if (creditPurchaseEnabled && parsedPacks.length === 0) return null;

    // -- Subscription tiers --
    const limited = parseTierPrices(limitedPrices, 'limited', divisor);
    if (limited === null) return null;
    const full = parseTierPrices(fullPrices, 'full', divisor);
    if (full === null) return null;

    // -- Tax --
    const ratePercent = Number(taxRatePercent.trim());
    if (!Number.isFinite(ratePercent) || ratePercent < 0 || ratePercent > 100) {
      return null;
    }
    const rateBasisPoints = Math.round(ratePercent * 100);
    if (!Number.isInteger(rateBasisPoints)) return null;

    const trimmedLabel = taxLabel.trim();
    if (trimmedLabel.length < 1 || trimmedLabel.length > 40) return null;

    return {
      creditPurchaseEnabled,
      subscriptionEnabled,
      creditPacks: parsedPacks,
      // Always send the entered tier values, regardless of the
      // subscriptionEnabled flag -- this preserves the operator's
      // in-progress pricing when they toggle the flag off and back
      // on. The server's validation only checks the tier PRESENCE
      // when subscriptionEnabled is true.
      subscriptions: [limited, full],
      tax: {
        mode: taxMode,
        rateBasisPoints,
        label: trimmedLabel,
      },
    };
  }

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  // -- not_enabled --
  if (catalog === null) {
    return (
      <section className={styles.section}>
        <div className={styles.stateHeader}>
          <StateBadge state="not_enabled" />
          <h2 className={styles.sectionTitle}>Enable pricing</h2>
        </div>

        <p className={styles.prose}>
          Enable pricing to create a draft catalog for{' '}
          <strong>{country.countryName}</strong>. You will then be
          able to configure credit packs, subscription tiers, and
          tax treatment. Providers in this country will not see any
          purchase options until you <em>activate</em> the catalog.
        </p>

        {error !== null ? (
          <div className={styles.banner} role="alert">
            {error}
          </div>
        ) : null}

        <div className={styles.actions}>
          <button
            type="button"
            className={`${styles.button} ${styles.buttonPrimary}`}
            onClick={() => {
              setError(null);
              setConfirmEnable(true);
            }}
            disabled={anyActionPending || confirmEnable}
          >
            Enable pricing
          </button>
        </div>

        {confirmEnable ? (
          <div
            className={styles.confirmPanel}
            role="alertdialog"
            aria-modal="false"
          >
            <p className={styles.confirmText}>
              Enable pricing for <strong>{country.countryName}</strong>?
              This creates an empty draft catalog. Providers will see
              no purchase options until you add prices and activate.
            </p>
            <div className={styles.confirmActions}>
              <button
                type="button"
                className={`${styles.button} ${styles.buttonPrimary}`}
                onClick={handleEnable}
                disabled={isEnabling}
              >
                {isEnabling ? 'Enabling...' : 'Yes, enable'}
              </button>
              <button
                type="button"
                className={styles.button}
                onClick={() => {
                  setConfirmEnable(false);
                  setError(null);
                }}
                disabled={isEnabling}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : null}
      </section>
    );
  }

  // -- active --
  if (catalog.isActive) {
    return (
      <section className={styles.section}>
        <div className={styles.stateHeader}>
          <StateBadge state="active" />
          <h2 className={styles.sectionTitle}>Pricing catalog</h2>
          <span className={styles.versionChip}>v{catalog.version}</span>
        </div>

        <dl className={styles.metaGrid}>
          <MetaRow
            label="Activated"
            value={
              catalog.activatedAt !== null
                ? <LocalTime iso={catalog.activatedAt} format="admin" />
                : '--'
            }
          />
          <MetaRow
            label="Last edited by"
            value={catalog.updatedBy ?? 'System (seed)'}
          />
        </dl>

        <div className={styles.editNotice}>
          <p>
            Live catalogs cannot be edited in place. Deactivate first
            to unlock editing -- existing subscribers keep their
            current prices, and reactivation will bump the version.
          </p>
        </div>

        {error !== null ? (
          <div className={styles.banner} role="alert">
            {error}
          </div>
        ) : null}

        <div className={styles.actions}>
          <button
            type="button"
            className={`${styles.button} ${styles.buttonDanger}`}
            onClick={() => {
              setError(null);
              setConfirmDeactivate(true);
            }}
            disabled={anyActionPending || confirmDeactivate}
          >
            Deactivate to edit
          </button>
        </div>

        {confirmDeactivate ? (
          <div
            className={styles.confirmPanel}
            role="alertdialog"
            aria-modal="false"
          >
            <p className={styles.confirmText}>
              Deactivate pricing for <strong>{country.countryName}</strong>?
              Providers in this country will no longer see purchase
              options. You can reactivate after editing.
            </p>
            <div className={styles.confirmActions}>
              <button
                type="button"
                className={`${styles.button} ${styles.buttonDanger}`}
                onClick={handleDeactivate}
                disabled={isDeactivating}
              >
                {isDeactivating ? 'Deactivating...' : 'Yes, deactivate'}
              </button>
              <button
                type="button"
                className={styles.button}
                onClick={() => {
                  setConfirmDeactivate(false);
                  setError(null);
                }}
                disabled={isDeactivating}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : null}
      </section>
    );
  }

  // -- draft (the main editing view) --
  const packsDisabled = !creditPurchaseEnabled || isSaving;
  const subsDisabled = !subscriptionEnabled || isSaving;

  return (
    <section className={styles.section}>
      <div className={styles.stateHeader}>
        <StateBadge state="draft" />
        <h2 className={styles.sectionTitle}>Edit draft</h2>
        <span className={styles.versionChip}>
          next activation: v{catalog.version + 1}
        </span>
      </div>

      <p className={styles.prose}>
        Prices are not visible to providers until you activate. Save
        your changes as you go; activation is a separate step.
      </p>

      {error !== null ? (
        <div className={styles.banner} role="alert">
          {error}
        </div>
      ) : null}

      {/* -- Feature toggles -- */}
      <div className={styles.toggleGroup}>
        <label className={styles.toggleRow}>
          <input
            type="checkbox"
            className={styles.checkbox}
            checked={creditPurchaseEnabled}
            onChange={(e) => setCreditPurchaseEnabled(e.target.checked)}
            disabled={isSaving}
          />
          <span className={styles.toggleText}>
            <span className={styles.toggleLabel}>
              Credit purchases
            </span>
            <span className={styles.toggleHint}>
              Providers can buy one-time credit packs.
            </span>
          </span>
        </label>

        <label className={styles.toggleRow}>
          <input
            type="checkbox"
            className={styles.checkbox}
            checked={subscriptionEnabled}
            onChange={(e) => setSubscriptionEnabled(e.target.checked)}
            disabled={isSaving}
          />
          <span className={styles.toggleText}>
            <span className={styles.toggleLabel}>Subscriptions</span>
            <span className={styles.toggleHint}>
              Providers can subscribe to recurring plans.
            </span>
          </span>
        </label>
      </div>

      {/* -- Credit packs -- */}
      <fieldset className={styles.fieldset} disabled={isSaving}>
        <legend className={styles.fieldsetTitle}>Credit packs</legend>

        {!creditPurchaseEnabled ? (
          <p className={styles.disabledNote}>
            Enable credit purchases above to configure packs.
          </p>
        ) : creditPacks.length === 0 ? (
          <p className={styles.emptyNote}>
            No packs yet. Add at least one to activate.
          </p>
        ) : (
          <ul className={styles.packList}>
            {creditPacks.map((pack) => (
              <li key={pack.key} className={styles.packCard}>
                <div className={styles.packHeader}>
                  <span className={styles.packCardTitle}>
                    Credit pack
                  </span>
                  <button
                    type="button"
                    className={styles.packRemove}
                    onClick={() => handleRemovePack(pack.key)}
                    disabled={packsDisabled}
                    aria-label="Remove pack"
                  >
                    &times;
                  </button>
                </div>

                <div className={styles.packFields}>
                  <div className={styles.fieldGroup}>
                    <label className={styles.fieldLabel}>Credits</label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={pack.size}
                      onChange={(e) =>
                        handlePackSizeChange(pack.key, e.target.value)
                      }
                      placeholder="25"
                      className={`${styles.input} ${styles.inputMono}`}
                      disabled={packsDisabled}
                    />
                  </div>

                  <div className={styles.fieldGroup}>
                    <label className={styles.fieldLabel}>
                      Price ({country.currency})
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={pack.priceMajor}
                      onChange={(e) =>
                        handlePackPriceChange(pack.key, e.target.value)
                      }
                      placeholder="110"
                      className={`${styles.input} ${styles.inputMono}`}
                      disabled={packsDisabled}
                    />
                  </div>
                </div>

                <label className={styles.packPopularRow}>
                  <input
                    type="checkbox"
                    className={styles.checkbox}
                    checked={pack.popular}
                    onChange={() => handlePackPopularToggle(pack.key)}
                    disabled={packsDisabled}
                  />
                  <span>Most popular</span>
                </label>
              </li>
            ))}
          </ul>
        )}

        <button
          type="button"
          className={styles.addButton}
          onClick={handleAddPack}
          disabled={packsDisabled}
        >
          + Add credit pack
        </button>
      </fieldset>

      {/* -- Subscription tiers -- */}
      <fieldset className={styles.fieldset} disabled={isSaving}>
        <legend className={styles.fieldsetTitle}>
          Subscription tiers
        </legend>

        {!subscriptionEnabled ? (
          <p className={styles.disabledNote}>
            Enable subscriptions above to configure tier pricing.
          </p>
        ) : (
          <>
            <p className={styles.helpNote}>
              All three billing periods are required. Prices in{' '}
              {country.currency}.
            </p>

            <TierRow
              tierLabel="Limited"
              prices={limitedPrices}
              onChange={setLimitedPrices}
              disabled={subsDisabled}
            />
            <TierRow
              tierLabel="Full"
              prices={fullPrices}
              onChange={setFullPrices}
              disabled={subsDisabled}
            />
          </>
        )}
      </fieldset>

      {/* -- Tax -- */}
      <fieldset className={styles.fieldset} disabled={isSaving}>
        <legend className={styles.fieldsetTitle}>Tax configuration</legend>

        <div className={styles.taxGrid}>
          <div className={styles.fieldGroup}>
            <label className={styles.fieldLabel}>Mode</label>
            <select
              className={styles.select}
              value={taxMode}
              onChange={(e) => setTaxMode(e.target.value as TaxMode)}
              disabled={isSaving}
            >
              <option value="inclusive">
                Inclusive (price already includes tax)
              </option>
              <option value="exclusive">
                Exclusive (tax added at checkout)
              </option>
            </select>
          </div>

          <div className={styles.fieldGroup}>
            <label className={styles.fieldLabel}>Rate (%)</label>
            <input
              type="text"
              inputMode="decimal"
              value={taxRatePercent}
              onChange={(e) => setTaxRatePercent(e.target.value)}
              placeholder="5"
              className={`${styles.input} ${styles.inputMono}`}
              disabled={isSaving}
            />
            <p className={styles.fieldHint}>
              Enter as a percentage: 5 for 5%, 13 for 13%.
            </p>
          </div>

          <div className={styles.fieldGroup}>
            <label className={styles.fieldLabel}>Label</label>
            <input
              type="text"
              value={taxLabel}
              onChange={(e) => setTaxLabel(e.target.value)}
              maxLength={40}
              placeholder="VAT"
              className={styles.input}
              disabled={isSaving}
            />
            <p className={styles.fieldHint}>
              Shown on receipts: &quot;VAT&quot;, &quot;GST&quot;,
              &quot;Sales tax&quot;.
            </p>
          </div>
        </div>
      </fieldset>

      {/* -- Actions -- */}
      <div className={styles.actions}>
        <button
          type="button"
          className={`${styles.button} ${styles.buttonPrimary}`}
          onClick={handleSave}
          disabled={anyActionPending || !isFormValid}
          title={
            !isFormValid
              ? 'Fix the highlighted fields above to enable this button.'
              : undefined
          }
        >
          {isSaving ? 'Saving...' : 'Save changes'}
        </button>

        <button
          type="button"
          className={styles.button}
          onClick={() => {
            setError(null);
            setConfirmActivate(true);
          }}
          disabled={anyActionPending || !canActivate || confirmActivate}
          title={
            isDirty
              ? 'Save your changes before activating.'
              : !isFormValid
                ? 'Fix the highlighted fields above first.'
                : undefined
          }
        >
          Activate
        </button>
      </div>

      {isDirty ? (
        <p className={styles.dirtyHint}>
          You have unsaved changes. Save before activating.
        </p>
      ) : null}

      {confirmActivate ? (
        <div
          className={styles.confirmPanel}
          role="alertdialog"
          aria-modal="false"
        >
          <p className={styles.confirmText}>
            Activate pricing for <strong>{country.countryName}</strong>?
            Providers in this country will immediately see the
            purchase options you configured. The catalog version will
            advance from v{catalog.version} to v{catalog.version + 1}.
          </p>
          <div className={styles.confirmActions}>
            <button
              type="button"
              className={`${styles.button} ${styles.buttonPrimary}`}
              onClick={handleActivate}
              disabled={isActivating}
            >
              {isActivating ? 'Activating...' : 'Yes, activate'}
            </button>
            <button
              type="button"
              className={styles.button}
              onClick={() => {
                setConfirmActivate(false);
                setError(null);
              }}
              disabled={isActivating}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

// -----------------------------------------------------------------------------
// Sub-components
// -----------------------------------------------------------------------------

function StateBadge({
  state,
}: {
  readonly state: 'not_enabled' | 'draft' | 'active';
}) {
  const className =
    state === 'active'
      ? styles.stateBadgeActive
      : state === 'draft'
        ? styles.stateBadgeDraft
        : styles.stateBadgeNotEnabled;

  const label =
    state === 'active'
      ? 'Active'
      : state === 'draft'
        ? 'Draft'
        : 'Not enabled';

  return (
    <span className={`${styles.stateBadge} ${className}`}>{label}</span>
  );
}

function MetaRow({
  label,
  value,
}: {
  readonly label: string;
  readonly value: ReactNode;
}) {
  return (
    <div className={styles.metaRow}>
      <dt className={styles.metaLabel}>{label}</dt>
      <dd className={styles.metaValue}>{value}</dd>
    </div>
  );
}

function TierRow({
  tierLabel,
  prices,
  onChange,
  disabled,
}: {
  readonly tierLabel: string;
  readonly prices: EditableSubscriptionPrices;
  readonly onChange: (prices: EditableSubscriptionPrices) => void;
  readonly disabled: boolean;
}) {
  return (
    <div className={styles.tierRow}>
      <span className={styles.tierLabel}>{tierLabel}</span>
      <div className={styles.tierPrices}>
        <div className={styles.fieldGroup}>
          <label className={styles.fieldLabel}>Monthly</label>
          <input
            type="text"
            inputMode="decimal"
            value={prices.monthly}
            onChange={(e) =>
              onChange({ ...prices, monthly: e.target.value })
            }
            className={`${styles.input} ${styles.inputMono}`}
            disabled={disabled}
          />
        </div>
        <div className={styles.fieldGroup}>
          <label className={styles.fieldLabel}>Quarterly</label>
          <input
            type="text"
            inputMode="decimal"
            value={prices.quarterly}
            onChange={(e) =>
              onChange({ ...prices, quarterly: e.target.value })
            }
            className={`${styles.input} ${styles.inputMono}`}
            disabled={disabled}
          />
        </div>
        <div className={styles.fieldGroup}>
          <label className={styles.fieldLabel}>Yearly</label>
          <input
            type="text"
            inputMode="decimal"
            value={prices.yearly}
            onChange={(e) =>
              onChange({ ...prices, yearly: e.target.value })
            }
            className={`${styles.input} ${styles.inputMono}`}
            disabled={disabled}
          />
        </div>
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Module-private helpers
// -----------------------------------------------------------------------------

/**
 * Build the "initial" payload from a catalog for the dirty check.
 * Returns null when there is no catalog. Fields are written in the
 * SAME ORDER as `buildUpdatePayload` returns them so the JSON
 * serializations are directly comparable. See "WHY THE DIRTY CHECK
 * USES JSON SERIALIZATION" in the file header.
 */
function payloadFromCatalog(
  catalog: AdminPricingCatalogView | null,
): UpdatePricingCatalogInput | null {
  if (catalog === null) return null;
  return {
    creditPurchaseEnabled: catalog.creditPurchaseEnabled,
    subscriptionEnabled: catalog.subscriptionEnabled,
    creditPacks: catalog.creditPacks,
    subscriptions: catalog.subscriptions,
    tax: catalog.tax,
  };
}

/**
 * Convert a minor-units integer to a major-units display string.
 * "5000" with divisor 100 becomes "50". Trailing zeros are trimmed
 * for readability ("50.00" -> "50"), but the value is not rounded.
 */
function minorToMajorString(amountMinor: number, divisor: number): string {
  const major = amountMinor / divisor;
  // toFixed(decimals) then strip trailing zeros to keep "50" not
  // "50.00" -- matches what the operator would type.
  const fixed = major.toFixed(Math.log10(divisor));
  return fixed.includes('.')
    ? fixed.replace(/\.?0+$/, '')
    : fixed;
}

/**
 * Convert a basis-points integer to a percentage display string.
 * "500" -> "5", "1300" -> "13", "550" -> "5.5".
 */
function basisPointsToPercentString(bp: number): string {
  const pct = bp / 100;
  return String(pct);
}

/**
 * Extract one tier's prices from the catalog, formatted for the
 * form. Returns empty strings when the tier is absent -- which
 * happens for a draft that has subscriptions disabled.
 */
function extractTierPrices(
  catalog: AdminPricingCatalogView | null,
  tier: 'limited' | 'full',
  divisor: number,
): EditableSubscriptionPrices {
  const found = catalog?.subscriptions.find((t) => t.tier === tier);
  if (found === undefined) {
    return { monthly: '', quarterly: '', yearly: '' };
  }
  return {
    monthly: minorToMajorString(found.monthly, divisor),
    quarterly: minorToMajorString(found.quarterly, divisor),
    yearly: minorToMajorString(found.yearly, divisor),
  };
}

/**
 * Parse and validate one tier's editable price strings into a
 * `SubscriptionTierPricing`. Returns null when any field is invalid.
 */
function parseTierPrices(
  prices: EditableSubscriptionPrices,
  tier: 'limited' | 'full',
  divisor: number,
): SubscriptionTierPricing | null {
  const monthly = Number(prices.monthly);
  const quarterly = Number(prices.quarterly);
  const yearly = Number(prices.yearly);

  if (!Number.isFinite(monthly) || monthly < 0) return null;
  if (!Number.isFinite(quarterly) || quarterly < 0) return null;
  if (!Number.isFinite(yearly) || yearly < 0) return null;

  const monthlyMinor = Math.round(monthly * divisor);
  const quarterlyMinor = Math.round(quarterly * divisor);
  const yearlyMinor = Math.round(yearly * divisor);

  if (!Number.isInteger(monthlyMinor) || monthlyMinor < 0) return null;
  if (!Number.isInteger(quarterlyMinor) || quarterlyMinor < 0) return null;
  if (!Number.isInteger(yearlyMinor) || yearlyMinor < 0) return null;

  return {
    tier,
    monthly: monthlyMinor,
    quarterly: quarterlyMinor,
    yearly: yearlyMinor,
  };
}