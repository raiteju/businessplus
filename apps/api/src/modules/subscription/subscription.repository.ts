/**
 * @businessplus/api — subscription repository (data access)
 *
 * The ONLY module that imports `Subscription`, `CreditWallet`, and
 * `CreditLedger`. Services call these functions; they never touch
 * Mongoose directly.
 *
 * THREE MODELS, ONE REPOSITORY — WHY
 *
 *   The three collections are tightly coupled by invariant:
 *
 *     - A wallet's `balance` and the ledger's `balanceAfter` snapshots
 *       must stay in lockstep (drift = audit failure).
 *     - A subscription's `responsesUsed` counter and the "can this
 *       provider respond?" decision are read in the same code path.
 *
 *   Splitting them across three repositories would force the service
 *   layer to open three imports for one logical operation and would
 *   make the cross-collection invariants hard to see. Keeping them in
 *   one file makes the invariants visible.
 *
 * ATOMIC WALLET OPERATIONS — THE CORE DESIGN
 *
 *   The wallet's `balance` is a correctness-sensitive number. It is
 *   ONLY ever modified via atomic `$inc` — never via a read-modify-
 *   write. Two writers (a PayPal webhook crediting while a quotation
 *   submission debits) must not race.
 *
 *   The debit path additionally carries a `$gte` guard:
 *
 *     CreditWallet.findOneAndUpdate(
 *       { providerId, balance: { $gte: amount } },
 *       { $inc: { balance: -amount, totalConsumed: amount } },
 *       { returnDocument: 'after' }
 *     )
 *
 *   If the guard fails (insufficient balance), the update is a no-op
 *   and this function returns `null`. That is the atomic "insufficient
 *   funds" signal — no read-then-write race, no application-level
 *   lock.
 *
 * TRANSACTION SUPPORT (Phase 8.4)
 *
 *   The debit, credit, and ledger-insert primitives accept an optional
 *   Mongoose `ClientSession`. When provided, the operation runs inside
 *   the caller's transaction — meaning a debit and its corresponding
 *   ledger entry succeed or fail together.
 *
 *   This is the correct primitive for money handling. The alternative
 *   (debit, then best-effort ledger insert, with a compensating
 *   refund on failure) can't maintain the accounting invariant under
 *   concurrency: two racing requests can both debit before either
 *   insert lands, and the ledger's `balanceAfter` snapshots then
 *   describe a balance the wallet has already moved past.
 *
 *   Atlas M0 free tier IS a replica set — MongoDB transactions are
 *   supported. The service layer opens one session per logical
 *   operation; this repository uses whatever session it's handed.
 *
 * LEDGER INSERT — IDEMPOTENT BY INDEX
 *
 *   `insertLedgerEntry` catches MongoDB duplicate-key errors (E11000)
 *   on `idempotencyKey` and returns the EXISTING row instead of
 *   throwing. The service layer treats "already applied" as a
 *   successful no-op. The unique index on `idempotencyKey` is the
 *   atomic arbiter; the check-then-insert would race.
 *
 *   Inside a transaction, an E11000 aborts the transaction and rolls
 *   back the debit — which is exactly the behavior we want for two
 *   concurrent requests racing on the same idempotency key.
 *
 * ESM import note:
 *   `Types` is imported as a value because this file calls
 *   `Types.ObjectId.isValid` at runtime. See Lesson #16.
 */

import { Types } from 'mongoose';

import { CreditLedger } from '../../shared/models/CreditLedger.model';
import { CreditWallet } from '../../shared/models/CreditWallet.model';
import { Subscription } from '../../shared/models/Subscription.model';

import type { ClientSession } from 'mongoose';
import type {
  SubscriptionSchema,
} from '../../shared/models/Subscription.model';
import type {
  CreditWalletSchema,
} from '../../shared/models/CreditWallet.model';
import type {
  CreditLedgerSchema,
} from '../../shared/models/CreditLedger.model';
import type {
  BillingPeriod,
  CreditLedgerReason,
  SubscriptionStatus,
  SubscriptionTier,
} from '@businessplus/shared-types';
import type { MoneySubdoc } from '../../shared/models/money.schema';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export type LeanSubscription = SubscriptionSchema;
export type LeanCreditWallet = CreditWalletSchema;
export type LeanCreditLedger = CreditLedgerSchema;

