/**
 * Admin — Banner contracts.
 *
 * The admin console's read + write shapes for the `banners` collection.
 * The public read path (`fetchBannersForSlot` in the web app) renders
 * a `Banner`; the admin CRUD surface (list, create, edit, activate,
 * deactivate, delete) reads and writes these shapes.
 *
 * ---------------------------------------------------------------------
 * WHY THERE IS NO SUMMARY / VIEW SPLIT
 * ---------------------------------------------------------------------
 *
 *   Service and Moderation both split their admin shapes into a
 *   `Summary` (list rows) and a `View` (detail), because their
 *   underlying documents carry HEAVY body fields:
 *
 *     Service      -- `description`, `formSchema`, `mediaPublicIds`
 *     Moderation   -- `original`, `sanitized`, `findings`,
 *                     `reviewNote`
 *
 *   A Banner document carries NO equivalent weight. Every field on
 *   the model is a scalar or a short string, and every field is
 *   wanted on the list row (which slot, which city, what window,
 *   is it live). Splitting Summary/View here would be a
 *   speculative abstraction with no field to justify it.
 *
 *   The rule: split when the fields differ. Share when they do not.
 *   Same discipline as `admin-category.ts`, which also ships a
 *   single `AdminCategoryView` for both list and detail.
 *
 * ---------------------------------------------------------------------
 * WHY cityName AND cityCountryCode ARE DENORMALIZED
 * ---------------------------------------------------------------------
 *
 *   `AdminServiceAreaView` carries `cityName` / `citySlug` /
 *   `cityCountryCode` so the toggle panel can render
 *   "Kathmandu (NP)" without a second round-trip to the city
 *   endpoint. Banners need the same display: the admin list shows
 *   "Home Hero — Kathmandu (NP)" or "Home Hero — Global", and the
 *   edit form shows the currently-selected city by name.
 *
 *   `cityId: null` means the banner is GLOBAL — it renders in any
 *   city that does not have a city-specific banner for its slot.
 *   In that case both `cityName` and `cityCountryCode` are null,
 *   and the display falls back to the literal "Global".
 *
 *   `citySlug` is NOT included. Nothing in the admin banner surface
 *   links to a city page — unlike the service-area panel, which
 *   does not link either, but carries `citySlug` because the
 *   underlying join was already denormalizing it. Banners go
 *   straight from `cityId` to `cityName` and stop.
 *
 *   `cityIsActive` is NOT included. If a city is deactivated, its
 *   banners naturally stop rendering (the city disappears from the
 *   picker that scopes the read). Detecting "orphaned banner on a
 *   dead city" is an operational concern that belongs in a future
 *   reconciliation sweep, not in the CRUD DTO.
 *
 * ---------------------------------------------------------------------
 * WHY THERE IS NO BANNER_SLOT_VALUES RUNTIME CONSTANT
 * ---------------------------------------------------------------------
 *
 *   The `BannerSlot` union is a TYPE. It is not re-exported as a
 *   runtime array of its members.
 *
 *   Same discipline as `ModerationSurface` in `moderation.ts`. The
 *   web app's `ModerationFilters.tsx` declares its own
 *   `SURFACE_VALUES` array and label map; the wire contract carries
 *   only the type. Labels are a PRESENTATION concern and belong in
 *   the component that renders them, not in the shared package.
 *
 *   A banner form will declare its own `SLOT_VALUES` array and
 *   `SLOT_LABELS` map. The list of allowed slot identifiers is
 *   the union's members, enforced by the API's Zod validator on the
 *   write path — a second runtime copy in shared-types would be a
 *   second place to forget to update when a slot is added.
 *
 * ---------------------------------------------------------------------
 * WHY CreateBannerInput OMITS isActive
 * ---------------------------------------------------------------------
 *
 *   Same rule as `CreateServiceInput`. New banners are created
 *   active. To stage a banner as a DRAFT (created but not yet
 *   eligible), create it, then PATCH `{ isActive: false }` via
 *   `UpdateBannerInput`.
 *
 *   Rationale: a banner that a marketer just created and saved is
 *   almost always intended to go live within its window. Making
 *   them actively stage it inactive adds a step to the common
 *   case. The kill switch (`isActive: false`) is still one PATCH
 *   away when needed.
 *
 *   Note that `startsAt` / `endsAt` already provide a scheduling
 *   mechanism: a banner created today with `startsAt` next week is
 *   inert until then, without needing `isActive: false`. Two
 *   independent "off" signals (window + kill switch) is correct;
 *   `isActive` is a manual override, not a scheduling primitive.
 *
 * ---------------------------------------------------------------------
 * THREE-STATE SEMANTICS ON UpdateBannerInput
 * ---------------------------------------------------------------------
 *
 *   Three fields accept explicit `null` to CLEAR the value:
 *
 *     cityId       -> clear to global (cityId: null on the model)
 *     linkUrl      -> clear to non-clickable (brand-awareness banner)
 *     campaignTag  -> clear to untagged
 *
 *   Three-state contract per field:
 *
 *     absent       -- leave the existing value untouched
 *     `null`       -- clear the value
 *     a value      -- set the value
 *
 *   Same contract as `UpdateServiceInput.startingPrice` /
 *   `metaTitle` / `metaDescription`. The API's Zod schema accepts
 *   `z.union([z.string(), z.null()]).optional()` per field and the
 *   service layer translates `undefined` -> skip, `null` -> clear,
 *   value -> set.
 *
 *   The other fields (slot, imagePublicId, altText, startsAt,
 *   endsAt, priority) are NOT nullable. Absent = untouched; a value
 *   = set. Setting them to null is meaningless — the model
 *   requires each one.
 *
 * ---------------------------------------------------------------------
 * WHY CONSUMERS MUST NOT CONFUSE cityId: null WITH cityId: undefined
 * ---------------------------------------------------------------------
 *
 *   On `CreateBannerInput`, the two are equivalent — both mean
 *   "create a global banner". The service layer normalizes
 *   `undefined` to `null` on the way in.
 *
 *   On `UpdateBannerInput`, the two are DIFFERENT:
 *
 *     absent (undefined) -- leave the current cityId as it is
 *     null               -- make this banner global
 *
 *   A consumer that builds the PATCH body by spreading a form
 *   state object must be careful not to include `cityId: undefined`
 *   explicitly if they intend "untouched" — though under strict
 *   TypeScript, `undefined` is not assignable to `string | null`,
 *   so the compiler catches the mistake at the call site.
 */

