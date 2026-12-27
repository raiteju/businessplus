/**
 * @businessplus/api — Zod schemas for authentication endpoints
 *
 * Every auth endpoint parses its request body through one of these
 * schemas via the `validateBody` middleware. If parsing fails, the
 * middleware throws ApiError.unprocessableEntity with an array of
 * per-field messages, which errorHandler serializes.
 *
 * Why Zod and not handwritten validation:
 *   - Single source of truth. Each schema IS the contract; the
 *     TypeScript input types in @businessplus/shared-types describe
 *     the same shape, and mismatches surface at compile time when a
 *     controller tries to pass a validated value into a service that
 *     expects the DTO.
 *   - Rich error messages for free. `result.error.issues` gives us
 *     `{ path, message }` for every failed field.
 *   - `.strict()` rejects unknown fields, preventing mass-assignment
 *     surprises (a client sending `role: 'admin'` in a register payload
 *     would be silently dropped by a loose schema, but rejected by a
 *     strict one).
 *
 * Strictness choices:
 *   - All schemas use `.strict()`. Unknown keys are rejected, not
 *     stripped. If a client sends `{ email, password, role, extra: 1 }`,
 *     the request fails with `Unrecognized key(s): 'extra'`. This is
 *     the fail-loud behavior we want for auth endpoints — extra fields
 *     in an auth request usually indicate a client-side bug.
 *   - `email` is lowercased and trimmed before validation. Matches the
 *     Mongoose schema's normalization so the same email string hits the
 *     same unique-index entry regardless of input case.
 *   - `name` is trimmed. "  Alice  " and "Alice" should not be distinct
 *     users in the display layer.
 *
 * What these schemas do NOT validate:
 *   - Password strength beyond length. Real strength scoring (zxcvbn)
 *     belongs in a separate concern; length is a hard floor.
 *   - Email deliverability. `z.string().email()` checks format only.
 *     MX-record checks happen (optionally) at the send-verification step.
 *
 * UPDATE-AVATAR (this revision)
 *
 *   `updateAvatarSchema` was added alongside the Web-side avatar
 *   picker on /provider/profile. It belongs HERE, not in the
 *   controller — the auth module keeps every request schema in this
 *   file, and both `auth.controller.ts` and `auth.routes.ts` import
 *   from this file. Placing it anywhere else would be an outlier.
 *
 *   `avatarUrl` is `string | null`, not `string | undefined`:
 *   - A non-empty string sets the avatar (Cloudinary public_id OR
 *     absolute URL — see below).
 *   - `null` explicitly clears the avatar (reverts to initials).
 *   - Omitting the field is a validation failure. There is no
 *     "leave unchanged" semantic for a single-field PATCH; a request
 *     with no field would be a no-op and should be rejected rather
 *     than silently succeed.
 *
 *   NOT validated as a URL. A Cloudinary public_id is a path-like
 *   identifier (`businessplus/avatars/xyz`), not a URL. Enforcing
 *   `.url()` would reject every legitimate Cloudinary write. The
 *   absolute-URL form (Google OAuth `picture` claim) is also accepted
 *   by the same field — see the Web-side `UserAvatar` component for
 *   how it renders both shapes.
 *
 *   Length bounded [1, 500]. Cloudinary public_ids for avatars are
 *   well under 300 chars in practice; 500 is a generous ceiling that
 *   never fires for legitimate input and rejects a pathological
 *   payload before it reaches the repository.
 */

import { z } from 'zod';

// ─────────────────────────────────────────────────────────────────────────────
// Reusable field schemas
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Password. Min 8, max 72. The max matches bcrypt's 72-byte truncation
 * limit — see password.util.ts. We reject at the schema rather than let
 * bcrypt silently truncate.
 */
const passwordSchema = z
  .string({
    error: (issue) =>
      issue.input === undefined ? 'Password is required' : undefined,
  })
  .min(8, 'Password must be at least 8 characters')
  .max(72, 'Password must be at most 72 characters');

