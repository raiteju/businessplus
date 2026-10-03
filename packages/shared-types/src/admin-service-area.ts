/**
 * Admin service-area contracts -- the wire shapes for the per-city
 * availability toggle on a service.
 *
 * WHERE THIS SITS
 *
 *   A Service is defined once GLOBALLY (name, description, price,
 *   formSchema). Its AVAILABILITY in specific cities lives in the
 *   `service_areas` join collection -- one row per (service, city)
 *   pair. The admin console needs to toggle the pause state of those
 *   rows: "this service is available everywhere except Kathmandu
 *   until we find a provider there".
 *
 *   This file describes what the admin console reads and writes on
 *   that surface. It is NOT the public read shape (`ServiceArea` in
 *   `catalog.ts` is that) and it is NOT the storage shape
 *   (`ServiceArea.model.ts` is that).
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE EXISTS SEPARATELY FROM catalog.ts
 * ---------------------------------------------------------------------
 *
 *   `catalog.ts`'s `ServiceArea` is the CUSTOMER-facing read --
 *   "is this service available in this city?" -- and carries only
 *   the fields a customer page would render (`serviceId`, `cityId`,
 *   `activeSince`, `isPaused`).
 *
 *   The admin view needs more: the CITY NAME (to render the toggle
 *   label), the city SLUG (for potential future navigation), the
 *   city COUNTRY (to group the toggle grid), and the city's own
 *   active state (to warn "you unpaused this, but the city itself
 *   is off"). None of those belong on the customer read.
 *
 *   Same discipline as `admin-city.ts` vs `geo.ts`, and
 *   `admin-service.ts` vs `catalog.ts`.
 *
 * ---------------------------------------------------------------------
 * THE THREE-STATE SEMANTICS OF isPaused (OR IS IT TWO?)
 * ---------------------------------------------------------------------
 *
 *   The MODEL (`ServiceArea.model.ts`) has ONE boolean: `isPaused`.
 *   Its file header documents the invariant clearly:
 *
 *     "A document exists in this collection ONLY when the service
 *      IS available in that city. The `isPaused` flag exists for
 *      the soft case -- temporarily hide this service in Dubai but
 *      keep the activeSince history."
 *
 *   So the three states a (service, city) pair can be in are:
 *
 *     1. NO ROW             -- never offered here
 *     2. ROW + isPaused=false -- offered here (the default)
 *     3. ROW + isPaused=true  -- hidden here (temporarily)
 *
 *   The admin TOGGLE surface only transitions between (2) and (3).
 *   State (1) -- no row -- is created by the CREATE-TIME FAN-OUT
 *   (see `admin-service.service.ts`); it is not something the
 *   toggle surface can produce.
 *
 *   This is deliberately a TWO-state toggle over THREE-state data.
 *   State (1) is not deletable from the admin console -- removing
 *   a ServiceArea row entirely is a bigger semantic decision (do
 *   you also want to erase the `activeSince` history? are there
 *   historical orders that reference the row?) and is deferred as
 *   its own slice, if ever needed.
 *
 *   The wire carries `isPaused` verbatim from the model. The admin
 *   UI inverts for its checkbox (checked = available = !isPaused),
 *   but the wire does NOT carry a second "isAvailable" field --
 *   one representation, one source of truth.
 *
 * ---------------------------------------------------------------------
 * THE DENORMALIZED CITY FIELDS
 * ---------------------------------------------------------------------
 *
 *   `cityName`, `citySlug`, `cityCountryName`, `cityCountryCode`
 *   come from a JOIN against `cities` + `countries` in the
 *   repository. The admin panel needs them to render the toggle
 *   grid ("Available in Dubai"), to group by country, and (in a
 *   future slice) to link to a city's detail page from a paused
 *   row.
 *
 *   `cityIsActive` reflects the CITY's own `isActive` flag. A
 *   paused service in an active city reads as "hidden here on
 *   purpose". An UNPAUSED service in an INACTIVE city reads as a
 *   data oddity -- the operator is expected to unpause only cities
 *   they intend to serve. The panel surfaces this with a small
 *   badge so the operator does not chase a phantom.
 *
 * ---------------------------------------------------------------------
 * `activeSince` -- WHY IT IS ON THE WIRE
 * ---------------------------------------------------------------------
 *
 *   The model carries an explicit `activeSince` (distinct from
 *   `createdAt`, which is infrastructure) because "when did this
 *   service start being offered here" is a first-class business
 *   fact -- it feeds "new in your area" promotions and rollout
 *   analytics.
 *
 *   The admin panel does not RENDER `activeSince` today. It is on
 *   the wire because:
 *
 *     1. A future detail panel or audit view would want it.
 *     2. The wire shape should describe the RESOURCE, not just
 *        today's UI needs. A `ServiceArea` row carries this field;
 *        hiding it here would force a wire change the moment a
 *        consumer needs it.
 *     3. It is a single ISO string -- the byte cost is negligible.
 *
 *   Same reasoning `AdminServiceSummary` uses for carrying
 *   `createdAt` / `updatedAt` even when the list UI does not
 *   render them.
 *
 * ---------------------------------------------------------------------
 * WHAT IS DELIBERATELY NOT ON THE WIRE
 * ---------------------------------------------------------------------
 *
 *   - `ownerUserId` / any audit field. The model does not carry
 *     one; a future audit-log slice would add its own collection.
 *   - A "reason" for pausing. The model does not have one. If an
 *     operator needs to record WHY Kathmandu is paused, that is a
 *     note field on the row (a schema change), not a wire change.
 *   - `cityCenter` / `cityRadiusKm` / `cityTimezone`. The panel
 *     renders city names and country groups, not maps or clocks.
 *
 * ---------------------------------------------------------------------
 * ERROR CODES (thrown by the API service, mapped in errorHandler.ts)
 * ---------------------------------------------------------------------
 *
 *   - `SERVICE_NOT_FOUND`       -> 404 (the parent service is gone)
 *   - `SERVICE_AREA_NOT_FOUND`  -> 404 (no such row, OR the row
 *                                       belongs to a different
 *                                       service -- same status for
 *                                       both, deliberately, matching
 *                                       the ownership-via-404 rule)
 *
 *   The frontend matches on the literal `code` string returned in the
 *   API envelope. `errorHandler.ts`'s `DOMAIN_ERROR_STATUS` map is
 *   the single source of truth for the HTTP status each code maps to.
 */

