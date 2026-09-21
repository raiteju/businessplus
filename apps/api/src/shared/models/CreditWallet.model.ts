/**
 * @businessplus/api — CreditWallet model
 *
 * Mongoose schema and model for the `credit_wallets` collection. One
 * document per provider who uses the pay-per-quotation model. Stores
 * the CURRENT credit balance plus lifetime totals for reporting; every
 * actual balance change is recorded in `CreditLedger` (append-only
 * audit trail).
 *
 * WHY A SEPARATE WALLET DOCUMENT, NOT A FIELD ON ProviderProfile
 *
 *   The wallet is a ledger's read model. It exists to answer one
 *   question fast: "can this provider submit a quotation right now?"
 *   (i.e. does `balance > 0`?). Isolating it from `ProviderProfile`
 *   means:
 *
 *     1. The wallet is written on EVERY quotation submission (a debit)
 *        and every purchase (a credit). `ProviderProfile` is written
 *        rarely (onboarding, tier changes). Fusing them would bump the
 *        profile's `updatedAt` on every quote — polluting any future
 *        profile-level cache or change feed.
 *
 *     2. Wallet balance is a correctness-sensitive number that
 *        deserves its own index footprint and its own atomic update
 *        paths (`$inc`). Keeping it separate makes the atomic ops the
 *        only writers, and keeps the read (`balance`) indexed on a
 *        small collection.
 *
 *     3. In `platformMode: 'launch'` and for `subscriptionEnabled:
 *        false` providers, no wallet exists — the field would be
 *        always-null on `ProviderProfile`. A missing row is a cleaner
 *        signal than a null field.
 *
 * WHY A WALLET EXISTS EVEN WHEN SUBSCRIPTIONS DO
 *
 *   The two payment models are alternatives, not layered:
 *
 *     - Subscription: fixed monthly/quarterly/yearly fee, unlimited
 *       responses (full tier) or N responses (limited tier).
 *
 *     - Credits: pay-per-quotation, no commitment. One credit debited
 *       per quotation submission when `isQuoteRequestFree` is false.
 *
 *   A provider can hold BOTH — a full-tier subscriber also buys
 *   credits to gift to their team, for example — so the models are
 *   independent. The entitlement layer (Phase 8.4+) composes them;
 *   the data layer keeps them apart.
 *
 * BALANCE INVARIANT — WHY THE MODEL DOES NOT ENFORCE IT
 *
 *   `balance` is declared `min: 0` at the schema level, which catches
 *   the catastrophic case (a bug that would set it negative). The
 *   finer invariant — "a debit only succeeds when balance >= delta" —
 *   is enforced at the service layer via a conditional atomic update:
 *
 *     CreditWallet.updateOne(
 *       { providerId, balance: { $gte: debitAmount } },
 *       { $inc: { balance: -debitAmount, totalConsumed: debitAmount } }
 *     )
 *
 *   If the `$gte` guard fails, the update does nothing and the caller
 *   sees `modifiedCount: 0` — a clean "insufficient balance" signal.
 *   Trying to enforce the same thing at the schema level is impossible
 *   (validators cannot compare against a computed threshold atomically),
 *   and checking-then-writing at the service layer would be a race.
 *   The conditional atomic update is the correct primitive.
 *
 *   The `min: 0` schema validator therefore exists as a defense-in-
 *   depth backstop. If a bug ever does produce a negative balance, the
 *   write is rejected with a clear validation error rather than
 *   silently corrupting the ledger.
 *
 * LIFETIME TOTALS — REPORTING ONLY, NEVER USED FOR GATING
 *
 *   `totalPurchased` and `totalConsumed` are monotonically increasing
 *   counters maintained alongside `balance` in the same atomic update.
 *   They exist so:
 *
 *     - The provider dashboard can show "you've used N of your M
 *       lifetime credits" without aggregating the ledger.
 *
 *     - A future audit tool can cross-check `totalPurchased -
 *       totalConsumed === balance` (it should always hold; if it ever
 *       doesn't, a ledger integrity bug has occurred).
 *
 *   Neither counter is ever consulted for entitlement decisions. The
 *   balance alone gates; the totals are informative.
 *
 * WHY NO `updatedAt`-ONLY DISCRIMINATOR, WHY NO VERSION FIELD
 *
 *   Wallets are updated via `$inc` (atomic). Mongoose's `versionKey`
 *   (__v) is meaningful only for optimistic concurrency on full-document
 *   saves, which we never do here. Dropping it matches the discipline
 *   used across the codebase.
 *
 *   `timestamps: true` still applies: `createdAt` is useful for "when
 *   did this provider first buy credits?" and `updatedAt` tracks the
 *   last mutation for observability.
 *
 * INDEXES
 *
 *   - { providerId: 1 } -> unique.
 *       One wallet per provider. A second `create` fails with E11000,
 *       which is the correct signal (wallet creation must be
 *       idempotent-or-exclusive at the service layer).
 *
 *   - { balance: 1 } -> sparse on positive.
 *       Reserved for a future "list providers with zero balance to
 *       nudge them to top up" maintenance job. Partial filter keeps
 *       the index small; most wallets have non-zero balances.
 *       Declared now so we don't forget; used when the job lands.
 *
 * ESM import note:
 *   See User.model.ts. Access `models` via the default mongoose
 *   import; named `models` export is type-only in Mongoose 8.
 */

