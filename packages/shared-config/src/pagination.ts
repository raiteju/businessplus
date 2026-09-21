/**
 * Pagination defaults and helpers.
 *
 * Every list endpoint in the platform uses the same pagination
 * contract: `?page=1&pageSize=20&sortBy=createdAt&sortOrder=desc`.
 * These constants keep the defaults and limits consistent across
 * the API, and the helpers compute the derived values that every
 * list endpoint needs.
 */

import type { PaginationQuery, SortOrder } from '@businessplus/shared-types';

import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  DEFAULT_SORT_ORDER,
} from './constants';

/**
 * The list of fields the platform accepts as `sortBy`. Anything
 * outside this list is rejected by the API validator — this prevents
 * the classic NoSQL injection where a client sends `sortBy=$where`.
 */
export const ALLOWED_SORT_FIELDS: readonly string[] = [
  'createdAt',
  'updatedAt',
  'rating',
  'price',
  'name',
  'order',
  'expiresAt',
  'submittedAt',
  'awardedAt',
];

/**
 * Normalizes a raw pagination query into a safe, bounded shape.
 *
 * Clamps `page` to at least 1, clamps `pageSize` to `[1, MAX_PAGE_SIZE]`,
 * defaults to `DEFAULT_PAGE_SIZE` when unspecified, and falls back to
 * the provided `defaultSortBy` when the requested field is not in
 * `ALLOWED_SORT_FIELDS`.
 *
 * Returning a normalized object rather than throwing means list
 * endpoints can be permissive about input while remaining safe. A
 * client asking for `?pageSize=999999` gets 100 items, not an error.
 */
export function normalizePagination(
  query: PaginationQuery,
  defaultSortBy: string = 'createdAt',
): {
  readonly page: number;
  readonly pageSize: number;
  readonly skip: number;
  readonly limit: number;
  readonly sortBy: string;
  readonly sortOrder: SortOrder;
} {
  const page = Math.max(1, Math.floor(query.page ?? 1));

  const requestedPageSize = Math.floor(query.pageSize ?? DEFAULT_PAGE_SIZE);
  const pageSize = Math.min(
    Math.max(1, requestedPageSize),
    MAX_PAGE_SIZE,
  );

  const sortBy =
    query.sortBy && ALLOWED_SORT_FIELDS.includes(query.sortBy)
      ? query.sortBy
      : defaultSortBy;

  const sortOrder: SortOrder = query.sortOrder ?? DEFAULT_SORT_ORDER;

  return {
    page,
    pageSize,
    skip: (page - 1) * pageSize,
    limit: pageSize,
    sortBy,
    sortOrder,
  };
}

/**
 * Builds the standard pagination metadata block from a result set.
 *
 * Given the normalized page/pageSize and the total count of matching
 * documents, produces the `Paginated<T>` payload shape defined in
 * `@businessplus/shared-types`.
 */
export function buildPaginationMeta(
  page: number,
  pageSize: number,
  totalItems: number,
): {
  readonly page: number;
  readonly pageSize: number;
  readonly totalItems: number;
  readonly totalPages: number;
  readonly hasNextPage: boolean;
  readonly hasPrevPage: boolean;
} {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));

  return {
    page,
    pageSize,
    totalItems,
    totalPages,
    hasNextPage: page < totalPages,
    hasPrevPage: page > 1,
  };
}