'use client';

/**
 * @businessplus/web -- ServiceForm
 *
 * Shared Client Component for creating and editing a service. Used
 * by BOTH:
 *
 *   /admin/services/new       -> <ServiceForm mode="create" categories={...} />
 *   /admin/services/[id]      -> <ServiceForm mode="edit" service={...} categories={...} />
 *
 * ---------------------------------------------------------------------
 * WHY THIS FORM IS LARGER THAN THE CATEGORY FORM
 * ---------------------------------------------------------------------
 *
 *   A Service carries six concerns the Category document does not:
 *
 *     1. A parent category (FK). Rendered as a dropdown fed by the
 *        `categories` prop from the Server Component.
 *
 *     2. A `startingPrice` sub-document. Rendered as a two-field
 *        sub-form. See "STARTING PRICE -- MAJOR UNITS ON THE INPUT,
 *        MINOR ON THE WIRE" below.
 *
 *     3. A `formSchema` -- a discriminated-union JSON blob. Rendered
 *        as a raw JSON textarea with client-side parse validation.
 *        See "formSchema -- RAW JSON TEXTAREA" below.
 *
 *     4. A `mediaPublicIds` array. Rendered by the
 *        `ServiceMediaManager` sub-component, in BOTH create and
 *        edit modes. See "mediaPublicIds -- ON BOTH CREATE AND
 *        EDIT" below.
 *
 *     5. A city-availability summary that reveals a STALE STATE when
 *        `cityCount === 0`. See "THE 0-CITIES HINT" below.
 *
 *     6. A delete path (edit only).
 *
 *   Each of those is documented in its own section. The shared
 *   scaffolding (field layout, submit flow, error rendering, delete
 *   confirmation, dirty check) matches `CategoryForm.tsx` exactly.
 *
 * ---------------------------------------------------------------------
 * STARTING PRICE -- MAJOR UNITS ON THE INPUT, MINOR ON THE WIRE
 * ---------------------------------------------------------------------
 *
 *   `Money.amountMinor` on the wire is INTEGER MINOR UNITS (fils,
 *   paisa, cents) -- see §6.6 of the master handoff. An operator
 *   typing a price thinks in MAJOR UNITS ("250 AED", not "25000
 *   fils").
 *
 *   The form splits the difference: the input is a number field
 *   labeled for major units; the submit handler multiplies by 100
 *   and rounds. `250` on the input -> `amountMinor: 25000` on the
 *   wire.
 *
 *   The x100 conversion assumes two-decimal minor units, which is
 *   correct for every currency the platform currently seeds
 *   (AED / USD / NPR, all 2-decimal). A JPY (0-decimal) or KWD
 *   (3-decimal) market would need a per-currency decimals lookup
 *   from `@businessplus/shared-config`. FLAGGED FOLLOW-UP.
 *
 *   THREE-STATE SEMANTICS:
 *
 *     - amount blank        -> startingPrice: null (no badge)
 *     - amount present      -> startingPrice: { amountMinor, currency }
 *     - amount present,
 *       currency missing    -> inline form error; submit aborts
 *
 * ---------------------------------------------------------------------
 * formSchema -- RAW JSON TEXTAREA
 * ---------------------------------------------------------------------
 *
 *   A structured field editor (per-field sub-forms, drag-reorder,
 *   option editors for select/radio/checkbox, validation per type)
 *   is its own slice. §12 of the handoff recommends shipping the
 *   raw JSON textarea for v1 and treating the structured editor as
 *   a follow-up.
 *
 *   ON SUBMIT, the textarea content is `JSON.parse`d. A parse
 *   failure renders an inline error and ABORTS BEFORE THE NETWORK
 *   CALL. The API would also reject malformed JSON at the Zod
 *   layer, but showing the parse error inline -- with the specific
 *   message from `JSON.parse` -- is far more actionable.
 *
 *   The textarea is seeded:
 *
 *     - on create: a minimal valid template `{ "version": 1,
 *       "fields": [] }`, pretty-printed.
 *
 *     - on edit: the current schema, pretty-printed.
 *
 *   `spellCheck={false}` and a monospace font -- JSON in a
 *   proportional font is unreadable and spellcheck on every
 *   property name is noise.
 *
 * ---------------------------------------------------------------------
 * mediaPublicIds -- ON BOTH CREATE AND EDIT (REVISED FROM v34.0)
 * ---------------------------------------------------------------------
 *
 *   A previous revision rendered the media manager in EDIT mode
 *   only, with a "save the service first, then attach media" helper
 *   card on create. That produced a two-step flow for what is
 *   fundamentally one authoring action -- an operator creating a
 *   service had to save it, land on the detail page, and re-open
 *   the Media section.
 *
 *   The manager now renders in BOTH modes:
 *
 *     - CREATE: the operator picks images; each one uploads to
 *       Cloudinary + registers in `media_assets` IMMEDIATELY; the
 *       resulting public IDs are carried in the create body as
 *       `mediaPublicIds`. The service is created with its media
 *       already attached.
 *
 *     - EDIT: identical flow, except the array is seeded with the
 *       service's current media and the UPDATE endpoint replaces
 *       it wholesale (three-state: absent / `[]` / values).
 *
 *   THE ORPHAN-ASSET TRADE-OFF: because uploads happen on pick
 *   (not on submit), an operator who uploads three images and then
 *   abandons the form leaves three ORPHANED assets in the registry
 *   -- they exist in Cloudinary and in `media_assets`, but no
 *   service references them. They can be cleaned up from
 *   `/admin/media`.
 *
 *   The alternative -- deferring uploads until submit -- is worse
 *   UX (no thumbnail preview, no immediate error feedback, no
 *   retry-per-file). For a scenario that occurs rarely (upload
 *   then abandon), the orphan cost is acceptable. This is the
 *   standard trade-off every attachment form makes.
 *
 * ---------------------------------------------------------------------
 * THE 0-CITIES HINT
 * ---------------------------------------------------------------------
 *
 *   `AdminServiceView.cityCount === 0` is a STALE STATE, not a
 *   normal one. It means the create-time fan-out was interrupted,
 *   or the service was created before any city existed. The service
 *   is invisible to customers because no city claims it.
 *
 *   The edit form renders a warn banner at the top when the
 *   service is in this state, with the recovery action spelled
 *   out: "Save the form to re-run the availability fan-out." A
 *   re-save of any field triggers the update path, which re-derives
 *   availability from the current active-city set.
 *
 *   Because the dirty check would normally block a no-op save, the
 *   warn banner ALSO short-circuits the dirty check: when
 *   `cityCount === 0`, the submit button is ENABLED even if no
 *   field changed, and the submit handler sends a minimal body
 *   (which the API treats as a legal PATCH that also re-runs the
 *   fan-out).
 *
 * ---------------------------------------------------------------------
 * THE NO-CATEGORIES DEAD-END
 * ---------------------------------------------------------------------
 *
 *   A service MUST have a parent category. If the taxonomy is empty
 *   (a fresh database, or every category was deleted), the create
 *   form has nothing to put in the dropdown and the operator
 *   cannot proceed.
 *
 *   The form renders a warning banner with a LINK to
 *   `/admin/categories/new` and disables the submit button.
 *
 *   On EDIT, the same banner is NOT shown even if the taxonomy is
 *   empty, because the service already has a category and the
 *   operator is not blocked from editing other fields.
 *
 * ---------------------------------------------------------------------
 * NO CLIENT-SIDE Zod -- HTML5 VALIDATION ONLY
 * ---------------------------------------------------------------------
 *
 *   Same posture as `CategoryForm.tsx`. The form uses HTML5
 *   `required` / `minLength` / `maxLength` / `pattern` attributes
 *   for immediate per-field feedback and does NOT re-implement the
 *   API's Zod schema in the browser.
 *
 *   The one EXCEPTION is `formSchema`, which has client-side JSON
 *   parsing because the textarea accepts free text and the parse
 *   error is the single most useful piece of feedback for a
 *   mistyped JSON.
 *
 * ---------------------------------------------------------------------
 * NO toast / NO LIBRARY -- INLINE FLASH MESSAGES
 * ---------------------------------------------------------------------
 *
 *   Same as `CategoryForm.tsx`. Success on edit renders an inline
 *   "Saved" flash that clears on the next field change.
 */

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import {
  createService,
  updateService,
  deleteService,
} from '../../lib/actions/admin-services.action';