import mongoose, {
  model,
  Schema,
  type HydratedDocument,
  type Model,
  type Types,
} from 'mongoose';

// ─────────────────────────────────────────────────────────────────────────────
// Document interface
// ─────────────────────────────────────────────────────────────────────────────

export interface CreditWalletSchema {
  /** MongoDB primary key. Serialized to CreditWallet.id via the id virtual. */
  _id: Types.ObjectId;

  /**
   * The provider who owns this wallet. Ref to `User` (a user with
   * role `provider`). Unique — one wallet per provider.
   */
  providerId: Types.ObjectId;

  /**
   * Current credit balance. Never negative (schema `min: 0`; the
   * authoritative enforcement is the conditional atomic debit in the
   * service layer — see the file header).
   */
  balance: number;

  /** Lifetime credits purchased (reporting only). Monotonically increasing. */
  totalPurchased: number;

  /** Lifetime credits consumed (reporting only). Monotonically increasing. */
  totalConsumed: number;

  /** Auto-populated by Mongoose `timestamps: true`. */
  createdAt: Date;

  /** Auto-populated by Mongoose `timestamps: true`. */
  updatedAt: Date;
}

export type CreditWalletDocument = HydratedDocument<CreditWalletSchema>;
export type CreditWalletModel = Model<CreditWalletSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Schema definition
// ─────────────────────────────────────────────────────────────────────────────

const creditWalletSchema = new Schema<CreditWalletSchema>(
  {
    providerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'providerId is required'],
    },
    balance: {
      type: Number,
      required: true,
      default: 0,
      min: [0, 'balance must be >= 0'],
      validate: {
        validator: (v: number): boolean => Number.isInteger(v),
        message: 'balance must be an integer',
      },
    },
    totalPurchased: {
      type: Number,
      required: true,
      default: 0,
      min: [0, 'totalPurchased must be >= 0'],
      validate: {
        validator: (v: number): boolean => Number.isInteger(v),
        message: 'totalPurchased must be an integer',
      },
    },
    totalConsumed: {
      type: Number,
      required: true,
      default: 0,
      min: [0, 'totalConsumed must be >= 0'],
      validate: {
        validator: (v: number): boolean => Number.isInteger(v),
        message: 'totalConsumed must be an integer',
      },
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: 'credit_wallets',
    toJSON: {
      virtuals: true,
    },
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Indexes
// ─────────────────────────────────────────────────────────────────────────────

// One wallet per provider. Enforced at the DB level so a race between
// two wallet-creation calls cannot produce two rows.
creditWalletSchema.index(
  { providerId: 1 },
  { unique: true, name: 'provider_wallet_unique' },
);

// Reserved for a future "providers with zero balance" maintenance
// query. Partial filter keeps the index small — most wallets have
// non-zero balances and are not what the sweep cares about.
creditWalletSchema.index(
  { balance: 1 },
  {
    name: 'positive_balance',
    partialFilterExpression: { balance: { $gt: 0 } },
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Model export
//
// Re-registration guard against OverwriteModelError on Vercel warm
// invocations. See User.model.ts for the pattern rationale.
// ─────────────────────────────────────────────────────────────────────────────

export const CreditWallet: CreditWalletModel =
  (mongoose.models.CreditWallet as CreditWalletModel | undefined) ??
  model<CreditWalletSchema>('CreditWallet', creditWalletSchema);