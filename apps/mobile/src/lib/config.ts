/**
 * App configuration read from EXPO_PUBLIC_* variables.
 *
 * Expo inlines `process.env.EXPO_PUBLIC_*` at build time, so each variable
 * must be referenced directly (no destructuring or dynamic keys).
 * Values come from apps/mobile/.env.local in development.
 */

const rawApiUrl = process.env.EXPO_PUBLIC_API_URL ?? '';

/** API origin without a trailing slash, e.g. https://api.example.com */
export const API_ORIGIN = rawApiUrl.trim().replace(/\/+$/, '');

/** True when EXPO_PUBLIC_API_URL is missing, so screens can show a clear message. */
export const isApiConfigured = API_ORIGIN.length > 0;

/**
 * Cloudinary cloud name, used to show attached photos and files.
 * It is public (it appears in every image URL), not a secret.
 */
export const CLOUDINARY_CLOUD_NAME = (process.env.EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME ?? '').trim();
