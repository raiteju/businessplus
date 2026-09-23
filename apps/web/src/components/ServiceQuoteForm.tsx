/**
 * @businessplus/web - service quote form
 *
 * The interactive form on the service detail page. The "Add to
 * Quote" entry point for the cart flow.
 *
 * SCOPE
 *
 * The entire form is one Client Component. The Server Component
 * passes only serviceId and the FormField array - both serializable,
 * both stable. All interactivity lives on the client.
 *
 * SUBMISSION - EXPLICIT STATE, NOT useTransition
 *
 * A previous revision used useTransition to drive the button's
 * pending state. That produced a stuck UI: the Server Action
 * resolved but isPending never flipped back to false. The mechanism
 * is documented at length in git history - short version: React 19's
 * useTransition ties its pending state to the layout re-render that
 * revalidatePath schedules, and the flag does not reliably settle.
 *
 * This revision uses a plain useState boolean for isSubmitting,
 * managed with try/finally. That decouples the button's disabled
 * state from React's concurrent rendering.
 *
 * router.refresh() - WHY IT'S HERE
 *
 * revalidatePath invalidates the server cache but does not push new
 * data to the client by itself. router.refresh() explicitly
 * re-fetches the current route's server-rendered content, which is
 * what makes the header cart badge update after a successful add.
 *
 * ATTACHMENTS
 *
 * The customer can attach files (photos, PDFs) to a cart item. Each
 * file uploads to Cloudinary via the AttachmentUpload component
 * before the form is submitted, and the resulting public IDs are
 * sent to the API as attachmentPublicIds on the cart item payload.
 *
 * The attachmentPublicIds array is owned by THIS component - the
 * AttachmentUpload component is controlled and reports changes via
 * its onChange prop. See AttachmentUpload.tsx for the reasoning.
 *
 * POST-SUBMIT
 *
 * On success the component:
 *   1. Resets the browser form state.
 *   2. Clears the attachment list.
 *   3. Shows a success message.
 *   4. Calls router.refresh() so the header cart badge updates.
 *   5. Auto-dismisses the success message after a few seconds.
 *
 * It does NOT redirect to /cart - the customer may want to add
 * another service without leaving the page. A redirect is a
 * possible future change; the comment in handleSubmit marks where
 * it would go.
 */

'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent, type ReactNode } from 'react';

import type { FormField } from '@businessplus/shared-types';

import { addToCart } from '../lib/actions/cart.action';

import { AttachmentUpload } from './cart/AttachmentUpload';

import styles from './ServiceQuoteForm.module.css';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

export interface ServiceQuoteFormProps {
  /**
   * The service being quoted for. Passed through verbatim to
   * addToCart - the Server Action forwards it to POST /cart/items as
   * the serviceId field.
   */
  readonly serviceId: string;

  /**
   * The service's form schema fields. Rendered in array order.
   */
  readonly fields: readonly FormField[];
}

// -----------------------------------------------------------------------------
// Helpers - FormData normalization
// -----------------------------------------------------------------------------

/**
 * Convert a form's FormData into the flat shape the cart Server
 * Action expects.
 *
 * Rules:
 *   1. Iterate the union of keys present in the form.
 *   2. For each key, getAll returns every submitted value.
 *   3. length 0 -> empty array; 1 -> string; >1 -> array.
 *   4. File values are filtered out - attachments upload separately.
 */
function normalizeFormData(
  form: HTMLFormElement,
): Record<string, string | readonly string[]> {
  const fd = new FormData(form);
  const out: Record<string, string | readonly string[]> = {};

  const keys = new Set<string>();
  for (const key of fd.keys()) {
    keys.add(key);
  }

  for (const key of keys) {
    const values = fd
      .getAll(key)
      .filter((v): v is string => typeof v === 'string');

    if (values.length === 0) {
      out[key] = [];
    } else if (values.length === 1) {
      out[key] = values[0]!;
    } else {
      out[key] = values;
    }
  }

  return out;
}

// -----------------------------------------------------------------------------
// Helpers - field rendering
// -----------------------------------------------------------------------------

function fieldSpansFullRow(field: FormField): boolean {
  return field.type === 'textarea';
}

/**
 * Render a single enabled form control for the given field.
 *
 * Exhaustive switch over the FormField discriminated union. Adding a
 * new field type upstream makes this function fail to compile until
 * it is extended.
 */
