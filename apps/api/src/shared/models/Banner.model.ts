/**
 * @businessplus/api — Banner model
 *
 * Mongoose schema and model for the `banners` collection. Banners are
 * data-driven ad slots — marketing can schedule a campaign by inserting
 * a document, and kill it by flipping `isActive` to `false`. No deploy,
 * no code change, no frontend release.
 *
 * RESOLUTION MODEL — HOW A BANNER IS CHOSEN FOR A SLOT
 *
 *   At render time, the frontend (or a future cached endpoint) asks:
 *   "give me the current banner for slot=home_hero in city=dubai".
 *   The service resolves this with the following filter, in order:
 *
 *     1. slot      === requested slot
 *     2. isActive  === true
 *     3. startsAt  <= now <= endsAt
 *     4. cityId    === requested cityId  OR  cityId === null (global)
 *     5. sort by priority descending, then createdAt ascending (older wins)
 *     6. take the first
 *
 *   The compound index below is designed for exactly this query. It is
 *   NOT an index for "list all banners" (admin UI, Phase 13) — that
 *   query scans by isActive and can tolerate a less-tuned path.
 *
 * WHY cityId DEFAULTS TO null (GLOBAL) RATHER THAN REQUIRING A CITY
 *
 *   A banner can be global (shown wherever a city-specific banner is
 *   not configured) or city-specific. Defaulting to null means a
 *   marketer who forgets to pick a city gets a global banner rather
 *   than a banner that silently never renders in any city. The failure
 *   mode of the default is "shows up everywhere" — visible and
 *   fixable. The alternative default (a specific city) would produce
 *   "banner never shows" — invisible and confusing.
 *
 * WHY altText IS REQUIRED, NOT DEFAULTED
 *
 *   Alt text is an accessibility requirement, not a nice-to-have.
 *   Screen readers depend on it; SEO crawlers weigh it; a missing value
 *   on a homepage hero is a WCAG violation we do not want to ship.
 *   Making the field required forces the admin UI to collect it, which
 *   forces the marketer to think about what the image actually conveys.
 *   A defaulted "" would silently pass every check while shipping an
 *   inaccessible image.
 *
 * WHY THERE IS NO UNIQUE INDEX
 *
 *   Multiple banners can legitimately target the same (slot, cityId)
 *   with overlapping time windows — that is the A/B test case. The
 *   priority field + createdAt tiebreaker defines which one wins. A
 *   unique constraint would prevent rotating creatives, which is one
 *   of the reasons banners exist as documents rather than constants.
 *
 * Indexes:
 *   - { slot, isActive, cityId, priority: -1, createdAt: 1 }
 *       The hot path: resolve current banner for a slot. Time filtering
 *       (`startsAt` / `endsAt`) is a range check that cannot be covered
 *       by a sort-friendly index without exploding it; it is cheap as a
 *       post-filter because the number of active banners per slot is
 *       tiny (single digits).
 *   - { isActive, startsAt, endsAt }
 *       For Phase 13's admin listing and future "expiring soon" jobs.
 *
 * With autoIndex: false in production, indexes are built by
 * scripts/seed-catalog.ts via Banner.createIndexes().
 *
 * ESM import note:
 *   See User.model.ts. Access `models` via the default mongoose import.
 */

import mongoose, {
  model,
  Schema,
  type HydratedDocument,
  type Model,
  type Types,
} from 'mongoose';

// ─────────────────────────────────────────────────────────────────────────────
// Enumerations — declared as literals so runtime validation works even
// if shared-types is mid-refactor. `satisfies` catches typos against
// the canonical union at compile time.
// ─────────────────────────────────────────────────────────────────────────────

const BANNER_SLOTS = [
  'home_hero',
  'home_row_cta',
  'service_detail_top',
  'service_detail_side',
  'cart_top',
  'cart_bottom',
  'dashboard_banner',
] as const satisfies readonly string[];

// ─────────────────────────────────────────────────────────────────────────────
// Document interface
// ─────────────────────────────────────────────────────────────────────────────

export interface BannerSchema {
  /** MongoDB primary key. Serialized to Banner.id via the id virtual. */
  _id: Types.ObjectId;

  /** Which position on which page this banner occupies. */
  slot: string;

  /**
   * Target city. `null` = global banner, eligible in any city that does
   * not have a city-specific banner for this slot. See file header for
   * why null is the default.
   */
  cityId: Types.ObjectId | null;

  /** Cloudinary public ID. The frontend requests sized transforms. */
  imagePublicId: string;

  /** Optional click target. Null = non-clickable (brand awareness). */
  linkUrl: string | null;

