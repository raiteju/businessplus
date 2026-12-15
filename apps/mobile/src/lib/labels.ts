import type {
  DurationUnit,
  LeadState,
  QuotationStatus,
  QuoteRequestItemStatus,
  QuoteRequestStatus,
} from '@businessplus/shared-types';

import { colors } from '@/theme';

/** Same wording as the website's status pills. */
export const REQUEST_STATUS: Record<QuoteRequestStatus, { label: string; color: string; background: string }> = {
  active: { label: 'Active', color: '#1d4ed8', background: '#eef4ff' },
  in_review: { label: 'In Review', color: '#92400e', background: '#fef3c7' },
  awarded: { label: 'Awarded', color: '#6d28d9', background: '#ede9fe' },
  completed: { label: 'Completed', color: colors.success, background: '#dcfce7' },
  cancelled: { label: 'Cancelled', color: colors.textSecondary, background: colors.surfaceSubtle },
  expired: { label: 'Expired', color: colors.textSecondary, background: colors.surfaceSubtle },
};

export const ITEM_STATUS: Record<QuoteRequestItemStatus, string> = {
  pending: 'Waiting for quotations',
  quotations_received: 'Quotations received',
  awarded: 'Awarded',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export function formatDuration(value: number, unit: DurationUnit): string {
  const singular = unit.slice(0, -1);
  return `${value} ${value === 1 ? singular : unit}`;
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** Lead states — same labels as the website's LeadRow. */
export const LEAD_STATE: Record<LeadState, { label: string; color: string; background: string }> = {
  assigned: { label: 'New', color: '#1d5dff', background: '#eef4ff' },
  notified: { label: 'New', color: '#1d5dff', background: '#eef4ff' },
  viewed: { label: 'Viewed', color: '#4b5563', background: '#f1f5f9' },
  quoted: { label: 'Quoted', color: '#15803d', background: '#dcfce7' },
  shortlisted: { label: 'Shortlisted', color: '#7c3aed', background: '#f3e8ff' },
  won: { label: 'Won', color: '#ffffff', background: '#15803d' },
  lost: { label: 'Lost', color: '#b91c1c', background: '#fee2e2' },
  expired: { label: 'Expired', color: '#6b7280', background: '#f1f5f9' },
  declined: { label: 'Declined', color: '#6b7280', background: '#f1f5f9' },
};

/** Quotation statuses — same labels as the website's provider quotation pages. */
export const QUOTATION_STATUS: Record<QuotationStatus, { label: string; color: string; background: string }> = {
  submitted: { label: 'Submitted', color: '#1d5dff', background: '#eef4ff' },
  viewed: { label: 'Viewed', color: '#4b5563', background: '#f1f5f9' },
  shortlisted: { label: 'Shortlisted', color: '#7c3aed', background: '#f3e8ff' },
  accepted: { label: 'Accepted', color: '#ffffff', background: '#15803d' },
  rejected: { label: 'Rejected', color: '#b91c1c', background: '#fee2e2' },
  withdrawn: { label: 'Withdrawn', color: '#6b7280', background: '#f1f5f9' },
  expired: { label: 'Expired', color: '#6b7280', background: '#f1f5f9' },
};