function renderFieldControl(field: FormField): ReactNode {
  const required = field.required;

  switch (field.type) {
    case 'select':
      return (
        <select
          id={field.id}
          name={field.id}
          className={styles.control}
          required={required}
          multiple={field.multiple}
          defaultValue={
            field.multiple ? undefined : field.defaultValue ?? ''
          }
        >
          {!field.multiple && (
            <option value="">{field.placeholder ?? 'Select'}</option>
          )}
          {field.options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      );

    case 'text':
      return (
        <input
          id={field.id}
          name={field.id}
          type="text"
          className={styles.control}
          required={required}
          placeholder={field.placeholder ?? undefined}
          defaultValue={field.defaultValue ?? undefined}
          minLength={field.minLength ?? undefined}
          maxLength={field.maxLength ?? undefined}
        />
      );

    case 'textarea':
      return (
        <textarea
          id={field.id}
          name={field.id}
          className={styles.control}
          required={required}
          rows={field.rows}
          placeholder={field.placeholder ?? undefined}
          defaultValue={field.defaultValue ?? undefined}
          minLength={field.minLength ?? undefined}
          maxLength={field.maxLength ?? undefined}
        />
      );

    case 'number':
      return (
        <input
          id={field.id}
          name={field.id}
          type="number"
          className={styles.control}
          required={required}
          placeholder={field.placeholder ?? undefined}
          defaultValue={field.defaultValue ?? undefined}
          min={field.min ?? undefined}
          max={field.max ?? undefined}
          step={field.integerOnly ? 1 : 'any'}
        />
      );

    case 'radio':
      return (
        <div className={styles.optionGroup}>
          {field.options.map((option) => (
            <label key={option.value} className={styles.option}>
              <input
                type="radio"
                name={field.id}
                value={option.value}
                required={required}
                defaultChecked={field.defaultValue === option.value}
              />
              <span>{option.label}</span>
            </label>
          ))}
        </div>
      );

    case 'checkbox':
      return (
        <div className={styles.optionGroup}>
          {field.options.map((option) => (
            <label key={option.value} className={styles.option}>
              <input
                type="checkbox"
                name={field.id}
                value={option.value}
                defaultChecked={field.defaultValue === option.value}
              />
              <span>{option.label}</span>
            </label>
          ))}
        </div>
      );

    case 'date':
      return (
        <input
          id={field.id}
          name={field.id}
          type={field.includeTime ? 'datetime-local' : 'date'}
          className={styles.control}
          required={required}
          defaultValue={field.defaultValue ?? undefined}
        />
      );
  }
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function ServiceQuoteForm({ serviceId, fields }: ServiceQuoteFormProps) {
  const router = useRouter();

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<readonly string[] | null>(
    null,
  );
  const [showSuccess, setShowSuccess] = useState(false);

  // Attachments - the array of Cloudinary public IDs the customer
  // has uploaded for this cart item. Owned here; the child
  // AttachmentUpload component is controlled.
  const [attachmentPublicIds, setAttachmentPublicIds] = useState<
    readonly string[]
  >([]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (isSubmitting) {
      return;
    }

    // Capture the form element before the async work.
    const form = event.currentTarget;

    setErrorMessage(null);
    setFieldErrors(null);
    setShowSuccess(false);
    setIsSubmitting(true);

    const payload = normalizeFormData(form);

    try {
      const result = await addToCart(
        serviceId,
        payload,
        attachmentPublicIds,
      );

      if (result.success) {
        form.reset();
        setAttachmentPublicIds([]);
        setShowSuccess(true);

        router.refresh();

        setTimeout(() => {
          setShowSuccess(false);
        }, 4000);
        return;
      }

      if (result.errors !== undefined && result.errors.length > 0) {
        setFieldErrors(result.errors);
      } else {
        setErrorMessage(result.message);
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className={styles.formCard} noValidate={false}>
      <div className={styles.formGrid}>
        {fields.map((field) => (
          <div
            key={field.id}
            className={styles.field}
            data-span={fieldSpansFullRow(field) ? 'full' : 'half'}
          >
            <label className={styles.fieldLabel} htmlFor={field.id}>
              {field.label}
              {field.required && (
                <span aria-hidden="true" className={styles.requiredMark}>
                  {' '}
                  *
                </span>
              )}
            </label>
            {renderFieldControl(field)}
          </div>
        ))}
      </div>

      {/*
        Attachments - placed below the schema fields and above the
        submit button. A full-width section that lets the customer
        add photos or documents. Files upload immediately on
        selection; the submit button is what actually sends the
        resulting public IDs to the cart API.
      */}
      <div className={styles.attachmentSection}>
        <AttachmentUpload
          value={attachmentPublicIds}
          onChange={setAttachmentPublicIds}
          maxFiles={5}
          maxSizeMb={10}
        />
      </div>

      {/*
        Field-level errors from the API's 422 body.
      */}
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

      {/*
        General failure message - network, timeout, 500, etc.
      */}
      {errorMessage !== null && (
        <div role="alert" className={styles.errorBox}>
          <p className={styles.errorTitle}>{errorMessage}</p>
        </div>
      )}

      {/*
        Success confirmation.
      */}
      {showSuccess && (
        <div role="status" className={styles.successBox}>
          Added to your quote cart.
        </div>
      )}

      <button
        type="submit"
        className={styles.submitBtn}
        disabled={isSubmitting}
      >
        {isSubmitting ? 'Adding...' : 'Add to Quote'}
      </button>
    </form>
  );
}