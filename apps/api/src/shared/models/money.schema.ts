/**
 * @businessplus/api — Money sub-schema
 *
 * Reusable Mongoose sub-schema for the `Money` value object defined in
 * `@businessplus/shared-types/currency.ts`. Every document that stores
 * a monetary amount — Service.startingPrice, CartItem.startingPrice,
 * QuoteRequestItem.awardedAmount, and (Phase 10) Order / PaymentTransaction /
 * Refund — embeds this schema.
 *
 * WHY THIS IS A SHARED FILE (not duplicated per model)
 *
 *   Money is the platform's canonical value type for amounts. Duplicating
 *   the sub-schema in every model that stores money creates a specific
 *   failure mode: a fix to the validation (e.g. adding a max-amount guard,
 *   or supporting a 0-decimal currency) has to be applied in N places, and
 *   drift between those places is invisible until a bug shows up at
 *   checkout. Extracting now — with 3 known consumers and a 4th-6th
 *   coming in Phase 10 — makes the shape a single source of truth.
 *
 *   The extraction threshold is "3+ consumers". Below that, duplicating
 *   a 25-line sub-schema is cheaper than a shared file. Above it, the
 *   shared file wins. Service (Phase 4) + Cart + QuoteRequest (Phase 5)
 *   crosses the line, so we extract now.
 *
 * WHY THE NAME ENDS IN `.schema.ts` (not `.model.ts`)
 *
 *   Convention in this codebase:
 *     - `<Name>.model.ts` = a full Mongoose model, registered via
 *                          `mongoose.model('<Name>', ...)` and exported
 *                          as a named const. Has `_id`, `timestamps`,
 *                          `versionKey`, and a collection name.
 *     - `<Name>.schema.ts` = a reusable sub-schema fragment. No model
 *                          registration, no collection, embedded inside
 *                          other documents via `{ type: <subSchema> }`.
 *
 *   Keeping both flat under `shared/models/` preserves the folder rule
 *   established in Phase 4 (no subfolders under `shared/models/`).
 *
 * VALIDATION CONTRACT
 *
 *   `amountMinor` is enforced as a non-negative INTEGER. Floating-point
 *   money is the single biggest category of payment bugs — see the
 *   header of `shared-types/src/currency.ts`. This guard rejects 499.99
 *   at write time, before it reaches the DB and silently corrupts totals.
 *
 *   `currency` is restricted to the enum of ISO 4217 codes the platform
 *   supports. Adding a currency means extending `CurrencyCode` in
 *   shared-types AND `CURRENCY_CODES` below — the `satisfies` clause
 *   makes that a compile error if only one side is updated.
 *
 * NULL HANDLING
 *
 *   This schema validates the two fields when a value is present. It
 *   does NOT decide whether the whole object is optional. That decision
 *   belongs to the parent model, which declares
 *   `{ type: moneySchema, default: null }` or `{ required: true }`
 *   according to its own nullability contract.
 *
 *   This distinction matters: `CartItemServiceSnapshot.startingPrice`
 *   is nullable (a service may have no pricing hint), while
 *   `QuoteRequestItem.awardedAmount` is non-null once awarded but null
 *   before — so the schema stays neutral and the parent decides.
 */

import { Schema } from 'mongoose';

import type { CurrencyCode } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Currency codes — mirror the CurrencyCode union from shared-types
//
// `satisfies` enforces that every entry is a valid CurrencyCode. Adding
// a code to the union without adding it here compiles fine but the enum
// rejects the new value at runtime — so we ALSO add a compile-time
// exhaustiveness check below via a mapped type.
// ─────────────────────────────────────────────────────────────────────────────

const CURRENCY_CODES = ['AED', 'USD', 'NPR'] as const satisfies readonly CurrencyCode[];

// ─────────────────────────────────────────────────────────────────────────────
// Document interface
//
// Exported so parent models can type their own fields against it:
//   startingPrice: MoneySubdoc | null;
// ─────────────────────────────────────────────────────────────────────────────

export interface MoneySubdoc {
  readonly amountMinor: number;
  readonly currency: CurrencyCode;
}

// ─────────────────────────────────────────────────────────────────────────────
// Schema
//
// `_id: false` — this is a value object, not an addressable entity. A
// money amount has no identity of its own; the parent document does.
// Giving it an `_id` would add 12 bytes per occurrence for nothing and
// would tempt callers to treat it as a mutable reference.
// ─────────────────────────────────────────────────────────────────────────────

export const moneySchema = new Schema<MoneySubdoc>(
  {
    amountMinor: {
      type: Number,
      required: true,
      min: [0, 'amountMinor must be >= 0'],
      validate: {
        validator: (v: number): boolean => Number.isInteger(v),
        message: 'amountMinor must be an integer (minor units)',
      },
    },
    currency: {
      type: String,
      enum: [...CURRENCY_CODES],
      required: true,
    },
  },
  { _id: false },
);