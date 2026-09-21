/**
 * @businessplus/api — matching controller (HTTP layer)
 *
 * Thin HTTP adapters over `matching.service.ts` for the provider-facing
 * lead surface. Three endpoints, all mounted under `/provider/leads`:
 *
 *   GET  /api/v1/provider/leads          — paginated list, filtered by state
 *   GET  /api/v1/provider/leads/:id      — single lead, masked per tier
 *   POST /api/v1/provider/leads/:id/decline — decline with optional reason
 *
 * ALL routes authenticated AND restricted to `role: 'provider'`. Role
 * enforcement happens at the route boundary via `authorize('provider')`
 * middleware; this file assumes the caller has already passed that
 * gate. Ownership scoping (assignment.providerId === caller's userId)
 * is enforced inside the service — see `matching.service.ts` for the
 * 404-not-403 discipline.
 *
 * WHY THESE ENDPOINTS LIVE IN `modules/matching/` AND NOT
 * `modules/provider/`
 *
 *   The provider module owns the provider's OWN profile (identity +
 *   settings). Lead reads are a different concern — they surface data
 *   produced by the matching engine. Sharing the `matching` module
 *   keeps the "who produced this data" boundary visible: any file in
 *   this folder exists because the matching engine put it there.
 *
 *   The route URLs still read `/provider/leads/*` because that is the
 *   correct API surface from the client's perspective — the URL
 *   describes WHAT, the module describes WHO OWNS IT. Both routers
 *   (`provider` and `matching`) are mounted side by side under the
 *   same `/api/v1` prefix; the URL namespace is shared, the codebase
 *   is not.
 *
 * RESPONSE ENVELOPE
 *
 *   Per `@businessplus/shared-types/api.ts`, resources sit directly
 *   inside `ApiSuccessResponse.data` — no extra wrapping. So the list
 *   handler returns `res.data = Paginated<ProviderLeadView>`, and the
 *   detail/decline handlers return `res.data = ProviderLeadView`.
 *
 *   No `sendCreated` — none of these endpoints creates a resource.
 *   Declining is a state transition, not an insert; 200 is correct.
 *
 * WHAT THIS FILE OWNS
 *
 *   1. Zod schemas for the list query, the `:id` path param, and the
 *      decline body. Exported for the routes file to wire through
 *      `validateQuery` / `validateParams` / `validateBody`.
 *
 *   2. Param / body readers — single localized casts where the
 *      middleware contract says "this is already validated".
 *
 *   3. Response envelope composition.
 *
 * WHAT THIS FILE DOES NOT DO
 *
 *   - No DB access. Service layer only.
 *   - No wire mapping. Service owns storage → wire (including tier
 *     masking).
 *   - No async try/catch. `asyncHandler` forwards rejections.
 *   - No `normalizePagination` re-implementation — the shared helper
 *     handles clamping and whitelisting, same as the quote-request
 *     and cart controllers.
 */

import { z } from 'zod';

import { normalizePagination } from '@businessplus/shared-config';

import { asyncHandler } from '../../shared/core/asyncHandler';
import { sendSuccess } from '../../shared/core/ApiResponse';
import { requireAuth } from '../../shared/middleware/authenticate';

import * as matchingService from './matching.service';

import type { RequestHandler } from 'express';

// ─────────────────────────────────────────────────────────────────────────────
// Schemas — exported for the routes file to wire into middleware
// ─────────────────────────────────────────────────────────────────────────────

/**
 * MongoDB ObjectId format — 24 hex characters. Duplicated from the
 * quote-request controller intentionally so each module owns its own
 * validation boundary (same rationale as that file documents — no
 * shared "helpers" grab-bag).
 */
const objectIdString = z
  .string()
  .trim()
  .regex(/^[a-fA-F0-9]{24}$/, 'must be a 24-character ObjectId');

/**
 * The `LeadState` union, kept literal here (not imported as a runtime
 * value) so the wire contract stays the source of truth and this file
 * fails to compile if the union ever changes shape.
 *
 * Deliberately excludes no state — every state the model can be in is
 * a valid filter. Terminal states are legitimate filters ("show me my
 * won leads"), as are in-progress ones.
 */
const leadStateSchema = z.enum([
  'assigned',
  'notified',
  'viewed',
  'quoted',
  'shortlisted',
  'won',
  'lost',
  'expired',
  'declined',
]);

