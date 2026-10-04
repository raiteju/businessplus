/**
 * @businessplus/api — HomepageConfig model
 *
 * Mongoose schema and model for the `homepage_config` collection. A
 * SINGLETON document — exactly one row exists at any time, keyed by
 * the well-known `_id: 'singleton'`. It holds the marketing copy for
 * the public homepage: the hero headline template, the "How
 * BusinessPlus Works?" steps, the "Let's Get Started" cards, the
 * partner CTA band.
 *
 * ---------------------------------------------------------------------
 * WHY A SINGLETON WITH A STRING `_id`
 * ---------------------------------------------------------------------
 *
 *   Same pattern as `PlatformConfig.model.ts`. The two singletons
 *   share the same well-known key convention; the reasoning is
 *   identical and is documented once here, in brief:
 *
 *     1. There is exactly one homepage. A random ObjectId would make
 *        every read a "find the only doc" two-step instead of a
 *        single indexed probe by a known key.
 *
 *     2. `findById('singleton')` is the fastest possible MongoDB
 *        read. The service caches the result with a short TTL.
 *
 *     3. The well-known ID self-documents: reading
 *        `HomepageConfig.findById('singleton')` immediately answers
 *        "what is this row?".
 *
 * ---------------------------------------------------------------------
 * WHY THE STEPS ARE EMBEDDED, AND WHY THE COUNT IS FIXED
 * ---------------------------------------------------------------------
 *
 *   `howItWorksSteps` is an embedded array of `{ title, body }`
 *   objects. Two structural decisions:
 *
 *   1. EMBEDDED, NOT A SEPARATE COLLECTION. The steps have no
 *      identity of their own, no lifecycle, no per-step audit.
 *
 *   2. LENGTH IS EXACTLY THREE. The public homepage's design lays
 *      out exactly three step columns. The model's validator
 *      rejects any length other than 3 at write time; the API's
 *      Zod schema rejects it one layer earlier.
 *
 * ---------------------------------------------------------------------
 * THE ONE NULLABLE FIELD -- `howItWorksImagePublicId`
 * ---------------------------------------------------------------------
 *
 *   Every TEXT field on this schema is `required: true` with a
 *   non-empty validator. `howItWorksImagePublicId` is the SOLE
 *   exception — it is `String | null` with `default: null`.
 *
 *   NULL MEANS "USE THE BUNDLED DEFAULT". When null, the
 *   `HowItWorks.tsx` component renders the static file at
 *   `/brand/how-it-works-devices.webp` — the asset that shipped
 *   with the original design. When set, the component renders the
 *   Cloudinary asset the operator uploaded.
 *
 *   WHY `default: null` AND NOT OMITTED:
 *
 *     Without an explicit default, a country created via a future
 *     admin flow that omitted the field would store no key at all,
 *     and Mongoose's `toJSON` would serialize the document without
 *     `howItWorksImagePublicId`, breaking the wire contract
 *     (`string | null`, never `undefined`). The explicit default
 *     guarantees the key is always present.
 *
 *   Same pattern as `Country.skylinePublicId` and
 *   `Banner.imagePublicId` — both nullable Cloudinary public IDs
 *   with explicit null defaults.
 *
 *   NOT INDEXED. Every read is `findById('singleton')`, covered by
 *   the default `_id_` index. Nothing filters or sorts by this
 *   field, so no other index earns its write cost.
 *
 * ---------------------------------------------------------------------
 * WHY `heroHeadlineTemplate` MAY CONTAIN A PLACEHOLDER
 * ---------------------------------------------------------------------
 *
 *   The value is a template string that may contain the literal
 *   token `{city}`. The Web-side hero component substitutes the
 *   visitor's resolved city name at render time.
 *
 *   STORAGE TREATS THE PLACEHOLDER AS A PLAIN SUBSTRING. The model
 *   does NOT parse or validate the placeholder; it stores the string
 *   the operator typed. Interpretation is the renderer's job.
 *
 * ---------------------------------------------------------------------
 * WHY NO CUSTOM INDEXES
 * ---------------------------------------------------------------------
 *
 *   Every read is `findById('singleton')` — the default `_id_` index
 *   covers it. Same posture as `PlatformConfig.model.ts`.
 *
 * ---------------------------------------------------------------------
 * CONTRACT vs STORAGE MAPPING
 * ---------------------------------------------------------------------
 *
 *   The contract (`packages/shared-types/src/homepage-config.ts`)
 *   declares `updatedAt: string`. Storage uses `Date`. The service
 *   layer maps to an ISO string on the wire.
 *
 *   The contract does NOT expose `createdAt`. Storage carries it
 *   (Mongoose's `timestamps: true` populates both), but the service
 *   mapper drops it.
 *
 * ---------------------------------------------------------------------
 * SEEDING
 * ---------------------------------------------------------------------
 *
 *   The seed (`seed-homepage-config.ts`) creates the singleton with
 *   the current hardcoded homepage strings as initial values. It
 *   uses `$setOnInsert` — create-only, never overwrite — so a
 *   re-run never clobbers an operator's edits.
 *
 *   `howItWorksImagePublicId` seeds as `null`, activating the
 *   bundled-image fallback on the public homepage. An operator
 *   uploads a custom image through the admin form when they are
 *   ready; nothing about the deployment depends on that upload
 *   happening.
 *
 * ESM import note:
 *   See User.model.ts. Access `models` via the default mongoose
 *   import; the named `models` export is type-only in Mongoose 8.
 */