  /** Whether the click opens a new tab. Defaults to false. */
  openInNewTab: boolean;

  /**
   * Alt text for accessibility and SEO. Required, not defaulted — see
   * file header.
   */
  altText: string;

  /** Optional internal campaign identifier for analytics grouping. */
  campaignTag: string | null;

  /** Window during which this banner is eligible to appear. */
  startsAt: Date;
  endsAt: Date;

  /** Higher wins among matching banners. Ties broken by createdAt asc. */
  priority: number;

  /** Kill switch. `false` = immediately offline, regardless of window. */
  isActive: boolean;

  /** Auto-populated by Mongoose `timestamps: true`. */
  createdAt: Date;

  /** Auto-populated by Mongoose `timestamps: true`. */
  updatedAt: Date;
}

export type BannerDocument = HydratedDocument<BannerSchema>;
export type BannerModel = Model<BannerSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Schema definition
// ─────────────────────────────────────────────────────────────────────────────

const bannerSchema = new Schema<BannerSchema>(
  {
    slot: {
      type: String,
      enum: [...BANNER_SLOTS],
      required: [true, 'slot is required'],
    },
    cityId: {
      type: Schema.Types.ObjectId,
      ref: 'City',
      default: null,
    },
    imagePublicId: {
      type: String,
      required: [true, 'imagePublicId is required'],
      trim: true,
      minlength: [1, 'imagePublicId cannot be empty'],
      maxlength: [300, 'imagePublicId must be at most 300 characters'],
    },
    linkUrl: {
      type: String,
      default: null,
      trim: true,
      maxlength: [2000, 'linkUrl must be at most 2000 characters'],
    },
    openInNewTab: {
      type: Boolean,
      required: true,
      default: false,
    },
    altText: {
      type: String,
      required: [true, 'altText is required — accessibility is not optional'],
      trim: true,
      minlength: [1, 'altText cannot be empty'],
      maxlength: [300, 'altText must be at most 300 characters'],
    },
    campaignTag: {
      type: String,
      default: null,
      trim: true,
      maxlength: [80, 'campaignTag must be at most 80 characters'],
    },
    startsAt: {
      type: Date,
      required: [true, 'startsAt is required'],
    },
    endsAt: {
      type: Date,
      required: [true, 'endsAt is required'],
      validate: {
        validator(this: unknown, v: Date): boolean {
          // On .save() / .create() `this` is the document, so compare
          // against its startsAt. Update validators (runValidators on
          // findOneAndUpdate) run without the document -- `this` is the
          // query or undefined -- so there is nothing to compare here;
          // admin-banner.service checks the effective window itself
          // (BANNER_INVALID_WINDOW) before every update.
          const startsAt =
            this !== null && typeof this === 'object' && 'startsAt' in this
              ? (this as { startsAt?: unknown }).startsAt
              : undefined;
          if (!(startsAt instanceof Date)) return true;
          return v.getTime() > startsAt.getTime();
        },
        message: 'endsAt must be strictly after startsAt',
      },
    },
    priority: {
      type: Number,
      required: true,
      default: 0,
      validate: {
        validator: (v: number): boolean => Number.isInteger(v),
        message: 'priority must be an integer',
      },
    },
    isActive: {
      type: Boolean,
      required: true,
      default: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: 'banners',
    toJSON: {
      virtuals: true,
    },
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Indexes
// ─────────────────────────────────────────────────────────────────────────────

// Hot path: resolve current banner for a slot. Sort order in the index
// matches the sort order in the query so MongoDB can use a single index
// scan for both filter and sort. Time-window (`startsAt`/`endsAt`) is a
// cheap post-filter because the number of active banners per slot is
// tiny — trying to include a date range in the index would balloon it
// for no measurable gain.
bannerSchema.index(
  { slot: 1, isActive: 1, cityId: 1, priority: -1, createdAt: 1 },
  { name: 'slot_city_priority' },
);

// Admin listing / Phase 13 "expiring soon" job. Not on the request hot
// path, so a simpler index here is fine.
bannerSchema.index(
  { isActive: 1, startsAt: 1, endsAt: 1 },
  { name: 'active_window' },
);

// ─────────────────────────────────────────────────────────────────────────────
// Model export
//
// Re-registration guard against OverwriteModelError on Vercel warm
// invocations. See User.model.ts for the pattern rationale.
// ─────────────────────────────────────────────────────────────────────────────

export const Banner: BannerModel =
  (mongoose.models.Banner as BannerModel | undefined) ??
  model<BannerSchema>('Banner', bannerSchema);