import type { BannerSlot } from './catalog';

// ─────────────────────────────────────────────────────────────
// Read shapes
// ─────────────────────────────────────────────────────────────

/**
 * A single banner as the admin console sees it.
 *
 * Used for BOTH the list row and the detail view — see the file
 * header "WHY THERE IS NO SUMMARY / VIEW SPLIT".
 *
 * The wire shape carries the Cloudinary `imagePublicId` (not a URL).
 * The frontend calls `buildCloudinaryUrl(publicId, ...)` to render
 * the thumbnail and the full-size image. Same discipline as
 * `AdminServiceView.mediaPublicIds` — the public ID is the source
 * of truth; URLs are derived at render time.
 */
export interface AdminBannerView {
  readonly id: string;

  /**
   * Which position on which page. One of the seven `BannerSlot`
   * values.
   */
  readonly slot: BannerSlot;

  /**
   * The city this banner targets. `null` = global banner.
   *
   * When `null`, `cityName` and `cityCountryCode` are also `null`,
   * and the display should render the literal "Global".
   */
  readonly cityId: string | null;

  /**
   * Denormalized city name for display. `null` when `cityId` is
   * null (global banner). See the file header on why this field
   * exists on the wire rather than being looked up client-side.
   */
  readonly cityName: string | null;

  /**
   * Denormalized ISO 3166-1 alpha-2 country code of the target
   * city. `null` when `cityId` is null. Used to render the city as
   * "Kathmandu (NP)" without a second lookup.
   */
  readonly cityCountryCode: string | null;

