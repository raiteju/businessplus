/**
 * @businessplus/api — upload service (Cloudinary signature generation)
 *
 * Generates signed upload requests for the Web and (future) Mobile
 * clients. The client never holds the Cloudinary API secret; it asks
 * this service for a signature, then uploads directly to Cloudinary's
 * CDN. The signature authorizes the upload — Cloudinary rejects any
 * request whose signature doesn't match.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY SIGNED UPLOADS (NOT PROXIED UPLOADS)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Two ways to accept user uploads with Cloudinary:
 *
 *     (A) PROXY — the client POSTs the file to our API; our API
 *         forwards it to Cloudinary; Cloudinary returns a public_id;
 *         our API returns it to the client.
 *
 *     (B) SIGNED — the client requests a signature from our API
 *         (tiny JSON response), then POSTs the file directly to
 *         Cloudinary. Cloudinary returns the public_id to the
 *         client; the client sends it to our API as part of the
 *         normal mutation payload (e.g. `POST /cart/items`).
 *
 *   We chose (B) because:
 *
 *     1. BANDWIDTH — proxied uploads route ~10 MB per file through
 *        our Vercel functions. Vercel's Hobby tier caps request body
 *        size at 4.5 MB and function execution at 10 seconds — a
 *        10 MB image or a 25 MB PDF would fail before Cloudinary
 *        ever saw it. Signed uploads go straight from the browser
 *        to Cloudinary's edge, never touching our infrastructure.
 *
 *     2. LATENCY — the customer's upload speed is bounded by their
 *        ISP and Cloudinary's CDN, not by our function's cold-start
 *        and execution time.
 *
 *     3. COST — proxied uploads consume Vercel execution time and
 *        bandwidth budget on every byte. Signed uploads consume
 *        neither; the only Vercel cost is the ~50ms signature
 *        request, which is a tiny JSON round-trip.
 *
 *     4. FAILURE MODES — a stalled proxied upload holds a Vercel
 *        function open until timeout. A stalled signed upload is
 *        just a slow browser request; nothing on our side is held.
 *
 *   The trade: the client learns the Cloudinary cloud name and API
 *   key. That's fine — the API key is PUBLIC by Cloudinary's design
 *   (it identifies which key to charge, not what's authorized). The
 *   API SECRET never leaves this process.
 *
 * ═════════════════════════════════════════════════════════════════════
 * THE CLOUDINARY SIGNATURE ALGORITHM
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Given a set of parameters the client will send alongside the
 *   file, Cloudinary computes and compares:
 *
 *     1. Sort the parameters alphabetically by key.
 *     2. Concatenate as `key1=value1&key2=value2&...`.
 *     3. Append the API secret to that string.
 *     4. SHA-1 hash the result. Hex-encode. That's the signature.
 *
 *   Which parameters get signed is a fixed contract:
 *
 *     SIGNED:       everything the client sends EXCEPT the file
 *                   itself, the cloud name, the API key, and the
 *                   resource_type (which lives in the URL path).
 *                   For our case: `folder`, `timestamp`.
 *
 *     NOT SIGNED:   `file`, `cloud_name`, `api_key`, `resource_type`.
 *                   Excluding these is what allows the same signature
 *                   to be valid regardless of which file is uploaded
 *                   or which resource_type URL is used.
 *
 *   The `timestamp` param is included so each signature is bound to a
 *   moment in time. Cloudinary rejects a signature whose `timestamp`
 *   is more than ~1 hour from the server's clock — an attacker who
 *   captures a signature cannot replay it indefinitely.
 *
 * ═════════════════════════════════════════════════════════════════════
 * SIGNATURE TTL — 10 MINUTES, NOT ONE HOUR
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Cloudinary accepts signatures up to ~1 hour old. We set our own
 *   window tighter: `SIGNATURE_TTL_SECONDS = 600` (10 min). The
 *   rationale:
 *
 *     - The gap between "client receives signature" and "client
 *       uploads" is normally < 30 seconds — the user picked a file,
 *       the browser is already POSTing it. Ten minutes is generous.
 *
 *     - A stale signature is a LEAKED signature. If an XSS on the
 *       page exfiltrates a signature, the attacker has a 10-minute
 *       window to abuse it, not an hour.
 *
 *     - The cost of a rejected signature is a single round-trip to
 *       get a fresh one. The client can catch the 400 from
 *       Cloudinary and re-request transparently (that logic lives in
 *       `lib/cloudinary.ts` on the Web side — a future file).
 *
 *   Cloudinary enforces the timestamp server-side; our `expiresAt`
 *   field tells the CLIENT when to stop trusting the response. The
 *   two are independent — Cloudinary's rule wins if the client
 *   ignores `expiresAt`.
 *
 * ═════════════════════════════════════════════════════════════════════
 * RESOURCE TYPE — THREE CATEGORIES, NOT A MIME ALLOWLIST
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Cloudinary's upload API splits files into three resource types:
 *
 *     image — jpg, png, gif, webp, heic, svg, …
 *     video — mp4, mov, webm, …
 *     raw   — pdf, doc, docx, xls, xlsx, txt, zip, …
 *
 *   The resource type is part of the upload URL
 *   (`/v1_1/{cloud}/{resource_type}/upload`), not a signed param.
 *   The client maps its file's MIME type to one of these three and
 *   requests the matching signature.
 *
 *   We deliberately do NOT maintain a MIME allowlist here. Reasons:
 *
 *     - Cloudinary validates the actual file content. A PDF uploaded
 *       as `image` is rejected server-side before it lands.
 *
 *     - MIME type is a client claim, not a fact. An allowlist here
 *       would be enforcement against honest clients only —
 *       security theater. Real enforcement is a Cloudinary upload
 *       preset (config, not code) which restricts formats per
 *       resource type.
 *
 *     - Different products want different allowlists. Cart
 *       attachments today: images + PDFs. A future provider
 *       verification flow might allow videos. Encoding that here
 *       would couple the upload service to the consuming feature.
 *
 *   What we DO validate: `resourceType` is one of the three literals.
 *   A typo or a hand-crafted request with `resourceType=foo` fails
 *   fast with a 422 instead of producing a Cloudinary URL that 404s.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY THE SERVICE IS SYNCHRONOUS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Signature generation is pure CPU: sort three keys, concatenate,
 *   SHA-1 hash, hex-encode. No I/O, no DB, no network. Making this
 *   async would add a `Promise` wrapper around synchronous work for
 *   no benefit.
 *
 *   The controller (`upload.controller.ts`) is async because Express
 *   handlers are — but it calls this function synchronously inside.
 *
 * ═════════════════════════════════════════════════════════════════════
 * MISSING CONFIGURATION — FAIL LATE, NOT FAIL FAST
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `env.ts` declares all three Cloudinary credentials as OPTIONAL.
 *   The API boots without them — matching the "Phase 1 can run
 *   without Cloudinary credentials" pattern documented in that
 *   file's header.
 *
 *   This service is the boundary where "not configured" becomes a
 *   real error. If a client calls `POST /uploads/sign` without the
 *   credentials in place, this function throws `ApiError.internal`
 *   with a `CLOUDINARY_NOT_CONFIGURED` code. The error message names
 *   the exact env vars to set, so an operator can fix it without
 *   grepping the codebase.
 *
 *   Why not validate at module load (like `env.ts` does for
 *   `MONGODB_URI`)? Because booting the whole API just to return a
 *   "Cloudinary not configured" 500 is worse than booting and
 *   returning the error only when the feature is actually used. It
 *   lets the cart, catalog, and geo modules work even if Cloudinary
 *   isn't set up yet — the customer just sees "attachments
 *   unavailable" on the service detail page rather than a
 *   bricked API.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHAT THIS FILE DOES NOT DO
 * ═════════════════════════════════════════════════════════════════════
 *
 *   - No file content validation. That's Cloudinary's job, via
 *     upload presets configured in their console.
 *   - No upload tracking. Cloudinary's dashboard lists all assets;
 *     we don't mirror that in MongoDB.
 *   - No deletion. If a customer removes an attachment from a cart
 *     item, we simply stop referencing the public_id — the file
 *     lives in Cloudinary until a cleanup job (not built) sweeps
 *     orphans. Acceptable for launch; flagged in the handoff.
 *   - No signed-URL generation for reading private assets. Our
 *     assets are public (uploaded with the default `type: upload`),
 *     so reads are direct CDN URLs. Private assets would need a
 *     different flow (signed download URLs) — not needed today.
 */

