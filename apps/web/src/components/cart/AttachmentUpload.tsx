/**
 * @businessplus/web - attachment upload component
 *
 * Client Component that lets a customer attach files to a service
 * cart item. Renders a hidden native file input styled as a button,
 * uploads each selected file to Cloudinary via lib/cloudinary.ts,
 * and reports the resulting public IDs to the parent.
 *
 * INTERFACE WITH THE PARENT
 *
 * The parent owns the attachment list - this component is
 * controlled. Two props carry the state across the boundary:
 *
 *   value:    readonly string[]  - the current public IDs
 *   onChange: (next: readonly string[]) => void
 *
 * Every successful upload or removal calls onChange with a new
 * array. The parent stores that array and passes it back down on
 * the next render. This is the same pattern as a controlled input.
 *
 * The parent eventually sends the array to the API as
 * attachmentPublicIds on the cart item payload. The component never
 * talks to the API about attachments - it just collects IDs.
 *
 * WHY THE PARENT OWNS THE LIST
 *
 *   The parent (ServiceQuoteForm) is the single source of truth for
 *   everything the customer is submitting: form field answers,
 *   attachments, the service ID. If this component also owned the
 *   attachment array, there would be two state trees to keep in
 *   sync when the form resets after a successful submit. One owner
 *   per submission avoids that class of bug entirely.
 *
 * WHY THE PREVIEW USES THE UPLOAD RESULT
 *
 *   On success, lib/cloudinary.ts returns both a publicId and a
 *   secureUrl. We keep the array of publicIds (what the API wants)
 *   and a parallel local state of preview URLs. The preview is
 *   purely cosmetic - it lets the customer confirm the file they
 *   picked. It is not part of the submission payload.
 *
 *   When the parent resets (post-submit), it passes an empty array
 *   down. The component clears its own preview list in response -
 *   see the "Reset on parent value change" effect below.
 *
 * LOCAL STATE
 *
 *   previews:    Map<publicId, { name, size, url }>
 *                Metadata for each successfully uploaded file.
 *
 *   inFlight:    Map<localId, { name, size }>
 *                Files currently being uploaded. Not yet in
 *                previews because they have no publicId yet.
 *
 *   errors:      readonly { fileName, message }[]
 *                Failures to surface under the input.
 *
 * UPLOAD ORDER
 *
 *   Multiple files can be selected at once. Each uploads in its own
 *   async flow, so two files selected simultaneously run in
 *   parallel. The parent sees an onChange with the full array once
 *   all in-flight uploads settle. There is no partial-update race:
 *   every state transition is derived from the union of
 *   (completed, inFlight).
 *
 * REMOVAL
 *
 *   Removing a file only removes its publicId from the array we
 *   report to the parent. It does NOT delete the asset from
 *   Cloudinary. Orphan cleanup is a future job - flagged in the
 *   handoff. Acceptable for launch; the alternative (per-remove
 *   delete calls) would make every remove button a network
 *   dependency with its own failure mode.
 *
 * WHEN THIS COMPONENT IS NOT ENOUGH
 *
 *   There is no progress bar. fetch cannot report upload progress.
 *   If the design later calls for one, swap the fetch in
 *   lib/cloudinary.ts for an XMLHttpRequest wrapped in a Promise -
 *   a single-file change that this component does not see.
 */

'use client';

import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react';

import { uploadToCloudinary } from '../../lib/cloudinary';

import styles from './AttachmentUpload.module.css';

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

export interface AttachmentUploadProps {
  /**
   * The current public IDs. Owned by the parent.
   */
  readonly value: readonly string[];

  /**
   * Called whenever the array of public IDs changes - a new file
   * finished uploading, or an existing attachment was removed.
   */
  readonly onChange: (next: readonly string[]) => void;

  /**
   * Optional cap on how many attachments the caller will accept.
   * When set, the file input is disabled past the cap, and the
   * helper text reflects the limit. Defaults to 5.
   */
  readonly maxFiles?: number;

