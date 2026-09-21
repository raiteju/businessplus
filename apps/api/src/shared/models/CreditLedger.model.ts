/**
 * @businessplus/api — CreditLedger model
 *
 * Mongoose schema and model for the `credit_ledger` collection. One
 * immutable row per wallet balance change. Together, the ledger rows
 * for a wallet reconstruct its entire history — this is the audit
 * trail that powers dispute resolution, provider transparency, and
 * integrity checks (`totalPurchased - totalConsumed === balance`).
 *
 * WHY A SEPARATE COLLECTION (NOT EMBEDDED IN CreditWallet)
 *
 *   The wallet stores the current balance. The ledger stores every
 *   change that produced it. Splitting them mirrors the
 *   `LeadAssignment` / `LeadEvent` pattern from Phase 7:
 *
 *     1. Unbounded growth. A busy provider can generate thousands of
 *        ledger entries over their lifetime. Embedding them on the
 *        wallet would push the 16MB document cap and force every
 *        wallet read to pay for the full audit history.
 *
 *     2. Append-only semantics. Ledger entries are immutable — never
 *        updated, never deleted. A separate collection lets us
 *        enforce that as a design contract (no `updatedAt`, no code
 *        path mutates a ledger row). Embedding invites accidental
 *        `$set` on array positions.
 *
 *     3. Cross-cutting queries. "How many credits were purchased
 *        platform-wide this month?" is a ledger query, not a wallet
 *        query. Flat rows with the right index answer it in one scan;
 *        embedded entries cannot be indexed that way.
 *
 *     4. Retention. Audit logs may eventually be archived to cheaper
 *        storage or subject to a shorter retention policy than the
 *        wallet itself. Separate collections make that a lifecycle
 *        decision, not a schema migration.
 *
 *   The cost: reconstructing a wallet's history is a
 *   `find({ walletId }).sort({ createdAt: -1 })`. That's exactly the
 *   `wallet_history` index below — a covered scan.
 *
 * IMMUTABILITY
 *
 *   The schema has no `updatedAt` (only `createdAt`) and the
 *   collection is append-only by contract. There is no application
 *   path that updates or deletes a `CreditLedger` row. If a wallet's
 *   history must be corrected, append a compensating entry — never
 *   rewrite history. Mirrors the `LeadEvent` pattern from Phase 7 and
 *   the `ModerationLog` pattern from Phase 6.
 *
 * IDEMPOTENCY KEY — THE RETRY GUARD
 *
 *   Every ledger entry carries a unique `idempotencyKey`. The write
 *   path is: try to `insert` with the key; if a duplicate-key error
 *   occurs (code 11000), the entry already exists — return the
 *   existing row instead of double-applying.
 *
 *   This is what prevents a retried PayPal webhook from double-
 *   crediting a wallet, or a network-retried quotation submission
 *   from double-debiting. The key is derived from the source event
 *   (e.g. `paypal-{orderId}` for a purchase, `quotation-{quotationId}`
 *   for a debit) so that retrying the same event produces the same
 *   key and hits the same row.
 *
 *   The unique index on `idempotencyKey` is the DB-level guarantee.
 *   The service layer's "check then insert" would be a race; the
 *   index makes the check atomic via insert-or-fail.
 *
 * `balanceAfter` — WHY A SNAPSHOT, NOT A COMPUTED VALUE
 *
 *   The contract describes `balanceAfter` as a denormalized snapshot.
 *   Storing it (rather than deriving it by summing all prior deltas)
 *   serves three purposes:
 *
 *     1. O(1) rendering. "What was the balance at entry N?" is a
 *        single-field read instead of an aggregation over N-1 rows.
 *        Providers with thousands of entries see no slowdown.
 *
 *     2. Integrity check on write. The service can assert
 *        `previous.balanceAfter + delta === new.balanceAfter` before
 *        committing — a mismatch indicates a concurrent write that
 *        the atomic update didn't account for.
 *
 *     3. Historical accuracy. If a compensating entry is ever
 *        appended (a bug fix), the snapshots of subsequent entries
 *        remain the truth of what the provider saw at that moment.
 *        Recomputing them would rewrite history.
 *
 *   The ledger row and the wallet's `balance` field are updated in
 *   the same write — usually by the wallet's `$inc` carrying
 *   `balance` forward and the ledger insert reading that new value
 *   in the same operation. The two are kept in lockstep; drift is a
 *   bug that the integrity check catches.
 *
 * SIGNED `delta`
 *
 *   Positive for credits added, negative for credits consumed. This
 *   matches the arithmetic convention: `balanceAfter = balanceBefore
 *   + delta`. `totalPurchased` on the wallet increments by `+delta`
 *   when `delta > 0`; `totalConsumed` increments by `-delta` when
 *   `delta < 0`. The two counters are derived from the sign, so a
 *   single signed field is sufficient.
 *
 * INDEXES
 *
 *   - { idempotencyKey: 1 } -> unique.
 *       The retry guard. Same key twice = same logical event.
 *
 *   - { walletId: 1, createdAt: -1 } -> wallet history.
 *       The canonical "show me my credit history" read. Descending
 *       because the UI renders newest-first.
 *
 *   - { providerId: 1, createdAt: -1 } -> provider history.
 *       Redundant with `walletId` if every provider has exactly one
 *       wallet — which is true today. Kept for future-proofing: if a
 *       provider ever holds two wallets (e.g. one per team member),
 *       this index supports cross-wallet history without a join.
 *
 *   - { reason: 1, createdAt: -1 } -> analytics.
 *       "How many credits were consumed via quotation_charge this
 *       month?" is a `reason`-scoped query. Compound prefix covers
 *       `reason` alone for counting without a date filter.
 *
 *   With autoIndex: false in production, indexes are built by
 *   seed/migration scripts. Do NOT add ad-hoc `.createIndexes()` at
 *   module load.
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

import type { CreditLedgerReason } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Enumerations
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Every reason a ledger entry can carry. `satisfies` makes drift a
 * compile error: adding a member to the contract union without
 * updating this array fails to build.
 *
 * Union members and their meaning:
 *
 *   - `purchase`          — provider bought credits (real money in)
 *   - `quotation_charge`  — a credit was debited for a quotation
 *   - `refund`            — credits returned (failed or withdrawn
 *                           quotation, cancelled purchase)
 *   - `admin_adjustment`  — manual grant or correction by an admin
 *   - `promotional_grant` — free credits from a promotion
 */
