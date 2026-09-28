/**
 * @businessplus/api - quotation controller (HTTP layer)
 *
 * Thin HTTP adapters over `quotation.service.ts`. Three provider-facing
 * endpoints:
 *
 *   POST  /api/v1/provider/quotations      - submit a quotation
 *   GET   /api/v1/provider/quotations      - paginated list (own)
 *   GET   /api/v1/provider/quotations/:id  - fetch one (own)
 *
 * ALL routes authenticated AND restricted to `role: 'provider'`. Role
 * enforcement happens at the route boundary via `authorize('provider')`
 * middleware; this file assumes the caller has already passed that
 * gate - same discipline as `provider.controller.ts`.
 *
 * =====================================================================
 * SCOPE - PROVIDER-SIDE ONLY (PHASE 9 INITIAL SHIP)
 * =====================================================================
 *
 *   Customer-side endpoints (accept, reject, best-value, view-with-
 *   transition) are deferred to a follow-up Phase 9 file. They carry
 *   cascading side effects - item status flip, sibling quotation
 *   closure, provider stat update, award notification - that warrant
 *   their own controller and service. Bundling them here would blur
 *   the trust boundary (provider vs. customer) that this codebase
 *   keeps visible at the folder level.
 *
 *   Withdraw is also deferred: the LeadAssignment state machine has
 *   no `quoted -> viewed` back-edge, so a provider who withdraws
 *   currently cannot re-quote the same lead. That is a state-machine
 *   fix, not a controller concern.
 *
 * =====================================================================
 * "SELF" IS THE ONLY TARGET (reads)
 * =====================================================================
 *
 *   GET endpoints return the caller's own data. The providerId always
 *   comes from `req.user.userId` (JWT context) - never from a path
 *   param or body field. Same IDOR-avoidance discipline as
 *   `provider.controller.ts` (see its "WHY NO `:id` PARAM" header).
 *
 *   The one place a URL param enters: `GET /:id` - where `:id`
 *   identifies WHICH of the caller's own quotations to return. The
 *   service enforces ownership by comparing `quotation.providerId`
 *   against `req.user.userId`; a foreign id yields 404, not 403.
 *
 * =====================================================================
 * QUERY PARSING - INLINE, NOT MIDDLEWARE
 * =====================================================================
 *
 *   The list endpoint accepts `page`, `pageSize`, and `status` as
 *   query string values (always strings on the wire). This file parses
 *   them inline rather than routing through a `validateQuery`
 *   middleware. Two reasons:
 *
 *     1. The params are trivial to parse with explicit defaults - a
 *        validation library would add ceremony for zero benefit.
 *
 *     2. The codebase's query-parsing precedent (all prior endpoints
 *        accept either no query params, or pass them through directly)
 *        does not currently route queries through middleware.
 *
 *   Out-of-range or non-numeric values fall back to the default rather
 *   than 400-ing. Rationale: a bad `page=abc` from a UI bug should
 *   render the first page, not an error. Clamping is friendlier than
 *   rejecting for a read-only endpoint. Same posture for `status`:
 *   an unrecognized value is treated as "no filter" and the caller
 *   receives the unfiltered list. The service layer trusts the
 *   normalized values.
 *
 *   The single-status shape (`?status=submitted`, not
 *   `?statuses=a,b,c`) matches the Web list page's 1:1 tab design
 *   (see `apps/web/src/app/(marketing)/provider/quotations/page.tsx`).
 *   The service layer bridges this to the repository's `readonly
 *   QuotationStatus[]` signature with a single-element list.
 *
 * =====================================================================
 * RESPONSE ENVELOPE
 * =====================================================================
 *
 *   Per `@businessplus/shared-types/api.ts`, resources sit directly
 *   inside `ApiSuccessResponse.data` - no extra wrapping. The POST
 *   emits 201 via `sendCreated`; the GETs emit 200 via `sendSuccess`.
 *   Both use the standard envelope.
 *
 *   The service already returns wire-format objects (`Quotation` and
 *   `Paginated<Quotation>`) - the controller does no mapping.
 *
 * =====================================================================
 * ESTIMATED DURATION SCHEMA - STRUCTURED, NOT INTEGER DAYS
 * =====================================================================
 *
 *   The submission schema carries `estimatedDuration` as a
 *   `{ value, unit }` object, matching the shared-types
 *   `EstimatedDuration` contract. This replaced an earlier integer
 *   `estimatedDurationDays` field that could not represent sub-day
 *   durations (a 4-hour cleaning job rounded up to "1 day", a 6x
 *   overstatement). See the shared-types `EstimatedDuration` docblock
 *   for the full rationale.
 *
 *   Validation:
 *     - `value` -- positive integer, capped at 365. The cap protects
 *       against DoS-shaped inputs ("999999999 months"). A single
 *       cap rather than per-unit caps keeps the schema flat; 365 is
 *       a realistic upper bound for hours, days, or weeks, and a
 *       higher-than-useful value for months is harmless.
 *     - `unit` -- one of the four DURATION_UNITS literals.
 *
 *   The unit literals are declared inline rather than imported from
 *   `@businessplus/shared-types` because a runtime value export from
 *   that package does not resolve in the API workspace under the
 *   current tsx/ESM setup (handoff Lesson #230). The same local-
 *   declaration workaround is used in `Quotation.model.ts`. The Zod
 *   enum is compile-checked against the shared `DurationUnit` type
 *   via the `CreateQuotationBody` export at the bottom of this file.
 */

