/**
 * @businessplus/api — upload controller (HTTP layer)
 *
 * The single HTTP entry point for the upload module. Translates the
 * incoming request into a call to `upload.service.ts` and shapes the
 * response envelope.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY A CONTROLLER EXISTS HERE (AND WHAT IT DOES NOT DO)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The cart module skipped a controller — its routes imported service
 *   functions directly because the "translate request → service call"
 *   step was trivial enough to inline. This module keeps the
 *   separation for three reasons:
 *
 *     1. `signUpload` is SYNCHRONOUS — the controller wraps it in the
 *        standard async handler shape so the route table looks
 *        uniform with every other module.
 *
 *     2. The body validation is a small surface we want declared in
 *        one obvious place (the `signUploadSchema` below), not
 *        smeared across a route file.
 *
 *     3. The response is a NON-2xx-DEFAULT envelope — "the endpoint
 *        succeeded" is a 200 with a signed payload, not a 201 with a
 *        resource URL. Making that explicit in a controller keeps
 *        the semantics visible; a route file that inlined the call
 *        would obscure it.
 *
 *   What this file does NOT do:
 *
 *     - No auth check. The route mounts `authenticate` before this
 *       handler runs. Controllers stay auth-agnostic; the middleware
 *       chain is the enforcement boundary.
 *
 *     - No role check. There is no `authorize('customer')` gate
 *       because attachments are a cross-role concern — a customer
 *       may attach to a quote request, and (future) a provider may
 *       attach to a quotation or a verification submission. The
 *       route enforces "signed-in" and that's all we need.
 *
 *     - No signature math. That's `upload.service.ts`. Controllers
 *       never hold business logic.
 *
 * ═════════════════════════════════════════════════════════════════════
 * VALIDATION — WHY THE ZOD SCHEMA LIVES HERE, NOT IN A SHARED FILE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The request body is a single field: `{ resourceType }`. Three
 *   possible values. Inlining the schema in this file:
 *
 *     - Keeps the "what does this endpoint accept?" question
 *       answerable in one read of the controller.
 *     - Avoids the pattern of every controller importing its
 *       validation schema from a shared module — which works fine
 *       until two endpoints accept similar-shaped bodies and the
 *       shared schema grows conditionals.
 *
 *   When the body grows (e.g. an optional `uploadPreset` override),
 *   this schema is still local. If it ever needs to be reused by a
 *   second endpoint, THAT is the moment to extract.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ERROR SHAPES — DELEGATED TO THE SERVICE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `signUpload` throws `ApiError` on the two failure modes
 *   (`CLOUDINARY_NOT_CONFIGURED` 500, `INVALID_RESOURCE_TYPE` 422).
 *   The controller does NOT catch them — the global `errorHandler`
 *   middleware converts every `ApiError` into the standard failure
 *   envelope. Catching and re-shaping here would duplicate that
 *   logic and produce a controller that drifts from the codebase's
 *   error contract.
 *
 *   This is the same discipline every other module follows: throw
 *   `ApiError` in the service, let the middleware render it.
 *
 * ═════════════════════════════════════════════════════════════════════
 * RESPONSE SHAPE — 200 WITH DATA, NOT 201 WITH A LOCATION
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The endpoint does not create a resource. It returns a signature
 *   — a short-lived piece of data the client uses to upload elsewhere.
 *   There is no resource URL, no `Location` header, no representation
 *   of a thing that exists server-side.
 *
 *   The correct HTTP verb is POST (the operation has side-effect-free
 *   but non-idempotent semantics — the returned timestamp changes on
 *   every call, and Cloudinary will accept each signature
 *   independently). The correct status is 200. Using 201 would imply
 *   a resource was created, which is false.
 */

import type { Request, Response } from 'express';
import { z } from 'zod';

import { ApiError } from '../../shared/core/ApiError';
import { requireAuth } from '../../shared/middleware/authenticate';
import { asyncHandler } from '../../shared/core/asyncHandler';
import { sendSuccess } from '../../shared/core/ApiResponse';

import { signUpload, type CloudinaryResourceType } from './upload.service';

