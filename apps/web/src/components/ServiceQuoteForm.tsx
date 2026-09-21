/**
 * @businessplus/web — service quote form
 *
 * The interactive form on the service detail page. This is the
 * "Add to Quote" entry point for the cart flow — the first Client
 * Component boundary introduced by Slice 6.
 *
 * ═════════════════════════════════════════════════════════════════════
 * SCOPE — WHY THE WHOLE FORM IS A CLIENT COMPONENT
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Alternative designs considered and rejected:
 *
 *   (A) Server Component form + `<SubmitButton>` Client Component
 *       that uses `useFormStatus`.
 *
 *       Rejected because the submission has to do more than flip a
 *       pending flag: it must normalize the `FormData` into the
 *       `Record<string, string | readonly string[]>` shape the
 *       Server Action expects, branch on the discriminated-union
 *       result, surface field-level errors from the API's 422 body,
 *       and manage a success state. Splitting that across a Server
 *       Component form and a Client Component button means passing
 *       callbacks over the serialization boundary (not allowed) or
 *       adding a wrapper Server Action purely for argument reshaping
 *       (churn on a file we already shipped).
 *
 *   (B) Server Component form with `<form action={serverAction}>`
 *       and `.bind(null, serviceId)` for partial application.
 *
 *       Rejected for the same reason as (A) plus one: the FormData
 *       normalization still has to happen somewhere, and doing it
 *       inside the Server Action forces the action to know about
 *       HTML form encoding — a coupling that makes the action
 *       unusable from any non-form caller (e.g. a future "re-add to
 *       cart" flow that constructs the payload programmatically).
 *
 *   The chosen shape: the entire form is one Client Component. The
 *   Server Component passes only `serviceId` and the `FormField[]`
 *   array — both serializable, both stable. All interactivity lives
 *   on the client where it belongs.
 *
 * ═════════════════════════════════════════════════════════════════════
 * SUBMISSION — EXPLICIT STATE, NOT `useTransition`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The previous revision used `useTransition` to drive the button's
 *   pending state. That produced a stuck UI: the Server Action
 *   resolved (the green success message showed), but `isPending` from
 *   `useTransition` never flipped back to `false`. Symptom: the
 *   button stayed on "Adding…" indefinitely and the layout never
 *   re-rendered — which in turn meant the header cart badge stayed
 *   at its stale count.
 *
 *   The mechanism: React 19's `useTransition` tracks the promise of
 *   the async callback. When a Server Action inside that callback
 *   calls `revalidatePath('/', 'layout')`, Next.js schedules a
 *   re-render of the entire layout tree. React's concurrent renderer
 *   ties the transition's pending state to that re-render. If the
 *   re-render is slow, deferred, or doesn't propagate back into the
 *   transition's scope, `isPending` stays `true`.
 *
 *   This revision replaces `useTransition` with a plain
 *   `useState<boolean>` for `isSubmitting`, managed explicitly with
 *   `try`/`finally`. That decouples the button's disabled state from
 *   React's concurrent rendering — the flag flips to `false` the
 *   moment the Server Action's promise settles, no matter what the
 *   framework is doing with the layout tree.
 *
 *   This is the tradeoff: we lose React's automatic handling of
 *   "don't flash a Suspense fallback during a transition." We don't
 *   have a Suspense boundary above this form today, so that benefit
 *   was theoretical. In exchange, we get a button that reliably
 *   un-sticks and a submission flow whose state we can reason about.
 *
 * ═════════════════════════════════════════════════════════════════════
 * `router.refresh()` — WHY IT'S HERE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The Server Action's `revalidatePath('/', 'layout')` invalidates
 *   the server cache for the layout tree. But invalidation alone
 *   does not push new data to the client — something has to *fetch*
 *   the freshly-invalidated RSC payload. In Next.js 15, Server
 *   Actions triggered that fetch automatically. In Next.js 16 the
 *   behavior is less reliable, and empirically it does not happen
 *   here.
 *
 *   `router.refresh()` from `next/navigation` explicitly re-fetches
 *   the current route's server-rendered content. Called after a
 *   successful add, it forces the layout (which owns the header and
 *   reads `getCartItemCount()`) to re-render with the fresh count.
 *
 *   Without this, `revalidatePath` invalidates the server cache but
 *   nothing asks for the new payload — the header stays stale.
 *   Together, they compose correctly: the action invalidates, the
 *   client refreshes, the fresh data lands.
 *
 * ═════════════════════════════════════════════════════════════════════
 * POST-SUBMIT — SUCCESS FEEDBACK, NOT A REDIRECT
 * ═════════════════════════════════════════════════════════════════════
 *
 *   On success this component:
 *     1. Resets the form (browser-native, clears every input).
 *     2. Shows an "Added to your quote cart" confirmation below the
 *        button.
 *     3. Calls `router.refresh()` so the layout re-renders and the
 *        header cart count updates.
 *     4. Auto-dismisses the confirmation after a few seconds.
 *
 *   It does NOT redirect to `/cart`. That page does not exist yet
 *   (handoff §24 #38) — a redirect today would land the user on a 404
 *   immediately after a successful add, which reads as a failure.
 *   The redirect is the correct end state and lands with the `/cart`
 *   page slice; a code comment marks the exact line to change.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ERROR HANDLING — THREE VISIBLE STATES
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The submit handler branches on the discriminated-union result
 *   from `addToCart`:
 *
 *     success: true                     → reset form + success message
 *                                         + router.refresh()
 *     success: false, errors present    → field-level error list
 *     success: false, no errors         → single-line error message
 *
 *   The `errors` array (from the API's 422 body) is rendered as a
 *   bullet list. The component does not currently map each entry back
 *   to its source field — the API returns bare strings, not
 *   `{ field, message }` pairs, so field-level highlighting would
 *   require a contract change. Bullet-listing them is honest and
 *   adequate for launch; the field-mapping upgrade is a shared-types
 *   evolution, not a Web-side fix.
 *
 *   `CART_CITY_MISMATCH` is deliberately NOT special-cased here yet.
 *   The proper UX is a two-button prompt — "Clear cart and start
 *   fresh" vs. "Keep existing cart" — which requires calling
 *   `clearCart` and re-adding, and that flow needs a confirmation
 *   modal. It lands as its own slice once the cart page exists. For
 *   now the mismatch surfaces through the generic error list, which
 *   is at least truthful.
 */