import mongoose, {
  model,
  Schema,
  type HydratedDocument,
  type Model,
} from 'mongoose';

import type {
  HomepageConfigStep,
} from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The well-known primary key of the singleton document. Anything
 * else in the collection is a data-integrity error.
 */
export const HOMEPAGE_CONFIG_SINGLETON_ID = 'singleton' as const;

/**
 * The required number of "How BusinessPlus Works?" steps. The
 * public homepage renders exactly three.
 */
export const HOMEPAGE_HOW_IT_WORKS_STEP_COUNT = 3 as const;

/**
 * Character caps, per field family. These mirror the Zod bounds the
 * controller enforces at the boundary. Keeping the numbers here
 * means one source of truth for "how long can this field be".
 */
const MAX_TEMPLATE_LEN = 300;    // heroHeadlineTemplate
const MAX_HEADING_LEN = 120;     // any section heading
const MAX_SUBTITLE_LEN = 500;    // any section subtitle / body
const MAX_LABEL_LEN = 60;        // any CTA button label
const MAX_PLACEHOLDER_LEN = 120; // hero search input placeholder
const MAX_STEP_TITLE_LEN = 120;  // a single step title
const MAX_STEP_BODY_LEN = 500;   // a single step body paragraph
const MAX_IMAGE_ID_LEN = 300;    // Cloudinary public ID cap

// ─────────────────────────────────────────────────────────────────────────────
// Sub-schema: HomepageConfigStep
//
// A value object: `_id: false`. Two string fields. See the file
// header for why these are embedded.
// ─────────────────────────────────────────────────────────────────────────────

const homepageStepSchema = new Schema<HomepageConfigStep>(
  {
    title: {
      type: String,
      required: [true, 'step title is required'],
      trim: true,
      minlength: [1, 'step title cannot be empty'],
      maxlength: [
        MAX_STEP_TITLE_LEN,
        `step title must be at most ${MAX_STEP_TITLE_LEN} characters`,
      ],
    },
    body: {
      type: String,
      required: [true, 'step body is required'],
      trim: true,
      minlength: [1, 'step body cannot be empty'],
      maxlength: [
        MAX_STEP_BODY_LEN,
        `step body must be at most ${MAX_STEP_BODY_LEN} characters`,
      ],
    },
  },
  { _id: false },
);

// ─────────────────────────────────────────────────────────────────────────────
// Document interface
// ─────────────────────────────────────────────────────────────────────────────

export interface HomepageConfigSchema {
  /**
   * Well-known primary key. Always `'singleton'`. String, not
   * ObjectId — see the file header.
   */
  _id: string;

  // ── Hero band ────────────────────────────────────────────────────────

