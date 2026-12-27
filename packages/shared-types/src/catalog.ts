/**
 * Catalog contracts — categories, services, service availability,
 * dynamic form schemas, and advertising banners.
 *
 * This file defines the browsable structure of the marketplace:
 *
 *   Category (e.g., "Cleaning")
 *     └─ Service (e.g., "Kitchen Cabinet Maintenance")
 *         └─ FormSchema (the fields the customer fills out to request a quote)
 *
 * DESIGN DECISIONS:
 *
 * 1. Services are city-scoped via `ServiceArea`.
 *    A service is defined once, globally, but each service declares
 *    which cities it's active in. Dubai might offer "AC Repair" that
 *    Kathmandu doesn't, and vice versa. This keeps the service catalog
 *    DRY while allowing per-city curation.
 *
 * 2. Each Service carries its own `FormSchema`.
 *    Different services need different questions. Cleaning asks about
 *    residence type; plumbing asks about emergency vs. scheduled.
 *    Rather than hardcoding forms per category in the frontend, the
 *    backend stores a schema that both web and mobile render generically.
 *
 * 3. Money is `Money` (integer minor units) — never `number`.
 *    Base prices, price ranges, and package options all use the same
 *    contract defined in currency.ts. Consistency prevents a class of
 *    "which number is dollars vs cents?" bugs.
 *
 * 4. Banners are first-class entities with slots.
 *    The mockups show ad slots on the homepage, service details page,
 *    and cart. Rather than hardcoding `<AdSlot>` components with static
 *    images, banners are data-driven, city-scoped, and time-windowed.
 */

import type { Money } from './currency';
import type { City } from './geo';

// ─────────────────────────────────────────────────────────────
// Categories
// ─────────────────────────────────────────────────────────────

/**
 * A top-level service category.
 *
 * Categories are the taxonomy that organizes every service on the
 * platform. They appear on the homepage as rows ("Popular Services
 * in Dubai", "Cleaning Services", etc.), in the search filter, and
 * as a top-level navigation item.
 *
 * Categories are seeded by an admin. End users never create one.
 */
export interface Category {
  readonly id: string;

  /**
   * Human-readable name: 'Cleaning', 'Plumbing', 'Maintenance'.
   * Used as the primary display label and H1 on category pages.
   */
  readonly name: string;

  /**
   * URL-safe identifier: 'cleaning', 'plumbing', 'maintenance'.
   * Used in routes: `/categories/cleaning`.
   */
  readonly slug: string;

  /**
   * A short description shown on the category landing page and used
   * as the meta description fallback for SEO.
   */
  readonly description: string;

  /**
   * Icon identifier. Deliberately a string, not a union — the icon
   * library is a frontend concern and adding a new icon shouldn't
   * require a backend type change. The frontend maps known slugs to
   * actual SVG/icon components and falls back to a default.
   */
  readonly icon: string;

  /**
   * Display order in lists and navigation. Lower numbers appear first.
   * Admins can reorder categories without code changes by editing this.
   */
  readonly order: number;

  /**
   * Whether the category is visible to customers. Set to `false` to
   * hide a category during a rebrand or audit without deleting its
   * services.
   */
  readonly isActive: boolean;

  /**
   * SEO metadata. Cached on the document rather than computed at
   * render time so that content editors can override.
   */
  readonly metaTitle: string | null;
  readonly metaDescription: string | null;

  readonly createdAt: string;
  readonly updatedAt: string;
}

// ─────────────────────────────────────────────────────────────
// Form schema — the dynamic form definition on each Service
// ─────────────────────────────────────────────────────────────

/**
 * A single option inside a `select` or `radio` form field.
 */
export interface FormFieldOption {
  /**
   * The machine-readable value stored in the submission:
   * `'1_bedroom'`, `'urgent'`, `'0_500_aed'`.
   */
  readonly value: string;

