'use client';

/**
 * @businessplus/web - quotation submission form
 *
 * Client Component that renders the provider's response form on a
 * lead detail page. Owns all form state, validates inputs locally for
 * UX, and submits through the `submitQuotation` Server Action.
 *
 * ---------------------------------------------------------------------
 * PROPS
 * ---------------------------------------------------------------------
 *
 *   `lead`      -- the `ProviderLeadView` loaded by the page. Carries
 *                  `quoteRequestId` and `itemId`, which are the two
 *                  IDs the API requires on `CreateQuotationInput`.
 *
 *   `currency`  -- ISO 4217 code (AED / USD / NPR) shown as a prefix
 *                  on the amount input. Display only; the API derives
 *                  the authoritative currency from the parent QR.
 *
 * ---------------------------------------------------------------------
 * FORM FIELDS
 * ---------------------------------------------------------------------
 *
 *   Amount        REQUIRED  -- major units, converted to minor before send
 *   Message       REQUIRED  -- free text, moderated server-side
 *   Duration      optional  -- number + unit (Hours / Days / Weeks / Months)
 *   Valid until   REQUIRED  -- date, must be in the future
 *   Inclusions    optional  -- one per line, becomes a string array
 *   Exclusions    optional  -- one per line, becomes a string array
 *   Attachments   optional  -- up to 10 files from the provider's
 *                              library; images and PDFs/documents
 *
 * ---------------------------------------------------------------------
 * DURATION -- NUMBER + SEGMENTED UNIT BUTTONS
 * ---------------------------------------------------------------------
 *
 *   The API's `CreateQuotationInput.estimatedDuration` is a structured
 *   `{ value, unit }` pair. The form presents two controls side by
 *   side:
 *
 *     [ 4 ]   [ Hours | Days | Weeks | Months ]
 *
 *   Why SEGMENTED BUTTONS, not a native `<select>`:
 *
 *     - Native `<select>` dropdown positioning is browser-controlled.
 *       Chrome and Firefox disagree on whether the option list opens
 *       above or below the trigger, and neither respects CSS overrides
 *       for placement.
 *     - A segmented control renders the four choices inline, so the
 *       user sees every option at a glance and picks in one click
 *       instead of two.
 *     - The four units are short words. They fit comfortably on one
 *       row even on mobile.
 *
 *   The four units map directly to `DurationUnit` from shared-types.
 *   No conversion happens client-side; the value + unit pair flows
 *   to the API verbatim.
 *
 * ---------------------------------------------------------------------
 * HOURS AS A FIRST-CLASS UNIT
 * ---------------------------------------------------------------------
 *
 *   Sub-day durations are the majority case for short-duration services
 *   (cleaning, handyman, plumbing, AC repair). The previous contract
 *   forced these into integer days, which was a 6x overstatement for a
 *   4-hour job. The `EstimatedDuration` contract with an `hours` unit
 *   fixes that.
 *
 * ---------------------------------------------------------------------
 * AMOUNT -- MAJOR TO MINOR CONVERSION
 * ---------------------------------------------------------------------
 *
 *   The user types major units ("250" or "250.50"); we send
 *   `amountMinor` (25000 / 25050). `Math.round` collapses float
 *   imprecision.
 *
 * ---------------------------------------------------------------------
 * ATTACHMENTS -- PICKER-BASED FLOW
 * ---------------------------------------------------------------------
 *
 *   The provider picks from their library via the shared
 *   `<MediaPicker mode="multi">`. The picker handles:
 *
 *     - Loading the current asset library (paginated, "Load more").
 *     - Uploading new files (`uploadToCloudinary` + `recordUpload`).
 *     - Selection UI (tile toggles, check badges, confirm button).
 *     - The `MAX_ATTACHMENTS` cap, enforced inside the picker via
 *       `maxCount`.
 *
 *   `resourceTypes` is `['image', 'raw']`. The API's Zod schema for
 *   `attachmentPublicIds` accepts any Cloudinary asset; the picker's
 *   own file input filters the OS dialog to `image/*` and common
 *   document MIME types (see `acceptFor` in `MediaPicker.tsx`). Video
 *   is deliberately excluded -- a provider has no use case for
 *   attaching a raw video file to a quotation, and Cloudinary's
 *   video pipeline has different performance characteristics than
 *   image / raw delivery.
 *
 *   The picker is seeded with `initialSelectedIds` set to the
 *   current `attachments` IDs, so reopening shows the current
 *   selection already checked. On confirm, the picker returns the
 *   FULL selection (additions + pre-existing), and this form
 *   REPLACES its `attachments` state with that array.
 *
 * ---------------------------------------------------------------------
 * ATTACHMENT TILES -- IMAGE VS. RAW RENDERING
 * ---------------------------------------------------------------------
 *
 *   `MediaAsset.resourceType` tells us exactly what kind of asset we
 *   have. The tile branches:
 *
 *     resourceType === 'image'  ->  <img src={secureUrl}>
 *                                   The CDN serves an image; the
 *                                   browser renders it as a thumb.
 *
 *     resourceType === 'raw'    ->  <span>{format.toUpperCase()}</span>
 *                                   A PDF, DOCX, XLSX, etc. The
 *                                   browser does NOT render these as
 *                                   inline images -- an <img> pointing
 *                                   at a PDF shows a broken-image
 *                                   icon. The format token (PDF,
 *                                   DOCX, ...) is a legible stand-in
 *                                   that tells the user what kind of
 *                                   file is attached.
 *
 *   This mirrors the exact branch that `MediaLibraryGrid` and
 *   `MediaPicker` already implement. Before this revision, this
 *   form rendered `<img>` unconditionally -- a PDF attachment showed
 *   a broken image icon in the confirmation grid. The attachment
 *   still uploaded correctly and the API stored the publicId
 *   correctly; only the client-side preview was broken.
 *
 *   Why the format token, not an icon: the tile is 96px square.
 *   A text token ("PDF", "DOCX") is legible at that size, matches
 *   the library and picker tiles, and requires no per-format asset
 *   table. If a richer visual ever becomes a requirement, that is a
 *   shared `<FileTile>` component for all three surfaces -- not a
 *   one-off icon here.
 *
 *   Why no thumbnail for PDFs: Cloudinary can generate a first-page
 *   preview for PDFs via a `pg_1` transform on the `image` endpoint,
 *   but that requires requesting the asset AS an image while it is
 *   stored AS raw. The transform is served from a different URL
 *   than `secureUrl`, requires an additional Cloudinary feature flag,
 *   and the resulting thumbnail is often illegible at 96px. Not worth
 *   the complexity for a preview the user will click to open anyway.
 *
 * ---------------------------------------------------------------------
 * VALIDATION -- CLIENT IS UX, SERVER IS AUTHORITY
 * ---------------------------------------------------------------------
 *
 *   HTML5 constraints block obviously bad submissions. The explicit
 *   checks inside `buildInput` handle the cases HTML5 cannot: empty
 *   amount, non-numeric amount, amount <= 0, past validity date,
 *   duration value out of range.
 *
 *   Failure sets a form-level error via `LAST_VALIDATION_ERROR`. One
 *   banner, one source of truth -- the API's structured `errors[]`
 *   comes back through the same channel on server-side failures.
 *
 * ---------------------------------------------------------------------
 * SUBMISSION FLOW
 * ---------------------------------------------------------------------
 *
 *   On valid submit:
 *     1. `isSubmitting = true` (disables the whole form).
 *     2. Call `submitQuotation(input)`.
 *     3. On success: set success message, `router.refresh()`. The
 *        page re-renders with the lead in `quoted` state and this
 *        form unmounts.
 *     4. On failure: API message in the error banner. Re-enable.
 *
 * ---------------------------------------------------------------------
 * WHY `useState<boolean>` PENDING FLAGS
 * ---------------------------------------------------------------------
 *
 *   Lesson #204. Next.js 16's `useTransition` does not reliably
 *   settle when the Server Action revalidates.
 */

