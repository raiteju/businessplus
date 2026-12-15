/**
 * Mobile design values, matching the website's brand tokens
 * (packages/ui-tokens) and the approved sign-in design.
 */
export const colors = {
  brand: '#0058F9', // logo blue, used for the Welcome screen
  primary: '#1d5dff', // buttons and links (same as the website)
  primaryPressed: '#1848d9',
  primarySoft: '#eef4ff',
  text: '#111827',
  textSecondary: '#4b5563',
  textTertiary: '#6b7280',
  label: '#374151',
  border: '#d1d5db',
  borderSubtle: '#e5e7eb',
  surface: '#ffffff',
  surfaceSubtle: '#f1f5f9',
  dark: '#111827',
  danger: '#b91c1c',
  dangerSoft: '#fef2f2',
  success: '#15803d',
  white: '#ffffff',
} as const;

export const radius = {
  field: 12,
  button: 14,
  sheet: 28,
} as const;

export const space = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;