'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent, type ReactNode } from 'react';

import type { FormField } from '@businessplus/shared-types';

import { addToCart } from '../lib/actions/cart.action';

import styles from './ServiceQuoteForm.module.css';

// ─────────────────────────────────────────────────────────────────────────────
// Props
// ─────────────────────────────────────────────────────────────────────────────

export interface ServiceQuoteFormProps {
  /**
   * The service being quoted for. Passed through verbatim to
   * `addToCart` — the Server Action forwards it to
   * `POST /cart/items` as the `serviceId` field. The API derives
   * `categoryId` and `cityId` server-side; we never send either.
   */
  readonly serviceId: string;

  /**
   * The service's form schema fields. Rendered in array order, per
   * `FormSchema.fields` ("Order matters for UI rendering" —
   * shared-types/catalog.ts). Passed as a serializable array, not
   * as a `FormSchema` object, so the Client Component sees exactly
   * what it renders and nothing else.
   */
  readonly fields: readonly FormField[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Module-private helpers — FormData normalization
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Convert a `<form>`'s `FormData` into the flat shape the cart Server
 * Action expects: `Record<string, string | readonly string[]>`.
 *
 * The rules, in order:
 *
 *   1. Iterate the UNION of keys present in the form. Not every key
 *      the schema declares — a checkbox group with zero checked
 *      boxes contributes no entries at all, so the `FormData` does
 *      not enumerate it. Passing the schema's `fields` array in
 *      here would require a per-field-type presence check; leaving
 *      absent keys absent is simpler and matches the API contract
 *      (validation runs server-side against the schema, and an
 *      absent key is treated as "not answered").
 *
 *   2. For each key, `getAll(key)` returns every submitted value
 *      under that name, in document order. A single-value field
 *      yields one entry; a checkbox group or multi-select yields N;
 *      a field with zero checked values yields zero.
 *
 *   3. Branches:
 *      - `length === 0` → not reachable via the union (a key only
 *        appears in the union because at least one entry exists),
 *        but handled explicitly for safety: an empty array is the
 *        correct multi-value representation of "unchecked all".
 *      - `length === 1` → single string. This covers every single-
 *        value field type and also the case of a checkbox group
 *        with exactly one box checked. That last case is a known
 *        ambiguity — the API's `FormField` union distinguishes
 *        `checkbox` (always array) from `text` (always string), and
 *        this helper loses that distinction at the boundary. The
 *        API's Zod validator coerces based on the schema, so a
 *        single-checked-box checkbox still validates correctly.
 *      - `length > 1` → array. Order is preserved (browser document
 *        order), which matters for stable analytics.
 *
 *   4. `File` values are filtered out. This form has no file inputs
 *      — attachments upload to Cloudinary from a separate component
 *      and arrive as public-ID strings, never as `File` objects.
 *      The filter is defensive: if a future field type introduces a
 *      file input, its `File` entries are dropped here rather than
 *      silently stringified into "[object File]" on the API side.
 *
 * `form` is `HTMLFormElement` because we read `.elements` semantics
 * via the `FormData` constructor — passing a raw `FormData` would
 * not let us detect the "zero entries" case cleanly (it can, but the
 * `keys()` iterator only yields present keys, which loses the
 * distinction between "field missing" and "field present, empty").
 * Reading from the element gives us both.
 */
function normalizeFormData(
  form: HTMLFormElement,
): Record<string, string | readonly string[]> {
  const fd = new FormData(form);
  const out: Record<string, string | readonly string[]> = {};

  // The set of distinct keys. `FormData.keys()` can yield the same
  // key multiple times for multi-value fields; dedupe with a Set.
  const keys = new Set<string>();
  for (const key of fd.keys()) {
    keys.add(key);
  }

  for (const key of keys) {
    const values = fd
      .getAll(key)
      .filter((v): v is string => typeof v === 'string');

    if (values.length === 0) {
      // Every entry under this key was a File (filtered out), or
      // the browser submitted an empty entry list. Emit an empty
      // array so the API sees "answered, with no values" rather
      // than "not answered". The two are semantically different
      // for a `checkbox` field.
      out[key] = [];
    } else if (values.length === 1) {
      out[key] = values[0]!;
    } else {
      out[key] = values;
    }
  }

  return out;
}

// ─────────────────────────────────────────────────────────────────────────────
// Module-private helpers — field rendering
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Whether a field should occupy the full width of the two-column
 * form grid. Kept in sync with the disabled-preview renderer that
 * previously lived in `services/[slug]/page.tsx` — the layout the
 * design reference shows.
 */
function fieldSpansFullRow(field: FormField): boolean {
  return field.type === 'textarea';
}

/**
 * Render a single enabled form control for the given field.
 *
 * Exhaustive switch over the `FormField` discriminated union
 * (shared-types/catalog.ts). Adding a new field type upstream makes
 * this function fail to compile until it is extended — the point of
 * the union, and the reason this helper is not casted or widened.
 *
 * Every control carries BOTH `id` (for `<label htmlFor>`
 * association) and `name` (for `FormData` submission) set to
 * `field.id`. The contract guarantees `field.id` is a valid JS
 * identifier, which is also a valid HTML `id` and `name`. Using the
 * same string for both is intentional — any divergence between the
 * two would silently break either the label or the submission.
 *
 * `required` is passed through to the browser's native constraint
 * validation. The API validates independently server-side (§27
 * #173: "Server-side validation is defense in depth") — the native
 * check is a UX affordance, not a security boundary.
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
            field.multiple
              ? undefined
              : field.defaultValue ?? ''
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

// ─────────────────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────────────────

export function ServiceQuoteForm({ serviceId, fields }: ServiceQuoteFormProps) {
  const router = useRouter();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<readonly string[] | null>(
    null,
  );
  const [showSuccess, setShowSuccess] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    // Guard against double-submit. The check is a plain state read —
    // synchronous, so two rapid clicks in the same tick are caught by
    // the first one's `setIsSubmitting(true)` before the second
    // reads the value... except React state reads are batched. For a
    // stricter guard, the button is also `disabled={isSubmitting}`,
    // which the browser enforces at the DOM level between ticks.
    if (isSubmitting) {
      return;
    }

    // Capture the form element BEFORE the async work — `event.currentTarget`
    // is nulled out by React after the handler returns, and the
    // Server Action runs asynchronously. Reading `currentTarget`
    // after the await would throw.
    const form = event.currentTarget;

    // Clear stale feedback before every attempt. A user who fixes a
    // validation error and resubmits should not see the previous
    // error flash again while the new request is in flight.
    setErrorMessage(null);
    setFieldErrors(null);
    setShowSuccess(false);
    setIsSubmitting(true);

    const payload = normalizeFormData(form);

    try {
      const result = await addToCart(serviceId, payload);

      if (result.success) {
        // Reset the browser's form state. Uncontrolled inputs clear
        // natively — no per-field state to reset.
        form.reset();
        setShowSuccess(true);

        // Force the layout to re-fetch so the header's cart badge
        // updates. See "`router.refresh()` — WHY IT'S HERE" in the
        // file header. Without this, the Server Action's
        // `revalidatePath('/', 'layout')` invalidates the server
        // cache but nothing pushes the new payload to the client.
        router.refresh();

        /*
          TODO(cart-page): replace the success state with a redirect
          once `/cart` exists (handoff §24 #38):

              router.push('/cart');

          The `router` is already wired for that change — only this
          branch needs the one-line swap. The success message and
          `setShowSuccess(true)` become dead at that point and should
          be removed together.
        */

        // Auto-dismiss the success message. The timeout is cleared
        // implicitly by component unmount — a subsequent submit
        // resets `showSuccess` to false, so a stale timer firing
        // after that is a no-op.
        setTimeout(() => {
          setShowSuccess(false);
        }, 4000);
        return;
      }

