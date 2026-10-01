'use server';

/**
 * @businessplus/web -- admin providers Server Actions
 *
 * Server Actions for the admin console's Providers section write
 * path. Two actions, mapping 1:1 to the two mutating endpoints on
 * /admin/providers:
 *
 *   verifyProvider(id, )         POST   /admin/providers/:id/verify
 *   rejectProviderVerification(id, reason)
 *                                POST   /admin/providers/:id/reject
 *
 * ---------------------------------------------------------------------
 * WHY THESE LIVE IN A SEPARATE FILE FROM admin-providers.ts
 * ---------------------------------------------------------------------
 *
 *   Same split as `admin-users.ts` (reads) vs
 *   `admin-users.action.ts` (writes). See that pair's headers for
 *   the full rationale. The short version: a Server Component that
 *   imports a `'use server'` file for a read fetcher drags a
 *   Client/Server boundary into a context that does not need one.
 *
 *   Reads: `lib/admin-providers.ts`.
 *   Writes: this file.
 *
 * ---------------------------------------------------------------------
 * WHY VERIFY AND REJECT ARE TWO SEPARATE ACTIONS
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as the backend controller
 *   (`admin-provider.controller.ts` "WHY VERIFY / REJECT ARE
 *   DEDICATED POST ENDPOINTS"). Restated at the Web layer because
 *   the consequence is user-visible:
 *
 *     - A generic `updateProvider({ verificationStatus, reason })`
 *       action would let the admin form send
 *       `{ verificationStatus: 'rejected', reason: '...' }` as a
 *       side effect of an unrelated edit -- and the network call
 *       would fire, the UI would show "saved", and the provider
 *       would be silently rejected.
 *
 *     - The two actions have different error code sets. Verify can
 *       return `CANNOT_ACT_ON_SELF` / `ALREADY_VERIFIED`. Reject
 *       can return `CANNOT_ACT_ON_SELF` / `ALREADY_REJECTED` /
 *       `VALIDATION_ERROR`. Keeping the actions separate keeps
 *       each caller's error handling scoped to the codes that
 *       action can actually produce.
 *
 *     - Reject takes a required body (`{ reason }`) that the routes
 *       layer validates with a length-bounded zod schema; verify
 *       takes no body at all. Modelling these as one action would
 *       mean an optional body whose presence flips the entire
 *       semantic of the call -- the classic shape that produces
 *       silent bugs.
 *
 * ---------------------------------------------------------------------
 * THE FAILURE SHAPE (SERVER ACTION LAYER)
 * ---------------------------------------------------------------------
 *
 *   Every action returns a discriminated union:
 *
 *     { success: true, ...payload }
 *     { success: false, error: string, code: string | null }
 *
 *   The failure field is 'error', NOT 'message'. This is the Server
 *   Action convention -- see `auth.action.ts`,
 *   `admin-users.action.ts`, and `admin-pages.action.ts`. The API
 *   envelope (one layer below) uses 'message'; the Server Action
 *   layer translates it into 'error' before returning to the
 *   caller.
 *
 *   'code' carries `ApiError.code` verbatim -- e.g.
 *   `CANNOT_ACT_ON_SELF`, `ALREADY_VERIFIED`, `PROVIDER_NOT_FOUND`,
 *   `VALIDATION_ERROR`. Callers branch on 'code' when they need
 *   behavior, never on the human-readable 'error' string.
 *
 *   Network failures, timeouts, and 5xx responses that do not
 *   produce an `ApiError` are RE-THROWN. The caller's try/catch --
 *   or, more commonly, Next.js's error boundary -- handles them.
 *   Same discipline as `admin-users.action.ts`.
 *
 * ---------------------------------------------------------------------
 * WHY EVERY ACTION REVALIDATES THE WHOLE LAYOUT
 * ---------------------------------------------------------------------
 *
 *   Same rule as `admin-users.action.ts`, `admin-pages.action.ts`,
 *   and every other Server Action in this codebase.
 *   `revalidatePath('/', 'layout')` marks every cached RSC payload
 *   under the root layout as stale. It is broad, and deliberately
 *   so:
 *
 *     - A verify / reject transition can change which surfaces a
 *       provider's profile appears on -- the admin provider list
 *       and detail, and any future surface that reads the
 *       verification status (a "verified providers" section, a
 *       marketplace badge, etc.). Invalidating the root layout
 *       makes the next navigation re-fetch with the correct
 *       verification state.
 *
 *     - The admin provider list and detail reads use `no-store`, so
 *       they are NOT cached -- but other parts of the admin tree
 *       may cache, and the caller is expected to `router.refresh()`
 *       after a successful action anyway. The two-half contract
 *       (revalidate marks stale; refresh triggers the fetch) is
 *       documented in `review.action.ts`.
 *
 *   The caller is STILL responsible for `router.refresh()` after a
 *   successful action. On FAILURE the action does NOT revalidate --
 *   nothing was mutated, nothing needs to be marked stale.
 *
 * ---------------------------------------------------------------------
 * 'USE SERVER' FILE CONSTRAINT - ASYNC FUNCTIONS ONLY
 * ---------------------------------------------------------------------
 *
 *   Next.js enforces that a file marked 'use server' may ONLY
 *   export async functions. Every result type declared here is
 *   module-private. `RejectVerificationInput` comes from
 *   `@businessplus/shared-types` and is imported with `import type`
 *   -- it erases at compile time and does not violate the
 *   constraint.
 *
 *   The second parameter of `rejectProviderVerification` is typed
 *   as `RejectVerificationInput['reason']` -- an indexed access on
 *   the shared type, not a bare `string`. This makes a rename of
 *   the field in shared-types a compile error here, forcing an
 *   intentional update rather than a silent drift.
 *
 * ---------------------------------------------------------------------
 * WHAT THESE ACTIONS DO NOT DO (and why)
 * ---------------------------------------------------------------------
 *
 *   NO NOTIFICATION. The backend has no notification job for
 *   provider verification (see `queues.ts` -- no
 *   `notifications.send_provider_verified` /
 *   `...verification_rejected`). Adding one is a cross-package
 *   change and a separate slice. Until then, the provider learns
 *   of the decision by refreshing their dashboard.
 *
 *   NO MATCHING-ENGINE GATE. Filtering `verificationStatus:
 *   'verified'` into the matching query is out of scope for this
 *   slice and ships independently. The admin console can verify a
 *   provider today without the verification having any effect on
 *   lead distribution -- this is deliberate, tracked, and will be
 *   resolved before monetized launch.
 */

