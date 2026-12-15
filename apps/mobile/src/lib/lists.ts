/**
 * The API returns lists either as a bare array or wrapped, e.g.
 * `{ categories: [...] }` or `{ items: [...] }`. Same handling as the website.
 */
export function extractList<T>(payload: unknown, key: string): T[] {
  if (Array.isArray(payload)) return payload as T[];
  if (payload !== null && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    for (const candidate of [key, 'items', 'data', 'list', 'results']) {
      const value = obj[candidate];
      if (Array.isArray(value)) return value as T[];
    }
  }
  return [];
}
