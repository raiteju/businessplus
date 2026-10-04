/**
 * Homepage configuration contracts.
 *
 * The homepage is a hand-composed page with hardcoded strings — the
 * hero headline, the "How BusinessPlus Works?" copy, the "Let's Get
 * Started" cards, the "Looking for Partnership?" band. Those strings
 * are the marketing surface operators change most often, and today
 * changing any of them means editing a `.tsx` file and redeploying.
 *
 * This module declares the singleton document that makes those
 * strings admin-editable WITHOUT turning the homepage into a
 * page-builder. See "WHY NOT A PAGE-BUILDER" below.
 *
 * ---------------------------------------------------------------------
 * WHY A SINGLETON (NOT A COLLECTION)
 * ---------------------------------------------------------------------
 *
 *   There is exactly one homepage. Every field on this shape is a
 *   property of that one page — its hero headline template, its
 *   "How it works" steps, its CTA labels. Modeling that as a
 *   collection with many rows would be a lie: the admin console
 *   would have to pick "which homepage?" from a list, and every
 *   read would filter to the one active document.
 *
 *   Same shape as `PlatformConfig`: a single document, addressable
 *   by a fixed key, exposed as a bare resource URL with two verbs
 *   (GET, PATCH). No list, no `:id`, no DELETE.
 *
 * ---------------------------------------------------------------------
 * WHY NOT A PAGE-BUILDER
 * ---------------------------------------------------------------------
 *
 *   A page-builder would let an operator rearrange sections, add
 *   new ones, remove existing ones, and pick from N block types.
 *   That shape works for Webflow and Squarespace because the
 *   page-builder IS the product. For a marketplace homepage it is a
 *   trap:
 *
 *     - Design consistency dies. The designer's carefully arranged
 *       hero → rows → how-it-works → get-started flow becomes one
 *       of many possible arrangements, and the brand drifts.
 *
 *     - Performance dies. Every section becomes a runtime lookup,
 *       and the page loses the ability to statically optimize.
 *
 *     - Testing explodes. Every combination of blocks × layouts ×
 *       content needs coverage.
 *
 *     - Rollback dies. CMS changes are not in git.
 *
 *   THIS SHAPE IS THE ALTERNATIVE: the section ORDER and the
 *   section CHROME stay in `page.tsx`. The section CONTENT — the
 *   strings and the one image an operator actually wants to change —
 *   moves here. The layout is guaranteed by code; the words and
 *   the illustration are editable.
 *
 *   A section that does not exist in `page.tsx` cannot be added by
 *   editing this document. That is the point.
 *
 * ---------------------------------------------------------------------
 * WHAT IS EDITABLE AND WHAT IS NOT
 * ---------------------------------------------------------------------
 *
 *   EDITABLE (this shape):
 *     - Text content: headlines, subtitles, CTA labels, body copy
 *     - The three "How it works" step titles and bodies (the step
 *       COUNT stays at three — adding a fourth step is a design
 *       change, not a content change)
 *     - ONE image: the "How it works" product screenshot. See
 *       "THE ONE IMAGE FIELD" below.
 *
 *   NOT EDITABLE (stays in code):
 *     - Section order and presence
 *     - CTA DESTINATIONS (the hero's "Start Now" navigates to
 *       `/catalog` — that is a routing decision, not a marketing
 *       decision)
 *     - Section icons
 *     - Layout, spacing, colors, typography
 *
 *   The line between "text content" and "structural decision" is
 *   deliberate. Everything above it is admin-editable; everything
 *   below it requires a code change. If an operator wants a fourth
 *   "How it works" step, that is a request for a code change, not a
 *   CMS field.
 *
 * ---------------------------------------------------------------------
 * THE ONE IMAGE FIELD -- AND WHY THE FALLBACK MATTERS
 * ---------------------------------------------------------------------
 *
 *   `howItWorksImagePublicId` is the SOLE image on the homepage that
 *   an operator can swap. It holds a Cloudinary public ID, or `null`
 *   when no custom image has been uploaded.
 *
 *   NULL MEANS "USE THE BUNDLED DEFAULT". When null, the
 *   `HowItWorks.tsx` component renders the file at
 *   `/brand/how-it-works-devices.webp` — the static asset that
 *   shipped with the original design. That file remains in
 *   `apps/web/public/brand/` and is never deleted.
 *
 *   WHY A NULLABLE FIELD, NOT A REQUIRED ONE:
 *
 *     The alternative — a required `howItWorksImagePublicId` — would
 *     force every environment to have uploaded an image before the
 *     homepage could render. A fresh checkout, a new preview deploy,
 *     a recovered database: all three would either break the
 *     homepage or require a manual upload as a setup step.
 *
 *     With the nullable field, the homepage renders correctly out of
 *     the box (falling back to the bundled file) and accepts an
 *     operator upload when one is available. The change from "shipped
 *     default" to "operator-uploaded" is a content edit, not an
 *     infrastructure requirement.
 *
 *   Same discipline as `Country.skylinePublicId`, which falls back to
 *   the hardcoded `SkylineSVG` when null. The two image fields share
 *   the pattern; both use Cloudinary when set, both use a
 *   code-owned default when null.
 *
 *   FORMAT IS NOT DECLARED HERE. The field is a Cloudinary public ID
 *   string. Whether the underlying asset is WebP, PNG, or SVG is a
 *   delivery detail decided by the renderer — same posture as every
 *   other Cloudinary-backed field on the platform.
 *
 * ---------------------------------------------------------------------
 * THE {city} PLACEHOLDER
 * ---------------------------------------------------------------------
 *
 *   `heroHeadlineTemplate` is a template string with an optional
 *   `{city}` placeholder. The homepage component substitutes it at
 *   render time with the visitor's resolved city name.
 *
 *   WHY A TEMPLATE, NOT PLAIN TEXT PLUS A TOGGLE:
 *
 *     The alternative shape is two fields: `heroHeadline: string`
 *     and `heroAppendCity: boolean`. That works but couples the
 *     operator's intent into two controls that must agree — if they
 *     uncheck the toggle they also lose the ability to say WHERE in
 *     the sentence the city belongs.
 *
 *     A template gives the operator full control over the sentence
 *     with one field:
 *
 *       "Get genuine quotations in {city}"
 *       "Hire trusted {city} pros today"
 *       "Get genuine quotations directly from verified service providers in {city}"
 *
 *   SUBSTITUTION RULES:
 *
 *     - If the template contains `{city}`, the placeholder is
 *       replaced with the visitor's resolved city name at render.
 *     - If the visitor's city is NOT supported, the placeholder is
 *       replaced with the empty string AND the surrounding
 *       whitespace is collapsed.
 *     - If the template does NOT contain `{city}`, no substitution
 *       happens and the string renders verbatim.
 *
 *   The `{city}` placeholder is a documented contract, not a magic
 *   token. It is the only placeholder this shape supports today.
 *
 * ---------------------------------------------------------------------
 * WHY EVERY TEXT FIELD IS A STRING (NOT A RICH-TEXT NODE)
 * ---------------------------------------------------------------------
 *
 *   All text fields are plain strings. No markdown, no HTML, no
 *   rich-text AST.
 *
 *   RATIONALE: every field here renders into a specific visual
 *   position — a heading, a subtitle, a CTA label, a body paragraph.
 *   Rich content in any of those positions would either break the
 *   layout (a heading with a `<ul>` inside it) or force the
 *   component to render user-supplied HTML — a security surface
 *   worth avoiding for a marketing copy field.
 *
 *   If a future design wants a link inside a body paragraph, that
 *   ships as a structured field (a `{ label, href }[]` array),
 *   not as HTML-in-a-string.
 *
 * ---------------------------------------------------------------------
 * WHY DEFAULTS MATTER
 * ---------------------------------------------------------------------
 *
 *   Every TEXT field below is required, and the seed script populates
 *   every field with the CURRENT hardcoded value from the
 *   corresponding component. This is the load-bearing design choice
 *   of the slice:
 *
 *     Deploying this slice produces ZERO visual change on the
 *     homepage. Every component reads its string from the config;
 *     the config's initial values are byte-identical to what the
 *     component previously rendered inline.
 *
 *   `howItWorksImagePublicId` is the ONE exception — it seeds as
 *   `null`, and the component falls back to the bundled image. See
 *   "THE ONE IMAGE FIELD" above.
 *
 *   See the seed script for the initial values.
 */

