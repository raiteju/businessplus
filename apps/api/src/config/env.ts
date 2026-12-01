/**
 * @businessplus/api — environment configuration
 *
 * Parses and validates `process.env` at module load. If any required
 * variable is missing or malformed, the process throws immediately —
 * fail-fast on cold start, not mid-request.
 *
 * Design rules:
 *  - Every variable declared in `.env.example` maps to exactly one field.
 *  - Fields marked `required` MUST be set in every environment.
 *  - Fields marked `optional` are consumed by later phases; they are
 *    allowed to be absent during Phase 1 so the API can boot without
 *    Google OAuth, Cloudinary, PayPal, Redis, or OCR credentials.
 *  - Boolean fields use `booleanFromEnv` — Zod's built-in `z.coerce.boolean`
 *    is unsafe because `Boolean("false") === true`.
 *  - The exported `env` object is frozen. Do not mutate it anywhere.
 *
 * Do NOT import this module from shared packages — it reads Node globals.
 * Do NOT add `dotenv` — Vercel injects env vars directly, and local dev
 * uses Node 20's native `--env-file=.env`.
 */

import { z } from 'zod';

// ─────────────────────────────────────────────────────────────────────────────
// Reusable primitives
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Parse a boolean from an environment string.
 * Accepts: true/false, 1/0, yes/no, on/off (case-insensitive).
 * Zod's own `z.coerce.boolean()` is deliberately NOT used — it maps any
 * non-empty string to `true`, so `ENABLE_X=false` would become `true`.
 */
const booleanFromEnv = z.preprocess((raw) => {
  if (raw === undefined || raw === '') {
    return undefined;
  }
  if (typeof raw === 'boolean') {
    return raw;
  }
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase();
    if (lower === 'true' || lower === '1' || lower === 'yes' || lower === 'on') {
      return true;
    }
    if (lower === 'false' || lower === '0' || lower === 'no' || lower === 'off') {
      return false;
    }
  }
  return raw;
}, z.boolean());

const portFromEnv = z.coerce.number().int().min(1).max(65535);

// ─────────────────────────────────────────────────────────────────────────────
// Enumerations
// ─────────────────────────────────────────────────────────────────────────────

const NODE_ENVS = ['development', 'production', 'test'] as const;

/**
 * Mirrors `PlatformMode` in `@businessplus/shared-types/platform-config`.
 * Duplicated here as a literal tuple so this module compiles even while
 * the types package is mid-refactor. If the union changes there, change
 * it here too — this is intentional controlled duplication.
 */
const PLATFORM_MODES = ['launch', 'soft_launch', 'monetized', 'maintenance'] as const;

const OCR_PROVIDERS = ['ocr-space', 'google-vision', 'tesseract'] as const;

const PAYPAL_MODES = ['sandbox', 'live'] as const;

// ─────────────────────────────────────────────────────────────────────────────
// Schema
// ─────────────────────────────────────────────────────────────────────────────