  /**
   * The human-readable label rendered in the UI:
   * `'1 Bedroom Apartment'`, `'Urgent / Emergency'`, `'0 - 500 AED'`.
   */
  readonly label: string;
}

/**
 * Fields that all form field types share.
 *
 * This is the base shape; the discriminated union below extends it
 * per type. Keeping the common fields here prevents duplication and
 * ensures every field has an `id` and `label` — which the frontend
 * relies on for stable rendering and validation error keys.
 */
export interface FormFieldBase {
  /**
   * Machine-readable identifier, unique within the parent `FormSchema`.
   * Used as the key in the submitted `formData` object and as the
   * React key on the frontend. Must be a valid JS identifier:
   * `serviceType`, `residenceType`, `whenNeeded`.
   */
  readonly id: string;

  /**
   * Label shown above the input: 'What types of Service you need?',
   * 'Residence Type', 'When do you need?'.
   */
  readonly label: string;

  /**
   * Optional helper text shown below the label.
   */
  readonly description: string | null;

  /**
   * Whether the field must be filled to submit the form. Enforced
   * both client-side (immediate feedback) and server-side (Zod
   * validation built from this schema — never trust the client).
   */
  readonly required: boolean;

  /**
   * Placeholder text shown inside empty inputs. Null means no
   * placeholder — the field renders cleanly.
   */
  readonly placeholder: string | null;

  /**
   * Optional default value pre-filled when the form renders. Must be
   * a valid value for the field's type (e.g., an existing option for
   * selects). Validated at seed time, not at runtime.
   */
  readonly defaultValue: string | null;
}

/**
 * A single-select or multi-select dropdown.
 *
 * The most common field type in our forms. Options are always defined
 * upfront by the service author — no free-text entry, which prevents
 * customers from submitting values we can't categorize for analytics.
 */
export interface SelectFormField extends FormFieldBase {
  readonly type: 'select';
  readonly options: readonly FormFieldOption[];
  /**
   * Whether the customer can select more than one option.
   * Defaults to `false` (single-select).
   */
  readonly multiple: boolean;
}

/**
 * A single-line text input. Used for short free-text answers like
 * "Number of rooms" or "Building name".
 */
export interface TextFormField extends FormFieldBase {
  readonly type: 'text';
  readonly minLength: number | null;
  readonly maxLength: number | null;
}

/**
 * A multi-line textarea. Used for the "describe your job in detail"
 * field shown in the mockup. Content passes through the anti-bypass
 * moderation pipeline before being stored (Phase 6).
 */
export interface TextareaFormField extends FormFieldBase {
  readonly type: 'textarea';
  readonly minLength: number | null;
  readonly maxLength: number | null;
  /**
   * Number of visible rows in the rendered textarea. Purely visual —
   * the customer can still type more; this just sets the initial height.
   */
  readonly rows: number;
}

/**
 * A numeric input. Used for quantities like "number of rooms" or
 * "number of windows to clean".
 */
export interface NumberFormField extends FormFieldBase {
  readonly type: 'number';
  readonly min: number | null;
  readonly max: number | null;
  /**
   * Whether the value must be an integer. Defaults to `false` (decimals allowed).
   */
  readonly integerOnly: boolean;
}

/**
 * A radio-button group. Visually similar to `select` but rendered as
 * inline options rather than a dropdown. Preferred for questions with
 * 2–4 options where visibility of all choices improves completion rate.
 */
export interface RadioFormField extends FormFieldBase {
  readonly type: 'radio';
  readonly options: readonly FormFieldOption[];
}

/**
 * A checkbox group for multi-select from a small set. Different from
 * `select` with `multiple: true` in that checkboxes are all visible at
 * once — better UX for 3–6 options.
 */
export interface CheckboxFormField extends FormFieldBase {
  readonly type: 'checkbox';
  readonly options: readonly FormFieldOption[];
}

/**
 * A date picker. Used for scheduled services ("When would you like
 * us to come?").
 */
