/**
 * @businessplus/api — Zod validation middleware
 *
 * Bridges Zod schemas and Express request handling. Every route that
 * accepts user input declares a schema, and this middleware turns the
 * schema into a request-time guard.
 *
 * Three factories, one per request source:
 *
 *   validateBody(schema)    → parses + replaces req.body
 *   validateQuery(schema)   → parses + replaces req.query
 *   validateParams(schema)  → parses + replaces req.params
 *
 * Usage:
 *
 *   router.post(
 *     '/register',
 *     validateBody(registerSchema),
 *     asyncHandler(async (req, res) => { ... }),
 *   );
 *
 *   router.get(
 *     '/catalog/services/:slug',
 *     validateParams(serviceSlugParamSchema),
 *     asyncHandler(async (req, res) => { ... }),
 *   );
 *
 * Two behaviors, both essential — applied identically to all three
 * factories:
 *
 *   1. REJECT — on parse failure, calls next(ApiError.unprocessableEntity)
 *      with an array of per-field messages. errorHandler serializes it
 *      to the standard envelope:
 *        { success: false, data: null, message: 'Validation failed',
 *          errors: ['email: Invalid email address', ...] }
 *
 *   2. REPLACE — on parse success, overwrites the source property with
 *      the PARSED value. This is not just about types — Zod transforms
 *      (`.trim()`, `.toLowerCase()`, `.default()`) must actually apply.
 *      A schema declaring `email: z.string().toLowerCase()` that only
 *      validated without replacing would leave the raw `Foo@X.COM` in
 *      req.body.
 *
 * WHY A SHARED MIDDLEWARE AND NOT INLINE PARSING PER ROUTE
 *
 *   - One error format for the entire API. If we parsed inside each
 *     handler, every route would have its own `.parse()` try/catch,
 *     its own error-shape adaptation, and eventually its own drift.
 *   - Middleware ordering is explicit. `validateX` runs before the
 *     route handler and before `asyncHandler`'s catch, so validation
 *     failures take the same path as any other ApiError.
 *   - Testability. A schema is data; testing it is trivial. Inline
 *     parsing mixes validation logic with business logic, making both
 *     harder to test in isolation.
 *
 * WHAT THIS FILE DOES NOT DO
 *
 *   - Does not validate headers. Specialized middlewares (authenticate,
 *     idempotency) handle the headers they care about.
 *   - Does not coerce param types. Route params always arrive as
 *     strings; schemas that need a number (e.g. a page number that is
 *     a path segment) must use `z.coerce.number()` explicitly, same
 *     convention as validateQuery.
 */

import { ZodError, type ZodIssue, type ZodSchema } from 'zod';

import { ApiError } from '../core/ApiError';

import type { RequestHandler } from 'express';

// ─────────────────────────────────────────────────────────────────────────────
// Error formatting
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Convert a Zod issue array into an array of flat, client-safe strings.
 *
 * Format: `<field.path>: <message>`. The path is dot-joined for nested
 * errors (e.g. `address.city: Required`). A top-level error (no path)
 * renders without a prefix.
 *
 * Why strings and not the raw ZodIssue array:
 *   - ZodIssue includes `code`, `expected`, `received`, and other
 *     internals that leak implementation details. Clients only need
 *     to know which field failed and why.
 *   - The `errors` field in ApiErrorResponse is `readonly string[]`.
 *     Any richer shape would require widening that contract.
 */