const envSchema = z.object({
  // ── Runtime ────────────────────────────────────────────────────────────
  NODE_ENV: z.enum(NODE_ENVS).default('development'),
  PORT: portFromEnv.default(5000),
  API_BASE_URL: z.string().url().default('http://localhost:5000'),
  WEB_BASE_URL: z.string().url().default('http://localhost:3000'),
  // Shared secret the web server sends with `x-bp-client-ip`. When set,
  // the API trusts that header as the real visitor IP (rate limiting).
  INTERNAL_API_SECRET: z.string().min(16).optional(),

  // ── MongoDB ────────────────────────────────────────────────────────────
  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),
  MONGODB_DB_NAME: z.string().min(1).default('businessplus'),

  // ── JWT ────────────────────────────────────────────────────────────────
  JWT_ACCESS_SECRET: z
    .string()
    .min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_REFRESH_SECRET: z
    .string()
    .min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
  JWT_ACCESS_EXPIRES_IN: z.string().min(1).default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().min(1).default('30d'),

  // ── Google OAuth (consumed from Phase 2) ───────────────────────────────
  GOOGLE_CLIENT_ID: z.string().min(1).optional(),
  GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
  GOOGLE_CALLBACK_URL: z.string().url().optional(),

  // ── Cloudinary (consumed from Phase 4) ─────────────────────────────────
  CLOUDINARY_CLOUD_NAME: z.string().min(1).optional(),
  CLOUDINARY_API_KEY: z.string().min(1).optional(),
  CLOUDINARY_API_SECRET: z.string().min(1).optional(),
  CLOUDINARY_UPLOAD_FOLDER: z.string().min(1).default('businessplus'),

  // ── Redis / Upstash (consumed from Phase 1 middleware, Phase 7 worker) ─
  UPSTASH_REDIS_REST_URL: z.string().url().optional(),
  UPSTASH_REDIS_REST_TOKEN: z.string().min(1).optional(),
  REDIS_URL: z.string().min(1).optional(),

  // ── PayPal (consumed from Phase 10) ────────────────────────────────────
  PAYPAL_CLIENT_ID: z.string().min(1).optional(),
  PAYPAL_CLIENT_SECRET: z.string().min(1).optional(),
  PAYPAL_MODE: z.enum(PAYPAL_MODES).default('sandbox'),
  PAYPAL_WEBHOOK_ID: z.string().min(1).optional(),

  // ── OCR (consumed from Phase 6) ────────────────────────────────────────
  OCR_PROVIDER: z.enum(OCR_PROVIDERS).default('ocr-space'),
  OCR_SPACE_API_KEY: z.string().min(1).optional(),
  ENABLE_OCR_SCAN: booleanFromEnv.default(false),

  // ── SMTP (consumed from Phase 12; empty HOST = console fallback) ───────
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: portFromEnv.default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_SECURE: booleanFromEnv.default(false),
  MAIL_FROM: z.string().min(1).default('BusinessPlus <no-reply@businessplus.local>'),

  // ── Geo defaults ───────────────────────────────────────────────────────
  DEFAULT_COUNTRY_CODE: z
    .string()
    .length(2, 'DEFAULT_COUNTRY_CODE must be a 2-letter ISO code')
    .toUpperCase()
    .default('AE'),
  DEFAULT_CITY_SLUG: z.string().min(1).default('dubai'),

  // ── Seed admin (used once by scripts/seed.ts) ──────────────────────────
  SEED_ADMIN_EMAIL: z.string().email().optional(),
  SEED_ADMIN_PASSWORD: z.string().min(8).optional(),
  SEED_ADMIN_NAME: z.string().min(1).default('Platform Admin'),

  // ── Platform posture ───────────────────────────────────────────────────
  PLATFORM_MODE: z.enum(PLATFORM_MODES).default('launch'),
  IS_QUOTE_REQUEST_FREE: booleanFromEnv.default(true),
  SUBSCRIPTION_ENABLED: booleanFromEnv.default(false),
  CREDIT_SYSTEM_ENABLED: booleanFromEnv.default(false),
  EXPECTED_QUOTE_COUNT: z.coerce.number().int().min(1).max(20).default(3),
});

export type Env = z.infer<typeof envSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Parse at module load — throw on failure
// ─────────────────────────────────────────────────────────────────────────────

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const fieldErrors = parsed.error.flatten().fieldErrors;
  console.error('[env] Invalid environment variables:');
  console.error(JSON.stringify(fieldErrors, null, 2));
  throw new Error(
    `Environment validation failed. ${Object.keys(fieldErrors).length} variable(s) invalid.`,
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Frozen export
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Validated, typed, frozen environment object.
 *
 * Import as: `import { env } from './config/env';`
 * Prefer destructuring at point of use: `const { MONGODB_URI } = env;`
 */
export const env: Readonly<Env> = Object.freeze(parsed.data);

// ─────────────────────────────────────────────────────────────────────────────
// Convenience predicates
// ─────────────────────────────────────────────────────────────────────────────

export const isProduction = env.NODE_ENV === 'production';
export const isDevelopment = env.NODE_ENV === 'development';
export const isTest = env.NODE_ENV === 'test';