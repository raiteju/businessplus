/**
 * @businessplus/web - Cloudinary upload primitive
 *
 * Takes a browser File object and returns the resulting Cloudinary
 * asset identity. Encapsulates the three-step flow (fetch signature
 * -> POST file to Cloudinary -> return identity fields) so callers
 * only see a single function.
 *
 * THREE-STEP FLOW
 *
 * Step 1: ask our API for a signature.
 *
 *   POST /api/uploads/sign  (Web app proxy Route Handler)
 *     -> reads the auth cookie, calls the API's /uploads/sign
 *     -> returns { cloudName, apiKey, timestamp, signature,
 *                  folder, uploadUrl, expiresAt }
 *
 * Step 2: POST the file directly to Cloudinary.
 *
 *   POST {uploadUrl}  (Cloudinary CDN)
 *     multipart/form-data body:
 *       file       = the File object
 *       api_key    = apiKey from step 1
 *       timestamp  = timestamp from step 1
 *       signature  = signature from step 1
 *       folder     = folder from step 1
 *
 *   Cloudinary re-derives the SHA-1 signature from the fields it
 *   received (sorted, excluding file/api_key/resource_type) plus its
 *   copy of our API secret, then compares. All four fields above must
 *   be sent verbatim or the signature check fails.
 *
 * Step 3: return the asset identity.
 *
 *   Cloudinary's response carries many fields. We surface the six
 *   that `RecordUploadBody` (in shared-types) requires:
 *     public_id          -> publicId
 *     secure_url         -> secureUrl
 *     resource_type      -> resourceType (from the local MIME mapping,
 *                           not the response -- see below)
 *     bytes              -> bytes
 *     format             -> format
 *     original_filename  -> originalName
 *
 * WHY THE FILE NEVER TOUCHES OUR API
 *
 *   The client uploads directly to Cloudinary's CDN. Our API only
 *   signs. See upload.service.ts's header on the API side for the
 *   full reasoning (Vercel body-size caps, latency, cost).
 *
 * WHY fetch AND NOT XMLHttpRequest
 *
 *   fetch cannot report upload progress. XMLHttpRequest can. For
 *   launch, we don't show a progress bar, so fetch is simpler.
 *   When the design calls for per-file progress, swap to XHR and
 *   add an onProgress callback - that is a localized change to this
 *   file.
 *
 * WHY A DISCRIMINATED UNION RETURN
 *
 *   Same shape as the Server Actions in lib/actions/*. The caller
 *   branches on result.success. On failure, result.code carries a
 *   stable identifier (SIGNATURE_FAILED, UPLOAD_REJECTED, NETWORK,
 *   etc.) that the UI can map to specific messaging.
 *
 * ---------------------------------------------------------------------
 * WHY UploadSuccess CARRIES SIX FIELDS (PREVIOUSLY THREE)
 * ---------------------------------------------------------------------
 *
 *   A previous revision returned only `publicId` and `secureUrl`,
 *   on the reasoning that "callers only need these two fields
 *   today". That was true for a caller that read the URL and
 *   discarded the identity -- but the SERVICE MEDIA MANAGER needs
 *   the identity, because it registers the asset with
 *   `POST /uploads/record`, whose body contract
 *   (`RecordUploadBody` in shared-types) requires bytes, format,
 *   and originalName in addition to publicId / secureUrl /
 *   resourceType.
 *
 *   The three additional fields come free in Cloudinary's response
 *   -- they were simply not being read. Widening `UploadSuccess`
 *   costs nothing on the wire and removes the need for callers to
 *   reconstruct bytes/format/originalName from the File object
 *   (which they could do, but would risk disagreement with what
 *   Cloudinary actually stored -- e.g. Cloudinary reports `bytes`
 *   after any server-side processing).
 *
 *   `resourceType` is set from the LOCAL MIME-to-resource-type
 *   mapping, not from the response. The two always agree (Cloudinary
 *   validates it), but the local value is what we requested, so it
 *   is the authoritative statement of the caller's intent.
 *
 * MIME TO RESOURCE TYPE
 *
 *   Cloudinary groups uploads into three resource types: image,
 *   video, raw. This file maps the File's MIME type to one of the
 *   three. Unknown MIME types default to image - the most common
 *   case, and Cloudinary rejects files that don't match their
 *   declared resource type, so a miscategorized file fails loudly
 *   rather than landing somewhere wrong.
 */

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

/**
 * The three Cloudinary resource types. Mirrors the API-side enum in
 * upload.service.ts. Duplicated rather than imported because the
 * shared-types package does not currently export this union, and
 * adding it there for a single consumer is premature.
 */
export type CloudinaryResourceType = 'image' | 'video' | 'raw';

/**
 * Success branch. The six fields together are a superset of
 * `RecordUploadBody` from `@businessplus/shared-types` -- a caller
 * that wants to register the asset with `POST /uploads/record`
 * forwards them directly.
 *
 * See "WHY UploadSuccess CARRIES SIX FIELDS" in the file header for
 * the reasoning behind the widening.
 */