  /**
   * Cloudinary public ID for the banner image. The frontend derives
   * the render URL via `buildCloudinaryUrl`.
   */
  readonly imagePublicId: string;

  /**
   * Optional click target. `null` = non-clickable (brand-awareness
   * banner).
   */
  readonly linkUrl: string | null;

  /**
   * Whether the click opens in a new tab. Always present (the model
   * defaults it to false and it is never null).
   */
  readonly openInNewTab: boolean;

  /**
   * Alt text for accessibility and SEO. Required on the model —
   * never empty.
   */
  readonly altText: string;

  /**
   * Optional internal campaign identifier for analytics grouping.
   * `null` = untagged.
   */
  readonly campaignTag: string | null;

  /**
   * Window during which this banner is eligible to appear. ISO 8601
   * strings, guaranteed to satisfy `startsAt < endsAt` (enforced by
   * the model's validator).
   */
  readonly startsAt: string;
  readonly endsAt: string;

  /**
   * Higher priority wins when multiple banners match the same slot
   * and city. Ties broken by `createdAt` ascending (older wins).
   */
  readonly priority: number;

  /**
   * Kill switch. `false` = immediately offline, regardless of
   * window. Distinct from the window (which is a scheduling
   * primitive); this is a manual override.
   */
  readonly isActive: boolean;

  readonly createdAt: string;
  readonly updatedAt: string;
}

// ─────────────────────────────────────────────────────────────
// Write shapes
// ─────────────────────────────────────────────────────────────

/**
 * Request body for `POST /admin/banners`.
 *
 * `isActive` is NOT settable at create time — new banners are
 * created active. To stage one hidden, create it, then PATCH
 * `{ isActive: false }`. See the file header "WHY
 * CreateBannerInput OMITS isActive".
 *
 * `cityId` is optional. Omitted and explicit `null` are equivalent
 * on CREATE — both produce a global banner. The service layer
 * normalizes `undefined` to `null` on the way in. See the file
 * header "WHY CONSUMERS MUST NOT CONFUSE ...".
 *
 * `priority` is optional. Omitted lets the model default apply
 * (0). The common case is two or three active banners for a slot
 * with distinct priorities (10, 20, 30); a caller that does not
 * care can accept the default.
 */
export interface CreateBannerInput {
  readonly slot: BannerSlot;
  readonly cityId?: string | null;
  readonly imagePublicId: string;
  readonly linkUrl?: string | null;
  readonly openInNewTab?: boolean;
  readonly altText: string;
  readonly campaignTag?: string | null;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly priority?: number;
}

/**
 * Request body for `PATCH /admin/banners/:id`. Every field is
 * optional — a PATCH may touch any subset. An empty object is a
 * legal no-op (the service short-circuits without a write).
 *
 * Three fields carry three-state semantics (`cityId`, `linkUrl`,
 * `campaignTag`): absent = untouched, `null` = clear, value = set.
 * The other fields are two-state: absent = untouched, value = set.
 *
 * See the file header "THREE-STATE SEMANTICS ON UpdateBannerInput"
 * for the contract, and "WHY CONSUMERS MUST NOT CONFUSE cityId:
 * null WITH cityId: undefined" for the trap.
 *
 * `isActive` is settable here (unlike Create) — this is the kill
 * switch. Setting it back to true reactivates the banner within its
 * window (if the window has already passed, the banner remains
 * inert until a further PATCH extends `endsAt`).
 */
export interface UpdateBannerInput {
  readonly slot?: BannerSlot;
  readonly cityId?: string | null;
  readonly imagePublicId?: string;
  readonly linkUrl?: string | null;
  readonly openInNewTab?: boolean;
  readonly altText?: string;
  readonly campaignTag?: string | null;
  readonly startsAt?: string;
  readonly endsAt?: string;
  readonly priority?: number;
  readonly isActive?: boolean;
}