function formatIssues(issues: readonly ZodIssue[]): string[] {
  return issues.map((issue) => {
    const path = issue.path.length > 0 ? issue.path.join('.') : '';
    if (path === '') {
      return issue.message;
    }
    return `${path}: ${issue.message}`;
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Middleware factories
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Validate and replace `req.body` using the given Zod schema.
 *
 * The schema is typed `ZodSchema` (not `ZodSchema<unknown>`) so that
 * callers can pass any object-shaped schema without generic gymnastics.
 * The output type is not propagated to `req.body` — TypeScript cannot
 * do that without augmenting Express's Request interface per route.
 * Handlers cast once:
 *
 *   const body = req.body as RegisterBody;
 *
 * ...which is a single, localized, verifiable cast in the handler body.
 *
 * @param schema the Zod schema to validate against
 */
export function validateBody(schema: ZodSchema): RequestHandler {
  return (req, _res, next): void => {
    const result = schema.safeParse(req.body);

    if (!result.success) {
      next(
        ApiError.unprocessableEntity(
          'Validation failed',
          formatIssues(result.error.issues),
          {
            code: 'VALIDATION_FAILED',
            metadata: {
              method: req.method,
              path: req.originalUrl,
              source: 'body',
              issueCount: result.error.issues.length,
            },
          },
        ),
      );
      return;
    }

    // Replace, not merge. Zod's transforms and defaults must actually
    // apply. Assigning to req.body is safe because Express's body-parser
    // created it as a mutable object in the first place.
    req.body = result.data;
    next();
  };
}

/**
 * Validate `req.query` and replace it with the parsed value.
 *
 * Query params arrive as strings (or arrays of strings) from the URL.
 * Zod schemas for query typically use `z.coerce.number()` to convert
 * `?page=2` -> 2 before validation. See `shared/config/pagination.ts`
 * for the canonical example.
 *
 * Express 4 makes `req.query` a writable property. Replacing it is
 * safe; downstream handlers see the parsed/coerced values. Note that
 * `req.query` is `ParsedQs` which types as `[key: string]: unknown` —
 * the cast back to `typeof req.query` preserves that shape.
 */
export function validateQuery(schema: ZodSchema): RequestHandler {
  return (req, _res, next): void => {
    const result = schema.safeParse(req.query);

    if (!result.success) {
      next(
        ApiError.unprocessableEntity(
          'Invalid query parameters',
          formatIssues(result.error.issues),
          {
            code: 'QUERY_VALIDATION_FAILED',
            metadata: {
              method: req.method,
              path: req.originalUrl,
              source: 'query',
              issueCount: result.error.issues.length,
            },
          },
        ),
      );
      return;
    }

    req.query = result.data as typeof req.query;
    next();
  };
}

/**
 * Validate `req.params` and replace it with the parsed value.
 *
 * Route params are the segments Express matched from the URL pattern
 * (`:slug`, `:id`, `:itemId`). They arrive as strings, always. A schema
 * that needs a number must use `z.coerce.number()`, same convention as
 * query.
 *
 * This factory is what makes slug-format validation possible in a
 * middleware layer instead of inline in each handler. Without it, the
 * controller would have to call `.parse()` manually — which is exactly
 * the drift-prone pattern `validate.ts` exists to prevent.
 *
 * Express 4 types `req.params` as `ParamsDictionary` (a string map).
 * Replacing it with the parsed object — which must be an object whose
 * fields are all defined by the schema — is safe and consistent with
 * how the framework treats it.
 */
export function validateParams(schema: ZodSchema): RequestHandler {
  return (req, _res, next): void => {
    const result = schema.safeParse(req.params);

    if (!result.success) {
      next(
        ApiError.unprocessableEntity(
          'Invalid path parameters',
          formatIssues(result.error.issues),
          {
            code: 'PARAMS_VALIDATION_FAILED',
            metadata: {
              method: req.method,
              path: req.originalUrl,
              source: 'params',
              issueCount: result.error.issues.length,
            },
          },
        ),
      );
      return;
    }

    req.params = result.data as typeof req.params;
    next();
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Type helper for route handlers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Extract the inferred output type from a Zod schema. Handlers use this
 * to cast `req.body` after validation:
 *
 *   const body = req.body as InferBody<typeof registerSchema>;
 *
 * Equivalent to `z.infer<T>` but available without importing zod in the
 * route file — a small ergonomic win and a signal that the type came
 * from a schema.
 */
export type InferBody<T extends ZodSchema> = T extends ZodSchema<infer U> ? U : never;

// ─────────────────────────────────────────────────────────────────────────────
// Re-export for convenience
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Re-exported so route files can catch Zod errors explicitly if they
 * ever need to — e.g. a service that calls `schema.parse()` internally
 * for a nested object. The middleware itself catches and converts to
 * ApiError; this export is for the edge cases outside middleware.
 */
export { ZodError };