export interface UploadSuccess {
  readonly success: true;
  readonly publicId: string;
  readonly secureUrl: string;
  readonly resourceType: CloudinaryResourceType;
  readonly bytes: number;
  readonly format: string;
  readonly originalName: string;
}

/**
 * Failure branch. `code` is the stable machine-readable identifier.
 * `message` is human-readable and safe to display.
 */
export interface UploadFailure {
  readonly success: false;
  readonly code:
    | 'SIGNATURE_FAILED'
    | 'UPLOAD_REJECTED'
    | 'NETWORK'
    | 'INVALID_FILE';
  readonly message: string;
}

export type UploadResult = UploadSuccess | UploadFailure;

/**
 * The signature response shape from POST /api/uploads/sign. Matches
 * the API-side SignUploadResult interface.
 */
interface SignatureResponse {
  readonly cloudName: string;
  readonly apiKey: string;
  readonly timestamp: number;
  readonly signature: string;
  readonly folder: string;
  readonly uploadUrl: string;
  readonly expiresAt: number;
}

/**
 * The subset of Cloudinary's upload response we read. The full
 * response carries additional fields we do not need (dimensions,
 * ETag, version, etc.). The three metadata fields are declared
 * `unknown` here and validated before use -- Cloudinary's response
 * shape is stable but not contractually ours, so we read defensively
 * and fall back to the local File when a field is missing.
 */
interface CloudinaryUploadResponse {
  readonly public_id?: unknown;
  readonly secure_url?: unknown;
  readonly bytes?: unknown;
  readonly format?: unknown;
  readonly original_filename?: unknown;
}

// -----------------------------------------------------------------------------
// Module-private helpers
// -----------------------------------------------------------------------------

/**
 * Map a File's MIME type to a Cloudinary resource type.
 *
 * Rules:
 *   image/*                    -> image
 *   video/*                    -> video
 *   application/pdf            -> raw
 *   application/msword         -> raw
 *   application/vnd.*          -> raw  (docx, xlsx, pptx, etc.)
 *   text/*                     -> raw
 *   application/zip            -> raw
 *   anything else              -> image (fallback)
 *
 * The fallback is deliberate. If a new MIME type appears in the
 * wild and we default to raw, an image would be stored without
 * Cloudinary's image transformations. Defaulting to image gives the
 * better failure mode: Cloudinary rejects the upload, the caller
 * sees a clear error, and we learn about the MIME type.
 */
function resourceTypeFor(file: File): CloudinaryResourceType {
  const mime = file.type.toLowerCase();

  if (mime.startsWith('image/')) {
    return 'image';
  }
  if (mime.startsWith('video/')) {
    return 'video';
  }
  if (
    mime === 'application/pdf' ||
    mime === 'application/msword' ||
    mime === 'application/zip' ||
    mime.startsWith('application/vnd.') ||
    mime.startsWith('text/')
  ) {
    return 'raw';
  }

  return 'image';
}

/**
 * Extract a human-readable message from a fetch failure. Bounded to
 * a short string so error UI doesn't render a paragraph.
 */
function describeError(err: unknown): string {
  if (err instanceof Error) {
    return err.message.slice(0, 200);
  }
  if (typeof err === 'string') {
    return err.slice(0, 200);
  }
  return 'unknown error';
}

/**
 * Derive a format token from the file's name as a fallback when
 * Cloudinary's response omits `format`. Returns the lowercased
 * extension without the leading dot, or 'unknown' when the file
 * has no extension.
 *
 * The fallback is rarely exercised -- Cloudinary always reports a
 * format for successfully-uploaded assets -- but the contract
 * requires a non-empty string, so we never pass undefined through.
 */
function formatFromName(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) {
    return 'unknown';
  }
  return name.slice(dot + 1).toLowerCase();
}

// -----------------------------------------------------------------------------
// Signature fetch
// -----------------------------------------------------------------------------

/**
 * Ask the Web app's proxy Route Handler for a signed upload request.
 *
 * The Route Handler runs on the Next.js server, reads the httpOnly
 * bp_access cookie, calls the API's /uploads/sign, and returns the
 * signature to us. From the browser, this is a same-origin POST to
 * /api/uploads/sign.
 *
 * Returns null on failure rather than throwing - the caller treats
 * every failure mode the same way.
 */
async function requestSignature(
  resourceType: CloudinaryResourceType,
): Promise<SignatureResponse | null> {
  let response: Response;
  try {
    response = await fetch('/api/uploads/sign', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ resourceType }),
    });
  } catch {
    return null;
  }

  if (!response.ok) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    return null;
  }

  if (
    parsed === null ||
    typeof parsed !== 'object' ||
    !('success' in parsed) ||
    (parsed as { success: unknown }).success !== true ||
    !('data' in parsed)
  ) {
    return null;
  }

  const data = (parsed as { data: unknown }).data;
  if (data === null || typeof data !== 'object') {
    return null;
  }

  const d = data as Partial<SignatureResponse>;
  if (
    typeof d.cloudName !== 'string' ||
    typeof d.apiKey !== 'string' ||
    typeof d.timestamp !== 'number' ||
    typeof d.signature !== 'string' ||
    typeof d.folder !== 'string' ||
    typeof d.uploadUrl !== 'string'
  ) {
    return null;
  }

  return {
    cloudName: d.cloudName,
    apiKey: d.apiKey,
    timestamp: d.timestamp,
    signature: d.signature,
    folder: d.folder,
    uploadUrl: d.uploadUrl,
    expiresAt: typeof d.expiresAt === 'number' ? d.expiresAt : 0,
  };
}