import { useState, type FormEvent } from 'react';

import { useRouter } from 'next/navigation';

import type {
  CreateQuotationInput,
  DurationUnit,
  MediaAsset,
  ProviderLeadView,
} from '@businessplus/shared-types';

import { submitQuotation } from '../../lib/actions/provider.action';
import { MediaPicker } from '../shared/MediaPicker';

import styles from './QuotationForm.module.css';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Default validity window for a new quotation. Fourteen days matches
 * the typical lifespan of a live quote request.
 */
const DEFAULT_VALIDITY_DAYS = 14;

/**
 * Upper bound on the duration value, mirroring the API's Zod
 * schema cap (independent of unit). Duplicated here so the input's
 * `max` attribute matches the server's constraint.
 */
const MAX_DURATION_VALUE = 365;

/**
 * Server-side cap on `attachmentPublicIds`. Mirrors the `.max(10)` in
 * `createQuotationSchema`. Same client-is-UX / server-is-authority
 * posture as `MAX_DURATION_VALUE`.
 *
 * Also passed to `<MediaPicker maxCount={MAX_ATTACHMENTS}>` so the
 * picker enforces the cap in its selection UI. The two references
 * agree by construction -- this constant is the only source.
 */
const MAX_ATTACHMENTS = 10;

/**
 * The four selectable units, in display order. Segmented control
 * renders these left-to-right.
 */
