/**
 * Provider profile contracts.
 *
 * The wire shapes for a provider's domain profile -- services offered,
 * base location, rating, tier, availability. Consumed by:
 *
 *   - The API (to shape `ProviderProfileView` responses and validate
 *     `UpdateProviderProfileInput` bodies)
 *   - The provider dashboard (Phase 14 web, Phase 15 mobile)
 *   - The customer-facing provider card (Phase 11 review surfaces,
 *     and any "who is this provider?" view before awarding)
 *
 * RELATIONSHIP TO `User` AND `auth.ts`
 *
 *   `User` is identity (email, password, role). A `ProviderProfile`
 *   is 1:1 with a User whose role is `provider`, and holds everything
 *   domain-specific. The two are deliberately separate -- see the
 *   `ProviderProfile.model.ts` header for the full reasoning
 *   (auth-read/write ratio mismatch, index isolation, lifecycle
 *   divergence).
 *
 *   `ProviderPublicView` denormalizes `name` and `avatarUrl` from the
 *   User so the customer-facing card does not require a second
 *   request. The enrichment happens in the service layer; this
 *   contract declares the shape only.
 *
 * GEO LOCATION -- WIRE VS STORAGE
 *
 *   Storage: GeoJSON Point (`{ type: 'Point', coordinates: [lon, lat] }`)
 *     -- required by MongoDB's 2dsphere index, which `findCandidates`
 *     uses for `$geoNear`.
 *
 *   Wire: `GeoPoint` from `./geo`, a plain `[longitude, latitude]`
 *     tuple. Same convention as `Address.geoPoint` and
 *     `QuoteRequest.address.geoPoint`.
 *
 *   The service layer owns the conversion. This file exposes only the
 *   wire form.
 *
 * CITY AND COUNTRY -- DERIVATION RULE
 *
 *   `cityId` is the ONLY user-controllable location input on a
 *   provider profile. Country is NOT a separate field on the write
 *   contract, and the client never sends it.
 *
 *   Rationale: a provider's country is a derived attribute of their
 *   city. Each `City` document references its parent `Country`, and
 *   the API resolves the country server-side from the city. This
 *   makes "city X in country Y" state impossible -- if the client
 *   could send both, we would need to validate consistency, and a
 *   bug in that validation would silently create corrupt profiles.
 *
 *   The provider UI presents ONE picker: a grouped select where the
 *   country is a visual group header (`<optgroup>`), not a separate
 *   input. The user picks a city; the country is implied. Same shape
 *   as Uber, Thumbtack, Booking.com, Airbnb.
 *
 * STATUS -- WIRE UNION OF PROVIDER AVAILABILITY
 *
 *   Distinct from `UserStatus` (auth.ts). The distinction:
 *
 *     - `User.status: 'suspended'` -- the platform has locked the
 *       account; the user cannot log in at all.
 *
 *     - `ProviderProfile.status: 'suspended'` -- the provider is
 *       blocked from receiving new leads but can still log in to
 *       resolve disputes, respond to already-assigned leads, and
 *       view history. This is the "soft" suspension that moderation
 *       actions typically warrant.
 *
 *   `paused` is provider-self-service (vacation mode, at-capacity,
 *   temporary pause). No platform involvement.
 *
 *   TECH DEBT (Phase 8 cleanup): the API-side model
 *   (`ProviderProfile.model.ts`) has its own local
 *   `const PROVIDER_STATUSES = [...] as const;` without a
 *   `satisfies readonly ProviderStatus[]` guard. Adding that guard
 *   makes drift a compile error. Not done in the file that
 *   introduces this contract to preserve one-file-per-turn
 *   discipline -- schedule for Phase 8.5 or a dedicated cleanup
 *   pass.
 *
 * SCOPE -- WHAT'S NOT HERE
 *
 *   Deliberately excluded (add when a consumer exists, not before):
 *
 *     - `bio` -- self-description. Moderation surface concern; add
 *       alongside the moderation pipeline update for
 *       `provider_profile_bio`.
 *     - `verificationStatus` / KYC fields -- Phase 8 late or Phase 13.
 *     - `portfolioPublicIds` -- Phase 13.
 *     - `badges` -- Phase 13 admin awards.
 *     - Public enrichment of `services` (IDs -> names) -- the
 *       customer-facing view will need a catalog join, which is a
 *       service-layer concern, not a contract concern.
 *     - Precise address / geocoding -- the write contract accepts a
 *       `location` tuple today; the profile editor derives that from
 *       the selected city's center point as an interim. A future
 *       slice replaces the derivation with an explicit address input
 *       + server-side geocode. The wire shape does not change.
 */

import type { GeoPoint } from './geo';
import type { SubscriptionTier } from './subscription';

// -----------------------------------------------------------------------------
// Status
// -----------------------------------------------------------------------------

/**
 * Provider-side availability.
 *
 *   - `active`    -- visible to the matching engine, eligible for
 *                   new leads.
 *   - `paused`    -- provider self-service. Not matched, but the
 *                   provider retains full platform access.
 *   - `suspended` -- platform-side action. Not matched; login
 *                   preserved but response capabilities may be
 *                   restricted (enforced by the entitlement layer
 *                   in Phase 8.4).
 */
export type ProviderStatus = 'active' | 'paused' | 'suspended';

// -----------------------------------------------------------------------------
// Full profile view (owner and admin)
// -----------------------------------------------------------------------------

