'use server';

/**
 * @businessplus/web - provider mutation Server Actions
 *
 * The three authenticated writes a provider can perform through the
 * Web app:
 *
 *   1. `updateProviderProfile` -- edit base city, services, radius,
 *      status on /provider/profile.
 *   2. `submitQuotation`       -- respond to a lead on
 *      /provider/leads/[id].
 *   3. `declineLead`           -- pass on a lead without quoting, on
 *      /provider/leads/[id].
 *
 * Every one follows the same contract: discriminated-union return,
 * `revalidatePath('/', 'layout')` on success, `router.refresh()` on
 * the client side.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No `markLeadViewed`. The provider-side API has no such
 *     endpoint -- the state machine transition `assigned -> viewed`
 *     is internal (notification dispatch triggers it, or the service
 *     layer auto-advances on first read). The Web client does not
 *     need to fire anything. See `provider.routes.ts` -- the provider
 *     namespace exposes only profile (GET/PATCH) and leads
 *     (GET/GET/:id/POST decline) and quotations (POST/GET/GET/:id).
 *
 *   - No argument validation. The API validates. Client-side checks
 *     are UX niceties (required inputs, min/max) but never the
 *     authority.
 *
 *   - No optimistic updates. All three actions return the post-write
 *     state; the client updates from that return value plus a
 *     `router.refresh()`.
 *
 * ---------------------------------------------------------------------
 * RETURN CONTRACT
 * ---------------------------------------------------------------------
 *
 *   All three actions return a discriminated union:
 *
 *     { success: true;  <resource> }                          -- happy
 *     { success: false; code: string; message: string;
 *       errors?: readonly string[] }                          -- failure
 *
 *   `code` is the API's stable machine-readable error code
 *   (`PROVIDER_PATCH_EMPTY`, `PROVIDER_CITY_NOT_FOUND`,
 *   `QUOTATION_ALREADY_SUBMITTED`, `QUOTE_REQUEST_EXPIRED`, ...).
 *   Never branch on `message` -- it is human-readable and drifts.
 *
 * ---------------------------------------------------------------------
 * QUOTATION SUBMISSION -- WHY THIS FILE OWNS IT
 * ---------------------------------------------------------------------
 *
 *   `POST /provider/quotations` lives under the provider namespace
 *   (see `provider.routes.ts`), but the quotation module owns the
 *   handler (`quotationProviderRouter`). From the Web app's
 *   perspective, the endpoint is a provider write -- the same as
 *   profile updates and lead declines. Splitting these three actions
 *   across two files (one per server-side module) would be an
 *   implementation detail leaking through the client boundary.
 *
 *   The client sees one `provider.action.ts` with three provider
 *   writes. The server sees three endpoints spread across two
 *   modules. That asymmetry is intentional and correct.
 *
 * ---------------------------------------------------------------------
 * REVALIDATION ON SUCCESS
 * ---------------------------------------------------------------------
 *
 *   Each success calls `revalidatePath('/', 'layout')`. This
 *   invalidates every layout and page:
 *
 *     - `submitQuotation` -- the dashboard's "Quotations Sent" KPI
 *       card, the quotation list at /provider/quotations, and the
 *       lead's own row at /provider/leads all need to re-render with
 *       the new state.
 *
 *     - `declineLead` -- the lead list at /provider/leads, the
 *       dashboard's "Leads Received" count (if the UI chose to filter
 *       declined out), and the lead detail page all change.
 *
 *     - `updateProviderProfile` -- the header (provider name), the
 *       dashboard, and the profile page itself.
 *
 *   One blanket invalidation covers all three because the app is
 *   small enough that tag-based revalidation would be premature
 *   optimization. Revisit when a page-load cost becomes measurable.
 */

import { revalidatePath } from 'next/cache';

import type {
  CreateQuotationInput,
  DeclineLeadInput,
  ProviderProfileView,
  Quotation,
  UpdateProviderProfileInput,
} from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from '../api';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

const PROVIDER_PROFILE_PATH = '/provider/profile';
const PROVIDER_LEADS_PATH = '/provider/leads';
const PROVIDER_QUOTATIONS_PATH = '/provider/quotations';

// -----------------------------------------------------------------------------
// Module-private result types
//
// NOT exported -- 'use server' files cannot export non-async values.
// Callers use `Awaited<ReturnType<typeof actionName>>` if they need
// the exact type.
// -----------------------------------------------------------------------------

type ProviderActionResult =
  | { readonly success: true; readonly profile: ProviderProfileView }
  | {
      readonly success: false;
      readonly code: string;
      readonly message: string;
      readonly errors?: readonly string[];
    };