const CREDIT_LEDGER_REASONS = [
  'purchase',
  'quotation_charge',
  'refund',
  'admin_adjustment',
  'promotional_grant',
] as const satisfies readonly CreditLedgerReason[];

// ─────────────────────────────────────────────────────────────────────────────
// Document interface
// ─────────────────────────────────────────────────────────────────────────────

export interface CreditLedgerSchema {
  /** MongoDB primary key. Serialized to CreditLedger.id via the id virtual. */
  _id: Types.ObjectId;

  /**
   * The wallet whose balance changed. Ref to `CreditWallet`.
   * Every ledger entry belongs to exactly one wallet.
   */
  walletId: Types.ObjectId;

  /**
   * Denormalized from the wallet. Kept on the ledger so historical
   * queries scoped to a provider ("every credit transaction for
   * provider P, across all time") do not require joining through the
   * wallet — see the `provider_history` index below.
   */
  providerId: Types.ObjectId;

  /** Why this entry was created. See `CREDIT_LEDGER_REASONS`. */
  reason: CreditLedgerReason;

  /**
   * Signed delta applied to the wallet balance. Positive for credits
   * added, negative for consumed. `balanceAfter = balanceBefore + delta`.
   */
  delta: number;

  /**
   * Snapshot of the balance after this entry was applied. Stored
   * rather than derived — see the file header ("`balanceAfter` — WHY
   * A SNAPSHOT, NOT A COMPUTED VALUE").
   */
  balanceAfter: number;

  /**
   * What triggered this entry. `null` for purchases and admin actions
   * (no upstream entity). Set to the originating entity's type
   * (e.g. `'quotation'`) for `quotation_charge` and `refund`.
   *
   * Paired with `referenceId`: both are set together or both null.
   */
  referenceType: string | null;

