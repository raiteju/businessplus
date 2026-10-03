'use client';

/**
 * @businessplus/web -- PlatformConfigForm (client)
 *
 * The platform config editor. Client Component because the form owns
 * real local state: ten editable server-backed fields, an advanced
 * gate that reveals three more, a live mode-preview panel, and a
 * pending state for the Server Action.
 *
 * ---------------------------------------------------------------------
 * WHY THE MODE PREVIEW IS THE SIGNATURE AFFORDANCE
 * ---------------------------------------------------------------------
 *
 *   The mode dropdown is not a normal select. Picking a mode SETS
 *   the three monetization flags (`isQuoteRequestFree`,
 *   `subscriptionEnabled`, `creditSystemEnabled`) to the preset
 *   documented in `PLATFORM_MODE_PRESETS` (from
 *   `@businessplus/shared-config`). An operator who does not know
 *   this would be surprised when the flags change after saving.
 *
 *   The preview panel answers both questions at once:
 *
 *     "What does this mode actually mean?" -- the preset's
 *     `description` is shown verbatim.
 *
 *     "What will the three flags become?" -- each of the three is
 *     shown with its post-save value, green for ON, red for OFF.
 *
 *   The preview updates LIVE as the operator changes the mode -- the
 *   save is no longer a leap of faith.
 *
 * ---------------------------------------------------------------------
 * WHY THE ADVANCED GATE SEEDS FROM THE PRESET
 * ---------------------------------------------------------------------
 *
 *   When the operator flips "Reveal advanced flags" ON, the local
 *   flag state is SEEDED from the current mode's preset -- not from
 *   the loaded config's flag values. Reasoning: the loaded flag
 *   values were set by whatever mode the config was in; the preset
 *   values ARE what the current mode means. If the operator has just
 *   changed the mode (and NOT yet saved), seeding from the preset
 *   keeps the advanced flag state coherent with the mode the
 *   operator is looking at.
 *
 *   Seeding from the config would be a lie the moment the operator
 *   changes the mode without saving.
 *
 * ---------------------------------------------------------------------
 * WHY NO SUCCESS STATE IN LOCAL `useState`
 * ---------------------------------------------------------------------
 *
 *   The form is keyed on `config.updatedAt` by the parent page. On a
 *   successful PATCH, the Server Action calls
 *   `revalidatePath('/', 'layout')`, the RSC re-renders with the new
 *   config, and the key changes -- React UNMOUNTS the current form
 *   instance and mounts a fresh one. Any local `setSuccess(true)`
 *   call would fire on a component that is about to be discarded,
 *   and the operator would never see the message.
 *
 *   So there is no success toast. The success signal is structural:
 *   the form remounts with the server's post-write values, and the
 *   "Last saved" hint in the submit bar updates to the new
 *   `updatedAt`. That is the honest feedback for a form that writes
 *   through a Server Action + RSC refresh.
 *
 *   ERROR STATE IS DIFFERENT. On a failed PATCH, no revalidation
 *   fires (the action only calls `revalidatePath` on success), so
 *   the form stays mounted and the error text renders in place. The
 *   operator's input is preserved and the error explains what to
 *   fix.
 *
 * ---------------------------------------------------------------------
 * WHY WE SEND ALL FIELDS, NOT A DIFF
 * ---------------------------------------------------------------------
 *
 *   Every editable field is sent on every submit -- not just the
 *   ones that changed. Two reasons:
 *
 *     1. The API is idempotent for same-value writes. The service's
 *        derivation is deterministic: same input -> same output. A
 *        full-payload PATCH produces the same result as a
 *        minimal-diff PATCH. There is no "silently rewrote
 *        something" risk.
 *
 *     2. Diff tracking across ten fields -- plus the mode-dependent
 *        flag derivation, plus the advanced gate -- is a class of
 *        bug with no upside. The operator clicked Save; sending the
 *        full state is the honest interpretation of that intent.
 *
 *   The wire DTO accepts every field as optional, so a full payload
 *   is a legal PATCH. The response is the post-write config.
 *
 * ---------------------------------------------------------------------
 * WHY THE FLAGS ARE ONLY SENT WHEN ADVANCED IS OPEN
 * ---------------------------------------------------------------------
 *
 *   The API rejects a PATCH that sets any of the three flags without
 *   `allowFlagOverride: true` (`PLATFORM_FLAG_OVERRIDE_NOT_PERMITTED`,
 *   400). The UI mirror of that rule is: the three flag fields are
 *   not sent when the advanced gate is closed. The service derives
 *   them from the mode's preset. That is the happy path.
 *
 *   When the gate is open, the flags ARE sent, plus `allowFlagOverride:
 *   true`. The service honors the explicit values over the preset.
 *   See the file header "WHY THE ADVANCED GATE SEEDS FROM THE
 *   PRESET".
 *
 * ---------------------------------------------------------------------
 * WHY ERROR HANDLING BRANCHES ON `code`
 * ---------------------------------------------------------------------
 *
 *   Four domain failures are reachable from this form. Each has a
 *   DIFFERENT operator recovery, so each gets its own message:
 *
 *     PLATFORM_DEFAULT_CITY_NOT_FOUND  -> the slug does not match an
 *       active city. The fix is upstream (activate the city or
 *       correct the spelling), not here -- so the message points at
 *       /admin/cities.
 *
 *     PLATFORM_DEFAULT_CITY_INVALID    -> the city exists but its
 *       parent country is gone (corrupted FK). Same upstream fix.
 *
 *     PLATFORM_FLAG_OVERRIDE_NOT_PERMITTED -> unreachable through the
 *       UI (the gate always sets `allowFlagOverride: true`), but a
 *       direct caller could trigger it. Message names it as a UI
 *       bug so the operator reports it rather than debugging.
 *
 *     PLATFORM_CONFIG_NOT_FOUND (500)  -> the singleton vanished
 *       between the page load and the submit. Rendered as the
 *       general "run the seed" recovery.
 *
 *   Any other `code` (VALIDATION_ERROR, a fresh server code, null)
 *   falls through to the API's `message` verbatim. The operator
 *   sees what the server said -- no paraphrase, no loss of detail.
 */