import { createHash } from 'node:crypto';

import { env } from '../../config/env';
import { ApiError } from '../../shared/core/ApiError';

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The three Cloudinary resource types this service will sign uploads
 * for. A client cannot request a signature for any other value — the
 * guard in `signUpload` rejects unknown strings with a 422 rather
 * than letting them produce a broken Cloudinary URL.
 *
 * The `as const` array is the canonical source; the union type below
 * is derived from it via `typeof`. Extending the array automatically
 * widens the union, and the compiler then forces every consumer that
 * switches on the union to handle the new case — the same
 * exhaustiveness discipline as `FormField` in shared-types.
 */
const ALLOWED_RESOURCE_TYPES = ['image', 'video', 'raw'] as const;

/**
 * Union of the three allowed Cloudinary resource types. Derived from
 * `ALLOWED_RESOURCE_TYPES` so there is exactly one place to update
 * when Cloudinary adds a fourth category (they haven't in years, but
 * the discipline is what keeps this file self-consistent).
 */
export type CloudinaryResourceType = (typeof ALLOWED_RESOURCE_TYPES)[number];

/**
 * Signature lifetime in seconds. See "SIGNATURE TTL" in the file
 * header for why 10 minutes rather than Cloudinary's allowed 1 hour.
 */
const SIGNATURE_TTL_SECONDS = 10 * 60;