const DURATION_UNIT_OPTIONS: readonly {
  readonly value: DurationUnit;
  readonly label: string;
}[] = [
  { value: 'hours', label: 'Hours' },
  { value: 'days', label: 'Days' },
  { value: 'weeks', label: 'Weeks' },
  { value: 'months', label: 'Months' },
];

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

interface QuotationFormProps {
  readonly lead: ProviderLeadView;
  readonly currency: string;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function QuotationForm({ lead, currency }: QuotationFormProps) {
  const router = useRouter();

  // -- Form state --
  const [amountInput, setAmountInput] = useState('');
  const [message, setMessage] = useState('');
  const [durationValue, setDurationValue] = useState('');
  const [durationUnit, setDurationUnit] = useState<DurationUnit>('days');
  const [validUntilInput, setValidUntilInput] = useState(() =>
    isoDateFromToday(DEFAULT_VALIDITY_DAYS),
  );
  const [inclusionsInput, setInclusionsInput] = useState('');
  const [exclusionsInput, setExclusionsInput] = useState('');

  // -- Attachment state --
  const [attachments, setAttachments] = useState<readonly MediaAsset[]>(
    [],
  );
  const [isPickerOpen, setIsPickerOpen] = useState(false);

  // -- Pending + message state --
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // -- Derived --
  const canAddMoreAttachments = attachments.length < MAX_ATTACHMENTS;

  // -- Handlers --------------------------------------------------------

  async function handleSubmit(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }

    setError(null);
    setSuccess(null);

    const input = buildInput({
      lead,
      amountInput,
      message,
      durationValue,
      durationUnit,
      validUntilInput,
      inclusionsInput,
      exclusionsInput,
      attachmentPublicIds: attachments.map((a) => a.publicId),
    });

    if (input === null) {
      setError(LAST_VALIDATION_ERROR.value ?? 'Please check your inputs.');
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await submitQuotation(input);
      if (result.success) {
        setSuccess('Quotation submitted');
        router.refresh();
      } else {
        setError(result.message);
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  // -- Attachments: open the picker --

  function openPicker(): void {
    if (isSubmitting) {
      return;
    }
    setIsPickerOpen(true);
  }

  // -- Attachments: picker confirm --

  /**
   * Fires when `<MediaPicker>` confirms a selection.
   *
   * The picker returns the FULL selection, not a delta -- additions
   * plus anything pre-seeded via `initialSelectedIds`. We REPLACE
   * the local `attachments` state with that array rather than
   * appending. That is what makes reopen-after-deselect work
   * correctly.
   */
  function handlePickerSelect(assets: readonly MediaAsset[]): void {
    setAttachments(assets);
  }

  // -- Attachments: remove one locally --

  /**
   * Local-only removal for the per-tile X button. Does NOT touch
   * the picker -- the next time the picker opens, it seeds from the
   * updated `attachments` array.
   */
  function handleRemoveAttachment(assetId: string): void {
    setAttachments((prev) => prev.filter((a) => a.id !== assetId));
  }

  // -- Render ----------------------------------------------------------

  return (
    <form className={styles.form} onSubmit={handleSubmit} noValidate>
      {/* -- Amount -- */}
      <div className={styles.field}>
        <label className={styles.label} htmlFor="q-amount">
          Your price
        </label>
        <div className={styles.inputWithPrefix}>
          <span className={styles.inputPrefix} aria-hidden="true">
            {currency}
          </span>
          <input
            id="q-amount"
            type="number"
            className={styles.inputPrefixed}
            value={amountInput}
            onChange={(e) => setAmountInput(e.target.value)}
            min={0}
            step="0.01"
            placeholder="0.00"
            required
            disabled={isSubmitting}
            inputMode="decimal"
          />
        </div>
      </div>

      {/* -- Duration -- */}
      <div className={styles.field}>
        <label className={styles.label} htmlFor="q-duration">
          Estimated duration
        </label>
        <p className={styles.help}>
          How long the job will take from acceptance to completion.
          Optional.
        </p>
        <div className={styles.durationRow}>
          <input
            id="q-duration"
            type="number"
            className={styles.durationValueInput}
            value={durationValue}
            onChange={(e) => setDurationValue(e.target.value)}
            min={1}
            max={MAX_DURATION_VALUE}
            step={1}
            placeholder="e.g. 4"
            disabled={isSubmitting}
            inputMode="numeric"
          />
          <div
            className={styles.durationSegmented}
            role="group"
            aria-label="Duration unit"
          >
            {DURATION_UNIT_OPTIONS.map((option) => {
              const active = durationUnit === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  className={
                    active
                      ? `${styles.durationSegment} ${styles.durationSegmentActive}`
                      : styles.durationSegment
                  }
                  onClick={() => setDurationUnit(option.value)}
                  disabled={isSubmitting}
                  aria-pressed={active}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* -- Valid until -- */}
      <div className={styles.field}>
        <label className={styles.label} htmlFor="q-valid-until">
          Price valid until
        </label>
        <p className={styles.help}>
          After this date the customer can no longer accept this
          quotation.
        </p>
        <input
          id="q-valid-until"
          type="date"
          className={styles.input}
          value={validUntilInput}
          onChange={(e) => setValidUntilInput(e.target.value)}
          required
          disabled={isSubmitting}
        />
      </div>

      {/* -- Message -- */}
      <div className={styles.field}>
        <label className={styles.label} htmlFor="q-message">
          Message to the customer
        </label>
        <p className={styles.help}>
          Introduce yourself, describe how you would approach the job,
          and answer any questions in the request. Contact information
          is automatically hidden.
        </p>
        <textarea
          id="q-message"
          className={styles.textarea}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          rows={5}
          maxLength={2000}
          placeholder="Tell the customer why they should pick you..."
          required
          disabled={isSubmitting}
        />
        <p className={styles.charCount}>
          {message.length} / 2000
        </p>
      </div>

      {/* -- Inclusions -- */}
      <div className={styles.field}>
        <label className={styles.label} htmlFor="q-inclusions">
          What is included
        </label>
        <p className={styles.help}>
          One item per line. Optional but recommended — customers
          compare inclusions when they decide.
        </p>
        <textarea
          id="q-inclusions"
          className={styles.textarea}
          value={inclusionsInput}
          onChange={(e) => setInclusionsInput(e.target.value)}
          rows={3}
          placeholder={'All supplies included\nPost-service walkthrough'}
          disabled={isSubmitting}
        />
      </div>

      {/* -- Exclusions -- */}
      <div className={styles.field}>
        <label className={styles.label} htmlFor="q-exclusions">
          What is not included
        </label>
        <p className={styles.help}>
          One item per line. Prevents scope disputes after award.
        </p>
        <textarea
          id="q-exclusions"
          className={styles.textarea}
          value={exclusionsInput}
          onChange={(e) => setExclusionsInput(e.target.value)}
          rows={3}
          placeholder={'Heavy furniture moving\nWall cleaning above 3m'}
          disabled={isSubmitting}
        />
      </div>

      {/* -- Attachments -- */}
      <div className={styles.field}>
        <span className={styles.label}>
          Attachments
          <span className={styles.optionalLabel}> (optional)</span>
        </span>
        <p className={styles.help}>
          Add up to {MAX_ATTACHMENTS} files — site photos, sketches,
          or a PDF of detailed specs. Pick from your library or upload
          new ones.
        </p>

        <div className={styles.attachmentGrid}>
          {attachments.map((attachment) => {
            const isImage = attachment.resourceType === 'image';
            return (
              <div
                key={attachment.id}
                className={styles.attachmentTile}
              >
                {isImage ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={attachment.secureUrl}
                    alt=""
                    className={styles.attachmentThumb}
                    loading="lazy"
                    decoding="async"
                  />
                ) : (
                  // Raw assets (PDF, DOCX, ...) do not render as images.
                  // See "ATTACHMENT TILES -- IMAGE VS. RAW RENDERING"
                  // in the file header.
                  <span
                    className={styles.attachmentFileLabel}
                    aria-hidden="true"
                  >
                    {attachment.format.toUpperCase()}
                  </span>
                )}
                <button
                  type="button"
                  className={styles.attachmentRemove}
                  onClick={() => handleRemoveAttachment(attachment.id)}
                  disabled={isSubmitting}
                  aria-label={`Remove ${attachment.originalName}`}
                >
                  <CloseIcon />
                </button>
              </div>
            );
          })}

          {canAddMoreAttachments && !isSubmitting && (
            <button
              type="button"
              className={styles.attachmentAddTile}
              onClick={openPicker}
              aria-label={
                attachments.length === 0
                  ? 'Add attachments'
                  : 'Manage attachments'
              }
            >
              <PlusIcon />
              <span className={styles.attachmentAddLabel}>
                {attachments.length === 0 ? 'Add' : 'Edit'}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* -- Message banners -- */}
      {error !== null && (
        <div role="alert" className={styles.errorBanner}>
          {error}
        </div>
      )}
      {success !== null && (
        <div role="status" className={styles.successBanner}>
          {success}
        </div>
      )}

      {/* -- Submit -- */}
      <button
        type="submit"
        className={styles.submitBtn}
        disabled={isSubmitting}
      >
        {isSubmitting ? 'Submitting...' : 'Submit quotation'}
      </button>

      {/* -- Media picker modal (multi-select, image + raw) -- */}
      <MediaPicker
        open={isPickerOpen}
        onOpenChange={setIsPickerOpen}
        onSelect={handlePickerSelect}
        mode="multi"
        maxCount={MAX_ATTACHMENTS}
        resourceTypes={['image', 'raw']}
        initialSelectedIds={attachments.map((a) => a.id)}
        title="Choose attachments for your quotation"
      />
    </form>
  );
}

// -----------------------------------------------------------------------------
// Validation + input construction
// -----------------------------------------------------------------------------

/**
 * Module-scoped slot for the last validation error message. Same
 * posture as before -- `buildInput` returns the parsed input or
 * `null`, and stashes the human-readable error here.
 */
const LAST_VALIDATION_ERROR: { value: string | null } = { value: null };

interface BuildInputArgs {
  readonly lead: ProviderLeadView;
  readonly amountInput: string;
  readonly message: string;
  readonly durationValue: string;
  readonly durationUnit: DurationUnit;
  readonly validUntilInput: string;
  readonly inclusionsInput: string;
  readonly exclusionsInput: string;
  readonly attachmentPublicIds: readonly string[];
}

/**
 * Validate the form fields and construct the `CreateQuotationInput`
 * for the API. Returns `null` on any validation failure, with the
 * reason stashed in `LAST_VALIDATION_ERROR.value`.
 */
function buildInput(args: BuildInputArgs): CreateQuotationInput | null {
  LAST_VALIDATION_ERROR.value = null;

  // -- Amount --
  const amountMajor = Number.parseFloat(args.amountInput.trim());
  if (!Number.isFinite(amountMajor) || amountMajor <= 0) {
    LAST_VALIDATION_ERROR.value =
      'Enter a price greater than zero.';
    return null;
  }
  const amountMinor = Math.round(amountMajor * 100);

  // -- Message --
  const trimmedMessage = args.message.trim();
  if (trimmedMessage.length === 0) {
    LAST_VALIDATION_ERROR.value =
      'Please write a message to the customer.';
    return null;
  }

  // -- Valid until --
  const trimmedValidUntil = args.validUntilInput.trim();
  if (trimmedValidUntil.length === 0) {
    LAST_VALIDATION_ERROR.value =
      'Please choose a date the price is valid until.';
    return null;
  }
  const parsedValidUntil = new Date(trimmedValidUntil);
  if (
    Number.isNaN(parsedValidUntil.getTime()) ||
    parsedValidUntil.getTime() <= Date.now()
  ) {
    LAST_VALIDATION_ERROR.value =
      'The validity date must be in the future.';
    return null;
  }

  // -- Duration (optional, structured) --
  let estimatedDuration: { value: number; unit: DurationUnit } | undefined;
  const trimmedDuration = args.durationValue.trim();
  if (trimmedDuration.length > 0) {
    const parsedDuration = Number.parseInt(trimmedDuration, 10);
    if (
      !Number.isFinite(parsedDuration) ||
      parsedDuration < 1 ||
      parsedDuration > MAX_DURATION_VALUE
    ) {
      LAST_VALIDATION_ERROR.value =
        `Duration must be between 1 and ${MAX_DURATION_VALUE}.`;
      return null;
    }
    estimatedDuration = {
      value: parsedDuration,
      unit: args.durationUnit,
    };
  }

  // -- Inclusions / exclusions --
  const inclusions = parseMultilineList(args.inclusionsInput);
  const exclusions = parseMultilineList(args.exclusionsInput);

  const input: CreateQuotationInput = {
    quoteRequestId: args.lead.quoteRequestId,
    itemId: args.lead.itemId,
    amountMinor,
    message: trimmedMessage,
    validUntil: trimmedValidUntil,
    ...(estimatedDuration !== undefined ? { estimatedDuration } : {}),
    ...(inclusions.length > 0 ? { inclusions } : {}),
    ...(exclusions.length > 0 ? { exclusions } : {}),
    ...(args.attachmentPublicIds.length > 0
      ? { attachmentPublicIds: args.attachmentPublicIds }
      : {}),
  };

  return input;
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Split a textarea's content into a clean list of non-empty trimmed
 * lines. Used for both `inclusions` and `exclusions`.
 */
function parseMultilineList(raw: string): string[] {
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/**
 * Format a date `daysFromNow` in the future as `YYYY-MM-DD`, the
 * format `<input type="date">` expects.
 */
function isoDateFromToday(daysFromNow: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysFromNow);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// -----------------------------------------------------------------------------
// Icons
// -----------------------------------------------------------------------------

function CloseIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </svg>
  );
}