/** Input to `createSubscription`. */
export interface CreateSubscriptionInput {
  readonly providerId: string;
  readonly tier: SubscriptionTier;
  readonly billingPeriod: BillingPeriod;
  readonly pricePerPeriod: MoneySubdoc | null;
  readonly responseLimit: number | null;
  readonly startedAt: Date;
  readonly currentPeriodEndsAt: Date;
  readonly paypalSubscriptionId?: string | null;
}

/** Patch accepted by `updateSubscriptionStatus`. */
export interface UpdateSubscriptionStatusPatch {
  readonly status: SubscriptionStatus;
  readonly cancelledAt?: Date | null;
  readonly expiresAt?: Date | null;
}

/** Input to `insertLedgerEntry`. */
export interface InsertLedgerEntryInput {
  readonly walletId: string;
  readonly providerId: string;
  readonly reason: CreditLedgerReason;
  readonly delta: number;
  readonly balanceAfter: number;
  readonly referenceType?: string | null;
  readonly referenceId?: string | null;
  readonly idempotencyKey: string;
}

/**
 * Result of an idempotent ledger insert. `created: false` means a row
 * with the same `idempotencyKey` already existed and is being
 * returned unmodified — the caller treats it as a no-op success.
 */
export interface InsertLedgerEntryResult {
  readonly entry: LeanCreditLedger;
  readonly created: boolean;
}

// ─────────────────────────────────────────────────────────────────────────────
// Subscription — reads
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch the currently active subscription for a provider, or `null`.
 * Uses the `active_provider_unique` partial index — single equality
 * probe, no scan.
 */
export async function findActiveSubscription(
  providerId: string,
): Promise<LeanSubscription | null> {
  if (!Types.ObjectId.isValid(providerId)) {
    return null;
  }
  return Subscription.findOne({
    providerId: new Types.ObjectId(providerId),
    status: 'active',
  })
    .lean<LeanSubscription>()
    .exec();
}

/**
 * Fetch a subscription by its primary key. UN-scoped — the caller
 * (service, admin tool) is responsible for the access decision.
 */
export async function findSubscriptionById(
  subscriptionId: string,
): Promise<LeanSubscription | null> {
  if (!Types.ObjectId.isValid(subscriptionId)) {
    return null;
  }
  return Subscription.findById(subscriptionId)
    .lean<LeanSubscription>()
    .exec();
}

/**
 * Paginated history of a provider's subscriptions, newest-first.
 * Uses the `provider_history` index.
 */
export interface ListSubscriptionHistoryResult {
  readonly items: readonly LeanSubscription[];
  readonly totalItems: number;
}

export async function listSubscriptionHistory(
  providerId: string,
  page: number,
  pageSize: number,
): Promise<ListSubscriptionHistoryResult> {
  if (!Types.ObjectId.isValid(providerId)) {
    return { items: [], totalItems: 0 };
  }

  const filter = { providerId: new Types.ObjectId(providerId) };
  const skip = (page - 1) * pageSize;

  const [items, totalItems] = await Promise.all([
    Subscription.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(pageSize)
      .lean<LeanSubscription[]>()
      .exec(),
    Subscription.countDocuments(filter).exec(),
  ]);

  return { items, totalItems };
}

// ─────────────────────────────────────────────────────────────────────────────
// Subscription — writes
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Insert a new subscription.
 *
 * The `active_provider_unique` partial index rejects a second
 * `status: 'active'` row for the same provider — E11000 propagates.
 * The service layer is responsible for either (a) expiring the
 * existing active sub first, or (b) treating the collision as a
 * caller bug and surfacing it.
 */
export async function createSubscription(
  input: CreateSubscriptionInput,
  session?: ClientSession,
): Promise<LeanSubscription> {
  const [doc] = await Subscription.create(
    [
      {
        providerId: new Types.ObjectId(input.providerId),
        tier: input.tier,
        status: 'active',
        billingPeriod: input.billingPeriod,
        pricePerPeriod: input.pricePerPeriod,
        responsesUsed: 0,
        responseLimit: input.responseLimit,
        paypalSubscriptionId: input.paypalSubscriptionId ?? null,
        startedAt: input.startedAt,
        currentPeriodEndsAt: input.currentPeriodEndsAt,
        cancelledAt: null,
        expiresAt: null,
      },
    ],
    session ? { session } : {},
  );

  if (!doc) {
    // Defensive: Mongoose's `create([...])` returns an array; the
    // single-element form always has index 0. A missing doc here is a
    // database-integrity anomaly worth failing loudly on.
    throw new Error(
      'createSubscription: Mongoose returned no document after insert.',
    );
  }

  return doc.toObject() as LeanSubscription;
}