// ─────────────────────────────────────────────────────────────────────────────
// Public types
// ─────────────────────────────────────────────────────────────────────────────

/**
 * What the client receives from `POST /uploads/sign`. Everything it
 * needs to construct a direct upload to Cloudinary:
 *
 *   - `uploadUrl` — the exact URL to POST to. Already includes the
 *     cloud name and resource type, so the client constructs nothing.
 *
 *   - `apiKey` — must be sent as the `api_key` field on the upload
 *     request. Public by design; identifies which key to charge.
 *
 *   - `timestamp` — must be sent verbatim as the `timestamp` field.
 *     Cloudinary re-computes the signature from the fields you send
 *     plus the API secret, and compares. If the timestamp differs
 *     from what was signed, the signature check fails.
 *
 *   - `signature` — the SHA-1 hash. Sent as the `signature` field.
 *
 *   - `folder` — must be sent as the `folder` field. Cloudinary
 *     uses it to place the file under the configured subfolder of
 *     the cloud. If the client omits it or sends a different value,
 *     the signature check fails (the folder was part of what was
 *     signed).
 *
 *   - `cloudName` — exposed for logging/debugging on the client.
 *     Not required on the upload request (it's already in the URL).
 *
 *   - `expiresAt` — Unix seconds. The client should discard this
 *     response and request a fresh signature after this moment.
 *     See "SIGNATURE TTL" in the file header.
 */