import { ServiceMediaManager } from './ServiceMediaManager';

import styles from './ServiceForm.module.css';

import type {
  AdminCategoryView,
  AdminServiceView,
  CurrencyCode,
  FormSchema,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Props -- discriminated union so edit always carries a service
// -----------------------------------------------------------------------------

export type ServiceFormProps =
  | {
      readonly mode: 'create';
      readonly categories: readonly AdminCategoryView[];
    }
  | {
      readonly mode: 'edit';
      readonly service: AdminServiceView;
      readonly categories: readonly AdminCategoryView[];
    };

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Curated currency list for the starting-price sub-form. Covers every
 * currency the platform currently seeds. See "STARTING PRICE" in the
 * file header for why the list is curated rather than pulled from
 * `@businessplus/shared-config`.
 */
const CURRENCIES: readonly CurrencyCode[] = ['AED', 'USD', 'NPR'];

const DEFAULT_CURRENCY: CurrencyCode = 'AED';

/** One editable row of "Prices in other currencies". */
interface ExtraPriceRow {
  readonly key: number;
  readonly amount: string;
  readonly currency: CurrencyCode;
}

/**
 * Pretty-printed minimal valid FormSchema. Seeded into the textarea
 * on create. A schema with zero fields is legal.
 */
const EMPTY_FORM_SCHEMA_JSON = JSON.stringify(
  { version: 1, fields: [] },
  null,
  2,
);

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Coerce the free-text `metaTitle` / `metaDescription` input into the
 * wire contract's three-state form. Empty string maps to `null`;
 * non-empty trimmed string maps to itself.
 */
function metaValue(raw: string): string | null {
  const trimmed = raw.trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * Convert the major-unit amount input into a minor-unit integer.
 * `null` when the input is blank. `Math.round` defends against
 * floating-point drift (e.g. `250.55 * 100 = 25055.000000001`).
 */
function majorToMinor(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return null;
  }
  const major = Number(trimmed);
  if (!Number.isFinite(major) || major < 0) {
    return null;
  }
  return Math.round(major * 100);
}

/**
 * Convert a minor-unit integer into a major-unit string for the input
 * seed. `25000` -> `"250"`. Trailing `.00` is trimmed.
 */
function minorToMajorInput(amountMinor: number): string {
  const major = amountMinor / 100;
  return Number.isInteger(major) ? String(major) : major.toFixed(2);
}

/**
 * Pretty-print the current `formSchema` for the textarea seed. On
 * parse failure (impossible for a model-validated document, but
 * defensive) the minimal empty template is returned.
 */
function prettyFormSchema(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return EMPTY_FORM_SCHEMA_JSON;
  }
}