/**
 * `GET /provider/leads`.
 *
 * `state` is a single-valued filter. Multi-select is not supported
 * today — the dashboard uses a single-select chip, and widening to
 * `states=viewed,quoted` would require splitting the query string at
 * this boundary and re-validating each element. If multi-select is
 * ever needed, change this to accept a comma-separated string and
 * `.transform()` it into an array.
 *
 * Pagination fields are coerced from query strings. `sortBy`/`sortOrder`
 * are accepted for forward-compatibility with the shared pagination
 * contract; the service currently sorts by `createdAt desc` and will
 * honour explicit sort params when that feature lands.
 */
export const listProviderLeadsQuerySchema = z.object({
  state: leadStateSchema.optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).optional(),
  sortBy: z.string().trim().min(1).optional(),
  sortOrder: z.enum(['asc', 'desc']).optional(),
});

export type ListProviderLeadsQuery = z.infer<
  typeof listProviderLeadsQuerySchema
>;

/**
 * `:id` path param for `GET /provider/leads/:id` and
 * `POST /provider/leads/:id/decline`. Same `objectIdString` validator
 * as the quote-request controller.
 */
export const providerLeadIdParamSchema = z.object({
  id: objectIdString,
});

type ProviderLeadIdParam = z.infer<typeof providerLeadIdParamSchema>;

/**
 * `POST /provider/leads/:id/decline` body.
 *
 * `reason` is optional — a provider can decline without explanation.
 * Capped at 500 characters: long enough for a real sentence or two,
 * short enough that the field cannot be abused as a general-purpose
 * memo. The value is stored on the transition's `LeadEvent.metadata`
 * and is never shown to the customer.
 */
export const declineLeadBodySchema = z.object({
  reason: z.string().trim().min(1).max(500).optional(),
});

export type DeclineLeadBody = z.infer<typeof declineLeadBodySchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Param / body readers — single localized casts
// ─────────────────────────────────────────────────────────────────────────────

function readId(req: { params: unknown }): string {
  const { id } = req.params as ProviderLeadIdParam;
  return id;
}

function readListQuery(req: { query: unknown }): ListProviderLeadsQuery {
  return req.query as ListProviderLeadsQuery;
}

/**
 * Read the decline body. The body may be entirely empty (no `reason`)
 * — the route validator accepts an empty object because every field is
 * optional. The `as` cast is safe because the routes file wires
 * `declineLeadBodySchema` through `validateBody`.
 */
function readDeclineBody(req: { body: unknown }): DeclineLeadBody {
  return (req.body ?? {}) as DeclineLeadBody;
}

// ─────────────────────────────────────────────────────────────────────────────
// Handlers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * `GET /api/v1/provider/leads`
 *
 * Authenticated + provider-only. Returns a page of the caller's own
 * leads, masked per their subscription tier. Response `data` is the
 * `Paginated<ProviderLeadView>` shape directly — not wrapped.
 *
 * Errors (thrown by the service, shaped by `errorHandler`):
 *   - 404 — no provider profile for this user (customer-role account
 *           that somehow reached the route, or a provider whose
 *           profile was hard-deleted by an admin)
 */
export const listProviderLeads: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const query = readListQuery(req);

    const paging = normalizePagination(query);

    const page = await matchingService.listProviderLeads(userId, {
      ...(query.state !== undefined ? { states: [query.state] } : {}),
      page: paging.page,
      pageSize: paging.pageSize,
    });

    sendSuccess(res, page, 'Provider leads fetched');
  },
);

/**
 * `GET /api/v1/provider/leads/:id`
 *
 * Authenticated + provider-only. Returns one lead in masked detail
 * form. Ownership is enforced in the service — a lead belonging to
 * another provider yields 404, not 403.
 *
 * Errors:
 *   - 404 — lead doesn't exist, belongs to another provider, or the
 *           caller has no provider profile
 */
export const getProviderLead: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const lead = await matchingService.getProviderLeadDetail(
      readId(req),
      userId,
    );
    sendSuccess(res, lead, 'Lead fetched');
  },
);

/**
 * `POST /api/v1/provider/leads/:id/decline`
 *
 * Authenticated + provider-only. Transitions the lead to `'declined'`
 * and appends a `LeadEvent` (audit trail). Idempotent — a second
 * decline on an already-declined lead returns the current view rather
 * than erroring.
 *
 * Returns the post-transition `ProviderLeadView` so the client can
 * render the new state without a follow-up GET.
 *
 * Errors:
 *   - 404 — lead doesn't exist or belongs to another provider
 *   - 422 — lead is in a terminal state other than `'declined'`
 *           (won/lost/expired); the state machine forbids the
 *           transition
 */
export const declineProviderLead: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const body = readDeclineBody(req);

    const lead = await matchingService.declineLeadAsProvider(
      readId(req),
      userId,
      body.reason,
    );

    sendSuccess(res, lead, 'Lead declined');
  },
);