  /** The hero `<h1>` text. May contain the literal token `{city}`. */
  heroHeadlineTemplate: string;

  /** Search input placeholder inside the hero search cluster. */
  heroSearchPlaceholder: string;

  /** Label on the hero search's submit button. */
  heroCtaLabel: string;

  // ── Signup band ─────────────────────────────────────────────────────

  /** Line to the left of the "Sign up Now" button. */
  signupBandText: string;

  /** Label on the signup band's CTA. */
  signupBandCtaLabel: string;

  // ── How BusinessPlus Works ──────────────────────────────────────────

  /** Section heading. */
  howItWorksHeading: string;

  /** Paragraph underneath the heading. */
  howItWorksSubtitle: string;

  /** Exactly three steps, in display order. */
  howItWorksSteps: HomepageConfigStep[];

  /**
   * Cloudinary public ID for the "How it works" product illustration.
   *
   * `null` means "use the bundled default" — the component renders
   * `/brand/how-it-works-devices.webp` from `apps/web/public/brand/`.
   * A non-null value means "render this Cloudinary asset".
   *
   * See the file header "THE ONE NULLABLE FIELD" for the reasoning.
   */
  howItWorksImagePublicId: string | null;

  // ── Let's Get Started ───────────────────────────────────────────────

  /** Section heading. */
  getStartedHeading: string;

  /** Paragraph underneath the heading. */
  getStartedSubtitle: string;

  /** Customer card — title. */
  getStartedCustomerTitle: string;

  /** Customer card — body copy. */
  getStartedCustomerBody: string;

  /** Customer card — CTA label. */
  getStartedCustomerCtaLabel: string;

  /** Provider card — title. */
  getStartedProviderTitle: string;

  /** Provider card — body copy. */
  getStartedProviderBody: string;

  /** Provider card — CTA label. */
  getStartedProviderCtaLabel: string;

  // ── Partner CTA ─────────────────────────────────────────────────────

  /** Section heading. */
  partnerCtaHeading: string;

  /** Paragraph underneath the heading. */
  partnerCtaSubtitle: string;

  /** The CTA button label. */
  partnerCtaCtaLabel: string;

  // ── Timestamps ──────────────────────────────────────────────────────

  /** Auto-populated by Mongoose `timestamps: true`. */
  createdAt: Date;

  /** Auto-populated by Mongoose `timestamps: true`. */
  updatedAt: Date;
}

export type HomepageConfigDocument =
  HydratedDocument<HomepageConfigSchema>;
export type HomepageConfigModel = Model<HomepageConfigSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Reusable field builders
//
// The schema repeats the same shape (String + trim + required + min +
// max) across 19 required text fields. Two helpers keep the file
// readable and prevent a one-off typo from diverging.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A required, trimmed, single-line text field with a length cap.
 * Used for headings, labels, titles, and template strings.
 */