// -----------------------------------------------------------------------------
// Read shape
// -----------------------------------------------------------------------------

/**
 * One row in the per-service availability grid.
 *
 * The fields `cityName`, `citySlug`, `cityCountryName`,
 * `cityCountryCode`, and `cityIsActive` are DENORMALIZED from a
 * JOIN against `cities` + `countries`. See "THE DENORMALIZED CITY
 * FIELDS" in the file header.
 */
export interface AdminServiceAreaView {
  /** ServiceArea `_id`, stringified. The value used in pause/unpause URLs. */
  readonly id: string;

  /** Parent Service `_id`, stringified. Echoed for the caller's correlation. */
  readonly serviceId: string;

  /** City `_id`, stringified. */
  readonly cityId: string;

  /** City display name: "Dubai", "New York". Rendered as the toggle label. */
  readonly cityName: string;

  /** City URL-safe identifier: "dubai", "new-york". */
  readonly citySlug: string;

  /**
   * Country display name: "United Arab Emirates", "Nepal". Used to
   * GROUP the toggle grid by country.
   */
  readonly cityCountryName: string;

  /**
   * ISO 3166-1 alpha-2 country code: "AE", "NP". Rendered next to the
   * country heading for quick visual scan.
   */
  readonly cityCountryCode: string;

  /**
   * The city's OWN `isActive` flag. See "THE DENORMALIZED CITY
   * FIELDS" in the file header for why this is on the wire and how
   * the panel uses it.
   */
  readonly cityIsActive: boolean;

  /**
   * The row's pause state. `false` = available here; `true` =
   * temporarily hidden here. See "THE THREE-STATE SEMANTICS" in the
   * file header.
   */
  readonly isPaused: boolean;

  /**
   * When the service started being offered in this city. ISO 8601.
   * Not rendered by the toggle panel today; carried on the wire for
   * future consumers -- see the file header.
   */
  readonly activeSince: string;

  readonly createdAt: string;
  readonly updatedAt: string;
}