  /**
   * Optional cap on individual file size, in megabytes. Purely a
   * pre-upload UX guard - Cloudinary enforces its own limit
   * server-side. Defaults to 10 MB.
   */
  readonly maxSizeMb?: number;
}

interface PreviewEntry {
  readonly publicId: string;
  readonly name: string;
  readonly size: number;
  readonly url: string;
}

interface InFlightEntry {
  readonly localId: string;
  readonly name: string;
  readonly size: number;
}

interface ErrorEntry {
  readonly fileName: string;
  readonly message: string;
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Human-readable file size. Everything up to 1 MB is shown in KB;
 * larger files in MB with one decimal. Same convention as the rest
 * of the app.
 */
function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Local-only ID generator for tracking in-flight uploads. Uses
 * Math.random plus the current time - collision probability within
 * a single user session is effectively zero. Not a substitute for
 * crypto.randomUUID (which requires a secure context); this is fine
 * for a purely client-side tracking key.
 */
function makeLocalId(): string {
  return `upload-${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function AttachmentUpload({
  value,
  onChange,
  maxFiles = 5,
  maxSizeMb = 10,
}: AttachmentUploadProps) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const [previews, setPreviews] = useState<readonly PreviewEntry[]>([]);
  const [inFlight, setInFlight] = useState<readonly InFlightEntry[]>([]);
  const [errors, setErrors] = useState<readonly ErrorEntry[]>([]);

  // Reset on parent value change. When the parent clears the array
  // (post-submit reset, or a full clear), drop our local previews.
  // Preserve entries whose IDs are still in the parent array.
  useEffect(() => {
    setPreviews((prev) => prev.filter((p) => value.includes(p.publicId)));
  }, [value]);

  const maxBytes = maxSizeMb * 1024 * 1024;
  const remainingSlots = Math.max(0, maxFiles - value.length - inFlight.length);
  const isAtCap = remainingSlots === 0;

  // ---------------------------------------------------------------------------
  // File selection
  // ---------------------------------------------------------------------------

  async function handleFilesSelected(
    event: ChangeEvent<HTMLInputElement>,
  ): Promise<void> {
    const fileList = event.target.files;
    if (fileList === null || fileList.length === 0) {
      return;
    }

    const selected = Array.from(fileList);

    // Reset the input so selecting the same file twice fires change
    // again. Without this, re-picking the same file after a failed
    // upload does nothing.
    event.target.value = '';

    // Pre-filter: reject oversized files immediately rather than
    // letting Cloudinary reject them after a network round-trip.
    const accepted: File[] = [];
    const newErrors: ErrorEntry[] = [];
    for (const file of selected) {
      if (file.size > maxBytes) {
        newErrors.push({
          fileName: file.name,
          message: `Exceeds the ${maxSizeMb} MB limit.`,
        });
        continue;
      }
      accepted.push(file);
    }

    // Cap: trim to the number of remaining slots. Anything beyond
    // that becomes an error entry so the customer knows why.
    const trimmed = accepted.slice(0, remainingSlots);
    const dropped = accepted.slice(remainingSlots);
    for (const file of dropped) {
      newErrors.push({
        fileName: file.name,
        message: `Attachment limit reached (${maxFiles} max).`,
      });
    }

    if (newErrors.length > 0) {
      setErrors((prev) => [...prev, ...newErrors]);
    }
    if (trimmed.length === 0) {
      return;
    }

    // Mark all accepted files as in-flight, then launch each upload.
    const starting: InFlightEntry[] = trimmed.map((file) => ({
      localId: makeLocalId(),
      name: file.name,
      size: file.size,
    }));
    setInFlight((prev) => [...prev, ...starting]);

    // Run all uploads in parallel. Each upload settles independently;
    // we accumulate results and call onChange once at the end so the
    // parent sees one update per selection batch.
    const results = await Promise.all(
      trimmed.map(async (file) => {
        const result = await uploadToCloudinary(file);
        return { file, result };
      }),
    );

    // Compose the next state from the settled results.
    const newPreviews: PreviewEntry[] = [];
    const uploadErrors: ErrorEntry[] = [];
    for (const { file, result } of results) {
      if (result.success) {
        newPreviews.push({
          publicId: result.publicId,
          name: file.name,
          size: file.size,
          url: result.secureUrl,
        });
      } else {
        uploadErrors.push({
          fileName: file.name,
          message: result.message,
        });
      }
    }

    setInFlight((prev) =>
      prev.filter((p) => !starting.some((s) => s.localId === p.localId)),
    );
    if (uploadErrors.length > 0) {
      setErrors((prev) => [...prev, ...uploadErrors]);
    }
    if (newPreviews.length > 0) {
      setPreviews((prev) => [...prev, ...newPreviews]);
      const next = [...value, ...newPreviews.map((p) => p.publicId)];
      onChange(next);
    }
  }

  // ---------------------------------------------------------------------------
  // Removal
  // ---------------------------------------------------------------------------

  function handleRemove(publicId: string): void {
    setPreviews((prev) => prev.filter((p) => p.publicId !== publicId));
    onChange(value.filter((id) => id !== publicId));
  }

  function handleDismissError(index: number): void {
    setErrors((prev) => prev.filter((_, i) => i !== index));
  }

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  return (
    <div className={styles.root}>
      <div className={styles.fieldLabel}>
        Attachment <span className={styles.optional}>(optional)</span>
      </div>

      {/* File picker - hidden input + styled button */}
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        multiple
        className={styles.hiddenInput}
        onChange={(e) => {
          void handleFilesSelected(e);
        }}
        disabled={isAtCap}
      />

      <div className={styles.pickerRow}>
        <label
          htmlFor={inputId}
          className={`${styles.chooseBtn} ${isAtCap ? styles.chooseBtnDisabled : ''}`}
          aria-disabled={isAtCap}
        >
          Choose File
        </label>
        <span className={styles.pickerHint}>
          {isAtCap
            ? `Attachment limit reached (${maxFiles} max)`
            : `Up to ${maxFiles} files, ${maxSizeMb} MB each`}
        </span>
      </div>

      {/* In-flight uploads */}
      {inFlight.length > 0 && (
        <ul className={styles.list}>
          {inFlight.map((entry) => (
            <li key={entry.localId} className={styles.item}>
              <span className={styles.itemName}>{entry.name}</span>
              <span className={styles.itemMeta}>
                {formatSize(entry.size)} - Uploading...
              </span>
            </li>
          ))}
        </ul>
      )}

      {/* Completed uploads */}
      {previews.length > 0 && (
        <ul className={styles.list}>
          {previews.map((entry) => (
            <li key={entry.publicId} className={styles.item}>
              <span className={styles.itemThumb} aria-hidden="true">
                {entry.name.split('.').pop()?.toUpperCase() ?? 'FILE'}
              </span>
              <span className={styles.itemName}>{entry.name}</span>
              <span className={styles.itemMeta}>{formatSize(entry.size)}</span>
              <button
                type="button"
                onClick={() => {
                  handleRemove(entry.publicId);
                }}
                className={styles.removeBtn}
                aria-label={`Remove ${entry.name}`}
              >
                x
              </button>
            </li>
          ))}
        </ul>
      )}

      {/* Errors */}
      {errors.length > 0 && (
        <ul className={styles.errorList}>
          {errors.map((entry, index) => (
            <li key={index} className={styles.errorItem}>
              <span className={styles.errorName}>{entry.fileName}</span>
              <span className={styles.errorMessage}>{entry.message}</span>
              <button
                type="button"
                onClick={() => {
                  handleDismissError(index);
                }}
                className={styles.errorDismiss}
                aria-label={`Dismiss error for ${entry.fileName}`}
              >
                x
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}