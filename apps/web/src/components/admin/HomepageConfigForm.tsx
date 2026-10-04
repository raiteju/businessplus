'use client';

/**
 * @businessplus/web -- HomepageConfigForm
 *
 * The Client Component behind `/admin/homepage-config`. Owns the
 * draft state for twenty fields (three hero, two signup, three
 * how-it-works text fields plus the image, eight get-started, three
 * partner-CTA), plus the three-step sub-array, plus the pending flag
 * and the error banner.
 *
 * ---------------------------------------------------------------------
 * A SINGLE STATE OBJECT, NOT NINETEEN useState CALLS
 * ---------------------------------------------------------------------
 *
 *   The sibling admin forms (`CountryForm`, `BannerForm`) use one
 *   `useState` per field, which is the right choice at three to nine
 *   fields. At twenty fields plus a nested array, the same pattern
 *   produces ~25 declarations, ~25 assignments in the submit handler,
 *   and ~25 spread operations to keep them in sync. The state
 *   becomes the file.
 *
 *   This form uses ONE `useState<HomepageConfigFormState>` object
 *   with a typed `setField` helper.
 *
 * ---------------------------------------------------------------------
 * WHY THE FORM ALWAYS SENDS EVERY FIELD
 * ---------------------------------------------------------------------
 *
 *   The submit handler sends the complete state object on every
 *   PATCH, not a diff against `initial`. Same discipline as
 *   `CountryForm.tsx` and `BannerForm.tsx`. The service's empty-patch
 *   filter never fires from this action's call path.
 *
 * ---------------------------------------------------------------------
 * THE IMAGE FIELD IS NOT A VALIDATION INPUT
 * ---------------------------------------------------------------------
 *
 *   `howItWorksImagePublicId` is nullable by design — a `null` value
 *   is the LEGAL "no custom image; use the bundled fallback" state.
 *   The form's `isFormValid` check does NOT include this field; a
 *   null image does not block submission.
 *
 *   Contrast every other field on this form: those are required
 *   strings whose empty value is a validation error. The image is
 *   the ONE field where "no value" is a first-class legal state.
 *
 * ---------------------------------------------------------------------
 * CLIENT-SIDE VALIDATION IS A UX GUARD, NOT A SECURITY BOUNDARY
 * ---------------------------------------------------------------------
 *
 *   The submit button is disabled while any required TEXT field is
 *   empty after trim. That is the entire client-side check.
 *
 *   The server enforces everything else:
 *
 *     - Length bounds — Zod schema at the controller, mirrored by
 *       the model's `maxlength` validators.
 *
 *     - Exactly 3 steps — Zod `.length(3)` on the controller, plus
 *       the model's custom validator as a backstop.
 *
 *     - Non-empty after trim on every text field — Zod
 *       `.trim().min(1)`.
 *
 *     - Image public ID shape — Zod `.nullable()` on the field.
 *
 *   Duplicating any of those checks here would be rule drift.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No `useFormState` / `useActionState`. The codebase's admin
 *     forms own pending state manually; this form matches.
 *
 *   - No optimistic update. Success calls `router.refresh()` and the
 *     parent page's `key` on `updatedAt` forces a fresh remount with
 *     the server's returned state.
 *
 *   - No nested diffing / dirty tracking. The form always sends
 *     everything.
 *
 *   - No autosave. Every save is an explicit operator action.
 */

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

import type {
  HomepageConfig,
  HomepageConfigStep,
  UpdateHomepageConfigInput,
} from '@businessplus/shared-types';

import { updateHomepageConfig } from '../../lib/actions/admin-homepage-config.action';

import { HowItWorksImagePicker } from './HowItWorksImagePicker';

import styles from './HomepageConfigForm.module.css';

// -----------------------------------------------------------------------------
// Constants -- must match the Zod schema on the controller
// -----------------------------------------------------------------------------

const MAX_TEMPLATE_LEN = 300;    // heroHeadlineTemplate
const MAX_HEADING_LEN = 120;     // section headings and card titles
const MAX_SUBTITLE_LEN = 500;    // subtitles and body copy
const MAX_LABEL_LEN = 60;        // CTA button labels
const MAX_PLACEHOLDER_LEN = 120; // hero search placeholder
const MAX_STEP_TITLE_LEN = 120;  // a single step title
const MAX_STEP_BODY_LEN = 500;   // a single step body paragraph

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