/**
 * Apply a status change to an existing subscription. Single atomic
 * write; the caller is expected to have already decided that the
 * transition is legal.
 */
export async function updateSubscriptionStatus(
  subscriptionId: string,
  patch: UpdateSubscriptionStatusPatch,
  session?: ClientSession,
): Promise<LeanSubscription | null> {
  if (!Types.ObjectId.isValid(subscriptionId)) {
    return null;
  }

  const $set: Record<string, unknown> = { status: patch.status };
  if (patch.cancelledAt !== undefined) {
    $set.cancelledAt = patch.cancelledAt;
  }
  if (patch.expiresAt !== undefined) {
    $set.expiresAt = patch.expiresAt;
  }

  return Subscription.findByIdAndUpdate(
    subscriptionId,
    { $set },
    { returnDocument: 'after', ...(session ? { session } : {}) },
  )
    .lean<LeanSubscription>()
    .exec();
}

/**
 * Look up a subscription by PayPal's subscription ID (`I-...`). Used
 * by the renewal webhook (`PAYMENT.SALE.COMPLETED` carries only the
 * billing agreement ID). Any status -- the caller decides.
 */
export async function findSubscriptionByPaypalId(
  paypalSubscriptionId: string,
): Promise<LeanSubscription | null> {
  return Subscription.findOne({ paypalSubscriptionId })
    .lean<LeanSubscription>()
    .exec();
}

/**
 * Fields the subscription-management flows (cancel, plan change,
 * renewal) are allowed to set. Every key is optional; only the keys
 * present are written.
 */
export interface SubscriptionPatch {
  readonly status?: SubscriptionStatus;
  readonly tier?: SubscriptionTier;
  readonly billingPeriod?: BillingPeriod;
  readonly pricePerPeriod?: MoneySubdoc | null;
  readonly responseLimit?: number | null;
  readonly responsesUsed?: number;
  readonly currentPeriodEndsAt?: Date;
  readonly cancelAtPeriodEnd?: boolean;
  readonly cancelledAt?: Date | null;
  readonly expiresAt?: Date | null;
  readonly pendingTier?: SubscriptionTier | null;
  readonly pendingBillingPeriod?: BillingPeriod | null;
  readonly pendingChangeStatus?: 'awaiting_approval' | 'scheduled' | null;
}

/**
 * Apply a partial update to a subscription. Single atomic `$set`.
 * The caller has already decided the transition is legal.
 */
export async function patchSubscription(
  subscriptionId: string,
  patch: SubscriptionPatch,
): Promise<LeanSubscription | null> {
  if (!Types.ObjectId.isValid(subscriptionId)) {
    return null;
  }
  const $set: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) {
      $set[key] = value;
    }
  }
  if (Object.keys($set).length === 0) {
    return findSubscriptionById(subscriptionId);
  }
  return Subscription.findByIdAndUpdate(
    subscriptionId,
    { $set },
    { returnDocument: 'after' },
  )
    .lean<LeanSubscription>()
    .exec();
}

/**
 * Extend a subscription's current period. Called by the renewal path.
 * Also resets `responsesUsed` to 0 — a new billing period starts with
 * a fresh quota. Atomic with the period extension.
 */
export async function renewSubscriptionPeriod(
  subscriptionId: string,
  newCurrentPeriodEndsAt: Date,
  session?: ClientSession,
): Promise<LeanSubscription | null> {
  if (!Types.ObjectId.isValid(subscriptionId)) {
    return null;
  }
  return Subscription.findByIdAndUpdate(
    subscriptionId,
    {
      $set: {
        currentPeriodEndsAt: newCurrentPeriodEndsAt,
        responsesUsed: 0,
      },
    },
    { returnDocument: 'after', ...(session ? { session } : {}) },
  )
    .lean<LeanSubscription>()
    .exec();
}