import { useState, useTransition } from 'react';

import {
  ORDERED_PLATFORM_MODES,
  PLATFORM_MODE_PRESETS,
} from '@businessplus/shared-config';

import { updatePlatformConfig } from '../../lib/actions/admin-platform-config.action';
import { formatRelativeTime } from '../../lib/format-time';

import styles from './PlatformConfigForm.module.css';

import type {
  MatchingWeights,
  PlatformConfig,
  PlatformMode,
} from '@businessplus/shared-types';
import type { ChangeEvent, FormEvent } from 'react';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

interface PlatformConfigFormProps {
  /**
   * The loaded config, passed from the Server Component. The form
   * seeds its local state from this prop; the parent keys the form on
   * `config.updatedAt` so a successful PATCH remounts it with fresh
   * values.
   */
  readonly config: PlatformConfig;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function PlatformConfigForm({ config }: PlatformConfigFormProps) {
  // ── Mode ──
  const [platformMode, setPlatformMode] = useState<PlatformMode>(
    config.platformMode,
  );

  // ── Global defaults ──
  const [defaultCitySlug, setDefaultCitySlug] = useState(
    config.defaultCitySlug,
  );
  const [expectedQuoteCount, setExpectedQuoteCount] = useState(
    config.expectedQuoteCount,
  );
  const [leadExpiryHours, setLeadExpiryHours] = useState(
    config.leadExpiryHours,
  );
  const [quotationValidityDays, setQuotationValidityDays] = useState(
    config.quotationValidityDays,
  );

  // ── Matching weights ──
  const [matchingWeights, setMatchingWeights] = useState<MatchingWeights>(
    config.matchingWeights,
  );

  // ── Feature flags ──
  const [enableOcrScan, setEnableOcrScan] = useState(config.enableOcrScan);
  const [enableGuestQuoteRequests, setEnableGuestQuoteRequests] = useState(
    config.enableGuestQuoteRequests,
  );
  const [autoApproveProviders, setAutoApproveProviders] = useState(
    config.autoApproveProviders,
  );

  // ── Advanced gate ──
  //
  // `advancedOpen` is LOCAL, not a server field. It controls whether
  // the three monetization flags are visible AND whether they (plus
  // `allowFlagOverride: true`) are sent on submit. The three flag
  // values themselves are seeded from the config and re-seeded from
  // the mode's preset whenever the gate opens -- see the file header
  // "WHY THE ADVANCED GATE SEEDS FROM THE PRESET".
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [isQuoteRequestFree, setIsQuoteRequestFree] = useState(
    config.isQuoteRequestFree,
  );
  const [subscriptionEnabled, setSubscriptionEnabled] = useState(
    config.subscriptionEnabled,
  );
  const [creditSystemEnabled, setCreditSystemEnabled] = useState(
    config.creditSystemEnabled,
  );

  // ── Async state ──
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // ── Derived values ──

  const modePreset = PLATFORM_MODE_PRESETS[platformMode];

  // The preview always shows what the flags WILL BE after save.
  //   - Advanced closed: the mode's preset (the service derives them).
  //   - Advanced open:   the operator's explicit values.
  const previewIsQuoteRequestFree = advancedOpen
    ? isQuoteRequestFree
    : modePreset.isQuoteRequestFree;
  const previewSubscriptionEnabled = advancedOpen
    ? subscriptionEnabled
    : modePreset.subscriptionEnabled;
  const previewCreditSystemEnabled = advancedOpen
    ? creditSystemEnabled
    : modePreset.creditSystemEnabled;

  // ── Handlers ──

  function handleAdvancedToggle(): void {
    if (!advancedOpen) {
      // Turning ON: seed the flag state from the CURRENT mode's
      // preset. See the file header.
      const preset = PLATFORM_MODE_PRESETS[platformMode];
      setIsQuoteRequestFree(preset.isQuoteRequestFree);
      setSubscriptionEnabled(preset.subscriptionEnabled);
      setCreditSystemEnabled(preset.creditSystemEnabled);
    }
    setAdvancedOpen((prev) => !prev);
  }

  function handleIntChange(
    event: ChangeEvent<HTMLInputElement>,
    setter: (n: number) => void,
  ): void {
    const n = Number(event.target.value);
    if (Number.isFinite(n) && Number.isInteger(n)) {
      setter(n);
    }
  }

  function handleWeightChange(
    key: keyof MatchingWeights,
    event: ChangeEvent<HTMLInputElement>,
  ): void {
    const n = Number(event.target.value);
    if (Number.isFinite(n) && n >= 0) {
      setMatchingWeights((prev) => ({ ...prev, [key]: n }));
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (isPending) return;

    setError(null);
    setErrorCode(null);

    const trimmedSlug = defaultCitySlug.trim();

    // See the file header "WHY WE SEND ALL FIELDS, NOT A DIFF" and
    // "WHY THE FLAGS ARE ONLY SENT WHEN ADVANCED IS OPEN".
    const base = {
      platformMode,
      defaultCitySlug: trimmedSlug,
      expectedQuoteCount,
      leadExpiryHours,
      quotationValidityDays,
      matchingWeights,
      enableOcrScan,
      enableGuestQuoteRequests,
      autoApproveProviders,
    };

    const input = advancedOpen
      ? {
          ...base,
          allowFlagOverride: true,
          isQuoteRequestFree,
          subscriptionEnabled,
          creditSystemEnabled,
        }
      : base;

    startTransition(async () => {
      const result = await updatePlatformConfig(input);

      if (result.success) {
        // The Server Action called `revalidatePath('/', 'layout')`;
        // the parent page will re-render with a new `config.updatedAt`
        // and remount this form. See "WHY NO SUCCESS STATE".
        return;
      }

      // Branch on code. See "WHY ERROR HANDLING BRANCHES ON code".
      if (result.code === 'PLATFORM_DEFAULT_CITY_NOT_FOUND') {
        setError(
          'The default city slug does not match any active city. Check the spelling, or verify the city is active in the Cities section before retrying.',
        );
        setErrorCode(result.code);
        return;
      }

      if (result.code === 'PLATFORM_DEFAULT_CITY_INVALID') {
        setError(
          'The default city references a country that no longer exists. Fix the parent country of that city before setting it as the platform default.',
        );
        setErrorCode(result.code);
        return;
      }

      if (result.code === 'PLATFORM_FLAG_OVERRIDE_NOT_PERMITTED') {
        setError(
          'The flag override was not sent correctly. This is a UI bug -- please report it with the code below.',
        );
        setErrorCode(result.code);
        return;
      }

      // Every other failure -- show the API's message verbatim.
      setError(result.error);
      setErrorCode(result.code);
    });
  }

  // ── Render ──

  const disabled = isPending;

  return (
    <form className={styles.form} onSubmit={handleSubmit}>
      {/* ───────────────────────── Section: Platform mode ─────── */}
      <section className={styles.section}>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>Platform mode</h2>
          <p className={styles.sectionHint}>
            The master posture. Picking a mode sets the three
            monetization flags to a preset -- no need to reason about
            them individually. See the preview below.
          </p>
        </div>

        <div className={styles.sectionBody}>
          <div className={styles.field}>
            <label htmlFor="platform-mode" className={styles.fieldLabel}>
              Mode
            </label>
            <select
              id="platform-mode"
              className={styles.fieldSelect}
              value={platformMode}
              onChange={(e) =>
                setPlatformMode(e.target.value as PlatformMode)
              }
              disabled={disabled}
            >
              {ORDERED_PLATFORM_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {PLATFORM_MODE_PRESETS[mode].label}
                </option>
              ))}
            </select>
          </div>

          <div className={styles.modePreview}>
            <p className={styles.modePreviewHeader}>
              When you save, these flags will be set to
            </p>
            <p className={styles.modePreviewDescription}>
              {modePreset.description}
            </p>
            <div className={styles.modePreviewFlags}>
              <ModePreviewFlag
                label="Quote requests free"
                value={previewIsQuoteRequestFree}
              />
              <ModePreviewFlag
                label="Subscription tiers enforced"
                value={previewSubscriptionEnabled}
              />
              <ModePreviewFlag
                label="Credit system active"
                value={previewCreditSystemEnabled}
              />
            </div>
          </div>
        </div>
      </section>

      {/* ───────────────────────── Section: Global defaults ────── */}
      <section className={styles.section}>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>Global defaults</h2>
          <p className={styles.sectionHint}>
            Fallbacks used across the platform when per-market or
            per-entity values are missing.
          </p>
        </div>

        <div className={styles.sectionBody}>
          <div className={styles.field}>
            <label htmlFor="default-city-slug" className={styles.fieldLabel}>
              Default city slug
            </label>
            <input
              id="default-city-slug"
              type="text"
              className={styles.fieldInput}
              value={defaultCitySlug}
              onChange={(e) => setDefaultCitySlug(e.target.value)}
              disabled={disabled}
              autoComplete="off"
              spellCheck={false}
            />
            <span className={styles.fieldHint}>
              Must reference an active city. The default currency is
              derived from the city&rsquo;s country -- it is not
              independently editable.
            </span>
          </div>

          <div className={styles.fieldGrid}>
            <div className={styles.field}>
              <label
                htmlFor="expected-quote-count"
                className={styles.fieldLabel}
              >
                Expected quote count
              </label>
              <input
                id="expected-quote-count"
                type="number"
                className={styles.fieldInput}
                value={expectedQuoteCount}
                onChange={(e) => handleIntChange(e, setExpectedQuoteCount)}
                disabled={disabled}
                min={1}
                max={20}
                step={1}
              />
              <span className={styles.fieldHint}>
                Advertised to customers (&ldquo;you will receive up to
                N quotes&rdquo;). Does not affect matching.
              </span>
            </div>

            <div className={styles.field}>
              <label
                htmlFor="lead-expiry-hours"
                className={styles.fieldLabel}
              >
                Lead expiry (hours)
              </label>
              <input
                id="lead-expiry-hours"
                type="number"
                className={styles.fieldInput}
                value={leadExpiryHours}
                onChange={(e) => handleIntChange(e, setLeadExpiryHours)}
                disabled={disabled}
                min={1}
                max={720}
                step={1}
              />
              <span className={styles.fieldHint}>
                How long a lead stays active before auto-expiring.
              </span>
            </div>
          </div>

          <div className={styles.field}>
            <label
              htmlFor="quotation-validity-days"
              className={styles.fieldLabel}
            >
              Quotation validity (days)
            </label>
            <input
              id="quotation-validity-days"
              type="number"
              className={styles.fieldInput}
              value={quotationValidityDays}
              onChange={(e) => handleIntChange(e, setQuotationValidityDays)}
              disabled={disabled}
              min={1}
              max={365}
              step={1}
            />
            <span className={styles.fieldHint}>
              Default validity window for a new quotation. Providers
              can override this per-quotation.
            </span>
          </div>
        </div>
      </section>

      {/* ───────────────────────── Section: Matching weights ───── */}
      <section className={styles.section}>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>Matching weights</h2>
          <p className={styles.sectionHint}>
            Relative importance of each factor in the 3-Match
            scoring formula. Weights are relative -- they do not need
            to sum to any particular total.
          </p>
        </div>

        <div className={styles.sectionBody}>
          <div className={styles.weightsGrid}>
            <WeightField
              id="weight-proximity"
              label="Proximity"
              value={matchingWeights.proximity}
              disabled={disabled}
              onChange={(e) => handleWeightChange('proximity', e)}
            />
            <WeightField
              id="weight-rating"
              label="Rating"
              value={matchingWeights.rating}
              disabled={disabled}
              onChange={(e) => handleWeightChange('rating', e)}
            />
            <WeightField
              id="weight-experience"
              label="Experience"
              value={matchingWeights.experience}
              disabled={disabled}
              onChange={(e) => handleWeightChange('experience', e)}
            />
            <WeightField
              id="weight-freshness"
              label="Freshness"
              value={matchingWeights.freshness}
              disabled={disabled}
              onChange={(e) => handleWeightChange('freshness', e)}
            />
            <WeightField
              id="weight-active-penalty"
              label="Active penalty"
              value={matchingWeights.activePenalty}
              disabled={disabled}
              onChange={(e) => handleWeightChange('activePenalty', e)}
            />
          </div>
        </div>
      </section>

      {/* ───────────────────────── Section: Feature flags ──────── */}
      <section className={styles.section}>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>Feature flags</h2>
          <p className={styles.sectionHint}>
            Independent gates for optional subsystems. None of these
            are tied to the platform mode.
          </p>
        </div>

        <div className={styles.sectionBody}>
          <ToggleRow
            id="enable-ocr-scan"
            label="Enable OCR scanning"
            hint="When on, uploaded attachments are scanned by the OCR provider. Text moderation runs regardless."
            checked={enableOcrScan}
            disabled={disabled}
            onChange={setEnableOcrScan}
          />
          <ToggleRow
            id="enable-guest-quote-requests"
            label="Enable guest quote requests"
            hint="When on, customers can post quote requests without registering. Not implemented in v1 -- reserved for future use."
            checked={enableGuestQuoteRequests}
            disabled={disabled}
            onChange={setEnableGuestQuoteRequests}
          />
          <ToggleRow
            id="auto-approve-providers"
            label="Auto-approve provider registrations"
            hint="When on, new providers are auto-approved. When off, an admin must verify each provider before they receive leads."
            checked={autoApproveProviders}
            disabled={disabled}
            onChange={setAutoApproveProviders}
          />
        </div>
      </section>

      {/* ───────────────────────── Section: Advanced ───────────── */}
      <section className={styles.section}>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>Advanced</h2>
          <p className={styles.sectionHint}>
            Direct control over the three monetization flags. Use
            with care -- this bypasses the mode preset.
          </p>
        </div>

        <div className={styles.sectionBody}>
          <div className={styles.advancedGate}>
            <input
              id="advanced-gate"
              type="checkbox"
              className={styles.advancedGateInput}
              checked={advancedOpen}
              onChange={handleAdvancedToggle}
              disabled={disabled}
            />
            <label
              htmlFor="advanced-gate"
              className={styles.advancedGateContent}
            >
              <span className={styles.advancedGateLabel}>
                Reveal advanced flags
              </span>
              <span className={styles.advancedGateHint}>
                When open, the three flags below are sent with the
                save and are NOT derived from the mode preset.
              </span>
            </label>
          </div>

          {advancedOpen ? (
            <div className={styles.advancedBody}>
              <p className={styles.advancedBanner}>
                The three flags below will be written as you set
                them, not as the mode preset implies. The API will
                record this write as a flag override. Reserve this
                for testing or a specific operational need.
              </p>

              <ToggleRow
                id="is-quote-request-free"
                label="Quote requests are free"
                hint="When on, quotations are submitted without any credit deduction."
                checked={isQuoteRequestFree}
                disabled={disabled}
                onChange={setIsQuoteRequestFree}
              />
              <ToggleRow
                id="subscription-enabled"
                label="Subscription tiers enforced"
                hint="When on, tier rules are enforced. When off, every provider passes as if on the full tier."
                checked={subscriptionEnabled}
                disabled={disabled}
                onChange={setSubscriptionEnabled}
              />
              <ToggleRow
                id="credit-system-enabled"
                label="Credit system active"
                hint="When on, the credit wallet is consulted and debited on quotation submission."
                checked={creditSystemEnabled}
                disabled={disabled}
                onChange={setCreditSystemEnabled}
              />
            </div>
          ) : null}
        </div>
      </section>

      {/* ───────────────────────── Error surface ───────────────── */}
      {error !== null ? (
        <p className={styles.errorText} role="alert">
          {error}
          {errorCode !== null ? (
            <span className={styles.errorCodeHint}>({errorCode})</span>
          ) : null}
        </p>
      ) : null}

      {/* ───────────────────────── Submit bar ──────────────────── */}
      <div className={styles.submitBar}>
        <button
          type="submit"
          className={`${styles.submitButton} ${
            isPending ? styles.submitButtonPending : ''
          }`}
          disabled={disabled}
        >
          {isPending ? 'Saving\u2026' : 'Save changes'}
        </button>
        <span className={styles.submitHint}>
          Last saved {formatRelativeTime(config.updatedAt)}
        </span>
      </div>
    </form>
  );
}