/**
 * Email. Format-validated, then lowercased and trimmed.
 *
 * The order matters: Zod applies string transforms (`.trim()`,
 * `.toLowerCase()`) AFTER format validators. So `" Foo@X.COM "` fails
 * `.email()` because the leading space breaks the format. To accept
 * that input, we'd chain `.trim()` before `.email()` — but Zod's
 * string methods run in declared order, so `.trim().email().toLowerCase()`
 * is the correct order.
 */
const emailSchema = z
  .string({
    error: (issue) =>
      issue.input === undefined ? 'Email is required' : undefined,
  })
  .trim()
  .min(1, 'Email is required')
  .max(254, 'Email is too long')
  .email('Invalid email address')
  .toLowerCase();

/**
 * Display name. Trimmed, 1-120 characters — matches the Mongoose
 * schema's constraints.
 */
const nameSchema = z
  .string({
    error: (issue) =>
      issue.input === undefined ? 'Name is required' : undefined,
  })
  .trim()
  .min(1, 'Name is required')
  .max(120, 'Name must be at most 120 characters');

// ─────────────────────────────────────────────────────────────────────────────
// Endpoint schemas
// ─────────────────────────────────────────────────────────────────────────────

/**
 * POST /api/v1/auth/register
 *
 * Role is restricted to customer or provider. Admin accounts are
 * provisioned exclusively by the seed script (scripts/seed.ts) — they
 * are never creatable through the public register endpoint.
 */
export const registerSchema = z
  .object({
    email: emailSchema,
    password: passwordSchema,
    name: nameSchema,
    role: z.enum(['customer', 'provider'], {
      error: 'Role must be customer or provider',
    }),
  })
  .strict();

export type RegisterBody = z.infer<typeof registerSchema>;

/**
 * POST /api/v1/auth/login
 *
 * Password schema here is deliberately looser — we accept any non-empty
 * string because the correct failure mode for a short password at login
 * is "invalid credentials" (401), not "password too short" (422).
 * Returning 422 would leak that we know the user's password format,
 * which is a (minor) enumeration vector.
 */
export const loginSchema = z
  .object({
    email: emailSchema,
    password: z
      .string({
        error: (issue) =>
          issue.input === undefined ? 'Password is required' : undefined,
      })
      .min(1, 'Password is required'),
  })
  .strict();

export type LoginBody = z.infer<typeof loginSchema>;

/**
 * POST /api/v1/auth/google
 *
 * The client sends a Google ID token obtained from the Google Sign-In
 * SDK. We validate the string is non-empty here; actual verification
 * (signature, audience, expiry) happens in the auth service via
 * google-auth-library.
 */
export const googleLoginSchema = z
  .object({
    idToken: z
      .string({
        error: (issue) =>
          issue.input === undefined ? 'ID token is required' : undefined,
      })
      .min(1, 'ID token is required'),
  })
  .strict();

export type GoogleLoginBody = z.infer<typeof googleLoginSchema>;

/**
 * POST /api/v1/auth/forgot-password
 *
 * Always responds with 200, regardless of whether the email exists.
 * See the auth service for the enumeration-prevention comment.
 */
export const forgotPasswordSchema = z
  .object({
    email: emailSchema,
  })
  .strict();

export type ForgotPasswordBody = z.infer<typeof forgotPasswordSchema>;

/**
 * POST /api/v1/auth/reset-password
 *
 * Token comes from the emailed link. Password is the new one — uses the
 * strict password schema, same as registration.
 */
export const resetPasswordSchema = z
  .object({
    token: z
      .string({
        error: (issue) =>
          issue.input === undefined ? 'Reset token is required' : undefined,
      })
      .min(1, 'Reset token is required'),
    password: passwordSchema,
  })
  .strict();

export type ResetPasswordBody = z.infer<typeof resetPasswordSchema>;