export interface DateFormField extends FormFieldBase {
  readonly type: 'date';
  /**
   * Whether to include a time component. `false` = date only.
   */
  readonly includeTime: boolean;
  /**
   * Minimum selectable date expressed as an offset in days from today.
   * `0` = today or later; `1` = tomorrow or later. Null = no minimum.
   * Uses relative offsets rather than absolute dates so the schema
   * doesn't go stale as time passes.
   */
  readonly minDaysFromNow: number | null;
}

/**
 * The discriminated union of every supported field type.
 *
 * Adding a new field type means:
 *   1. Adding an interface above.
 *   2. Adding it to this union.
 *   3. Adding a Zod validator in the API.
 *   4. Adding a renderer in web and mobile.
 *
 * The union ensures TypeScript exhaustiveness checking: if the
 * frontend's `switch (field.type)` doesn't handle all cases, the
 * compiler errors.
 */
export type FormField =
  | SelectFormField
  | TextFormField
  | TextareaFormField
  | NumberFormField
  | RadioFormField
  | CheckboxFormField
  | DateFormField;

/**
 * The complete form definition attached to a service.
 *
 * Rendered top-to-bottom in the order fields appear in the array.
 * Submitted as a flat object keyed by `field.id`.
 *
 * Example submission:
 * ```json
 * {
 *   "serviceType": "deep_clean",
 *   "residenceType": "2_bedroom",
 *   "whenNeeded": "urgent",
 *   "estimatedBudget": "500_1000_aed",
 *   "details": "Kitchen and two bathrooms..."
 * }
 * ```
 */
export interface FormSchema {
  /**
   * Ordered list of fields. Order matters for UI rendering and for
   * the fields' sequence in analytics events (completion drop-off
   * analysis relies on this).
   */
  readonly fields: readonly FormField[];

  /**
   * Schema version. Incremented whenever the field list changes
   * meaningfully. Stored alongside each quote-request submission so
   * historic submissions remain interpretable when the schema evolves.
   *
   * Starts at 1. Bump to 2 when a field is added, removed, or
   * renamed in a way that changes the meaning of stored data.
   */
  readonly version: number;
}

// ─────────────────────────────────────────────────────────────
// Services
// ─────────────────────────────────────────────────────────────

/**
 * A single service offered on the platform.
 *
 * Services are the atomic unit a customer requests a quote for.
 * A cart contains N services across M categories. Each service in a
 * cart item carries its own `formData` matching this service's schema.
 */
export interface Service {
  readonly id: string;

  /**
   * The parent category. Determines which taxonomy row the service
   * appears under on the homepage and in search.
   */
  readonly categoryId: string;

  /**
   * Human-readable name: 'Kitchen Cabinet Maintenance Services in Dubai'.
   * The "in {city}" suffix is added at render time, not stored here —
   * the underlying service name is city-agnostic.
   */
  readonly name: string;

  /**
   * URL-safe identifier used for SEO-friendly routes:
   * `/services/kitchen-cabinet-maintenance`.
   *
   * Must be globally unique. If two cities offer the same service,
   * they share the same service document (see `ServiceArea` below)
   * rather than duplicating the service.
   */
  readonly slug: string;

  /**
   * Short summary shown on service cards in listing pages.
   * Distinct from the long-form `description` below.
   */
  readonly shortDescription: string;

  /**
   * Full description shown on the service detail page. Supports
   * markdown for headings, lists, and emphasis. Rendered as HTML
   * after sanitization.
   */
  readonly description: string;

  /**
   * Optional "starting from" pricing hint shown as a badge on cards.
   * Services don't have fixed prices — providers compete on price.
   * This is purely a rough expectation-setting signal.
   *
   * If null, no pricing hint is shown.
   */
  readonly startingPrice: Money | null;