type SubmitQuotationResult =
  | { readonly success: true; readonly quotation: Quotation }
  | {
      readonly success: false;
      readonly code: string;
      readonly message: string;
      readonly errors?: readonly string[];
    };

type DeclineLeadResult =
  | { readonly success: true }
  | {
      readonly success: false;
      readonly code: string;
      readonly message: string;
      readonly errors?: readonly string[];
    };

// -----------------------------------------------------------------------------
// Module-private helper
// -----------------------------------------------------------------------------

/**
 * Convert any thrown value into the failure half of a result union.
 * Shared across the three actions in this file -- same shape, same
 * logging posture.
 */
function toFailure(err: unknown): {
  readonly success: false;
  readonly code: string;
  readonly message: string;
  readonly errors?: readonly string[];
} {
  if (err instanceof ApiError) {
    return {
      success: false,
      code: err.code,
      message: err.message,
      ...(err.errors !== undefined ? { errors: err.errors } : {}),
    };
  }

  return {
    success: false,
    code: 'UNKNOWN_ERROR',
    message:
      err instanceof Error
        ? err.message
        : 'Something went wrong. Please try again.',
  };
}

// -----------------------------------------------------------------------------
// Update profile
// -----------------------------------------------------------------------------

/**
 * Apply a partial update to the authenticated provider's own profile.
 *
 * `input` mirrors `UpdateProviderProfileInput` -- every field is
 * optional; send only what changed. The API rejects an empty-body
 * PATCH with 422 `PROVIDER_PATCH_EMPTY`.
 *
 * When the client changes `cityId` and omits `location`, the API
 * derives `location` from the new city's center point. The editor
 * relies on this -- it never constructs a location tuple.
 *
 * On success: revalidates `'/', 'layout'` and returns the updated
 * profile. The caller should `router.refresh()`.
 */
export async function updateProviderProfile(
  input: UpdateProviderProfileInput,
): Promise<ProviderActionResult> {
  try {
    const profile = await authedApiFetch<ProviderProfileView>(
      PROVIDER_PROFILE_PATH,
      {
        method: 'PATCH',
        body: input,
      },
    );

    revalidatePath('/', 'layout');
    return { success: true, profile };
  } catch (err) {
    return toFailure(err);
  }
}

// -----------------------------------------------------------------------------
// Submit quotation
// -----------------------------------------------------------------------------

/**
 * Submit a quotation in response to a lead.
 *
 * `input` mirrors `CreateQuotationInput` from shared-types. The API
 * validates the caller is assigned to the item, that the parent QR
 * has not expired, and that the amount currency matches the QR's.
 *
 * Moderation: the `message` passes through the anti-bypass pipeline
 * before storage. Contact info is redacted. A rejected message
 * surfaces as 422 `MESSAGE_REJECTED`, which the caller renders as a
 * form-level error.
 *
 * On success: revalidates `'/', 'layout'` and returns the created
 * quotation. The caller should `router.refresh()` and navigate back
 * to the leads list or stay on the detail page (which re-renders to
 * the "Quoted" state).
 */
export async function submitQuotation(
  input: CreateQuotationInput,
): Promise<SubmitQuotationResult> {
  try {
    const quotation = await authedApiFetch<Quotation>(
      PROVIDER_QUOTATIONS_PATH,
      {
        method: 'POST',
        body: input,
      },
    );

    revalidatePath('/', 'layout');
    return { success: true, quotation };
  } catch (err) {
    return toFailure(err);
  }
}

// -----------------------------------------------------------------------------
// Decline lead
// -----------------------------------------------------------------------------

/**
 * Decline a lead without submitting a quotation.
 *
 * The lead's `LeadAssignment.state` transitions to `declined`, which
 * is terminal. The provider cannot re-open a declined lead from the
 * UI today -- the API's state machine has no `declined -> viewed`
 * back-edge (documented in `quotation.controller.ts` as a Phase 9
 * limitation).
 *
 * `reason` is optional and moderated before storage. Passing
 * `undefined` omits the field entirely rather than sending `null`.
 *
 * On success: revalidates `'/', 'layout'`. Returns no resource -- the
 * caller learns the new state from the revalidated lead page, not
 * from the return value. Matches the API's `sendEmpty` pattern.
 */
export async function declineLead(
  leadId: string,
  input: DeclineLeadInput = {},
): Promise<DeclineLeadResult> {
  try {
    await authedApiFetch<Record<string, never>>(
      `${PROVIDER_LEADS_PATH}/${encodeURIComponent(leadId)}/decline`,
      {
        method: 'POST',
        body: input,
      },
    );

    revalidatePath('/', 'layout');
    return { success: true };
  } catch (err) {
    return toFailure(err);
  }
}