// ─────────────────────────────────────────────────────────────────────────────
// Validation schema
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Body schema for `POST /uploads/sign`.
 *
 * A single required field: `resourceType`, one of the three Cloudinary
 * categories. The enum is hardcoded here (rather than imported from
 * `upload.service.ts`'s `ALLOWED_RESOURCE_TYPES`) because:
 *
 *   - Zod schemas are part of the request contract; service constants
 *     are part of the domain model. Coupling them means a service
 *     refactor silently changes what the API accepts.
 *
 *   - The service's guard is a second line of defense — the schema
 *     rejects the value before the handler runs; the service guards
 *     against a caller that bypasses middleware (tests, internal
 *     callers). Both layers exist, they just don't share the
 *     literal. If the values change, both files change together.
 *
 *   The three values match Cloudinary's resource_type URL segments:
 *   `.../v1_1/{cloud}/image/upload`, `.../video/upload`,
 *   `.../raw/upload`. See `upload.service.ts` "RESOURCE TYPE" for
 *   the full mapping rationale.
 */
const signUploadSchema = z.object({
  resourceType: z.enum(['image', 'video', 'raw'], {
    errorMap: () => ({
      message: 'resourceType must be one of: image, video, raw',
    }),
  }),
});

/**
 * The inferred body type. Used to narrow `req.body` inside the
 * handler after `validateBody(signUploadSchema)` has run — the
 * middleware replaces the raw body with the parsed result, so the
 * values are already narrowed at runtime. The cast inside the
 * handler is a TypeScript formality; the runtime guarantee comes
 * from the validation middleware.
 */
type SignUploadBody = z.infer<typeof signUploadSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Handlers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * `POST /uploads/sign` — generate a signed upload request.
 *
 * Request body: `{ resourceType: 'image' | 'video' | 'raw' }`
 *
 * Response (200): the `SignUploadResult` payload from the service,
 * wrapped in the standard success envelope.
 *
 * Auth: the route mounts `authenticate` before this handler — a
 * signed-out visitor cannot obtain signatures. No `authorize` gate
 * because uploads are a cross-role capability (customer attachments
 * today; provider documents in a future slice).
 */
export const signUploadHandler = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    // `validateBody(signUploadSchema)` on the route has already run,
    // so `req.body` is guaranteed to have a `resourceType` of the
    // correct literal type. The cast is needed only because Express's
    // `req.body` is typed `any` — we narrow it to the schema's shape
    // so the compiler can check the call into the service.
    const body = req.body as SignUploadBody;
    const resourceType: CloudinaryResourceType = body.resourceType;
    const user = requireAuth(req);

    // No `await` — `signUpload` is synchronous (see its file header
    // "WHY THE SERVICE IS SYNCHRONOUS"). The `async` wrapper is what
    // makes this controller match the shape every other controller
    // in the codebase uses, and what lets `asyncHandler` catch any
    // synchronous throw (its try/catch wraps the whole body).
    const result = signUpload(resourceType, user.userId);

    sendSuccess(res, result, 'Upload signature generated');
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Exports for the route layer
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The validation schema, exported so `upload.routes.ts` can pass it
 * to `validateBody`. The controller owns the schema (see the file
 * header "VALIDATION"), the route consumes it.
 *
 * Not the default export because the routes file also needs
 * `signUploadHandler` — two named exports keep the wiring explicit.
 */
export { signUploadSchema };

/**
 * `ApiError` is imported for two reasons even though the handler
 * doesn't reference it directly:
 *
 *   1. It documents the error contract at the top of the file (the
 *      reader sees that `signUpload` throws, and that the throw is
 *      handled by middleware — not by this controller).
 *
 *   2. It guarantees the import is present the moment a future
 *      revision adds a controller-level check (e.g. a rate-limit
 *      gate that returns 429). Deleting an unused import only to
 *      re-add it two slices later churns the git history for no
 *      benefit.
 *
 * The `void` statement satisfies `noUnusedLocals` without altering
 * the runtime behavior. When the import gains a real usage, delete
 * the line.
 */
void ApiError;