// ─────────────────────────────────────────────────────────────
// The steps sub-shape
// ─────────────────────────────────────────────────────────────

/**
 * One step in the "How BusinessPlus Works?" section.
 *
 * The ICON for each step is NOT stored here — the section renders
 * a fixed checkmark glyph regardless of step index, matching the
 * current design. If a future design wants per-step icons, that
 * ships as an `iconName: string` field plus an icon registry in
 * the component — a follow-up slice.
 */
export interface HomepageConfigStep {
  readonly title: string;
  readonly body: string;
}

// ─────────────────────────────────────────────────────────────
// The singleton shape
// ─────────────────────────────────────────────────────────────

/**
 * The homepage configuration document.
 *
 * One instance exists (`_id: 'singleton'`, matching the
 * `PlatformConfig` pattern). The admin console reads and patches
 * this document through `/admin/homepage-config`.
 *
 * FIELD GROUPING follows the on-page order top to bottom: hero →
 * signup band → how it works → get started → partner CTA. A reader
 * scrolling the admin form encounters the fields in the same order
 * they encounter the corresponding text on the public page.
 */
export interface HomepageConfig {
  readonly id: string;

  // ─── Hero band ─────────────────────────────────────────────────

  /**
   * The hero `<h1>` text. May contain the `{city}` placeholder —
   * see "THE {city} PLACEHOLDER" in the file header.
   *
   * Default: "Get genuine quotations directly from verified service
   * providers in {city}".
   */
  readonly heroHeadlineTemplate: string;