  /**
   * Starting prices in other currencies (one per currency). Public
   * catalog responses already resolve `startingPrice` to the city's
   * currency; this is carried for that lookup.
   */
  readonly extraStartingPrices?: readonly Money[];

  /**
   * The dynamic form the customer fills out for this service.
   * Determines what data is collected in each cart item.
   */
  readonly formSchema: FormSchema;

  /**
   * Cloudinary public IDs for the service's hero image and gallery.
   * The first image is used as the card thumbnail.
   *
   * Storing public IDs (not full URLs) means we can regenerate
   * transformed URLs at any breakpoint without a database migration.
   * The `media.service.ts` helper converts IDs to URLs on read.
   */
  readonly mediaPublicIds: readonly string[];

  /**
   * SEO override fields. If null, the frontend derives meta tags
   * from `name` and `shortDescription`. Admins set these when they
   * want specific keywords targeted.
   */
  readonly metaTitle: string | null;
  readonly metaDescription: string | null;

  /**
   * Whether the service is currently offered. Set to `false` to
   * disable a service across all cities without deleting its
   * historical data. Existing quote requests referencing a disabled
   * service remain valid; new requests cannot include it.
   */
  readonly isActive: boolean;

  /**
   * Display order within its category on homepage rows. Lower = first.
   */
  readonly order: number;

  readonly createdAt: string;
  readonly updatedAt: string;
}

// ─────────────────────────────────────────────────────────────
// ServiceArea — availability join
// ─────────────────────────────────────────────────────────────

/**
 * Explicit link between a Service and a City.
 *
 * Rather than duplicating a Service document per city, we define the
 * service once and record its availability here. This means:
 *   - Updating a service description updates it everywhere.
 *   - Enabling/disabling in a city is a single document change.
 *   - Querying "all services in Dubai" is one index scan on this
 *     collection, then a join (or `$lookup`) to fetch service details.
 *
 * A document exists in this collection ONLY if the service is
 * available in that city. Absence = unavailability. This is simpler
 * than a boolean flag per city and it keeps the collection small.
 */
export interface ServiceArea {
  readonly id: string;
  readonly serviceId: string;
  readonly cityId: string;

  /**
   * When the service started being offered in this city. Useful for
   * "new in your area" promotions and for auditing rollout timelines.
   */
  readonly activeSince: string;

  /**
   * Whether the service is temporarily paused in this city. Paused
   * services disappear from listings but the row remains so we don't
   * lose the `activeSince` history.
   */
  readonly isPaused: boolean;
}

// ─────────────────────────────────────────────────────────────
// Banners (advertising slots)
// ─────────────────────────────────────────────────────────────

/**
 * Where on the site a banner appears.
 *
 * Each slot has a designated size and placement that the frontend
 * styles accordingly. Slots are named after their position, not their
 * size, so we can change dimensions without renaming.
 */
export type BannerSlot =
  | 'home_hero'          // Wide hero banner below the search bar
  | 'home_row_cta'       // CTA block between homepage rows
  | 'service_detail_top' // Above the description on service details
  | 'service_detail_side' // Right sidebar (desktop only)
  | 'cart_top'           // Above the cart item list
  | 'cart_bottom'        // Below the proceed button
  | 'dashboard_banner';  // Any dashboard surface

/**
 * A banner placement.
 *
 * Banners are scoped by city (or global) and time-windowed. The
 * "current banner for this slot" query picks the highest-priority
 * active banner whose window contains "now" and whose city matches
 * (or is a global banner).
 *
 * This data-driven approach means marketing can run campaigns without
 * a deploy. It also means we can A/B test banner creatives by
 * rotating between documents.
 */
export interface Banner {
  readonly id: string;

  /**
   * Which position on which page.
   */
  readonly slot: BannerSlot;

  /**
   * The city this banner is shown to. If null, the banner is global
   * and shown everywhere a city-specific banner isn't configured.
   *
   * Resolution order at render time:
   *   1. City-specific banner for this slot, if active.
   *   2. Global banner for this slot, if active.
   *   3. Nothing (the `<AdSlot>` renders its empty state).
   */
  readonly cityId: string | null;

