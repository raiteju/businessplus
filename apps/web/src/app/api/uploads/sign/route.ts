/**
 * @businessplus/web - uploads signature proxy Route Handler
 *
 * Bridges the Client Component AttachmentUpload to the API's
 * authenticated /uploads/sign endpoint. The browser POSTs a resource
 * type here; this handler reads the auth cookie from the incoming
 * request, calls the API with authedApiFetch, and returns the
 * signature response verbatim.
 *
 * WHY A ROUTE HANDLER, NOT A SERVER ACTION
 *
 * Server Actions are the API for authenticated writes originated
 * from our own Client Components. This endpoint is a read - it
 * returns a short-lived signature and has no server-side side
 * effects. It fits the Route Handler pattern.
 *
 * Route Handlers are the documented boundary for Client Components
 * that need authenticated access to the API. The lib/api.ts file
 * states it explicitly: a Client Component that needs to call an
 * authenticated endpoint goes through a Route Handler in the
 * app/api/<segment>/route.ts file. Same applies to reads that
 * require the httpOnly cookie.
 *
 * A Server Action would need to wrap the response in a
 * discriminated union because Server Actions cannot throw raw
 * HTTP statuses across the boundary. A Route Handler just returns
 * the JSON with the correct status code, which is what the client
 * wants - the signature is short-lived and the client's error
 * handling is based on HTTP semantics.
 *
 * WHY authedApiFetch AND NOT apiFetch
 *
 * authedApiFetch reads the bp_access cookie from the incoming
 * request via next/headers and attaches it as a Bearer token. That
 * cookie is httpOnly, so the browser cannot read it - but the
 * Route Handler runs on the Next.js server, where cookies() works
 * normally.
 *
 * On a 401 from the API, authedApiFetch attempts a silent refresh
 * (see lib/api.ts). Route Handlers are a cookie-writable context,
 * so the refresh succeeds and the original request is retried
 * transparently. The client never sees the 401.
 *
 * REQUEST BODY VALIDATION
 *
 * The body is expected to be an object with a string field named
 * resourceType whose value is one of: image, video, raw. The API's
 * controller validates this again - the API is the authoritative
 * validator.
 *
 * This handler does a light precheck (does the body parse as JSON,
 * is resourceType present and a string?) so obvious garbage fails
 * here with a 400 rather than round-tripping to the API for a 422.
 * It does NOT check the value against the enum - that is the API's
 * job, and duplicating the enum here creates a second source of
 * truth that can drift.
 *
 * RESPONSE SHAPE
 *
 * Success returns a 200 with the exact SignUploadResult from the
 * API. The client reads the data field for the signature fields.
 *
 * Failure: the API's ApiError maps to a status code - 401 for auth
 * failures, 422 for validation, 500 for CLOUDINARY_NOT_CONFIGURED.
 * This handler forwards the status and message verbatim, so the
 * client sees the same failure semantics it would see from a direct
 * API call.
 *
 * We do NOT re-shape failures into a Web-side envelope. Doing so
 * would lose the API's error code (like CLOUDINARY_NOT_CONFIGURED)
 * which the client UI uses to render a specific message.
 *
 * FILE PLACEMENT
 *
 * Route Handlers live under app/api and the path segments map
 * directly to the URL: the route.ts file under
 * app/api/uploads/sign maps to POST /api/uploads/sign. The Web
 * app's URL namespace is distinct from the API's. They never
 * collide because they are different origins in production.
 */

import { NextResponse, type NextRequest } from 'next/server';

import { ApiError, authedApiFetch } from '../../../../lib/api';

// -----------------------------------------------------------------------------
// Types - request shape
// -----------------------------------------------------------------------------

/**
 * What we forward to the API. Structural only - the API owns the
 * authoritative enum validation.
 */
interface SignUploadRequestBody {
  readonly resourceType: unknown;
}

// -----------------------------------------------------------------------------
// Route Handler
// -----------------------------------------------------------------------------

/**
 * POST /api/uploads/sign - proxy to the API's signature endpoint.
 *
 * Called by lib/cloudinary.ts requestUploadSignature, which the
 * AttachmentUpload Client Component consumes.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  // Step 1 - parse body
  let body: SignUploadRequestBody;
  try {
    body = (await request.json()) as SignUploadRequestBody;
  } catch {
    return NextResponse.json(
      {
        success: false,
        data: null,
        message: 'Invalid JSON in request body',
      },
      { status: 400 },
    );
  }

  // Step 2 - light structural precheck
  if (
    body === null ||
    typeof body !== 'object' ||
    typeof body.resourceType !== 'string' ||
    body.resourceType.length === 0
  ) {
    return NextResponse.json(
      {
        success: false,
        data: null,
        message: 'resourceType is required',
      },
      { status: 400 },
    );
  }

  // Step 3 - forward to the API
  try {
    const result = await authedApiFetch<unknown>('/uploads/sign', {
      method: 'POST',
      body: { resourceType: body.resourceType },
    });

    return NextResponse.json(
      {
        success: true,
        data: result,
        message: 'Upload signature generated',
      },
      { status: 200 },
    );
  } catch (err) {
    // Step 4 - translate ApiError into an HTTP response
    if (err instanceof ApiError) {
      return NextResponse.json(
        {
          success: false,
          data: null,
          message: err.message,
          ...(err.errors !== undefined ? { errors: err.errors } : {}),
        },
        { status: err.status > 0 ? err.status : 500 },
      );
    }

    return NextResponse.json(
      {
        success: false,
        data: null,
        message: 'Upload signature request failed',
      },
      { status: 500 },
    );
  }
}