/**
 * Atomically increment `responsesUsed` by 1. Called after a
 * successful quotation submission when the provider is on `limited`
 * tier. The atomicity is what prevents two concurrent submissions
 * from both reading "1 remaining" and both incrementing.
 */
export async function incrementResponsesUsed(
  subscriptionId: string,
  session?: ClientSession,
): Promise<LeanSubscription | null> {
  if (!Types.ObjectId.isValid(subscriptionId)) {
    return null;
  }
  return Subscription.findByIdAndUpdate(
    subscriptionId,
    { $inc: { responsesUsed: 1 } },
    { returnDocument: 'after', ...(session ? { session } : {}) },
  )
    .lean<LeanSubscription>()
    .exec();
}

// ─────────────────────────────────────────────────────────────────────────────
// Credit wallet — reads
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch a provider's wallet, or `null` if none exists.
 */
export async function findWalletByProviderId(
  providerId: string,
): Promise<LeanCreditWallet | null> {
  if (!Types.ObjectId.isValid(providerId)) {
    return null;
  }
  return CreditWallet.findOne({ providerId: new Types.ObjectId(providerId) })
    .lean<LeanCreditWallet>()
    .exec();
}

// ─────────────────────────────────────────────────────────────────────────────
// Credit wallet — writes
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Create a wallet for a provider. Idempotency comes from the
 * `provider_wallet_unique` index: a second create fails with E11000.
 */
export async function createWallet(
  providerId: string,
  session?: ClientSession,
): Promise<LeanCreditWallet> {
  const [doc] = await CreditWallet.create(
    [
      {
        providerId: new Types.ObjectId(providerId),
        balance: 0,
        totalPurchased: 0,
        totalConsumed: 0,
      },
    ],
    session ? { session } : {},
  );

  if (!doc) {
    throw new Error('createWallet: Mongoose returned no document after insert.');
  }

  return doc.toObject() as LeanCreditWallet;
}

/**
 * Atomically debit a wallet. Returns the post-debit lean document, or
 * `null` if the debit would push `balance` below zero (the `$gte`
 * guard fails).
 *
 * Accepts an optional `session` — when provided, the debit runs inside
 * the caller's transaction. This is the correct primitive for the
 * debit-then-ledger pattern: the `$gte` guard and the balance change
 * happen atomically in one operation, and the whole pair (debit +
 * ledger insert) rolls back together if the ledger insert fails.
 */
export async function debitWalletAtomically(
  providerId: string,
  amount: number,
  session?: ClientSession,
): Promise<LeanCreditWallet | null> {
  if (!Types.ObjectId.isValid(providerId)) {
    return null;
  }
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new Error(
      `debitWalletAtomically: amount must be a positive integer, got ${amount}.`,
    );
  }

  return CreditWallet.findOneAndUpdate(
    {
      providerId: new Types.ObjectId(providerId),
      balance: { $gte: amount },
    },
    { $inc: { balance: -amount, totalConsumed: amount } },
    { returnDocument: 'after', ...(session ? { session } : {}) },
  )
    .lean<LeanCreditWallet>()
    .exec();
}

/**
 * Atomically credit a wallet. Cannot fail on insufficient balance —
 * only fails if the wallet does not exist (returns `null`).
 */
export async function creditWalletAtomically(
  providerId: string,
  amount: number,
  session?: ClientSession,
): Promise<LeanCreditWallet | null> {
  if (!Types.ObjectId.isValid(providerId)) {
    return null;
  }
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new Error(
      `creditWalletAtomically: amount must be a positive integer, got ${amount}.`,
    );
  }

  return CreditWallet.findOneAndUpdate(
    { providerId: new Types.ObjectId(providerId) },
    { $inc: { balance: amount, totalPurchased: amount } },
    { returnDocument: 'after', ...(session ? { session } : {}) },
  )
    .lean<LeanCreditWallet>()
    .exec();
}

// ─────────────────────────────────────────────────────────────────────────────
// Credit ledger — reads
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Look up a ledger entry by its idempotency key. Uses the
 * `idempotency_unique` index — single equality probe.
 *
 * The service uses this as a pre-check before attempting a write, to
 * short-circuit obvious retries without a failed insert. The insert
 * path ALSO handles the collision (via E11000 handling in
 * `insertLedgerEntry`), so this pre-check is a fast path, not the
 * correctness guarantee.
 */