  /**
   * The originating entity's ID. See `referenceType`.
   */
  referenceId: string | null;

  /**
   * Idempotency key for the originating request. Prevents
   * double-charging if a request is retried. Unique per ledger entry;
   * the service derives it from the source event (e.g.
   * `paypal-{orderId}`).
   */
  idempotencyKey: string;

  /** Auto-populated by Mongoose `timestamps: true`. Immutable by contract. */
  createdAt: Date;
}

export type CreditLedgerDocument = HydratedDocument<CreditLedgerSchema>;
export type CreditLedgerModel = Model<CreditLedgerSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Schema definition
// ─────────────────────────────────────────────────────────────────────────────

const creditLedgerSchema = new Schema<CreditLedgerSchema>(
  {
    walletId: {
      type: Schema.Types.ObjectId,
      ref: 'CreditWallet',
      required: [true, 'walletId is required'],
    },
    providerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'providerId is required'],
    },
    reason: {
      type: String,
      required: [true, 'reason is required'],
      enum: {
        values: CREDIT_LEDGER_REASONS,
        message: 'reason must be one of: {VALUES}',
      },
    },
    delta: {
      type: Number,
      required: [true, 'delta is required'],
      validate: {
        validator: (v: number): boolean => Number.isInteger(v) && v !== 0,
        message: 'delta must be a non-zero integer',
      },
    },
    balanceAfter: {
      type: Number,
      required: [true, 'balanceAfter is required'],
      min: [0, 'balanceAfter must be >= 0'],
      validate: {
        validator: (v: number): boolean => Number.isInteger(v),
        message: 'balanceAfter must be an integer',
      },
    },
    referenceType: {
      type: String,
      default: null,
      trim: true,
      maxlength: [60, 'referenceType must be at most 60 characters'],
    },
    referenceId: {
      type: String,
      default: null,
      trim: true,
      maxlength: [60, 'referenceId must be at most 60 characters'],
    },
    idempotencyKey: {
      type: String,
      required: [true, 'idempotencyKey is required'],
      trim: true,
      minlength: [1, 'idempotencyKey cannot be empty'],
      maxlength: [200, 'idempotencyKey must be at most 200 characters'],
    },
  },
  {
    // `timestamps: { createdAt: true, updatedAt: false }` — append-only.
    // No `updatedAt` field exists. Mirrors `LeadEvent.model.ts`.
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
    collection: 'credit_ledger',
    toJSON: {
      virtuals: true,
    },
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Indexes
// ─────────────────────────────────────────────────────────────────────────────

// The retry guard. Two writes with the same key represent the same
// logical event; the second insert fails with E11000 and the service
// treats that as "already applied".
creditLedgerSchema.index(
  { idempotencyKey: 1 },
  { unique: true, name: 'idempotency_unique' },
);

// Wallet history: the canonical "my credit activity" read.
// Descending so the UI renders newest-first without a client sort.
creditLedgerSchema.index(
  { walletId: 1, createdAt: -1 },
  { name: 'wallet_history' },
);

// Provider history: cross-wallet activity for a provider.
// Today a provider has exactly one wallet, so this is redundant with
// `wallet_history`; kept for future-proofing (multi-wallet team
// setups) and for the audit tool that reconciles provider-level
// totals.
creditLedgerSchema.index(
  { providerId: 1, createdAt: -1 },
  { name: 'provider_history' },
);

// Analytics: "how many credits consumed via quotation_charge this
// month?". Compound prefix covers `reason` alone for pure-count
// queries without a date filter.
creditLedgerSchema.index(
  { reason: 1, createdAt: -1 },
  { name: 'reason_recent' },
);

// ─────────────────────────────────────────────────────────────────────────────
// Model export
//
// Re-registration guard against OverwriteModelError on Vercel warm
// invocations. See User.model.ts for the pattern rationale.
// ─────────────────────────────────────────────────────────────────────────────

export const CreditLedger: CreditLedgerModel =
  (mongoose.models.CreditLedger as CreditLedgerModel | undefined) ??
  model<CreditLedgerSchema>('CreditLedger', creditLedgerSchema);