// -----------------------------------------------------------------------------
// Sub-components
// -----------------------------------------------------------------------------

/**
 * One line of the mode preview panel: a label and an ON / OFF value.
 * The value is styled green (ON) or red (OFF) so the operator reads
 * the state at a glance.
 */
function ModePreviewFlag({
  label,
  value,
}: {
  readonly label: string;
  readonly value: boolean;
}) {
  return (
    <div className={styles.modePreviewFlag}>
      <span className={styles.modePreviewFlagLabel}>{label}</span>
      <span
        className={`${styles.modePreviewFlagValue} ${
          value ? styles.modePreviewFlagOn : styles.modePreviewFlagOff
        }`}
      >
        {value ? 'ON' : 'OFF'}
      </span>
    </div>
  );
}

/**
 * One numeric input in the matching-weights grid.
 */
function WeightField({
  id,
  label,
  value,
  disabled,
  onChange,
}: {
  readonly id: string;
  readonly label: string;
  readonly value: number;
  readonly disabled: boolean;
  readonly onChange: (e: ChangeEvent<HTMLInputElement>) => void;
}) {
  return (
    <div className={styles.weightField}>
      <label htmlFor={id} className={styles.weightLabel}>
        {label}
      </label>
      <input
        id={id}
        type="number"
        className={styles.weightInput}
        value={value}
        onChange={onChange}
        disabled={disabled}
        min={0}
        step={0.01}
      />
    </div>
  );
}

/**
 * One boolean field: a checkbox, a bold label, and a hint line.
 * The whole row is wrapped in a `<div>`; the label is bound to the
 * input via `htmlFor` so clicking the label toggles the input.
 */
function ToggleRow({
  id,
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onChange: (value: boolean) => void;
}) {
  return (
    <div className={styles.toggleRow}>
      <input
        id={id}
        type="checkbox"
        className={styles.toggleInput}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        disabled={disabled}
      />
      <label htmlFor={id} className={styles.toggleContent}>
        <span className={styles.toggleLabel}>{label}</span>
        <span className={styles.toggleHint}>{hint}</span>
      </label>
    </div>
  );
}