  /**
   * The placeholder shown in the search input of the hero's search
   * cluster.
   *
   * Default: "What are you looking for?"
   */
  readonly heroSearchPlaceholder: string;

  /**
   * The label on the hero search's submit button.
   *
   * Default: "Start Now".
   */
  readonly heroCtaLabel: string;

  // ─── Signup band ───────────────────────────────────────────────

  /**
   * The line to the left of the "Sign up Now" button in the
   * homepage's light-blue signup band.
   *
   * Default: "Create an account to enjoy more exclusive features".
   */
  readonly signupBandText: string;

  /**
   * The label on the signup band's CTA. The DESTINATION
   * (`/register`) is hardcoded — see "WHAT IS EDITABLE AND WHAT IS
   * NOT" in the file header.
   *
   * Default: "Sign up Now".
   */
  readonly signupBandCtaLabel: string;

  // ─── How BusinessPlus Works ─────────────────────────────────────

  /**
   * The section heading.
   *
   * Default: "How BusinessPlus Works?".
   */
  readonly howItWorksHeading: string;

  /**
   * The paragraph underneath the heading.
   *
   * Default: "A simple three-step flow that connects you with the
   * right service provider — no haggling, no phone tag, no
   * uncertainty."
   */
  readonly howItWorksSubtitle: string;

  /**
   * The three steps, in display order. The COUNT is fixed at three
   * by the design — a fourth step would require a layout change.
   * See "WHAT IS EDITABLE AND WHAT IS NOT" in the file header.
   *
   * The Zod schema on the write path enforces `length === 3`.
   */
  readonly howItWorksSteps: readonly HomepageConfigStep[];

  /**
   * Cloudinary public ID for the "How BusinessPlus Works?" product
   * illustration — the tablet + phone mockup on the right side of
   * the section.
   *
   * `null` when no custom image has been uploaded. The component
   * falls back to the bundled file at
   * `/brand/how-it-works-devices.webp` (shipped in
   * `apps/web/public/brand/`). See "THE ONE IMAGE FIELD" in the
   * file header for the full rationale.
   *
   * The frontend calls `buildCloudinaryUrl(publicId)` to render the
   * Cloudinary asset — same discipline as `Country.skylinePublicId`
   * and `AdminBannerView.imagePublicId`.
   */
  readonly howItWorksImagePublicId: string | null;

  // ─── Let's Get Started ──────────────────────────────────────────

  /**
   * The section heading.
   *
   * Default: "Let's Get Started".
   */
  readonly getStartedHeading: string;

  /**
   * The paragraph underneath the heading.
   *
   * Default: "Whether you need a service done or you provide one,
   * the platform is built for you."
   */
  readonly getStartedSubtitle: string;

