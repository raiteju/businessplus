/**
 * Lead assignment and matching contracts.
 *
 * When a quote request is submitted, the matching engine picks up to
 * N nearby, highly-rated providers per item and creates a
 * `LeadAssignment` for each. Providers then see the lead in their
 * dashboard and can respond with a quotation.
 *
 * The 3-Match algorithm is deterministic and score-based. This file
 * defines the output shapes, not the algorithm itself.
 */

// ─────────────────────────────────────────────────────────────
// Assignment state machine
// ─────────────────────────────────────────────────────────────

/**
 * Lifecycle state of a single lead assignment.
 *
 * The state machine is intentionally explicit — each state has
 * exactly one "next" set of states, and every transition writes
 * a `LeadEvent` audit record.
 *
 *   assigned  → notified → viewed → quoted → shortlisted
 *                ↓           ↓       ↓         ↓
 *                └───────────┴───────┴─────────┴──→ won
 *                └───────────┴───────┴─────────┴──→ lost
 *                └───────────┴───────┴─────────┴──→ expired
 *                └───────────┴───────┴─────────┴──→ declined
 */
export type LeadState =
  | 'assigned'     // Created by the matching engine
  | 'notified'     // Notification dispatched to the provider
  | 'viewed'       // Provider opened the lead detail page
  | 'quoted'       // Provider submitted a quotation
  | 'shortlisted'  // Customer shortlisted the provider's quotation
  | 'won'          // Customer awarded the item to this provider
  | 'lost'         // Another provider won the same item
  | 'expired'      // Lead timed out before the provider responded
  | 'declined';    // Provider explicitly declined the lead

/**
 * Terminal states — no further transitions allowed.
 */
export type TerminalLeadState = Extract<
  LeadState,
  'won' | 'lost' | 'expired' | 'declined'
>;

// ─────────────────────────────────────────────────────────────
// Lead assignment
// ─────────────────────────────────────────────────────────────

/**
 * A single provider's assignment to a single item on a quote request.
 *
 * Unique per (quoteRequestId, itemId, providerId) triple. If the
 * matching engine re-runs, the unique index prevents duplicate
 * assignments.
 */
export interface LeadAssignment {
  readonly id: string;

  readonly quoteRequestId: string;
  readonly itemId: string;
  readonly refNumber: string;
  readonly providerId: string;

  /**
   * The city used for matching. Snapshotted at assignment time so
   * historical leads remain interpretable if the quote request is
   * somehow re-scoped (shouldn't happen, but defensively captured).
   */
  readonly cityId: string;

  /**
   * The provider's rank within the shortlist: 1, 2, or 3.
   *
   * Rank matters for messaging ("You were the top match for this
   * job") and for fairness analytics. Equal scores are broken by
   * distance (closer wins), then by assignment timestamp.
   */
  readonly rank: number;

  /**
   * The full weighted score that determined the rank. Composed of
   * proximity, rating, experience, freshness, and active-lead
   * penalty. Higher is better.
   *
   * Stored so we can audit why a given provider was chosen and tune
   * the weights later.
   */
  readonly score: number;

  /**
   * Straight-line distance in meters from the provider's service
   * location to the job's geo point. Captured at assignment time
   * because the provider might move or the address might be edited.
   */
  readonly distanceMeters: number;

  /**
   * The provider's tier at the moment the lead was assigned. Used
   * to apply the correct masking rules and quota accounting.
   */
  readonly tierAtAssignment: string;

  /**
   * Current lifecycle state.
   */
  readonly state: LeadState;

  /**
   * When the notification was dispatched. Null if still `assigned`.
   */
  readonly notifiedAt: string | null;

  /**
   * When the provider first opened the lead. Null if never viewed.
   */
  readonly viewedAt: string | null;

  /**
   * The quotation the provider submitted, if any. Null until state
   * becomes `quoted` (or later).
   */
  readonly quotationId: string | null;

  /**
   * When the state became terminal (`won`/`lost`/`expired`/`declined`).
   */
  readonly closedAt: string | null;

  readonly createdAt: string;
  readonly updatedAt: string;
}

// ─────────────────────────────────────────────────────────────
// Lead events (audit trail)
// ─────────────────────────────────────────────────────────────

/**
 * An immutable audit record of a state transition.
 *
 * Every transition writes one. Together, the events for a lead
 * reconstruct its entire lifecycle — this is what enables funnel
 * analytics and dispute resolution.
 */
export interface LeadEvent {
  readonly id: string;
  readonly leadAssignmentId: string;
  readonly quoteRequestId: string;
  readonly itemId: string;
  readonly providerId: string;

  readonly fromState: LeadState;
  readonly toState: LeadState;

  /**
   * Who triggered the transition. `system` for automated transitions
   * (matching, expiry), otherwise the user ID.
   */
  readonly actorId: string | null;
  readonly actorType: 'system' | 'provider' | 'customer' | 'admin';

  /**
   * Optional metadata — a reason, a note, whatever's relevant to the
   * transition. Free-form by design.
   */
  readonly metadata: Record<string, unknown>;

  readonly createdAt: string;
}

// ─────────────────────────────────────────────────────────────
// Matching engine result
// ─────────────────────────────────────────────────────────────

