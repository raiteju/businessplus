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
  .string({ required_error: 'Password is required' })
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
  .string({ required_error: 'Email is required' })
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
  .string({ required_error: 'Name is required' })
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
      errorMap: () => ({ message: 'Role must be customer or provider' }),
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
      .string({ required_error: 'Password is required' })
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
      .string({ required_error: 'ID token is required' })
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
      .string({ required_error: 'Reset token is required' })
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
      .string({ required_error: 'Current password is required' })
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

// ─────────────────────────────────────────────────────────────────────────────
// Aggregate export for convenient imports
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Every auth schema in one object. Consumers that import the whole set
 * (e.g. the test suite, or a future OpenAPI generator) can do
 * `import { authSchemas } from './validators/auth.validators'` instead
 * of naming each schema individually.
 */
export const authSchemas = {
  register: registerSchema,
  login: loginSchema,
  googleLogin: googleLoginSchema,
  forgotPassword: forgotPasswordSchema,
  resetPassword: resetPasswordSchema,
  changePassword: changePasswordSchema,
} as const;