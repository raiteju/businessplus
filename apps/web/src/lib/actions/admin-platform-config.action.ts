'use server';

/**
 * @businessplus/web -- admin platform config Server Actions
 *
 * Server Actions for the admin console's Platform Config section
 * write path. ONE action today:
 *
 *   updatePlatformConfig(input)   PATCH /admin/platform-config
 *
 * ---------------------------------------------------------------------
 * WHY THIS LIVES IN A SEPARATE FILE FROM admin-platform-config.ts
 * ---------------------------------------------------------------------
 *
 *   Same split as the sibling slices (`admin-cities.ts` reads vs
 *   `admin-cities.action.ts` writes; `admin-moderation.ts` reads vs
 *   `admin-moderation.action.ts` writes; etc.). Reads:
 *   `lib/admin-platform-config.ts`. Writes: this file.
 *
 * ---------------------------------------------------------------------
 * ONLY ONE ACTION -- WHY THE FILE IS NOT SMALLER
 * ---------------------------------------------------------------------
 *
 *   The Platform Config slice has exactly ONE mutating endpoint:
 *   `PATCH /admin/platform-config`. That is the entire write
 *   surface.
 *
 *   There is NO "reset to defaults" action (the seed's `$setOnInsert`
 *   is idempotent-create-only, not a reset -- see `seed-config.ts`
 *   "IDEMPOTENT -- CREATE-ONLY"). There is NO "delete" (a config
 *   that can be deleted is a config that can break the platform).
 *   There is NO per-field action (one PATCH handles every field).
 *
 *   The file still exists as its OWN module (rather than being
 *   folded into `admin-platform-config.ts`) because the read/write
 *   split is a convention that every admin slice follows.
 *
 * ---------------------------------------------------------------------
 * NO `id` PARAMETER -- WHY THIS ACTION'S SIGNATURE IS SMALLER
 * ---------------------------------------------------------------------
 *
 *   Every other admin Server Action in this codebase takes an `id`
 *   as its first argument (`deleteAdminMedia(id)`,
 *   `reviewModeration(id, input)`, `suspendAdminUser(id)`, etc.)
 *   because every other slice acts on a specific row in a
 *   collection.
 *
 *   THIS ACTION TAKES ONLY THE INPUT. There is exactly ONE config
 *   document (`_id: 'singleton'`), and its URL is
 *   `/admin/platform-config` -- the id is a server-side constant,
 *   not a caller choice. Passing an `id` argument would ask the
 *   caller to know a value that is not interesting to them.
 *
 *   The signature difference is deliberate, not an omission.
 *
 * ---------------------------------------------------------------------
 * WHY THE ACTION RETURNS `PlatformConfig`, NOT A SMALL RESULT
 * ---------------------------------------------------------------------
 *
 *   The API's PATCH endpoint responds with the FULL post-write
 *   `PlatformConfig` -- every field, with the derived flags and the
 *   audit timestamps reflecting the new state.
 *
 *   This is the same posture as `reviewModeration` (returns the full
 *   post-review view) and the OPPOSITE of `deleteAdminMedia`
 *   (returns a small `{ id, deletedAt }` result). The distinction:
 *
 *     - DELETE returns a payload that would invite the UI to render
 *       a preview of a just-deleted thing -- the opposite of what
 *       an operator should see. Small result.
 *
 *     - UPDATE returns the shape of the thing the operator was
 *       editing. The natural post-save state IS the full object.
 *       Full result.
 *
 *   Returning the full config means the client form can confirm
 *   "the save succeeded" with the server's authoritative values in
 *   one round-trip -- no follow-up GET, no stale local state.
 *
 * ---------------------------------------------------------------------
 * WHY revalidatePath('/', 'layout') ON SUCCESS
 * ---------------------------------------------------------------------
 *
 *   Every mutating Server Action in this codebase calls
 *   `revalidatePath('/', 'layout')` on success. This invalidates
 *   the whole RSC tree, including cross-cutting pages. See
 *   `admin-media.action.ts` "WHY revalidatePath('/', 'layout')" for
 *   the full rationale.
 *
 *   PLATFORM CONFIG'S INVALIDATION RADIUS IS UNUSUALLY WIDE. Two of
 *   the fields the operator can change have platform-wide effects:
 *
 *     - `platformMode: 'maintenance'` puts the platform into
 *       read-only posture. Every consumer that honors
 *       `isPlatformWritable(mode)` (from `@businessplus/shared-config`)
 *       starts rejecting mutations.
 *
 *     - The three derived flags (`isQuoteRequestFree`,
 *       `subscriptionEnabled`, `creditSystemEnabled`) gate the
 *       monetization surfaces. Flipping them changes what every
 *       provider sees on the credit-purchase and subscription
 *       pages.
 *
 *   `revalidatePath('/', 'layout')` purges the whole RSC tree --
 *   which is exactly right when the config itself is what the
 *   other pages depend on. A narrower invalidation would leave
 *   stale pricing banners or stale "under maintenance" strips on
 *   adjacent admin pages until the next navigation.
 *
 *   WHY NO `revalidateTag('geo', ...)`:
 *
 *     One field (`defaultCitySlug`) touches the geo fallback chain.
 *     But the geo tag invalidates the PUBLIC picker
 *     (`lib/geo.ts` -- cities, countries, the marketing header's
 *     Change City dropdown). The config change does NOT change the
 *     picker's contents -- only which city the platform falls back
 *     to when geo resolution fails. The picker does not read
 *     `defaultCitySlug`; the geo-context RESOLVER does, on the
 *     server, per request. There is no cached client surface to
 *     invalidate.
 *
 *     Contrast with `admin-cities.action.ts` and
 *     `admin-countries.action.ts`, which DO change the picker's
 *     contents and therefore DO call `revalidateTag('geo',
 *     'default')`. The distinction is deliberate: platform config
 *     is not the picker.
 *
 * ---------------------------------------------------------------------
 * THE FAILURE SHAPE (SERVER ACTION LAYER)
 * ---------------------------------------------------------------------
 *
 *   The action returns a discriminated union:
 *
 *     { success: true, result: PlatformConfig }
 *     { success: false, error: string, code: string | null }
 *
 *   The failure field is 'error', NOT 'message'. The API envelope
 *   (one layer below) uses 'message'; the Server Action layer
 *   translates it into 'error' before returning to the caller. Same
 *   convention as every sibling action file.
 *
 *   'code' carries `ApiError.code` verbatim. The four domain codes
 *   the API can emit for this endpoint:
 *
 *     - PLATFORM_CONFIG_NOT_FOUND            (500) -- boot-time
 *       invariant violation; the seed has not run.
 *
 *     - PLATFORM_FLAG_OVERRIDE_NOT_PERMITTED (400) -- the caller
 *       sent a monetization flag without `allowFlagOverride: true`.
 *       Unreachable through the UI (the advanced section always
 *       sets it when expanded), but reachable by a direct caller.
 *
 *     - PLATFORM_DEFAULT_CITY_NOT_FOUND      (400) -- the slug does
 *       not reference an active city.
 *
 *     - PLATFORM_DEFAULT_CITY_INVALID        (400) -- the city
 *       exists but its parent country is missing (corrupted FK).
 *
 *   The action does NOT branch on any of these -- it reports the
 *   outcome faithfully. The client component (`PlatformConfigForm`)
 *   decides how to render each. The same posture as
 *   `admin-moderation.action.ts`: the action is transport, not UI.
 *
 *   Network failures, timeouts, and 5xx responses that do not
 *   produce an `ApiError` are RE-THROWN. The caller's try/catch --
 *   or, more commonly, Next.js's error boundary -- handles them.
 *
 * ---------------------------------------------------------------------
 * WHY THE REQUEST PAYLOAD IS `body: input`, NOT `JSON.stringify(input)`
 * ---------------------------------------------------------------------
 *
 *   `authedApiFetch`'s option type is `Omit<ApiFetchOptions, 'token'>`
 *   -- a deliberately narrow interface (see `lib/api.ts`). Its
 *   `body` field is typed `unknown`, and the wrapper itself performs
 *   the serialization:
 *
 *     - `body` is stringified via `JSON.stringify` internally
 *     - `Content-Type: application/json` is set automatically
 *     - `method` defaults to `'POST'` when a body is present
 *
 *   Passing a pre-stringified body here would double-encode. And
 *   there is no `headers` field to set -- the wrapper owns header
 *   construction. Same reasoning as `admin-moderation.action.ts`
 *   "WHY THE REQUEST PAYLOAD IS `body: input`".
 *
 *   `method: 'PATCH'` IS written explicitly even though a body is
 *   present. The wrapper's default would be `'POST'` -- correct for
 *   creating, wrong for a partial update. Passing `'PATCH'` is the
 *   caller's job.
 *
 * ---------------------------------------------------------------------
 * INPUT VALIDATION -- WHY THE ACTION DOES NOT RE-VALIDATE
 * ---------------------------------------------------------------------
 *
 *   The `input` shape (`UpdatePlatformConfigInput` from
 *   `@businessplus/shared-types`) is a discriminated pass-through:
 *   the API's route-layer Zod schema
 *   (`updatePlatformConfigBodySchema`) is the SINGLE point of
 *   validation for every field, its bounds, and the
 *   `allowFlagOverride` gate. Re-validating in the action would
 *   duplicate that schema and inevitably drift.
 *
 *   The action's job is TRANSPORT: unwrap the input, PATCH it,
 *   unwrap the response, return the envelope. If the API rejects
 *   the body with a 422 (`VALIDATION_ERROR`), the action surfaces
 *   that as `{ success: false, code: 'VALIDATION_ERROR' }` -- the
 *   same boundary a direct API caller would see.
 *
 *   One consequence worth stating: the `defaultCurrency` field is
 *   DELIBERATELY absent from `UpdatePlatformConfigInput`, and the
 *   controller's Zod schema strips unknown keys. A client that
 *   sends `defaultCurrency` gets it silently dropped -- the
 *   service derives it from the city's country on every write that
 *   changes `defaultCitySlug`. The action does not need to know
 *   this; the type system plus Zod enforce it.
 *
 * ---------------------------------------------------------------------
 * 'USE SERVER' FILE CONSTRAINT -- ASYNC FUNCTIONS ONLY
 * ---------------------------------------------------------------------
 *
 *   Next.js enforces that a file marked 'use server' may ONLY
 *   export async functions. The result type declared here is
 *   module-private. `PlatformConfig` and
 *   `UpdatePlatformConfigInput` come from
 *   `@businessplus/shared-types` and are imported with
 *   `import type` -- they erase at compile time and do not violate
 *   the constraint.
 */

