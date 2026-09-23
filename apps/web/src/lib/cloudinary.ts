/**
 * @businessplus/web - Cloudinary upload primitive
 *
 * Takes a browser File object and returns the resulting Cloudinary
 * public_id. Encapsulates the three-step flow (fetch signature ->
 * POST file to Cloudinary -> return public_id) so callers only see
 * a single function.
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
 * Step 3: return the public_id and secure_url.
 *
 *   Cloudinary's response carries many fields. We surface two:
 *     public_id   - the identifier to send to our API
 *     secure_url  - the CDN URL for immediate preview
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
 *   Throwing would work too, but the codebase has settled on
 *   discriminated unions at the boundary between a helper and its
 *   caller - consistency reduces cognitive load.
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
 * Success branch. Callers only need these two fields today; future
 * features can widen the return shape without breaking existing
 * callers because they destructure only what they use.
 */
export interface UploadSuccess {
  readonly success: true;
  readonly publicId: string;
  readonly secureUrl: string;
  readonly resourceType: CloudinaryResourceType;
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
 * response carries format, bytes, dimensions, and more; we only
 * need the identity of the uploaded asset.
 */
interface CloudinaryUploadResponse {
  readonly public_id?: unknown;
  readonly secure_url?: unknown;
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
 * On success, returns the asset's public_id and secure_url. The
 * caller sends the public_id to whichever API endpoint accepts
 * attachments (POST /cart/items, PATCH /cart/items/:id, or
 * POST /quote-requests if attachments are added to the submit form
 * later).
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

  // Step 3 - parse the response and extract identity fields.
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

  return {
    success: true,
    publicId: parsed.public_id,
    secureUrl: parsed.secure_url,
    resourceType,
  };
}