// -----------------------------------------------------------------------------
// Public API
// -----------------------------------------------------------------------------

/**
 * Upload a single File to Cloudinary.
 *
 * On success, returns the asset's identity: `publicId`, `secureUrl`,
 * `resourceType`, `bytes`, `format`, and `originalName`. The six
 * fields together are a superset of `RecordUploadBody` from
 * `@businessplus/shared-types` -- a caller that wants to register
 * the asset with `POST /uploads/record` can forward them directly.
 *
 * Never throws - every failure mode is returned as a discriminated
 * union with a stable code. The caller decides how to render it.
 */
export async function uploadToCloudinary(file: File): Promise<UploadResult> {
  // Guard against a zero-byte or missing file before we spend a
  // network round-trip on it.
  if (file.size === 0) {
    return {
      success: false,
      code: 'INVALID_FILE',
      message: 'The selected file is empty.',
    };
  }

  const resourceType = resourceTypeFor(file);

  // Step 1 - fetch a signature.
  const signature = await requestSignature(resourceType);
  if (signature === null) {
    return {
      success: false,
      code: 'SIGNATURE_FAILED',
      message: 'Could not authorize the upload. Please try again.',
    };
  }

  // Step 2 - POST the file directly to Cloudinary.
  //
  // All four auth fields are sent verbatim from the signature
  // response. Cloudinary re-derives the SHA-1 signature server-side
  // and compares - any mismatch returns a 401.
  const formData = new FormData();
  formData.append('file', file);
  formData.append('api_key', signature.apiKey);
  formData.append('timestamp', String(signature.timestamp));
  formData.append('signature', signature.signature);
  formData.append('folder', signature.folder);

  let uploadResponse: Response;
  try {
    uploadResponse = await fetch(signature.uploadUrl, {
      method: 'POST',
      body: formData,
    });
  } catch (err) {
    return {
      success: false,
      code: 'NETWORK',
      message: `Upload failed: ${describeError(err)}`,
    };
  }

  if (!uploadResponse.ok) {
    // Try to surface a specific error from Cloudinary's response
    // body. Their error responses carry a human-readable message
    // we can pass through, but the shape is undocumented - guard
    // against malformed JSON.
    let message = 'Upload rejected by the storage service.';
    try {
      const errBody: unknown = await uploadResponse.json();
      if (
        errBody !== null &&
        typeof errBody === 'object' &&
        'error' in errBody
      ) {
        const e = (errBody as { error: unknown }).error;
        if (e !== null && typeof e === 'object' && 'message' in e) {
          const m = (e as { message: unknown }).message;
          if (typeof m === 'string' && m.length > 0) {
            message = m;
          }
        }
      }
    } catch {
      // Keep the generic message.
    }
    return {
      success: false,
      code: 'UPLOAD_REJECTED',
      message,
    };
  }

  // Step 3 - parse the response and extract the asset identity.
  let parsed: CloudinaryUploadResponse;
  try {
    parsed = (await uploadResponse.json()) as CloudinaryUploadResponse;
  } catch {
    return {
      success: false,
      code: 'UPLOAD_REJECTED',
      message: 'Upload succeeded but the response could not be read.',
    };
  }

  if (
    typeof parsed.public_id !== 'string' ||
    parsed.public_id.length === 0 ||
    typeof parsed.secure_url !== 'string' ||
    parsed.secure_url.length === 0
  ) {
    return {
      success: false,
      code: 'UPLOAD_REJECTED',
      message: 'Upload succeeded but the response was missing required fields.',
    };
  }

  // Metadata fields -- read from the response, fall back to the
  // local File. Cloudinary always reports all three for a
  // successful upload; the fallbacks exist so a future Cloudinary
  // API change that drops a field produces a degraded-but-valid
  // record rather than a rejection.
  const bytes =
    typeof parsed.bytes === 'number' && parsed.bytes >= 0
      ? parsed.bytes
      : file.size;

  const format =
    typeof parsed.format === 'string' && parsed.format.length > 0
      ? parsed.format
      : formatFromName(file.name);

  const originalName =
    typeof parsed.original_filename === 'string' &&
    parsed.original_filename.length > 0
      ? parsed.original_filename
      : file.name;

  return {
    success: true,
    publicId: parsed.public_id,
    secureUrl: parsed.secure_url,
    resourceType,
    bytes,
    format,
    originalName,
  };
}