/**
 * Output of a single matching run for one item.
 *
 * Emitted as an event when matching completes, and also written into
 * the quote request document (as `matchingSummary` per item) for
 * admin inspection.
 */
export interface MatchingRunResult {
  readonly quoteRequestId: string;
  readonly itemId: string;
  readonly cityId: string;

  /**
   * Number of candidates the geospatial query returned before
   * scoring. Useful for detecting supply problems in a city.
   */
  readonly candidateCount: number;

  /**
   * Number of assignments actually created. Usually 3, but can be
   * fewer if the candidate pool was too small.
   */
  readonly assignedCount: number;

  /**
   * Whether the pool was smaller than the target (3). When true,
   * an ops alert may be generated so we can grow supply in that
   * city/service combination.
   */
  readonly shortfall: boolean;

  /**
   * How long the run took, in milliseconds. For observability.
   */
  readonly durationMs: number;

  readonly createdAt: string;
}

// ─────────────────────────────────────────────────────────────
// Provider-facing lead view
// ─────────────────────────────────────────────────────────────

/**
 * The provider's view of a lead they've been assigned.
 *
 * The shape depends on the provider's tier:
 *   - `inactive` — customer data masked (name blurred, no contact)
 *   - `limited`  — partial data, quota-aware
 *   - `full`     — full data
 *
 * QUOTEREQUESTID IS REQUIRED FOR SUBMISSION
 *
 *   `quoteRequestId` is included here (not just on the internal
 *   `LeadAssignment` document) because the provider's quotation
 *   submission form must send it as part of `CreateQuotationInput`.
 *   Without this field on the wire, the Web client cannot construct
 *   a valid submission and the provider cannot respond to a lead.
 *
 *   The ID is not a secret — the provider is already assigned to
 *   this quote request and can see its `refNumber`, masked address,
 *   form data, and attachments. The raw ObjectId is a mechanical
 *   detail, not additional information.
 */
export interface ProviderLeadView {
  readonly leadAssignmentId: string;
  readonly quoteRequestId: string;
  readonly refNumber: string;
  readonly itemId: string;
  readonly serviceName: string;
  readonly categoryName: string;

  /**
   * Masked or full address depending on tier. The masking is done
   * server-side; the raw address never reaches the client for
   * `inactive` tier.
   */
  readonly address: ProviderLeadAddressView;

  /**
   * The customer's form data. Fields may be masked per tier.
   */
  readonly formData: Readonly<Record<string, string | readonly string[]>>;

  /**
   * The customer's note, moderated before storage. Null if none.
   */
  readonly customerNote: string | null;

  /**
   * Number of files the customer attached to this item.
   */
  readonly attachmentCount: number;

  /**
   * Cloudinary publicIds of the customer's attachments, in the order
   * they were added. Clients build image/file URLs from these, the
   * same way quotation attachments are shown to customers.
   *
   * Empty for the `inactive` tier, which also sees no form answers.
   * Every id was verified at upload time to be a live asset in the
   * customer's own media library.
   */
  readonly attachmentPublicIds: readonly string[];

  /**
   * Whether this provider is allowed to submit a quotation for this
   * lead right now. False when: tier is inactive, quota exhausted,
   * lead is expired, or platform mode disables responses.
   */
  readonly canRespond: boolean;

  /**
   * If `canRespond` is false, the reason. Used by the UI to render
   * an inline upgrade prompt or status message.
   */
  readonly cannotRespondReason: string | null;

  readonly state: LeadState;
  readonly assignedAt: string;
  readonly expiresAt: string;

  /**
   * The customer's contact details. Present only while the provider has
   * an active paid plan (Limited or Full); null otherwise -- free and
   * credits-only providers never receive them. Shown as soon as the
   * lead arrives.
   */
  readonly customerContact: LeadCustomerContact | null;
}

/**
 * Customer contact details on a lead, for paid providers only.
 */
export interface LeadCustomerContact {
  readonly name: string;
  readonly email: string;
  /** International format ("+971501234567"), or null if not given. */
  readonly phone: string | null;
}

/**
 * The address portion of a provider lead view, masked per tier.
 */
export interface ProviderLeadAddressView {
  /**
   * Full street address for `full` tier. Area-only for `limited`.
   * Null for `inactive`.
   */
  readonly streetAddress: string | null;

  readonly buildingName: string | null;
  readonly aptNo: string | null;

  readonly cityName: string;

  /**
   * A coarse location indicator (e.g., "Dubai Marina") derived from
   * reverse-geocoding. Shown to all tiers so providers have some
   * sense of location without precise coordinates.
   */
  readonly area: string | null;

  /**
   * Distance in meters from the provider's registered service
   * location to this job. Always visible — even `inactive` providers
   * get this signal to encourage upgrading.
   */
  readonly distanceMeters: number;
}

// ─────────────────────────────────────────────────────────────
// Input DTOs
// ─────────────────────────────────────────────────────────────

/**
 * Request body for `POST /provider/leads/:id/decline`.
 */
export interface DeclineLeadInput {
  readonly reason?: string;
}

/**
 * Request body for `POST /admin/matching/rerun`.
 * Admin-only.
 */
export interface RerunMatchingInput {
  readonly quoteRequestId: string;
  readonly itemId: string;
}