/**
 * The wire shape of a provider's own profile, or the shape an admin
 * sees when inspecting one.
 *
 * Includes every field the owner needs to view and edit. Fields
 * deliberately present:
 *
 *   - `cityId` -- the provider's registered city. Determines which
 *     matching pool they belong to and, transitively, their country
 *     and currency. Changeable via `UpdateProviderProfileInput`.
 *
 *   - `tier` -- a provider knows their own subscription state. The
 *     value is a cache of the Phase 8.4 `Subscription.tier` and is
 *     refreshed whenever the subscription state changes.
 *
 *   - `services` -- list of Service IDs. The provider dashboard
 *     renders these with names by calling the catalog service. Kept
 *     as IDs on the wire so the profile response does not depend on
 *     catalog availability.
 *
 *   - `rating` / `ratingCount` / `completedJobs` -- displayed on the
 *     dashboard's stat cards. `rating` is 0 when no reviews exist;
 *     `ratingCount === 0` disambiguates "unrated" from "rated 0".
 *
 * Not present:
 *
 *   - `userId` -- included for consistency with other wire shapes,
 *     but should never be sent in a request body. It comes from the
 *     JWT context and is echoed back so the client can sanity-check.
 */
export interface ProviderProfileView {
  readonly id: string;
  readonly userId: string;
  readonly cityId: string;
  readonly services: readonly string[];
  readonly location: GeoPoint;
  readonly serviceRadiusKm: number | null;
  readonly rating: number;
  readonly ratingCount: number;
  readonly completedJobs: number;
  readonly tier: SubscriptionTier;
  readonly status: ProviderStatus;
  readonly lastLeadAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

// -----------------------------------------------------------------------------
// Update input (PATCH body)
// -----------------------------------------------------------------------------

/**
 * Request body for `PATCH /provider/profile`.
 *
 * Every field is optional -- clients send only what they changed.
 * `undefined` means "don't touch"; the service layer rejects an
 * empty-body PATCH with 422 per the codebase-wide convention.
 *
 * Field constraints:
 *
 *   - `cityId` -- the provider's new base city. Must reference an
 *     active city. Changing it does NOT automatically invalidate
 *     `services` or `location` server-side, but the SERVICE LAYER
 *     should:
 *       (a) reject the change if any listed `services` entry does
 *           not exist in the new city, OR
 *       (b) return a warning in the response so the client can
 *           prompt the provider to review their service list.
 *     The chosen behavior is a service-layer concern; both are
 *     compatible with this contract. The provider editor built on
 *     this contract will re-fetch the catalog after a city change
 *     and prompt the provider to re-select services.
 *
 *     Country is NOT part of this input -- it is derived server-side
 *     from the city. See "CITY AND COUNTRY -- DERIVATION RULE" in
 *     the file header for the reasoning.
 *
 *   - `services` -- an empty array is permitted and means "remove all
 *     services". A provider with no services is simply not matchable
 *     (`findCandidates` filters on the services array), which is a
 *     legitimate intermediate state during onboarding.
 *
 *   - `location` -- a plain `[lon, lat]` tuple. The service layer
 *     converts to GeoJSON Point for storage. Changing `location`
 *     does NOT require changing `cityId` in the same request -- a
 *     provider whose base moved within the same city just updates
 *     the point. The profile editor derives this value from the
 *     selected city's center point as an interim; a future geocoding
 *     slice replaces the derivation with a precise address input.
 *
 *   - `serviceRadiusKm` -- explicit `null` means "use the city
 *     default"; a positive number overrides. Range validation
 *     ([0, 500]) is enforced by the model schema.
 *
 *   - `status` -- restricted to `'active' | 'paused'`. A provider
 *     cannot suspend themselves; that is an admin action routed
 *     through a separate admin endpoint (Phase 13). `Extract` here
 *     makes the type-level restriction real: passing
 *     `'suspended'` is a compile error at the call site.
 */
export interface UpdateProviderProfileInput {
  readonly cityId?: string;
  readonly services?: readonly string[];
  readonly location?: GeoPoint;
  readonly serviceRadiusKm?: number | null;
  readonly status?: Extract<ProviderStatus, 'active' | 'paused'>;
}

// -----------------------------------------------------------------------------
// Public view (customer-facing)
// -----------------------------------------------------------------------------

/**
 * The reduced, customer-facing shape for "who is this provider?".
 *
 * Used when a customer views a provider's card on a quotation, on a
 * review, or on a public profile page. Deliberately narrow -- a
 * customer needs to judge trust and competence, not inspect the
 * provider's operational configuration.
 *
 * Fields sourced from `User` (denormalized at the service layer):
 *   - `name`      -- display name; the provider's own account name.
 *   - `avatarUrl` -- Cloudinary URL, nullable.
 *
 * Fields sourced from `ProviderProfile`:
 *   - `rating` / `ratingCount` / `completedJobs` -- trust signals.
 *   - `cityId` -- the city the provider is registered in. Useful for
 *     context ("provider based in Dubai").
 *
 * NOT included (deliberately):
 *   - `tier` -- subscription state is provider-private.
 *   - `services` -- the customer already knows what service they
 *     requested; the list of everything the provider offers is a
 *     dashboard concern, not a trust signal. If we later want to
 *     show "this provider also does X", add it then.
 *   - `location` -- a provider's exact base is private. Distance is
 *     surfaced through the lead context (see `ProviderLeadAddressView`
 *     in `matching.ts`), never as raw coordinates.
 *   - `status` -- a suspended provider shouldn't appear anywhere a
 *     customer can see, so the field has no meaningful value here.
 */
export interface ProviderPublicView {
  readonly id: string;
  readonly name: string;
  readonly avatarUrl: string | null;
  readonly rating: number;
  readonly ratingCount: number;
  readonly completedJobs: number;
  readonly cityId: string;
  /** Display name of `cityId`; empty string if the city row is missing. */
  readonly cityName: string;
}