/**
 * POST /api/v1/auth/change-password (authenticated)
 *
 * Requires the current password. A user with a stolen laptop who still
 * has a valid session shouldn't be able to lock the real owner out by
 * changing the password without proof of the old one.
 */
export const changePasswordSchema = z
  .object({
    currentPassword: z
      .string({
        error: (issue) =>
          issue.input === undefined ? 'Current password is required' : undefined,
      })
      .min(1, 'Current password is required'),
    newPassword: passwordSchema,
  })
  .strict()
  .refine(
    (data) => data.currentPassword !== data.newPassword,
    {
      message: 'New password must be different from current password',
      path: ['newPassword'],
    },
  );

export type ChangePasswordBody = z.infer<typeof changePasswordSchema>;

/**
 * PATCH /api/v1/auth/me/avatar (authenticated)
 *
 * Sets or clears the authenticated caller's avatar. Both roles
 * (customer, provider) can call it — the field is user-scoped, not
 * role-scoped. See the file header "UPDATE-AVATAR" for the shape
 * rationale and why the string is not URL-validated.
 *
 * `avatarUrl: null` clears the avatar. Sending `{}` (no field) is a
 * validation failure — the endpoint has no "leave unchanged" mode.
 */
export const updateAvatarSchema = z
  .object({
    avatarUrl: z.string().min(1).max(500).nullable(),
  })
  .strict();

export type UpdateAvatarBody = z.infer<typeof updateAvatarSchema>;

/**
 * Optional phone number, stored in international (E.164) format.
 *
 * Spaces, dashes, dots and brackets are removed and a leading "00"
 * becomes "+", so "+971 50 123 4567" and "00971501234567" both
 * store as "+971501234567". An empty string or `null` removes it.
 * Not verified -- SMS verification is on hold until launch.
 */
const phoneSchema = z
  .string()
  .trim()
  .max(30, 'Phone number is too long')
  .transform((value) => value.replace(/[\s().-]/g, '').replace(/^00/, '+'))
  .transform((value) => (value === '' ? null : value))
  .refine(
    (value) => value === null || /^\+[1-9]\d{7,14}$/.test(value),
    'Enter the number with its country code, e.g. +971 50 123 4567',
  )
  .nullable();

/**
 * Body for `PATCH /auth/me` -- change the caller's display name and/or
 * phone number. At least one of the two must be present.
 *
 * `name` follows the registration rules (`nameSchema`: trimmed, 1-120
 * chars). `phone` follows `phoneSchema`; `null` or "" removes it.
 * `.strict()` rejects any other key, so this endpoint can never be used
 * to change email, role, status or anything else on the account.
 */
export const updateProfileSchema = z
  .object({
    name: nameSchema.optional(),
    phone: phoneSchema.optional(),
  })
  .strict()
  .refine((body) => body.name !== undefined || body.phone !== undefined, {
    message: 'Send a name or a phone number to update',
  });

export type UpdateProfileBody = z.infer<typeof updateProfileSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Aggregate export for convenient imports
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Every auth schema in one object. Consumers that import the whole set
 * (e.g. the test suite, or a future OpenAPI generator) can do
 * `import { authSchemas } from './validators/auth.validators'` instead
 * of naming each schema individually.
 *
 * A new endpoint schema MUST be added here in the same change. Missing
 * an entry does not break compilation — it silently produces an
 * incomplete aggregate that a future consumer (tests, OpenAPI) would
 * discover at its own failure. The rule is: new schema, same-commit
 * addition to this object.
 */
export const authSchemas = {
  register: registerSchema,
  login: loginSchema,
  googleLogin: googleLoginSchema,
  forgotPassword: forgotPasswordSchema,
  resetPassword: resetPasswordSchema,
  changePassword: changePasswordSchema,
  updateAvatar: updateAvatarSchema,
  updateProfile: updateProfileSchema,
} as const;