  /**
   * Cloudinary public ID for the banner image. The frontend requests
   * an appropriately-sized transform based on the slot.
   */
  readonly imagePublicId: string;

  /**
   * Optional link target. If null, the banner is non-clickable
   * (used for brand awareness images).
   */
  readonly linkUrl: string | null;

  /**
   * Whether the link opens in a new tab. Defaults to `false`.
   */
  readonly openInNewTab: boolean;

  /**
   * Alt text for accessibility and SEO. Required — never empty.
   */
  readonly altText: string;

  /**
   * Optional internal campaign identifier for analytics. Lets the
   * dashboard break down click-through by campaign without parsing
   * the URL.
   */
  readonly campaignTag: string | null;

  /**
   * The window during which this banner is eligible to appear.
   * Outside this window, the banner is skipped. This lets marketing
   * schedule campaigns in advance.
   */
  readonly startsAt: string;
  readonly endsAt: string;

  /**
   * Higher priority wins when multiple banners match the same slot
   * and city. Ties are broken by `createdAt` (older wins).
   */
  readonly priority: number;

  /**
   * Whether the banner is currently eligible. Setting this to `false`
   * is a kill switch that takes a banner offline immediately, without
   * changing its time window.
   */
  readonly isActive: boolean;

  readonly createdAt: string;
  readonly updatedAt: string;
}

// ─────────────────────────────────────────────────────────────
// Input DTOs
// ─────────────────────────────────────────────────────────────

/**
 * Request body for creating/updating a category (admin only).
 */
export interface CategoryInput {
  readonly name: string;
  readonly slug: string;
  readonly description: string;
  readonly icon: string;
  readonly order: number;
  readonly metaTitle?: string;
  readonly metaDescription?: string;
}

/**
 * Request body for creating/updating a service (admin only).
 *
 * The `cityIds` array is the source of truth for which cities this
 * service is available in. On save, the service's `ServiceArea`
 * documents are reconciled against this list — cities not in the
 * list are paused, cities newly in the list are activated.
 */
export interface ServiceInput {
  readonly categoryId: string;
  readonly name: string;
  readonly slug: string;
  readonly shortDescription: string;
  readonly description: string;
  readonly startingPrice?: Money;
  readonly formSchema: FormSchema;
  readonly mediaPublicIds: readonly string[];
  readonly metaTitle?: string;
  readonly metaDescription?: string;
  readonly order: number;
  readonly cityIds: readonly string[];
}

/**
 * Request body for creating/updating a banner (admin only).
 */
export interface BannerInput {
  readonly slot: BannerSlot;
  readonly cityId?: string | null;
  readonly imagePublicId: string;
  readonly linkUrl?: string;
  readonly openInNewTab?: boolean;
  readonly altText: string;
  readonly campaignTag?: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly priority: number;
}

// ─────────────────────────────────────────────────────────────
// Display-oriented read shapes
// ─────────────────────────────────────────────────────────────

/**
 * A service with its category and city denormalized for rendering.
 *
 * Returned from listing endpoints where the client needs everything
 * to render a card in one response — no N+1 lookups.
 */
export interface ServiceWithMeta {
  readonly service: Service;
  readonly category: Category;
  readonly city: City;
}

/**
 * Compact card shape used in category rows, related services, and
 * search results. Deliberately smaller than `ServiceWithMeta` — lists
 * can have dozens of items, and we don't need the full form schema
 * until the user actually opens a service.
 */
export interface ServiceCardData {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly shortDescription: string;
  readonly categoryId: string;
  readonly categoryName: string;
  readonly categorySlug: string;
  readonly cityId: string;
  readonly cityName: string;
  readonly thumbnailUrl: string | null;
  readonly startingPrice: Money | null;
  readonly providerCount: number;
}