export interface SignUploadResult {
  readonly cloudName: string;
  readonly apiKey: string;
  readonly timestamp: number;
  readonly signature: string;
  readonly folder: string;
  readonly uploadUrl: string;
  readonly expiresAt: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Signature generation — module-private
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Compute the Cloudinary SHA-1 signature from a set of params.
 *
 * Implements steps 1–4 of the algorithm documented in the file
 * header's "THE CLOUDINARY SIGNATURE ALGORITHM" section:
 *
 *   `sha1(sortedParamsString + apiSecret).hex()`
 *
 * `params` values are coerced to strings via template literals —
 * Cloudinary's signature is computed over the string form, so a
 * numeric `timestamp` and its string representation produce the same
 * hash. Sorting keys alphabetically is required; Cloudinary's server
 * sorts its side identically, and a mismatch is the most common cause
 * of "Invalid Signature" errors.
 *
 * Kept private because the sorting + concatenation is the ONLY place
 * the algorithm should live — a caller that re-implemented this would
 * eventually drift from Cloudinary's contract.
 */
function computeSignature(
  params: Readonly<Record<string, string | number>>,
  apiSecret: string,
): string {
  const sortedKeys = Object.keys(params).sort();
  const paramString = sortedKeys
    .map((key) => `${key}=${String(params[key])}`)
    .join('&');
  return createHash('sha1').update(paramString + apiSecret).digest('hex');
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Generate a signed upload response for a client.
 *
 * The client calls this BEFORE uploading a file. It POSTs the file
 * directly to Cloudinary (`uploadUrl`) with the fields returned here
 * (`api_key`, `timestamp`, `signature`, `folder`). Cloudinary verifies
 * the signature against its copy of the API secret, accepts the
 * upload if the signature matches and the timestamp is fresh, and
 * returns the uploaded asset's `public_id` — which the client then
 * includes in its normal cart-item payload.
 *
 * @param resourceType - One of `'image' | 'video' | 'raw'`. The
 *   client maps its file's MIME type to this value before requesting.
 *   See "RESOURCE TYPE" in the file header for why this is a coarse
 *   category rather than a MIME allowlist.
 *
 * @throws {ApiError} `CLOUDINARY_NOT_CONFIGURED` (500) if the three
 *   Cloudinary env vars aren't set. `INVALID_RESOURCE_TYPE` (422) if
 *   `resourceType` is not one of the three allowed literals.
 *
 * @returns A complete description of the signed upload — URL, API
 *   key, timestamp, signature, folder, and TTL. See `SignUploadResult`
 *   for the field-by-field contract.
 */
/**
 * The Cloudinary folder a given user's uploads are signed into:
 * `<CLOUDINARY_UPLOAD_FOLDER>/u/<ownerId>`.
 *
 * SECURITY: this is the ownership anchor for uploads. `signUpload`
 * signs ONLY this folder for the caller, and `recordUpload` in
 * `media.service.ts` refuses any publicId outside it. Without it,
 * a caller could register (and then delete) a Cloudinary asset that
 * belongs to someone else.
 *
 * @throws {ApiError} 500 `INVALID_UPLOAD_OWNER` if the id contains
 *   anything other than letters, digits, `_` or `-` (defence against
 *   path tricks; real ids are 24-char Mongo hex strings).
 */
export function ownerUploadFolder(ownerId: string): string {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(ownerId)) {
    throw ApiError.internal('Invalid upload owner', {
      code: 'INVALID_UPLOAD_OWNER',
    });
  }
  return `${env.CLOUDINARY_UPLOAD_FOLDER}/u/${ownerId}`;
}

export function signUpload(
  resourceType: CloudinaryResourceType,
  ownerId: string,
): SignUploadResult {
  // ── Step 1: Verify Cloudinary is configured ──
  //
  // All three fields are optional in `env.ts` because the API must
  // boot without them (see "MISSING CONFIGURATION" in the file
  // header). This is the boundary where the absence becomes a real
  // error. The narrow `typeof` checks (rather than a truthiness
  // check) satisfy TypeScript's strict narrowing so the rest of the
  // function treats the values as `string`, not `string | undefined`.
  const cloudName = env.CLOUDINARY_CLOUD_NAME;
  const apiKey = env.CLOUDINARY_API_KEY;
  const apiSecret = env.CLOUDINARY_API_SECRET;
  // Per-user folder: the signature pins every upload under the
  // caller's own prefix, so `POST /uploads/record` can prove the
  // asset belongs to the caller (see `ownerUploadFolder`).
  const folder = ownerUploadFolder(ownerId);

  if (
    cloudName === undefined ||
    apiKey === undefined ||
    apiSecret === undefined
  ) {
    throw ApiError.internal('Cloudinary is not configured', {
      code: 'CLOUDINARY_NOT_CONFIGURED',
      metadata: {
        hint:
          'Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and ' +
          'CLOUDINARY_API_SECRET in the API environment.',
        missing: [
          cloudName === undefined ? 'CLOUDINARY_CLOUD_NAME' : null,
          apiKey === undefined ? 'CLOUDINARY_API_KEY' : null,
          apiSecret === undefined ? 'CLOUDINARY_API_SECRET' : null,
        ].filter((v): v is string => v !== null),
      },
    });
  }

  // ── Step 2: Validate resourceType ──
  //
  // The controller validates this via `validateBody` before reaching
  // the service, so this check catches the (currently theoretical)
  // case of a caller bypassing the middleware. It's cheap — one
  // `includes` on a three-element array — and it turns a class of
  // "produced a broken Cloudinary URL" bugs into a clear 422.
  if (
    !(ALLOWED_RESOURCE_TYPES as readonly string[]).includes(resourceType)
  ) {
    throw ApiError.unprocessableEntity(
      'Invalid resource type',
      [
        `resourceType must be one of: ${ALLOWED_RESOURCE_TYPES.join(', ')}`,
      ],
      { code: 'INVALID_RESOURCE_TYPE' },
    );
  }

  // ── Step 3: Build the signed params ──
  //
  // Only two params are signed: `folder` (which pins the upload to
  // our subfolder) and `timestamp` (which bounds the signature's
  // lifetime). Everything else the client sends — the file itself,
  // the api_key, the resource_type in the URL — is deliberately NOT
  // signed. See "THE CLOUDINARY SIGNATURE ALGORITHM" in the file
  // header for why these are the only two.
  const timestamp = Math.floor(Date.now() / 1000);
  const params = {
    folder,
    timestamp,
  } as const;

  // ── Step 4: Compute the signature ──
  const signature = computeSignature(params, apiSecret);

  // ── Step 5: Build the upload URL ──
  //
  // The resource type is part of the URL path, not a signed param.
  // Client POSTs the file to this exact URL.
  const uploadUrl = `https://api.cloudinary.com/v1_1/${cloudName}/${resourceType}/upload`;

  return {
    cloudName,
    apiKey,
    timestamp,
    signature,
    folder,
    uploadUrl,
    expiresAt: timestamp + SIGNATURE_TTL_SECONDS,
  };
}