export interface HomepageConfigFormProps {
  /**
   * The current config, as read from the server. The parent page
   * (`/admin/homepage-config/page.tsx`) keys this component on
   * `initial.updatedAt`, so a successful save triggers a remount
   * with fresh seeds.
   */
  readonly initial: HomepageConfig;
}

// -----------------------------------------------------------------------------
// Form state
// -----------------------------------------------------------------------------

/**
 * The draft state owned by the form. Structurally a subset of
 * `HomepageConfig` — it carries every editable field but not the
 * server-owned `id` or `updatedAt`.
 */
type HomepageConfigFormState = UpdateHomepageConfigInput;

/**
 * Build the initial form state from the server's `HomepageConfig`.
 *
 * Copies every editable field verbatim — no coercion, no
 * normalization. The three-step array is copied by value (each step
 * becomes a fresh object) so mutating the form state never mutates
 * the server's `initial` object.
 *
 * The image field (`howItWorksImagePublicId`) copies through verbatim
 * too — including its `null` case, which is a legal state meaning
 * "no custom image; use the bundled fallback".
 */
function seedState(initial: HomepageConfig): HomepageConfigFormState {
  return {
    heroHeadlineTemplate: initial.heroHeadlineTemplate,
    heroSearchPlaceholder: initial.heroSearchPlaceholder,
    heroCtaLabel: initial.heroCtaLabel,

    signupBandText: initial.signupBandText,
    signupBandCtaLabel: initial.signupBandCtaLabel,

    howItWorksHeading: initial.howItWorksHeading,
    howItWorksSubtitle: initial.howItWorksSubtitle,
    howItWorksSteps: initial.howItWorksSteps.map((step) => ({
      title: step.title,
      body: step.body,
    })),
    howItWorksImagePublicId: initial.howItWorksImagePublicId,

    getStartedHeading: initial.getStartedHeading,
    getStartedSubtitle: initial.getStartedSubtitle,
    getStartedCustomerTitle: initial.getStartedCustomerTitle,
    getStartedCustomerBody: initial.getStartedCustomerBody,
    getStartedCustomerCtaLabel: initial.getStartedCustomerCtaLabel,
    getStartedProviderTitle: initial.getStartedProviderTitle,
    getStartedProviderBody: initial.getStartedProviderBody,
    getStartedProviderCtaLabel: initial.getStartedProviderCtaLabel,

    partnerCtaHeading: initial.partnerCtaHeading,
    partnerCtaSubtitle: initial.partnerCtaSubtitle,
    partnerCtaCtaLabel: initial.partnerCtaCtaLabel,
  };
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function HomepageConfigForm({ initial }: HomepageConfigFormProps) {
  const router = useRouter();

  const [values, setValues] = useState<HomepageConfigFormState>(() =>
    seedState(initial),
  );

  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // ---------------------------------------------------------------------------
  // Handlers
  // ---------------------------------------------------------------------------

  /**
   * Update one field on the state object.
   *
   * Generic over the field key so `setField('heroCtaLabel', 'Start')`
   * typechecks against `string` while
   * `setField('howItWorksSteps', [...])` typechecks against
   * `readonly HomepageConfigStep[]` and
   * `setField('howItWorksImagePublicId', null)` typechecks against
   * `string | null`. The compiler catches a value of the wrong type
   * at the call site — no cast, no runtime check.
   */
  function setField<K extends keyof HomepageConfigFormState>(
    key: K,
    value: HomepageConfigFormState[K],
  ): void {
    setValues((prev) => ({ ...prev, [key]: value }));
  }

  /**
   * Update one field on one step. Replaces the steps array with a
   * fresh copy where only the target step is changed.
   */
  function updateStep(
    index: number,
    patch: Partial<HomepageConfigStep>,
  ): void {
    setValues((prev) => ({
      ...prev,
      howItWorksSteps: (prev.howItWorksSteps ?? []).map((step, i) =>
        i === index ? { ...step, ...patch } : step,
      ),
    }));
  }

  /**
   * Submit the update. Always sends the full state object.
   */
  async function handleSubmit(
    e: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    e.preventDefault();
    if (isSubmitting) {
      return;
    }

    setError(null);
    setIsSubmitting(true);

    const result = await updateHomepageConfig(values);

    setIsSubmitting(false);

    if (!result.success) {
      setError(result.error);
      return;
    }

    router.refresh();
  }

  // ---------------------------------------------------------------------------
  // Derived -- validation state
  // ---------------------------------------------------------------------------

  /**
   * Every required TEXT field must be non-empty after trim. See
   * "CLIENT-SIDE VALIDATION IS A UX GUARD" in the file header.
   *
   * `howItWorksImagePublicId` is DELIBERATELY EXCLUDED — it is the
   * one field where "no value" is a legal state. See "THE IMAGE
   * FIELD IS NOT A VALIDATION INPUT" in the file header.
   */
  function isNonEmpty(value: string | undefined): boolean {
    return typeof value === 'string' && value.trim().length > 0;
  }

  const steps = values.howItWorksSteps ?? [];
  const stepsComplete =
    steps.length === 3 &&
    steps.every(
      (step) => isNonEmpty(step.title) && isNonEmpty(step.body),
    );

  const isFormValid =
    isNonEmpty(values.heroHeadlineTemplate) &&
    isNonEmpty(values.heroSearchPlaceholder) &&
    isNonEmpty(values.heroCtaLabel) &&
    isNonEmpty(values.signupBandText) &&
    isNonEmpty(values.signupBandCtaLabel) &&
    isNonEmpty(values.howItWorksHeading) &&
    isNonEmpty(values.howItWorksSubtitle) &&
    stepsComplete &&
    isNonEmpty(values.getStartedHeading) &&
    isNonEmpty(values.getStartedSubtitle) &&
    isNonEmpty(values.getStartedCustomerTitle) &&
    isNonEmpty(values.getStartedCustomerBody) &&
    isNonEmpty(values.getStartedCustomerCtaLabel) &&
    isNonEmpty(values.getStartedProviderTitle) &&
    isNonEmpty(values.getStartedProviderBody) &&
    isNonEmpty(values.getStartedProviderCtaLabel) &&
    isNonEmpty(values.partnerCtaHeading) &&
    isNonEmpty(values.partnerCtaSubtitle) &&
    isNonEmpty(values.partnerCtaCtaLabel);

  const submitLabel = isSubmitting ? 'Saving...' : 'Save changes';

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  return (
    <form className={styles.form} onSubmit={handleSubmit} noValidate>
      {error !== null ? (
        <div className={styles.banner} role="alert">
          {error}
        </div>
      ) : null}

      {/* ── Hero band ───────────────────────────────────────────── */}
      <fieldset className={styles.fieldset}>
        <legend className={styles.legend}>Hero band</legend>

        <div className={styles.fieldGroup}>
          <label
            htmlFor="homepage-hero-headline"
            className={styles.fieldLabel}
          >
            Headline
          </label>
          <textarea
            id="homepage-hero-headline"
            value={values.heroHeadlineTemplate ?? ''}
            onChange={(e) =>
              setField('heroHeadlineTemplate', e.target.value)
            }
            maxLength={MAX_TEMPLATE_LEN}
            rows={2}
            className={styles.textarea}
            disabled={isSubmitting}
          />
          <p className={styles.fieldHint}>
            Rendered as the hero <code>&lt;h1&gt;</code>. Use the
            {' '}<code>{'{city}'}</code>{' '}placeholder for the visitor&rsquo;s city
            name — it becomes &ldquo;Dubai&rdquo;, &ldquo;New York&rdquo;, etc., and
            is dropped for cities the platform does not yet serve.
          </p>
        </div>

        <div className={styles.fieldGroup}>
          <label
            htmlFor="homepage-hero-placeholder"
            className={styles.fieldLabel}
          >
            Search placeholder
          </label>
          <input
            id="homepage-hero-placeholder"
            type="text"
            value={values.heroSearchPlaceholder ?? ''}
            onChange={(e) =>
              setField('heroSearchPlaceholder', e.target.value)
            }
            maxLength={MAX_PLACEHOLDER_LEN}
            className={styles.input}
            disabled={isSubmitting}
          />
          <p className={styles.fieldHint}>
            Hint text inside the search input of the hero.
          </p>
        </div>

        <div className={styles.fieldGroup}>
          <label
            htmlFor="homepage-hero-cta"
            className={styles.fieldLabel}
          >
            CTA label
          </label>
          <input
            id="homepage-hero-cta"
            type="text"
            value={values.heroCtaLabel ?? ''}
            onChange={(e) => setField('heroCtaLabel', e.target.value)}
            maxLength={MAX_LABEL_LEN}
            className={styles.input}
            disabled={isSubmitting}
          />
        </div>
      </fieldset>

      {/* ── Signup band ─────────────────────────────────────────── */}
      <fieldset className={styles.fieldset}>
        <legend className={styles.legend}>Signup band</legend>

        <div className={styles.fieldGroup}>
          <label
            htmlFor="homepage-signup-text"
            className={styles.fieldLabel}
          >
            Text
          </label>
          <textarea
            id="homepage-signup-text"
            value={values.signupBandText ?? ''}
            onChange={(e) => setField('signupBandText', e.target.value)}
            maxLength={MAX_SUBTITLE_LEN}
            rows={2}
            className={styles.textarea}
            disabled={isSubmitting}
          />
        </div>

        <div className={styles.fieldGroup}>
          <label
            htmlFor="homepage-signup-cta"
            className={styles.fieldLabel}
          >
            CTA label
          </label>
          <input
            id="homepage-signup-cta"
            type="text"
            value={values.signupBandCtaLabel ?? ''}
            onChange={(e) =>
              setField('signupBandCtaLabel', e.target.value)
            }
            maxLength={MAX_LABEL_LEN}
            className={styles.input}
            disabled={isSubmitting}
          />
        </div>
      </fieldset>

      {/* ── How BusinessPlus Works ──────────────────────────────── */}
      <fieldset className={styles.fieldset}>
        <legend className={styles.legend}>How BusinessPlus Works</legend>

        <div className={styles.fieldGroup}>
          <label
            htmlFor="homepage-how-heading"
            className={styles.fieldLabel}
          >
            Section heading
          </label>
          <input
            id="homepage-how-heading"
            type="text"
            value={values.howItWorksHeading ?? ''}
            onChange={(e) =>
              setField('howItWorksHeading', e.target.value)
            }
            maxLength={MAX_HEADING_LEN}
            className={styles.input}
            disabled={isSubmitting}
          />
        </div>

        <div className={styles.fieldGroup}>
          <label
            htmlFor="homepage-how-subtitle"
            className={styles.fieldLabel}
          >
            Section subtitle
          </label>
          <textarea
            id="homepage-how-subtitle"
            value={values.howItWorksSubtitle ?? ''}
            onChange={(e) =>
              setField('howItWorksSubtitle', e.target.value)
            }
            maxLength={MAX_SUBTITLE_LEN}
            rows={2}
            className={styles.textarea}
            disabled={isSubmitting}
          />
        </div>

        <div className={styles.stepGroup}>
          {[0, 1, 2].map((index) => {
            const step = steps[index];
            return (
              <div key={index} className={styles.stepCard}>
                <h3 className={styles.stepLabel}>Step {index + 1}</h3>

                <div className={styles.fieldGroup}>
                  <label
                    htmlFor={`homepage-step-${index}-title`}
                    className={styles.fieldLabel}
                  >
                    Title
                  </label>
                  <input
                    id={`homepage-step-${index}-title`}
                    type="text"
                    value={step?.title ?? ''}
                    onChange={(e) =>
                      updateStep(index, { title: e.target.value })
                    }
                    maxLength={MAX_STEP_TITLE_LEN}
                    className={styles.input}
                    disabled={isSubmitting}
                  />
                </div>

                <div className={styles.fieldGroup}>
                  <label
                    htmlFor={`homepage-step-${index}-body`}
                    className={styles.fieldLabel}
                  >
                    Body
                  </label>
                  <textarea
                    id={`homepage-step-${index}-body`}
                    value={step?.body ?? ''}
                    onChange={(e) =>
                      updateStep(index, { body: e.target.value })
                    }
                    maxLength={MAX_STEP_BODY_LEN}
                    rows={3}
                    className={styles.textarea}
                    disabled={isSubmitting}
                  />
                </div>
              </div>
            );
          })}
        </div>

        <p className={styles.fieldHint}>
          The homepage renders exactly three steps. Adding or removing
          a step is a layout change, not a content change — open a
          code change if the design needs a different count.
        </p>

        {/*
         * The ONE image field on the form. Nullable by design — a
         * null value means "no custom image; the public homepage
         * shows the bundled fallback at /brand/how-it-works-devices.webp".
         * See "THE IMAGE FIELD IS NOT A VALIDATION INPUT" in the
         * file header for why it is excluded from isFormValid.
         */}
        <div className={styles.fieldGroup}>
          <span className={styles.fieldLabel}>Illustration</span>
          <HowItWorksImagePicker
            imagePublicId={values.howItWorksImagePublicId ?? null}
            onChange={(next) =>
              setField('howItWorksImagePublicId', next)
            }
            disabled={isSubmitting}
          />
        </div>
      </fieldset>

      {/* ── Let's Get Started ───────────────────────────────────── */}
      <fieldset className={styles.fieldset}>
        <legend className={styles.legend}>Let&rsquo;s Get Started</legend>

        <div className={styles.fieldGroup}>
          <label
            htmlFor="homepage-getstarted-heading"
            className={styles.fieldLabel}
          >
            Section heading
          </label>
          <input
            id="homepage-getstarted-heading"
            type="text"
            value={values.getStartedHeading ?? ''}
            onChange={(e) =>
              setField('getStartedHeading', e.target.value)
            }
            maxLength={MAX_HEADING_LEN}
            className={styles.input}
            disabled={isSubmitting}
          />
        </div>

        <div className={styles.fieldGroup}>
          <label
            htmlFor="homepage-getstarted-subtitle"
            className={styles.fieldLabel}
          >
            Section subtitle
          </label>
          <textarea
            id="homepage-getstarted-subtitle"
            value={values.getStartedSubtitle ?? ''}
            onChange={(e) =>
              setField('getStartedSubtitle', e.target.value)
            }
            maxLength={MAX_SUBTITLE_LEN}
            rows={2}
            className={styles.textarea}
            disabled={isSubmitting}
          />
        </div>

        {/* ── Customer card ── */}
        <div className={styles.cardGroup}>
          <h3 className={styles.cardLabel}>Customer card</h3>

          <div className={styles.fieldGroup}>
            <label
              htmlFor="homepage-customer-title"
              className={styles.fieldLabel}
            >
              Title
            </label>
            <input
              id="homepage-customer-title"
              type="text"
              value={values.getStartedCustomerTitle ?? ''}
              onChange={(e) =>
                setField('getStartedCustomerTitle', e.target.value)
              }
              maxLength={MAX_HEADING_LEN}
              className={styles.input}
              disabled={isSubmitting}
            />
          </div>

          <div className={styles.fieldGroup}>
            <label
              htmlFor="homepage-customer-body"
              className={styles.fieldLabel}
            >
              Body
            </label>
            <textarea
              id="homepage-customer-body"
              value={values.getStartedCustomerBody ?? ''}
              onChange={(e) =>
                setField('getStartedCustomerBody', e.target.value)
              }
              maxLength={MAX_SUBTITLE_LEN}
              rows={3}
              className={styles.textarea}
              disabled={isSubmitting}
            />
          </div>

          <div className={styles.fieldGroup}>
            <label
              htmlFor="homepage-customer-cta"
              className={styles.fieldLabel}
            >
              CTA label
            </label>
            <input
              id="homepage-customer-cta"
              type="text"
              value={values.getStartedCustomerCtaLabel ?? ''}
              onChange={(e) =>
                setField('getStartedCustomerCtaLabel', e.target.value)
              }
              maxLength={MAX_LABEL_LEN}
              className={styles.input}
              disabled={isSubmitting}
            />
            <p className={styles.fieldHint}>
              Destination is fixed to the customer registration flow.
            </p>
          </div>
        </div>

        {/* ── Provider card ── */}
        <div className={styles.cardGroup}>
          <h3 className={styles.cardLabel}>Provider card</h3>

          <div className={styles.fieldGroup}>
            <label
              htmlFor="homepage-provider-title"
              className={styles.fieldLabel}
            >
              Title
            </label>
            <input
              id="homepage-provider-title"
              type="text"
              value={values.getStartedProviderTitle ?? ''}
              onChange={(e) =>
                setField('getStartedProviderTitle', e.target.value)
              }
              maxLength={MAX_HEADING_LEN}
              className={styles.input}
              disabled={isSubmitting}
            />
          </div>

          <div className={styles.fieldGroup}>
            <label
              htmlFor="homepage-provider-body"
              className={styles.fieldLabel}
            >
              Body
            </label>
            <textarea
              id="homepage-provider-body"
              value={values.getStartedProviderBody ?? ''}
              onChange={(e) =>
                setField('getStartedProviderBody', e.target.value)
              }
              maxLength={MAX_SUBTITLE_LEN}
              rows={3}
              className={styles.textarea}
              disabled={isSubmitting}
            />
          </div>

          <div className={styles.fieldGroup}>
            <label
              htmlFor="homepage-provider-cta"
              className={styles.fieldLabel}
            >
              CTA label
            </label>
            <input
              id="homepage-provider-cta"
              type="text"
              value={values.getStartedProviderCtaLabel ?? ''}
              onChange={(e) =>
                setField('getStartedProviderCtaLabel', e.target.value)
              }
              maxLength={MAX_LABEL_LEN}
              className={styles.input}
              disabled={isSubmitting}
            />
            <p className={styles.fieldHint}>
              Destination is fixed to the provider registration flow.
            </p>
          </div>
        </div>
      </fieldset>

      {/* ── Partner CTA ─────────────────────────────────────────── */}
      <fieldset className={styles.fieldset}>
        <legend className={styles.legend}>Looking for Partnership</legend>

        <div className={styles.fieldGroup}>
          <label
            htmlFor="homepage-partner-heading"
            className={styles.fieldLabel}
          >
            Section heading
          </label>
          <input
            id="homepage-partner-heading"
            type="text"
            value={values.partnerCtaHeading ?? ''}
            onChange={(e) =>
              setField('partnerCtaHeading', e.target.value)
            }
            maxLength={MAX_HEADING_LEN}
            className={styles.input}
            disabled={isSubmitting}
          />
        </div>

        <div className={styles.fieldGroup}>
          <label
            htmlFor="homepage-partner-subtitle"
            className={styles.fieldLabel}
          >
            Section subtitle
          </label>
          <textarea
            id="homepage-partner-subtitle"
            value={values.partnerCtaSubtitle ?? ''}
            onChange={(e) =>
              setField('partnerCtaSubtitle', e.target.value)
            }
            maxLength={MAX_SUBTITLE_LEN}
            rows={2}
            className={styles.textarea}
            disabled={isSubmitting}
          />
        </div>

        <div className={styles.fieldGroup}>
          <label
            htmlFor="homepage-partner-cta"
            className={styles.fieldLabel}
          >
            CTA label
          </label>
          <input
            id="homepage-partner-cta"
            type="text"
            value={values.partnerCtaCtaLabel ?? ''}
            onChange={(e) =>
              setField('partnerCtaCtaLabel', e.target.value)
            }
            maxLength={MAX_LABEL_LEN}
            className={styles.input}
            disabled={isSubmitting}
          />
          <p className={styles.fieldHint}>
            Destination is fixed to the partner onboarding page.
          </p>
        </div>
      </fieldset>

      {/* ── Actions ─────────────────────────────────────────────── */}
      <div className={styles.actions}>
        <button
          type="submit"
          className={`${styles.button} ${styles.buttonPrimary}`}
          disabled={isSubmitting || !isFormValid}
        >
          {submitLabel}
        </button>
      </div>
    </form>
  );
}