  /**
   * Customer card — title.
   *
   * Default: "I need a Service Provider".
   */
  readonly getStartedCustomerTitle: string;

  /**
   * Customer card — body copy.
   *
   * Default: "Post your job in minutes and receive quotations from
   * verified local providers — no phone calls, no paperwork, no
   * commitment."
   */
  readonly getStartedCustomerBody: string;

  /**
   * Customer card — CTA label. Destination (`/catalog`) is
   * hardcoded.
   *
   * Default: "Get Started Now".
   */
  readonly getStartedCustomerCtaLabel: string;

  /**
   * Provider card — title.
   *
   * Default: "I am a Service Provider".
   */
  readonly getStartedProviderTitle: string;

  /**
   * Provider card — body copy.
   *
   * Default: "Grow your business with qualified leads in your city.
   * Respond to jobs you want, on your terms, at your price."
   */
  readonly getStartedProviderBody: string;

  /**
   * Provider card — CTA label. Destination (`/become-a-provider`)
   * is hardcoded.
   *
   * Default: "Join BusinessPlus".
   */
  readonly getStartedProviderCtaLabel: string;

  // ─── Partner CTA ────────────────────────────────────────────────

  /**
   * The section heading.
   *
   * Default: "Looking for Partnership?".
   */
  readonly partnerCtaHeading: string;

  /**
   * The paragraph underneath the heading.
   *
   * Default: "Reach thousands of local customers with your
   * services. Partner with BusinessPlus and grow together."
   */
  readonly partnerCtaSubtitle: string;

  /**
   * The CTA button label. Destination (`/advertise`) is hardcoded.
   *
   * Default: "Become a Partner".
   */
  readonly partnerCtaCtaLabel: string;

  // ─── Audit ──────────────────────────────────────────────────────

  /**
   * ISO 8601. Auto-populated by Mongoose `timestamps: true`.
   * Exposed so the admin form can detect a stale view — same
   * pattern as every other admin detail read.
   */
  readonly updatedAt: string;
}

// ─────────────────────────────────────────────────────────────
// Update input
// ─────────────────────────────────────────────────────────────

/**
 * Body for `PATCH /admin/homepage-config`. Every field is optional
 * — a PATCH may touch any subset. An empty body `{}` is a legal
 * no-op.
 *
 * TWO-STATE FIELDS: every string field is absent-or-value. There
 * are no nullable text fields (nothing on this shape has a
 * "cleared" state — an empty headline is a validation error, not a
 * legitimate "no headline" state).
 *
 * THREE-STATE FIELD: `howItWorksImagePublicId` accepts three
 * states, matching `Country.skylinePublicId`'s contract:
 *
 *   - absent       -- leave the current image untouched
 *   - `null`       -- CLEAR the image; the component falls back to
 *                     the bundled default at
 *                     `/brand/how-it-works-devices.webp`
 *   - a value      -- set the image to this Cloudinary public ID
 *
 * The nullable branch is what makes "revert to the default" a legal
 * operator action. A two-state field would force the operator to
 * leave the custom image in place forever once uploaded — a state
 * with no UI-visible "undo".
 *
 * NO `id`, NO `updatedAt`. The `id` is implicit (the singleton);
 * `updatedAt` is server-owned.
 */
export interface UpdateHomepageConfigInput {
  readonly heroHeadlineTemplate?: string;
  readonly heroSearchPlaceholder?: string;
  readonly heroCtaLabel?: string;

  readonly signupBandText?: string;
  readonly signupBandCtaLabel?: string;

  readonly howItWorksHeading?: string;
  readonly howItWorksSubtitle?: string;
  readonly howItWorksSteps?: readonly HomepageConfigStep[];
  readonly howItWorksImagePublicId?: string | null;

  readonly getStartedHeading?: string;
  readonly getStartedSubtitle?: string;
  readonly getStartedCustomerTitle?: string;
  readonly getStartedCustomerBody?: string;
  readonly getStartedCustomerCtaLabel?: string;
  readonly getStartedProviderTitle?: string;
  readonly getStartedProviderBody?: string;
  readonly getStartedProviderCtaLabel?: string;

  readonly partnerCtaHeading?: string;
  readonly partnerCtaSubtitle?: string;
  readonly partnerCtaCtaLabel?: string;
}