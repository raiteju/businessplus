/**
 * Standard API response contracts.
 *
 * Every HTTP response from the BusinessPlus API — success or failure —
 * uses one of these envelopes. This makes the client-side handling
 * completely uniform: check `success`, branch to `data` or `errors`.
 *
 * Envelope shape (locked at the architecture level):
 *   { success: boolean, data: T, message: string, errors?: string[] }
 */

// ─────────────────────────────────────────────────────────────
// Success envelope
// ─────────────────────────────────────────────────────────────

/**
 * Standard success response envelope.
 *
 * @typeParam T - The shape of the payload inside `data`.
 */
export interface ApiSuccessResponse<T> {
  readonly success: true;
  readonly data: T;
  readonly message: string;
  readonly errors?: never;
}

// ─────────────────────────────────────────────────────────────
// Error envelope
// ─────────────────────────────────────────────────────────────

/**
 * Standard error response envelope.
 *
 * `errors` is optional — some failures are a single-string message
 * (e.g. "Not found"), while validation failures return an array of
 * per-field errors.
 */
export interface ApiErrorResponse {
  readonly success: false;
  readonly data: null;
  readonly message: string;
  readonly errors?: readonly string[];
}

// ─────────────────────────────────────────────────────────────
// Discriminated union of both envelopes
// ─────────────────────────────────────────────────────────────

/**
 * The union every controller must return.
 *
 * Because `success` is a literal `true` or `false` in each branch,
 * TypeScript narrows automatically:
 *
 * ```ts
 * const res: ApiResponse<User> = await fetchUser();
 * if (res.success) {
 *   res.data.email;   // ✅ User
 * } else {
 *   res.errors;       // ✅ string[] | undefined
 * }
 * ```
 */
export type ApiResponse<T> = ApiSuccessResponse<T> | ApiErrorResponse;

// ─────────────────────────────────────────────────────────────
// Pagination
// ─────────────────────────────────────────────────────────────

/**
 * Sort direction used across every list endpoint.
 */
export type SortOrder = 'asc' | 'desc';

/**
 * The canonical query-string shape for any paginated list endpoint.
 *
 * All list routes (`/services`, `/quotations`, `/reviews`, ...) accept
 * these three query params and nothing else for pagination/sorting.
 */
export interface PaginationQuery {
  /**
   * 1-indexed page number. Defaults to `1`.
   */
  readonly page?: number;

  /**
   * Items per page. Clamped server-side between 1 and `MAX_PAGE_SIZE`.
   */
  readonly pageSize?: number;

  /**
   * Field name to sort by. Whitelisted per route.
   */
  readonly sortBy?: string;

  /**
   * Sort direction. Defaults to `desc` (newest first) on most routes.
   */
  readonly sortOrder?: SortOrder;
}

/**
 * The paginated payload shape returned inside `ApiSuccessResponse.data`.
 *
 * Example response:
 * ```json
 * {
 *   "success": true,
 *   "message": "Services fetched",
 *   "data": {
 *     "items": [ /* ... *\/ ],
 *     "page": 1,
 *     "pageSize": 20,
 *     "totalItems": 143,
 *     "totalPages": 8,
 *     "hasNextPage": true,
 *     "hasPrevPage": false
 *   }
 * }
 * ```
 */
export interface Paginated<T> {
  readonly items: readonly T[];
  readonly page: number;
  readonly pageSize: number;
  readonly totalItems: number;
  readonly totalPages: number;
  readonly hasNextPage: boolean;
  readonly hasPrevPage: boolean;
}

// ─────────────────────────────────────────────────────────────
// Empty-payload helper
// ─────────────────────────────────────────────────────────────

/**
 * Represents a successful response with no meaningful payload —
 * used for DELETE operations or fire-and-forget actions.
 *
 * Controllers should return `ApiResponse<EmptyPayload>` in those cases
 * rather than inventing ad-hoc `{ deleted: true }` shapes.
 */
export type EmptyPayload = Record<string, never>;