import { revalidatePath } from 'next/cache';

import type {
  PlatformConfig,
  UpdatePlatformConfigInput,
} from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from '../api';

// -----------------------------------------------------------------------------
// Result types (module-private)
// -----------------------------------------------------------------------------

/**
 * Result of updatePlatformConfig. Success returns the full post-write
 * `PlatformConfig` so the caller can render the saved state without
 * a follow-up GET. See the file header "WHY THE ACTION RETURNS
 * `PlatformConfig`".
 *
 * The failure branch carries the code so the caller can distinguish
 * the four domain failures. See "THE FAILURE SHAPE" in the file
 * header.
 */
type UpdatePlatformConfigActionResult =
  | { readonly success: true; readonly result: PlatformConfig }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

// -----------------------------------------------------------------------------
// updatePlatformConfig
// -----------------------------------------------------------------------------

/**
 * Apply a partial update to the platform config singleton.
 *
 * The API derives the three monetization flags when `platformMode`
 * changes, validates and re-derives `defaultCurrency` when
 * `defaultCitySlug` changes, stamps the mode-change audit fields
 * only when the mode ACTUALLY changes, and no-ops on an empty
 * patch. See `admin-platform-config.service.ts` for the full
 * derivation rules.
 *
 * Failure modes (see the file header for the semantics of each):
 *   - 401 AUTH_REQUIRED
 *   - 403 AUTH_FORBIDDEN
 *   - 400 PLATFORM_FLAG_OVERRIDE_NOT_PERMITTED
 *   - 400 PLATFORM_DEFAULT_CITY_NOT_FOUND
 *   - 400 PLATFORM_DEFAULT_CITY_INVALID
 *   - 422 VALIDATION_ERROR
 *   - 500 PLATFORM_CONFIG_NOT_FOUND
 *
 * On success, purges the RSC tree so the platform-wide effect of the
 * config change (maintenance strips, monetization gates) propagates
 * on next navigation. See "WHY revalidatePath('/', 'layout')" in the
 * file header.
 *
 * @param input - the patch payload. Every field optional. See the
 *                file header "INPUT VALIDATION -- WHY THE ACTION
 *                DOES NOT RE-VALIDATE".
 */
export async function updatePlatformConfig(
  input: UpdatePlatformConfigInput,
): Promise<UpdatePlatformConfigActionResult> {
  try {
    // See the file header "WHY THE REQUEST PAYLOAD IS `body: input`,
    // NOT `JSON.stringify(input)`". `method: 'PATCH'` is explicit --
    // the wrapper's default is 'POST'.
    const result = await authedApiFetch<PlatformConfig>(
      '/admin/platform-config',
      {
        method: 'PATCH',
        body: input,
      },
    );

    revalidatePath('/', 'layout');

    return { success: true, result };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}