import { z } from 'zod';

import { asyncHandler } from '../../shared/core/asyncHandler';
import { sendCreated, sendSuccess } from '../../shared/core/ApiResponse';
import { requireAuth } from '../../shared/middleware/authenticate';

import * as quotationService from './quotation.service';

import type { RequestHandler } from 'express';
import type {
  CreateQuotationInput,
  DurationUnit,
  QuotationStatus,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * MongoDB ObjectId format - 24 hex characters. Same regex as
 * `provider.controller.ts`. Duplicated rather than shared: each module
 * owns its own validation boundary (see the codebase's "no shared
 * helpers grab-bag" discipline).
 */
const objectIdString = z
  .string()
  .trim()
  .regex(/^[a-fA-F0-9]{24}$/, 'must be a 24-character ObjectId');

/**
 * Loose ISO 8601 date string. Uses `Date.parse` rather than a strict
 * regex so any format the JS Date engine accepts (`"2026-01-15"`,
 * `"2026-01-15T10:00:00Z"`, etc.) works. The service re-parses and
 * checks the future constraint - this is a shape check only.
 */
const isoDateString = z
  .string()
  .trim()
  .min(1, 'must not be empty')
  .refine(
    (s) => !Number.isNaN(Date.parse(s)),
    'must be a valid ISO 8601 date',
  );

/**
 * The four duration unit literals, declared locally. See the file
 * header ("ESTIMATED DURATION SCHEMA") for why this is not imported
 * from `@businessplus/shared-types`. The `satisfies` guard makes any
 * drift from the shared `DurationUnit` union a compile error.
 */
const DURATION_UNIT_LITERALS = [
  'hours',
  'days',
  'weeks',
  'months',
] as const satisfies readonly DurationUnit[];

/**
 * The seven QuotationStatus literals, declared locally for the same
 * runtime-ESM reason as DURATION_UNIT_LITERALS. Used by the `?status=`
 * parser to validate incoming filter values. The `satisfies` guard
 * makes drift a compile error.
 */
const QUOTATION_STATUS_LITERALS = [
  'submitted',
  'viewed',
  'shortlisted',
  'accepted',
  'rejected',
  'withdrawn',
  'expired',
] as const satisfies readonly QuotationStatus[];

// -----------------------------------------------------------------------------
// Schemas - exported for the routes file to wire into middleware
// -----------------------------------------------------------------------------

/**
 * Structured duration sub-schema. `value` is a positive integer capped
 * at 365; `unit` is one of the four DURATION_UNIT_LITERALS. See the
 * file header for the cap rationale.
 */
const estimatedDurationSchema = z.object({
  value: z.number().int().min(1).max(365),
  unit: z.enum(DURATION_UNIT_LITERALS),
});

/**
 * POST body schema for quotation submission.
 *
 * Fields mirror `CreateQuotationInput` from the wire contract.
 * Constraints follow the model's own validators so a rejection at the
 * HTTP boundary produces a clean field error rather than a Mongoose
 * validation dump:
 *
 *   - `amountMinor` - positive integer (minor units; see Money).
 *   - `message` - trimmed, 1..2000 chars (model max).
 *   - `attachmentPublicIds` - max 10, each 1..300 chars (model cap).
 *   - `estimatedDuration` - { value, unit } object, see above.
 *   - `proposedStartDate` - ISO date string; service parses to Date.
 *   - `inclusions` / `exclusions` - max 50 entries, each 1..200 chars
 *     (model cap).
 *   - `validUntil` - ISO date string; service enforces "must be in the
 *     future".
 *
 * No `.refine()` for the "validUntil in future" rule - the service
 * owns that check. Two validators for the same rule would produce two
 * different error shapes.
 */
export const createQuotationSchema = z.object({
  quoteRequestId: objectIdString,
  itemId: objectIdString,
  amountMinor: z.number().int().positive(),
  message: z.string().trim().min(1).max(2000),
  attachmentPublicIds: z
    .array(z.string().trim().min(1).max(300))
    .max(10)
    .optional(),
  estimatedDuration: estimatedDurationSchema.optional(),
  proposedStartDate: isoDateString.optional(),
  inclusions: z
    .array(z.string().trim().min(1).max(200))
    .max(50)
    .optional(),
  exclusions: z
    .array(z.string().trim().min(1).max(200))
    .max(50)
    .optional(),
  validUntil: isoDateString,
});

export type CreateQuotationBody = z.infer<typeof createQuotationSchema>;

// -----------------------------------------------------------------------------
// Localized readers
// -----------------------------------------------------------------------------

/**
 * Read the POST body. The cast is safe because the routes file wires
 * `createQuotationSchema` through `validateBody` - by the time a
 * request reaches the handler, the body has already passed validation
 * and has the exact inferred shape.
 */
function readCreateBody(req: { body: unknown }): CreateQuotationBody {
  return req.body as CreateQuotationBody;
}

/**
 * Read and normalize pagination query params.
 *
 * Both come in as `string | string[] | undefined` on the wire. This
 * function collapses to a single number per field with a sane default,
 * clamps `pageSize` to a hard ceiling of 100, and floors `page` at 1.
 * See the file header ("QUERY PARSING - INLINE, NOT MIDDLEWARE") for
 * the rationale on not 400-ing on bad input.
 */
function readListQuery(req: {
  query: Record<string, unknown>;
}): { readonly page: number; readonly pageSize: number } {
  const q = req.query;

  const rawPage = typeof q.page === 'string' ? Number(q.page) : NaN;
  const rawPageSize =
    typeof q.pageSize === 'string' ? Number(q.pageSize) : NaN;

  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
  const pageSize =
    Number.isFinite(rawPageSize) && rawPageSize >= 1
      ? Math.min(Math.floor(rawPageSize), 100)
      : 20;

  return { page, pageSize };
}

/**
 * Read the optional `?status=` query param.
 *
 * Returns the matching `QuotationStatus` literal when the value is one
 * of the seven valid statuses. Returns `undefined` in every other
 * case:
 *
 *   - param missing
 *   - param is an empty string
 *   - param is an array (multiple `?status=` in the URL)
 *   - param is a string that is not a valid status
 *
 * The "silently ignore invalid" posture matches the page/pageSize
 * readers - a bad filter value renders the unfiltered list, not a
 * 400. See the file header for the rationale.
 */
function readStatusFilter(req: {
  query: Record<string, unknown>;
}): QuotationStatus | undefined {
  const raw = req.query.status;
  if (typeof raw !== 'string') {
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  const match = QUOTATION_STATUS_LITERALS.find((s) => s === trimmed);
  return match;
}

/**
 * Read the `:id` path param. Always a string on the wire; the service
 * validates the ObjectId format and throws a 404 when it does not
 * match.
 */
function readIdParam(req: { params: Record<string, string | undefined> }): string {
  return req.params.id ?? '';
}

// -----------------------------------------------------------------------------
// Handlers
// -----------------------------------------------------------------------------

/**
 * `POST /api/v1/provider/quotations`
 *
 * Authenticated + provider-only. Submits a quotation for a specific
 * item on a specific quote request. See `quotation.service.createQuotation`
 * for the full flow (validation, moderation, entitlement gate, charge,
 * counters, state transition).
 *
 * Errors (thrown by the service, shaped by `errorHandler`):
 *   - 400 `INVALID_INPUT`                  - malformed field values.
 *   - 404 `QUOTE_REQUEST_NOT_FOUND`        - parent QR missing.
 *   - 404 `ITEM_NOT_FOUND`                 - item not on the QR.
 *   - 404 `LEAD_NOT_FOUND`                 - provider not assigned
 *                                            to this item.
 *   - 404 `PROVIDER_NOT_FOUND`             - provider User missing.
 *   - 404 `PROVIDER_PROFILE_NOT_FOUND`     - provider profile missing.
 *   - 409 `QUOTATION_ALREADY_SUBMITTED`    - assignment already in a
 *                                            post-quote state.
 *   - 422 `QUOTE_REQUEST_EXPIRED`          - QR past expiresAt.
 *   - 422 `QUOTE_REQUEST_CLOSED`           - QR cancelled/completed.
 *   - 422 `ITEM_NOT_ACCEPTING`             - item no longer accepting.
 *   - 422 `LEAD_NOT_RESPONDABLE`           - assignment state forbids
 *                                            `-> quoted`.
 *   - 422 `MESSAGE_REJECTED`               - moderation rejected the
 *                                            message.
 *   - 422 `PROVIDER_CANNOT_RESPOND`        - entitlement gate refused.
 *   - 422 `PROVIDER_INSUFFICIENT_CREDITS`  - debit failed.
 *   - 500 `PLATFORM_CONFIG_MISSING`        - config singleton absent.
 */
export const createQuotation: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const body = readCreateBody(req);

    // The body is structurally identical to `CreateQuotationInput` -
    // Zod strips unknown keys and the inferred types align field-for-
    // field. The cast documents the contract at the boundary.
    const input: CreateQuotationInput = body;

    const quotation = await quotationService.createQuotation(userId, input);
    sendCreated(res, quotation, 'Quotation submitted');
  },
);

/**
 * `GET /api/v1/provider/quotations`
 *
 * Authenticated + provider-only. Returns a page of the caller's own
 * quotations, newest first. Query params:
 *
 *   - `page`     -- default 1
 *   - `pageSize` -- default 20, max 100
 *   - `status`   -- optional QuotationStatus filter
 *
 * See the file header for why bad values fall back to defaults rather
 * than 400-ing.
 */
export const listOwnQuotations: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const { page, pageSize } = readListQuery(req);
    const status = readStatusFilter(req);

    const page_data = await quotationService.listProviderQuotations(
      userId,
      page,
      pageSize,
      status,
    );
    sendSuccess(res, page_data, 'Quotations fetched');
  },
);

/**
 * `GET /api/v1/provider/quotations/:id`
 *
 * Authenticated + provider-only. Returns a single quotation owned by
 * the caller. A foreign id or an invalid ObjectId yields 404 - the
 * caller cannot learn whether another provider's quotation exists.
 */
export const getOwnQuotation: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const id = readIdParam(req);

    const quotation = await quotationService.getProviderQuotationDetail(
      id,
      userId,
    );
    sendSuccess(res, quotation, 'Quotation fetched');
  },
);