import { revalidatePath } from 'next/cache';

import type {
  AdminProviderView,
  RejectVerificationInput,
} from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from '../api';

// -----------------------------------------------------------------------------
// Result types (module-private)
// -----------------------------------------------------------------------------

/**
 * Result of verifyProvider. Success returns the refreshed
 * `AdminProviderView` so the caller can rebase its local state
 * without a follow-up GET -- importantly, the audit fields
 * (`verifiedAt`, `verifiedByUserId`, `verifiedByName`) are populated
 * by the write, so a stale read would show null.
 */
type VerifyProviderResult =
  | { readonly success: true; readonly provider: AdminProviderView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

/**
 * Result of rejectProviderVerification. Distinct type from
 * `VerifyProviderResult` even though the shape is identical today,
 * because the two are likely to diverge -- a future "rejection
 * includes structured reason categories" feature might add a field
 * to the reject result without touching verify. Keeping them
 * separate now avoids a rename-refactor later.
 *
 * Same reasoning `admin-users.action.ts` gives for keeping
 * `UserTransitionResult` and `ChangeUserRoleResult` as two types.
 */
type RejectVerificationResult =
  | { readonly success: true; readonly provider: AdminProviderView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

// -----------------------------------------------------------------------------
// verifyProvider
// -----------------------------------------------------------------------------

/**
 * Transition a provider to `verificationStatus: 'verified'`. Legal
 * from `'pending'` and `'rejected'` (the latter grants an appeal).
 * Rejected from `'verified'` (already there).
 *
 * Sets the audit trio (`verifiedAt`, `verifiedByUserId`) and clears
 * any prior rejection reason. No request body -- the `:id` is the
 * entire input.
 *
 * Failure modes the caller may branch on:
 *   - 401 AUTH_REQUIRED           -- no valid admin session
 *   - 403 AUTH_FORBIDDEN          -- signed in but not an admin
 *   - 400 CANNOT_ACT_ON_SELF      -- actor is the target provider
 *   - 400 ALREADY_VERIFIED        -- target is already verified
 *   - 404 PROVIDER_NOT_FOUND      -- no provider with that id
 *
 * The admin console's detail view disables the Verify button when
 * the target is already `'verified'`, so `ALREADY_VERIFIED` is a
 * defensive guard, not a normal UX path.
 */
export async function verifyProvider(
  id: string,
): Promise<VerifyProviderResult> {
  try {
    const provider = await authedApiFetch<AdminProviderView>(
      `/admin/providers/${id}/verify`,
      { method: 'POST' },
    );

    revalidatePath('/', 'layout');

    return { success: true, provider };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// rejectProviderVerification
// -----------------------------------------------------------------------------

/**
 * Transition a provider to `verificationStatus: 'rejected'` with a
 * persisted reason.
 *
 * The `reason` argument is validated server-side by the routes
 * layer's `rejectVerificationBodySchema` -- min 5, max 500 chars
 * after `.trim()`. Passing an invalid reason produces a 422 with
 * code `VALIDATION_ERROR`; the caller's form should validate
 * client-side first to avoid the round trip, but the server is the
 * authoritative gate.
 *
 * The backend clears the audit trio (`verifiedAt`,
 * `verifiedByUserId`) on reject -- the model's invariant is
 * "`verificationStatus === 'verified'` iff audit trio is set". The
 * returned `AdminProviderView` reflects that cleared state, so the
 * caller can rebase its local state without a follow-up GET.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED           -- no valid admin session
 *   - 403 AUTH_FORBIDDEN          -- signed in but not an admin
 *   - 400 CANNOT_ACT_ON_SELF      -- actor is the target provider
 *   - 400 ALREADY_REJECTED        -- target is already rejected
 *   - 404 PROVIDER_NOT_FOUND      -- no provider with that id
 *   - 422 VALIDATION_ERROR        -- reason fails length bounds
 *
 * The admin console's detail view disables the Reject button when
 * the target is already `'rejected'`, so `ALREADY_REJECTED` is a
 * defensive guard, not a normal UX path. Correcting a typo in an
 * existing rejection requires verify-then-reject, which exercises
 * the full state machine -- see `admin-provider.service.ts` "STATE
 * MACHINE" for why.
 *
 * @param id     - the ProviderProfile's MongoDB `_id` (24-char hex),
 *                 not the userId.
 * @param reason - free-text explanation for the rejection. Length
 *                 bounds are enforced server-side (5-500 chars).
 */
export async function rejectProviderVerification(
  id: string,
  reason: RejectVerificationInput['reason'],
): Promise<RejectVerificationResult> {
  try {
    const provider = await authedApiFetch<AdminProviderView>(
      `/admin/providers/${id}/reject`,
      {
        method: 'POST',
        body: { reason } satisfies RejectVerificationInput,
      },
    );

    revalidatePath('/', 'layout');

    return { success: true, provider };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}