      // Failure path. The API may return field-level errors (422)
      // or a general message (everything else).
      if (result.errors !== undefined && result.errors.length > 0) {
        setFieldErrors(result.errors);
      } else {
        setErrorMessage(result.message);
      }
    } finally {
      // Always un-stick the button, on every path — success, error,
      // unexpected throw. This is the whole reason we moved away from
      // `useTransition`: the framework's own pending-state management
      // is not reliable when the Server Action calls
      // `revalidatePath('/', 'layout')`.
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
        Field-level errors from the API's 422 body. Rendered as a
        bullet list — the API returns bare strings, not `{ field,
        message }` pairs, so per-field highlighting would require a
        shared-types evolution. See the file header "ERROR HANDLING".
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

      {/* General failure message — network, timeout, 500, etc. */}
      {errorMessage !== null && (
        <div role="alert" className={styles.errorBox}>
          <p className={styles.errorTitle}>{errorMessage}</p>
        </div>
      )}

      {/* Success confirmation. See the TODO in `handleSubmit` — this
          whole block goes away once the redirect to `/cart` lands. */}
      {showSuccess && (
        <div role="status" className={styles.successBox}>
          Added to your quote cart.
        </div>
      )}

      <button type="submit" className={styles.submitBtn} disabled={isSubmitting}>
        {isSubmitting ? 'Adding…' : 'Add to Quote'}
      </button>
    </form>
  );
}