export async function findLedgerByIdempotencyKey(
  key: string,
  session?: ClientSession,
): Promise<LeanCreditLedger | null> {
  const trimmed = key.trim();
  if (trimmed.length === 0) {
    return null;
  }
  return CreditLedger.findOne({ idempotencyKey: trimmed })
    .session(session ?? null)
    .lean<LeanCreditLedger>()
    .exec();
}

/**
 * Paginated ledger entries for a wallet, newest-first.
 */
export interface ListLedgerResult {
  readonly items: readonly LeanCreditLedger[];
  readonly totalItems: number;
}

export async function listLedgerByWallet(
  walletId: string,
  page: number,
  pageSize: number,
): Promise<ListLedgerResult> {
  if (!Types.ObjectId.isValid(walletId)) {
    return { items: [], totalItems: 0 };
  }

  const filter = { walletId: new Types.ObjectId(walletId) };
  const skip = (page - 1) * pageSize;

  const [items, totalItems] = await Promise.all([
    CreditLedger.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(pageSize)
      .lean<LeanCreditLedger[]>()
      .exec(),
    CreditLedger.countDocuments(filter).exec(),
  ]);

  return { items, totalItems };
}

// ─────────────────────────────────────────────────────────────────────────────
// Credit ledger — writes
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Insert a ledger entry, idempotently.
 *
 * Behaviour:
 *   - On success: returns `{ entry, created: true }`.
 *   - On duplicate idempotencyKey (E11000): fetches the existing row
 *     and returns `{ entry: existing, created: false }`.
 *   - On any other error: propagates.
 *
 * Inside a session: an E11000 aborts the surrounding transaction,
 * rolling back any wallet debit that happened earlier in the same
 * transaction. Two racing requests with the same key both attempt the
 * insert; one wins, the other's transaction rolls back and its debit
 * is undone. That is the correct atomic behavior for money.
 *
 * Outside a session: an E11000 is caught and the existing row is
 * returned (idempotent replay). Used by non-concurrent callers where
 * the atomicity guarantee isn't needed.
 */
export async function insertLedgerEntry(
  input: InsertLedgerEntryInput,
  session?: ClientSession,
): Promise<InsertLedgerEntryResult> {
  try {
    const [created] = await CreditLedger.create(
      [
        {
          walletId: new Types.ObjectId(input.walletId),
          providerId: new Types.ObjectId(input.providerId),
          reason: input.reason,
          delta: input.delta,
          balanceAfter: input.balanceAfter,
          referenceType: input.referenceType ?? null,
          referenceId: input.referenceId ?? null,
          idempotencyKey: input.idempotencyKey.trim(),
        },
      ],
      session ? { session } : {},
    );

    if (!created) {
      throw new Error(
        'insertLedgerEntry: Mongoose returned no document after insert.',
      );
    }

    return {
      entry: created.toObject() as LeanCreditLedger,
      created: true,
    };
  } catch (err) {
    if (!isDuplicateKeyError(err)) {
      throw err;
    }

    // Inside a transaction, let the duplicate propagate — the
    // transaction must abort so any prior debit rolls back. The
    // caller (subscription.service) then re-runs the idempotency
    // lookup OUTSIDE the transaction and returns the winner's entry.
    if (session) {
      throw err;
    }

    // Outside a transaction, return the existing row as an idempotent
    // replay. This is the fast path for non-concurrent retries.
    const existing = await findLedgerByIdempotencyKey(input.idempotencyKey);
    if (!existing) {
      throw new Error(
        `insertLedgerEntry: duplicate key on '${input.idempotencyKey}' ` +
          `but the existing row could not be re-read. This indicates an ` +
          `index inconsistency and must be investigated.`,
      );
    }

    return { entry: existing, created: false };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Internal helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * True if `err` is a MongoDB duplicate-key error (code 11000). Same
 * `unknown`-aware narrowing pattern used elsewhere in the codebase.
 */
function isDuplicateKeyError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) {
    return false;
  }
  const e = err as { code?: unknown; name?: unknown };
  return e.code === 11000 || e.name === 'MongoServerError';
}