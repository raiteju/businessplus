import type { Href } from 'expo-router';

import type { PageView } from '@businessplus/shared-types';

import { ApiError, apiRequest } from '@/lib/api';

/**
 * A published CMS page (Terms, Privacy, Help, FAQ…) — the same
 * GET /pages/:slug the website's footer pages use, so edits made in the
 * admin console show in the app too. The slug's "/" is encoded like on
 * the website ("legal/terms" → legal%2Fterms). Returns null for a draft
 * or missing page (the API answers 404 for both).
 */
export async function fetchPage(slug: string): Promise<PageView | null> {
  try {
    const payload = await apiRequest<unknown>(`/api/v1/pages/${encodeURIComponent(slug)}`, { auth: false });
    if (payload && typeof payload === 'object' && 'page' in payload) {
      return (payload as { page: PageView }).page;
    }
    return payload as PageView;
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  }
}


/** App link to an info page, e.g. infoHref('legal/terms'). */
export function infoHref(slug: string): Href {
  return { pathname: '/info/[...slug]', params: { slug: slug.split('/').filter(Boolean) } };
}