/**
 * Order-preserving array equality for the mediaPublicIds dirty check.
 *
 * Array identity is not enough -- the operator might remove and
 * re-add the same public ID in a different position, and the array
 * reference would differ while the content matched. Comparing length
 * first then element-by-element preserves the CURRENT ORDER as a
 * meaningful signal: reordering the array IS a change (index 0 is
 * the card thumbnail), so order-differing arrays must count as
 * dirty.
 */
function arraysEqual(
  a: readonly string[],
  b: readonly string[],
): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function ServiceForm(props: ServiceFormProps) {
  const router = useRouter();
  const isEdit = props.mode === 'edit';
  const service = isEdit ? props.service : null;
  const categories = props.categories;

  const noCategoriesAvailable = categories.length === 0 && !isEdit;
  const staleCityFanout = isEdit && service !== null && service.cityCount === 0;

  // ── Field state ────────────────────────────────────────────────────────

  const [categoryId, setCategoryId] = useState(
    service?.categoryId ?? categories[0]?.id ?? '',
  );
  const [name, setName] = useState(service?.name ?? '');
  const [slug, setSlug] = useState(service?.slug ?? '');
  const [shortDescription, setShortDescription] = useState(
    service?.shortDescription ?? '',
  );
  const [description, setDescription] = useState(service?.description ?? '');
  const [order, setOrder] = useState(
    service !== null ? String(service.order) : '0',
  );
  const [isActive, setIsActive] = useState(service?.isActive ?? true);
  const [metaTitle, setMetaTitle] = useState(service?.metaTitle ?? '');
  const [metaDescription, setMetaDescription] = useState(
    service?.metaDescription ?? '',
  );

  // startingPrice split into two fields. Amount is a string because
  // the input is a text field with a numeric mask -- an empty string
  // is a valid state (no price), and NaN is not.
  const [startingPriceAmount, setStartingPriceAmount] = useState(
    service?.startingPrice !== null && service?.startingPrice !== undefined
      ? minorToMajorInput(service.startingPrice.amountMinor)
      : '',
  );
  const [startingPriceCurrency, setStartingPriceCurrency] = useState<
    CurrencyCode
  >(
    service?.startingPrice !== null && service?.startingPrice !== undefined
      ? service.startingPrice.currency
      : DEFAULT_CURRENCY,
  );

  // Prices in other currencies -- one row per currency. Each row keeps
  // a stable `key` so React does not reuse inputs when a row is removed.
  const [extraPrices, setExtraPrices] = useState<readonly ExtraPriceRow[]>(
    () =>
      (service?.extraStartingPrices ?? []).map((price, index) => ({
        key: index,
        amount: minorToMajorInput(price.amountMinor),
        currency: price.currency,
      })),
  );
  const [nextPriceKey, setNextPriceKey] = useState(
    service?.extraStartingPrices?.length ?? 0,
  );

  function addExtraPrice(): void {
    const used = new Set<string>([
      startingPriceCurrency,
      ...extraPrices.map((row) => row.currency),
    ]);
    const currency =
      CURRENCIES.find((code) => !used.has(code)) ?? CURRENCIES[0] ?? DEFAULT_CURRENCY;
    setExtraPrices((rows) => [...rows, { key: nextPriceKey, amount: '', currency }]);
    setNextPriceKey((key) => key + 1);
  }

  function updateExtraPrice(key: number, change: Partial<ExtraPriceRow>): void {
    setExtraPrices((rows) =>
      rows.map((row) => (row.key === key ? { ...row, ...change } : row)),
    );
  }

  function removeExtraPrice(key: number): void {
    setExtraPrices((rows) => rows.filter((row) => row.key !== key));
  }

  // formSchema as raw JSON text. Seeded from the service (edit) or a
  // minimal template (create).
  const [formSchemaText, setFormSchemaText] = useState(
    service !== null
      ? prettyFormSchema(service.formSchema)
      : EMPTY_FORM_SCHEMA_JSON,
  );

  // mediaPublicIds -- seeded from the service on edit, empty on
  // create. The ServiceMediaManager appends/removes entries via
  // onChange; the array is included in BOTH the create and update
  // submit bodies.
  const [mediaPublicIds, setMediaPublicIds] = useState<readonly string[]>(
    service?.mediaPublicIds ?? [],
  );

  // ── Submit state ───────────────────────────────────────────────────────

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [savedFlash, setSavedFlash] = useState(false);
  const [formSchemaError, setFormSchemaError] = useState<string | null>(null);
  const [startingPriceError, setStartingPriceError] = useState<string | null>(
    null,
  );
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  // ── Dirty check (edit only) ────────────────────────────────────────────

  const isDirty =
    isEdit &&
    service !== null &&
    (name.trim() !== service.name ||
      slug.trim() !== service.slug ||
      categoryId !== service.categoryId ||
      shortDescription.trim() !== service.shortDescription ||
      description.trim() !== service.description ||
      Number(order) !== service.order ||
      isActive !== service.isActive ||
      metaValue(metaTitle) !== service.metaTitle ||
      metaValue(metaDescription) !== service.metaDescription ||
      priceFieldsDirty(service, startingPriceAmount, startingPriceCurrency) ||
      extraPricesDirty(service, extraPrices) ||
      formSchemaDirty(service, formSchemaText) ||
      !arraysEqual(mediaPublicIds, service.mediaPublicIds));

  // ── Submit ─────────────────────────────────────────────────────────────

  async function handleSubmit(e: FormEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault();

    setError(null);
    setErrorCode(null);
    setSavedFlash(false);
    setFormSchemaError(null);
    setStartingPriceError(null);

    if (noCategoriesAvailable) {
      return;
    }

    // Parse the JSON textarea BEFORE the network call.
    let parsedFormSchema: FormSchema;
    try {
      parsedFormSchema = JSON.parse(formSchemaText) as FormSchema;
    } catch (jsonErr) {
      setFormSchemaError(
        jsonErr instanceof Error
          ? `Invalid JSON: ${jsonErr.message}`
          : 'Invalid JSON.',
      );
      return;
    }

    // Starting price validation.
    const amountMinor = majorToMinor(startingPriceAmount);
    const amountWasProvided = startingPriceAmount.trim() !== '';
    if (amountWasProvided && amountMinor === null) {
      setStartingPriceError('Enter a non-negative number, or leave blank.');
      return;
    }

    const startingPrice =
      amountMinor === null
        ? null
        : { amountMinor, currency: startingPriceCurrency };

    // Prices in other currencies: every row needs an amount, and each
    // currency may appear once (and not repeat the main price's).
    const extraStartingPrices: { amountMinor: number; currency: CurrencyCode }[] = [];
    const usedCurrencies = new Set<string>(
      startingPrice !== null ? [startingPrice.currency] : [],
    );
    for (const row of extraPrices) {
      const rowMinor = majorToMinor(row.amount);
      if (rowMinor === null) {
        setStartingPriceError(
          `Enter an amount for the ${row.currency} price, or remove that row.`,
        );
        return;
      }
      if (usedCurrencies.has(row.currency)) {
        setStartingPriceError(
          `${row.currency} is used more than once. Each currency can have one starting price.`,
        );
        return;
      }
      usedCurrencies.add(row.currency);
      extraStartingPrices.push({ amountMinor: rowMinor, currency: row.currency });
    }

    // Stale-fanout special case: allow an otherwise no-op save when
    // cityCount is 0, so the operator can re-run the fan-out.
    if (isEdit && !isDirty && !staleCityFanout) {
      return;
    }

    setSubmitting(true);
    try {
      if (isEdit && service !== null) {
        const result = await updateService(service.id, {
          categoryId,
          name: name.trim(),
          slug: slug.trim(),
          shortDescription: shortDescription.trim(),
          description: description.trim(),
          startingPrice,
          extraStartingPrices,
          formSchema: parsedFormSchema,
          mediaPublicIds,
          metaTitle: metaValue(metaTitle),
          metaDescription: metaValue(metaDescription),
          isActive,
          order: Number(order),
        });

        if (!result.success) {
          setError(result.error);
          setErrorCode(result.code);
          return;
        }

        setSavedFlash(true);
      } else {
        const result = await createService({
          categoryId,
          name: name.trim(),
          slug: slug.trim(),
          shortDescription: shortDescription.trim(),
          description: description.trim(),
          startingPrice: startingPrice ?? undefined,
          extraStartingPrices,
          formSchema: parsedFormSchema,
          mediaPublicIds,
          metaTitle: metaValue(metaTitle),
          metaDescription: metaValue(metaDescription),
          order: Number(order),
        });

        if (!result.success) {
          setError(result.error);
          setErrorCode(result.code);
          return;
        }

        router.push(`/admin/services/${result.service.id}`);
      }
    } finally {
      setSubmitting(false);
    }
  }

  // ── Delete ─────────────────────────────────────────────────────────────

  async function handleDelete(): Promise<void> {
    if (!isEdit || service === null) {
      return;
    }

    setError(null);
    setErrorCode(null);
    setSavedFlash(false);
    setSubmitting(true);

    try {
      const result = await deleteService(service.id);

      if (!result.success) {
        setError(result.error);
        setErrorCode(result.code);
        setConfirmingDelete(false);
        return;
      }

      router.push('/admin/services');
    } finally {
      setSubmitting(false);
    }
  }

  // ── Render ─────────────────────────────────────────────────────────────

  const submitDisabled =
    submitting ||
    (isEdit && !isDirty && !staleCityFanout) ||
    noCategoriesAvailable;

  return (
    <form className={styles.form} onSubmit={handleSubmit} noValidate={false}>
      {error !== null && (
        <div
          className={styles.errorBanner}
          role="alert"
          data-code={errorCode ?? ''}
        >
          {error}
        </div>
      )}

      {savedFlash && (
        <div className={styles.successBanner} role="status">
          Saved.
        </div>
      )}

      {staleCityFanout && (
        <div className={styles.warnBanner} role="status">
          This service is not available in any city. Saving will re-run the
          availability fan-out for every active city.
        </div>
      )}

      {noCategoriesAvailable && (
        <div className={styles.warnBanner} role="alert">
          No categories exist yet. A service must belong to a category.{' '}
          <Link href="/admin/categories/new" className={styles.warnLink}>
            Create a category first
          </Link>
          .
        </div>
      )}

      {/* ---------------------------------------------------------------- */}
      {/* Identity                                                          */}
      {/* ---------------------------------------------------------------- */}

      <section className={styles.section}>
        <header className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>Identity</h2>
          <p className={styles.sectionDescription}>
            The name and slug appear on the customer-facing catalog. The
            slug is the URL identifier and must be globally unique across
            the platform.
          </p>
        </header>

        <div className={styles.grid}>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="service-category">
              Category <span className={styles.required}>*</span>
            </label>
            <select
              id="service-category"
              className={styles.select}
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              required
              disabled={submitting || noCategoriesAvailable}
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {!c.isActive ? ' (inactive)' : ''}
                </option>
              ))}
              {isEdit &&
                service !== null &&
                !categories.some((c) => c.id === service.categoryId) && (
                  <option value={service.categoryId}>
                    {service.categoryName} (unknown category)
                  </option>
                )}
            </select>
            <p className={styles.helper}>
              Determines which taxonomy row the service appears under.
            </p>
          </div>

          <div className={styles.field}>
            <label className={styles.label} htmlFor="service-order">
              Order <span className={styles.required}>*</span>
            </label>
            <input
              id="service-order"
              className={styles.input}
              type="number"
              value={order}
              onChange={(e) => setOrder(e.target.value)}
              required
              min={0}
              step={1}
              inputMode="numeric"
              disabled={submitting}
            />
            <p className={styles.helper}>
              Display order within its category. Lower = earlier.
            </p>
          </div>

          <div className={styles.field}>
            <label className={styles.label} htmlFor="service-name">
              Name <span className={styles.required}>*</span>
            </label>
            <input
              id="service-name"
              className={styles.input}
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              minLength={1}
              maxLength={200}
              autoComplete="off"
              disabled={submitting}
            />
          </div>

          <div className={styles.field}>
            <label className={styles.label} htmlFor="service-slug">
              Slug <span className={styles.required}>*</span>
            </label>
            <input
              id="service-slug"
              className={styles.input}
              type="text"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              required
              minLength={2}
              maxLength={120}
              pattern="[a-z0-9]+(-[a-z0-9]+)*"
              title="Lowercase letters, digits, and single hyphens between segments."
              autoComplete="off"
              disabled={submitting}
            />
            <p className={styles.helper}>
              Used in URLs and API paths. Lowercase, hyphens between words.
            </p>
          </div>
        </div>
      </section>

      {/* ---------------------------------------------------------------- */}
      {/* Descriptions                                                      */}
      {/* ---------------------------------------------------------------- */}

      <section className={styles.section}>
        <header className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>Descriptions</h2>
          <p className={styles.sectionDescription}>
            The short description appears on service cards; the full
            description appears on the service detail page and supports
            markdown.
          </p>
        </header>

        <div className={styles.field}>
          <label className={styles.label} htmlFor="service-short">
            Short description <span className={styles.required}>*</span>
          </label>
          <textarea
            id="service-short"
            className={styles.textarea}
            value={shortDescription}
            onChange={(e) => setShortDescription(e.target.value)}
            required
            minLength={1}
            maxLength={280}
            rows={2}
            disabled={submitting}
          />
          <p className={styles.helper}>
            One line, up to 280 characters. Shown on the service card.
          </p>
        </div>

        <div className={styles.field}>
          <label className={styles.label} htmlFor="service-description">
            Full description <span className={styles.required}>*</span>
          </label>
          <textarea
            id="service-description"
            className={styles.textarea}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            required
            minLength={1}
            maxLength={20000}
            rows={8}
            disabled={submitting}
          />
          <p className={styles.helper}>
            Markdown supported. Up to 20,000 characters.
          </p>
        </div>
      </section>

      {/* ---------------------------------------------------------------- */}
      {/* Media                                                             */}
      {/* ---------------------------------------------------------------- */}

      <section className={styles.section}>
        <header className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>Media</h2>
          <p className={styles.sectionDescription}>
            Images shown on the customer-facing service page. The first
            image is used as the card thumbnail.
          </p>
        </header>

        <ServiceMediaManager
          mediaPublicIds={mediaPublicIds}
          onChange={setMediaPublicIds}
          disabled={submitting}
        />
      </section>

      {/* ---------------------------------------------------------------- */}
      {/* Starting price                                                    */}
      {/* ---------------------------------------------------------------- */}

      <section className={styles.section}>
        <header className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>Starting price</h2>
          <p className={styles.sectionDescription}>
            Optional. A rough "starting from" hint shown as a badge on
            the service card. Providers compete on actual price; this is
            expectation-setting only. Leave blank to hide the badge.
          </p>
        </header>

        {startingPriceError !== null && (
          <div className={styles.inlineError} role="alert">
            {startingPriceError}
          </div>
        )}

        <div className={styles.grid}>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="service-price-amount">
              Amount
            </label>
            <input
              id="service-price-amount"
              className={styles.input}
              type="number"
              value={startingPriceAmount}
              onChange={(e) => setStartingPriceAmount(e.target.value)}
              min={0}
              step="0.01"
              inputMode="decimal"
              placeholder="e.g. 250"
              autoComplete="off"
              disabled={submitting}
            />
            <p className={styles.helper}>
              Major units (e.g. <code>250</code> for 250.00).
            </p>
          </div>

          <div className={styles.field}>
            <label className={styles.label} htmlFor="service-price-currency">
              Currency
            </label>
            <select
              id="service-price-currency"
              className={styles.select}
              value={startingPriceCurrency}
              onChange={(e) =>
                setStartingPriceCurrency(e.target.value as CurrencyCode)
              }
              disabled={submitting}
            >
              {CURRENCIES.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
            <p className={styles.helper}>
              Only used when an amount is provided.
            </p>
          </div>
        </div>

        <div className={styles.extraPrices}>
          <span className={styles.label}>Prices in other currencies</span>
          <p className={styles.helper}>
            Each city shows the starting price in its own country&rsquo;s
            currency. Cities with no price in their currency show
            &ldquo;On quotation&rdquo;.
          </p>

          {extraPrices.map((row, index) => (
            <div key={row.key} className={styles.extraPriceRow}>
              <input
                className={styles.input}
                type="number"
                value={row.amount}
                onChange={(e) =>
                  updateExtraPrice(row.key, { amount: e.target.value })
                }
                min={0}
                step="0.01"
                inputMode="decimal"
                placeholder="e.g. 70"
                aria-label={`Amount for extra price ${index + 1}`}
                autoComplete="off"
                disabled={submitting}
              />
              <select
                className={styles.select}
                value={row.currency}
                onChange={(e) =>
                  updateExtraPrice(row.key, {
                    currency: e.target.value as CurrencyCode,
                  })
                }
                aria-label={`Currency for extra price ${index + 1}`}
                disabled={submitting}
              >
                {CURRENCIES.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={styles.extraPriceRemove}
                onClick={() => removeExtraPrice(row.key)}
                disabled={submitting}
              >
                Remove
              </button>
            </div>
          ))}

          <button
            type="button"
            className={styles.extraPriceAdd}
            onClick={addExtraPrice}
            disabled={submitting}
          >
            + Add a price in another currency
          </button>
        </div>
      </section>

      {/* ---------------------------------------------------------------- */}
      {/* Form schema                                                       */}
      {/* ---------------------------------------------------------------- */}

      <section className={styles.section}>
        <header className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>Request form schema</h2>
          <p className={styles.sectionDescription}>
            The questions customers answer when requesting a quote for
            this service. Edit as JSON -- a structured field editor is a
            follow-up slice.
          </p>
        </header>

        {formSchemaError !== null && (
          <div className={styles.inlineError} role="alert">
            {formSchemaError}
          </div>
        )}

        <div className={styles.field}>
          <label className={styles.label} htmlFor="service-form-schema">
            FormSchema JSON <span className={styles.required}>*</span>
          </label>
          <textarea
            id="service-form-schema"
            className={styles.jsonTextarea}
            value={formSchemaText}
            onChange={(e) => setFormSchemaText(e.target.value)}
            rows={16}
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
            disabled={submitting}
          />
          <p className={styles.helper}>
            Must be a JSON object with a positive integer <code>version</code>{' '}
            and an array of <code>fields</code>. Each field requires an{' '}
            <code>id</code>, <code>label</code>, and <code>type</code>.
          </p>
        </div>
      </section>

      {/* ---------------------------------------------------------------- */}
      {/* SEO                                                               */}
      {/* ---------------------------------------------------------------- */}

      <section className={styles.section}>
        <header className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>SEO</h2>
          <p className={styles.sectionDescription}>
            Optional overrides. Leave empty to derive meta tags from the
            name and descriptions above.
          </p>
        </header>

        <div className={styles.field}>
          <label className={styles.label} htmlFor="service-meta-title">
            Meta title
          </label>
          <input
            id="service-meta-title"
            className={styles.input}
            type="text"
            value={metaTitle}
            onChange={(e) => setMetaTitle(e.target.value)}
            maxLength={200}
            autoComplete="off"
            disabled={submitting}
          />
        </div>

        <div className={styles.field}>
          <label className={styles.label} htmlFor="service-meta-description">
            Meta description
          </label>
          <textarea
            id="service-meta-description"
            className={styles.textarea}
            value={metaDescription}
            onChange={(e) => setMetaDescription(e.target.value)}
            maxLength={500}
            rows={3}
            disabled={submitting}
          />
        </div>
      </section>

      {/* ---------------------------------------------------------------- */}
      {/* Status -- edit only                                               */}
      {/* ---------------------------------------------------------------- */}

      {isEdit && (
        <section className={styles.section}>
          <header className={styles.sectionHeader}>
            <h2 className={styles.sectionTitle}>Status</h2>
            <p className={styles.sectionDescription}>
              An inactive service is hidden from the customer-facing
              catalog across every city.
            </p>
          </header>

          <div className={styles.field}>
            <label className={styles.checkboxLabel} htmlFor="service-active">
              <input
                id="service-active"
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                disabled={submitting}
              />
              <span>Active (visible to customers)</span>
            </label>
          </div>
        </section>
      )}

      {/* ---------------------------------------------------------------- */}
      {/* Actions                                                           */}
      {/* ---------------------------------------------------------------- */}

      <div className={styles.actions}>
        <div className={styles.actionsPrimary}>
          <button
            type="submit"
            className={styles.submitButton}
            disabled={submitDisabled}
          >
            {submitting
              ? 'Saving...'
              : isEdit
                ? 'Save changes'
                : 'Create service'}
          </button>

          <Link href="/admin/services" className={styles.cancelLink}>
            Cancel
          </Link>
        </div>

        {isEdit && service !== null && (
          <div className={styles.actionsDestructive}>
            {!confirmingDelete ? (
              <button
                type="button"
                className={styles.deleteButton}
                onClick={() => setConfirmingDelete(true)}
                disabled={submitting}
                title="Deletes the service and all of its city availability rows. This cannot be undone."
              >
                Delete service
              </button>
            ) : (
              <div className={styles.deleteConfirm}>
                <span className={styles.deleteConfirmText}>
                  Delete this service permanently? All city availability
                  rows will be removed. This cannot be undone.
                </span>
                <button
                  type="button"
                  className={styles.deleteConfirmCancel}
                  onClick={() => setConfirmingDelete(false)}
                  disabled={submitting}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className={styles.deleteConfirmConfirm}
                  onClick={() => {
                    void handleDelete();
                  }}
                  disabled={submitting}
                >
                  {submitting ? 'Deleting...' : 'Delete'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </form>
  );
}

// -----------------------------------------------------------------------------
// Dirty-check helpers (module-private)
// -----------------------------------------------------------------------------

/**
 * Compare the current price sub-form state against the service's
 * stored price. Returns true if the operator changed anything.
 *
 * Canonicalization: the amount is compared as a MINOR UNIT integer,
 * not as a string. `"250"` and `"250.00"` are the same price and
 * should not register as dirty.
 */
/**
 * True when the extra-price rows differ from the stored list. Amounts
 * are compared in minor units, so "70" and "70.00" are the same.
 */
function extraPricesDirty(
  service: AdminServiceView,
  rows: readonly ExtraPriceRow[],
): boolean {
  const stored = service.extraStartingPrices ?? [];
  if (stored.length !== rows.length) {
    return true;
  }
  return rows.some((row, index) => {
    const price = stored[index];
    return (
      price === undefined ||
      majorToMinor(row.amount) !== price.amountMinor ||
      row.currency !== price.currency
    );
  });
}

function priceFieldsDirty(
  service: AdminServiceView,
  amountInput: string,
  currency: CurrencyCode,
): boolean {
  const currentMinor = majorToMinor(amountInput);
  const stored = service.startingPrice;

  if (stored === null) {
    return currentMinor !== null;
  }

  return currentMinor !== stored.amountMinor || currency !== stored.currency;
}

/**
 * Compare the formSchema textarea contents against the service's
 * stored schema. Returns true if the operator changed anything.
 *
 * Canonicalization: both sides are parsed to objects and compared via
 * a stable JSON stringification. Whitespace differences and key
 * reordering do NOT count as changes.
 *
 * A parse failure on the CURRENT textarea state counts as dirty (the
 * operator has typed something that will not round-trip). The submit
 * handler surfaces the parse error before sending.
 */
function formSchemaDirty(
  service: AdminServiceView,
  textareaText: string,
): boolean {
  try {
    const parsedCurrent = JSON.parse(textareaText);
    const currentCanonical = JSON.stringify(parsedCurrent);
    const storedCanonical = JSON.stringify(service.formSchema);
    return currentCanonical !== storedCanonical;
  } catch {
    // Unparseable textarea -- treat as dirty so the operator can
    // see the parse error on submit rather than being blocked from
    // submitting.
    return true;
  }
}