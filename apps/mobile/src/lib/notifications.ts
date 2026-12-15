import { useSyncExternalStore } from 'react';

import type { Notification, Paginated } from '@businessplus/shared-types';

import { apiRequest } from '@/lib/api';

/**
 * In-app notifications — same endpoints as the website's bell and
 * /notifications page, so read state is shared between web and app.
 */

const BASE = '/api/v1/notifications';

export async function fetchNotifications(
  opts: { page?: number; pageSize?: number; unreadOnly?: boolean } = {},
): Promise<Paginated<Notification>> {
  const page = opts.page ?? 1;
  const pageSize = opts.pageSize ?? 20;
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (opts.unreadOnly) params.set('unreadOnly', 'true');
  const payload = await apiRequest<unknown>(`${BASE}?${params.toString()}`);
  if (payload && typeof payload === 'object' && Array.isArray((payload as { items?: unknown }).items)) {
    const p = payload as Partial<Paginated<Notification>> & { items: Notification[] };
    return {
      items: p.items,
      page: typeof p.page === 'number' ? p.page : page,
      pageSize: typeof p.pageSize === 'number' ? p.pageSize : pageSize,
      totalItems: typeof p.totalItems === 'number' ? p.totalItems : p.items.length,
      totalPages: typeof p.totalPages === 'number' ? p.totalPages : 1,
      hasNextPage: p.hasNextPage === true,
      hasPrevPage: p.hasPrevPage === true,
    };
  }
  return { items: [], page, pageSize, totalItems: 0, totalPages: 0, hasNextPage: false, hasPrevPage: false };
}

export async function fetchUnreadCount(): Promise<number> {
  const payload = await apiRequest<unknown>(`${BASE}/unread-count`);
  const count = (payload as { count?: unknown } | null)?.count;
  return typeof count === 'number' && count >= 0 ? count : 0;
}

/** Marks the given notifications read; with no ids, marks all unread ones read. */
export async function markNotificationsRead(ids?: readonly string[]): Promise<number> {
  const result = await apiRequest<{ unreadRemaining?: unknown }>(`${BASE}/mark-read`, {
    method: 'POST',
    json: ids && ids.length > 0 ? { ids: [...ids] } : {},
  });
  const remaining = result?.unreadRemaining;
  const next = typeof remaining === 'number' && remaining >= 0 ? remaining : 0;
  setUnreadCount(next);
  return next;
}

// ── Unread count shared by the tab badge and the Notifications screen ──

let unreadCount = 0;
const listeners = new Set<() => void>();

export function setUnreadCount(value: number): void {
  const next = Math.max(0, Math.floor(value));
  if (next === unreadCount) return;
  unreadCount = next;
  listeners.forEach((l) => l());
}

let inFlight: Promise<void> | null = null;

/** Fetches the latest count. Concurrent calls share one request; failures keep the last value. */
export function refreshUnreadCount(): Promise<void> {
  inFlight ??= fetchUnreadCount()
    .then(setUnreadCount)
    .catch(() => undefined)
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

export function useUnreadCount(): number {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => unreadCount,
  );
}

/**
 * The stored body is written like an email ("Hi Name,", blank line, message).
 * For the list, drop the greeting line and fold line breaks into single spaces.
 */
export function notificationPreview(body: string): string {
  const lines = body.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length > 1 && /^(hi|hello|dear)\b[^.!?]{0,60},$/i.test(lines[0] ?? '')) lines.shift();
  return lines.join(' ');
}

// ── Where a notification opens in the app ──

export type NotificationTarget =
  | { pathname: '/job/[id]'; params: { id: string } }
  | { pathname: '/lead/[id]'; params: { id: string } }
  | { pathname: '/quotation/[id]'; params: { id: string } }
  | { pathname: '/review/[id]'; params: { id: string } }
  | { pathname: '/' }
  | { pathname: '/jobs' }
  | { pathname: '/leads' }
  | { pathname: '/quotations' };

/**
 * Turns the website deep link stored on the notification into an app
 * screen. Only known patterns are accepted; anything else returns null
 * (the notification is still marked read, it just doesn't navigate).
 */
export function notificationTarget(deepLink: string | null): NotificationTarget | null {
  if (!deepLink) return null;
  const path = deepLink.split(/[?#]/)[0] ?? '';
  const job = /^\/dashboard\/jobs\/([A-Za-z0-9_-]{1,64})\/?$/.exec(path);
  if (job?.[1]) return { pathname: '/job/[id]', params: { id: job[1] } };
  if (/^\/dashboard\/reviews\/[A-Za-z0-9_-]{1,64}\/?$/.test(path)) return { pathname: '/jobs' };
  if (path === '/dashboard' || path === '/dashboard/') return { pathname: '/' };
  const lead = /^\/provider\/leads\/([A-Za-z0-9_-]{1,64})\/?$/.exec(path);
  if (lead?.[1]) return { pathname: '/lead/[id]', params: { id: lead[1] } };
  const quotation = /^\/provider\/quotations\/([A-Za-z0-9_-]{1,64})\/?$/.exec(path);
  if (quotation?.[1]) return { pathname: '/quotation/[id]', params: { id: quotation[1] } };
  if (path === '/provider/quotations' || path === '/provider/quotations/') return { pathname: '/quotations' };
  const review = /^\/provider\/reviews\/([A-Za-z0-9_-]{1,64})\/?$/.exec(path);
  if (review?.[1]) return { pathname: '/review/[id]', params: { id: review[1] } };
  if (path === '/provider/leads' || path === '/provider' || path === '/provider/') {
    return { pathname: path === '/provider/leads' ? '/leads' : '/' };
  }
  return null;
}