function requiredTextField(
  fieldLabel: string,
  maxLength: number,
): {
  type: typeof String;
  required: [true, string];
  trim: true;
  minlength: [number, string];
  maxlength: [number, string];
} {
  return {
    type: String,
    required: [true, `${fieldLabel} is required`],
    trim: true,
    minlength: [1, `${fieldLabel} cannot be empty`],
    maxlength: [
      maxLength,
      `${fieldLabel} must be at most ${maxLength} characters`,
    ],
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Schema definition
// ─────────────────────────────────────────────────────────────────────────────

const homepageConfigSchema = new Schema<HomepageConfigSchema>(
  {
    _id: {
      type: String,
      required: true,
    },

    // ── Hero band ──
    heroHeadlineTemplate: requiredTextField(
      'heroHeadlineTemplate',
      MAX_TEMPLATE_LEN,
    ),
    heroSearchPlaceholder: requiredTextField(
      'heroSearchPlaceholder',
      MAX_PLACEHOLDER_LEN,
    ),
    heroCtaLabel: requiredTextField('heroCtaLabel', MAX_LABEL_LEN),

    // ── Signup band ──
    signupBandText: requiredTextField(
      'signupBandText',
      MAX_SUBTITLE_LEN,
    ),
    signupBandCtaLabel: requiredTextField(
      'signupBandCtaLabel',
      MAX_LABEL_LEN,
    ),

    // ── How BusinessPlus Works ──
    howItWorksHeading: requiredTextField(
      'howItWorksHeading',
      MAX_HEADING_LEN,
    ),
    howItWorksSubtitle: requiredTextField(
      'howItWorksSubtitle',
      MAX_SUBTITLE_LEN,
    ),
    howItWorksSteps: {
      type: [homepageStepSchema],
      required: true,
      validate: {
        validator: (steps: HomepageConfigStep[]): boolean =>
          Array.isArray(steps) &&
          steps.length === HOMEPAGE_HOW_IT_WORKS_STEP_COUNT,
        message:
          `howItWorksSteps must contain exactly ` +
          `${HOMEPAGE_HOW_IT_WORKS_STEP_COUNT} steps (the homepage ` +
          `layout has exactly that many columns)`,
      },
    },

    /**
     * The ONE nullable field on this schema. See the file header
     * "THE ONE NULLABLE FIELD -- howItWorksImagePublicId" for the
     * full rationale.
     *
     * `default: null` guarantees the key is present on every
     * document — the wire contract is `string | null`, never
     * `undefined`.
     *
     * `trim: true` strips stray whitespace from paste-in values.
     * The 300-char cap matches the sibling `Banner.imagePublicId`
     * and `Country.skylinePublicId` limits.
     *
     * NOT required — that is the whole point of the nullable field.
     * The bundled fallback in the component handles the `null` case.
     */
    howItWorksImagePublicId: {
      type: String,
      default: null,
      trim: true,
      maxlength: [
        MAX_IMAGE_ID_LEN,
        `howItWorksImagePublicId must be at most ${MAX_IMAGE_ID_LEN} characters`,
      ],
    },

    // ── Let's Get Started ──
    getStartedHeading: requiredTextField(
      'getStartedHeading',
      MAX_HEADING_LEN,
    ),
    getStartedSubtitle: requiredTextField(
      'getStartedSubtitle',
      MAX_SUBTITLE_LEN,
    ),
    getStartedCustomerTitle: requiredTextField(
      'getStartedCustomerTitle',
      MAX_HEADING_LEN,
    ),
    getStartedCustomerBody: requiredTextField(
      'getStartedCustomerBody',
      MAX_SUBTITLE_LEN,
    ),
    getStartedCustomerCtaLabel: requiredTextField(
      'getStartedCustomerCtaLabel',
      MAX_LABEL_LEN,
    ),
    getStartedProviderTitle: requiredTextField(
      'getStartedProviderTitle',
      MAX_HEADING_LEN,
    ),
    getStartedProviderBody: requiredTextField(
      'getStartedProviderBody',
      MAX_SUBTITLE_LEN,
    ),
    getStartedProviderCtaLabel: requiredTextField(
      'getStartedProviderCtaLabel',
      MAX_LABEL_LEN,
    ),

    // ── Partner CTA ──
    partnerCtaHeading: requiredTextField(
      'partnerCtaHeading',
      MAX_HEADING_LEN,
    ),
    partnerCtaSubtitle: requiredTextField(
      'partnerCtaSubtitle',
      MAX_SUBTITLE_LEN,
    ),
    partnerCtaCtaLabel: requiredTextField(
      'partnerCtaCtaLabel',
      MAX_LABEL_LEN,
    ),
  },
  {
    timestamps: true,
    versionKey: false,
    collection: 'homepage_config',
    toJSON: {
      virtuals: true,
    },
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// No custom indexes
//
// Every read is `findById('singleton')`. The default `_id_` index
// covers it. No query filters or sorts on any other field, so no
// other index earns its write cost.
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// Model export
//
// Re-registration guard against OverwriteModelError on Vercel warm
// invocations. See User.model.ts for the pattern rationale.
// ─────────────────────────────────────────────────────────────────────────────

export const HomepageConfig: HomepageConfigModel =
  (mongoose.models.HomepageConfig as HomepageConfigModel | undefined) ??
  model<HomepageConfigSchema>('HomepageConfig', homepageConfigSchema);