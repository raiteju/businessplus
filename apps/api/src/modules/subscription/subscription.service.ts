/**
 * @businessplus/api — subscription service (write-side)
 *
 * The service-layer home for money movement. Two operations:
 *
 *   1. `consumeResponseForQuotation(providerId, quotationId)`
 *      Called by Phase 9's quotation submission when a provider
 *      responds to a lead. Decides — based on the current entitlement
 *      — whether the response is free (full tier), consumes a
 *      subscription quota slot (limited tier), or debits a credit
 *      (fallback). Runs the credit debit and its ledger insert inside
 *      one MongoDB transaction.
 *
 *   2. `grantCredits(providerId, amount, reason, idempotencyKey, refType, refId)`
 *      Called by admin tooling (Phase 13), promotional grants, refund
 *      flows, and — in Phase 10 — the PayPal purchase webhook. Runs
 *      the atomic credit and its ledger insert inside one MongoDB
 *      transaction.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY TRANSACTIONS — THE CORE DECISION (Locked Decision #63)
 * ═════════════════════════════════════════════════════════════════════
 *
 * The accounting invariant is:
 *
 *     wallet.balance === wallet.totalPurchased - wallet.totalConsumed
 *
 * AND, transitively, the ledger's `balanceAfter` snapshots must
 * describe a monotonically consistent history. The naive pattern —
 * debit, then best-effort ledger insert, with a compensating refund
 * on failure — CANNOT maintain this under concurrency. Two racing
 * requests can both debit before either insert lands; the ledger's
 * snapshots then describe a balance the wallet has already moved past.
 *
 * MongoDB transactions are the correct primitive. Atlas M0 is a
 * replica set, so they are supported. The debit and the ledger insert
 * succeed or fail together; a mid-flight failure rolls back cleanly.
 *
 * ═════════════════════════════════════════════════════════════════════
 * TWO-LAYER IDEMPOTENCY FOR MONEY (Locked Decision #65)
 * ═════════════════════════════════════════════════════════════════════
 *
 * Layer 1 — Fast-path pre-check, OUTSIDE the transaction.
 *   `findLedgerByIdempotencyKey(key)` runs before any write. A hit
 *   short-circuits with `kind: 'idempotent_replay'`. This avoids
 *   opening a transaction on obvious retries.
 *
 * Layer 2 — Unique-index guard, INSIDE the transaction.
 *   `insertLedgerEntry` throws E11000 on a duplicate idempotency
 *   key when given a session (per repository contract). The throw
 *   aborts the transaction, rolling back the prior debit. The
 *   service catch block then re-reads the winner OUTSIDE the
 *   transaction and returns `idempotent_replay`.
 *
 * Both layers are needed. Layer 1 handles the common case (client
 * retries a request it already sent); layer 2 handles the race
 * (two concurrent requests with the same key, neither seeing the
 * other's write).
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY FAST-PATH PRECHECK RUNS BEFORE ENTITLEMENT
 * ═════════════════════════════════════════════════════════════════════
 *
 *   If a provider's entitlement state degrades between the original
 *   response and a retry (e.g. they spent their last credit elsewhere,
 *   or their subscription lapsed), a naive "entitlement first" order
 *   would 422 the retry — even though the ORIGINAL response already
 *   succeeded and consumed its charge. That is wrong: idempotency
 *   means "the operation happened, replay the outcome", not "re-
 *   evaluate whether it should have happened".
 *
 *   So the fast-path pre-check runs first. If a ledger row exists for
 *   this quotationId, we return the replay outcome without touching
 *   entitlement. Only fresh quotationIds traverse the entitlement
 *   gate.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY `full` TIER IS A NO-OP (Locked Decision #69)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   A `full`-tier provider's subscription covers unlimited responses.
 *   There is no counter to increment and no ledger row to insert. The
 *   audit trail for "this provider responded to this lead" is the
 *   `LeadAssignment` state transition (`viewed → quoted`) performed by
 *   Phase 9's quotation service — NOT a synthetic ledger entry. Making
 *   `full` write a zero-value ledger row would pollute the audit trail
 *   without adding information.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY QUOTA INCREMENT IS NOT TRANSACTIONAL
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `incrementResponsesUsed` is an atomic `$inc` on a single field of
 *   a single document. There is no second write to pair it with — the
 *   `LeadAssignment` state transition is the audit trail. Wrapping a
 *   single-document `$inc` in a transaction would pay a transaction
 *   cost for zero atomicity benefit.
 *
 *   Idempotency for the quota path is deliberately NOT implemented
 *   here. The caller (Phase 9) is responsible for ensuring a given
 *   quotation is submitted at most once — via the `LeadAssignment`
 *   state machine, which will reject a `quoted → quoted` transition.
 *   Duplicating that guard here would be a second source of truth.
 *
 * ═════════════════════════════════════════════════════════════════════
 * NAMESPACED IDEMPOTENCY KEYS (Locked Decision #67)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Every money operation uses a namespaced key so a single global
 *   unique index on `CreditLedger.idempotencyKey` can arbitrate across
 *   all sources:
 *
 *     - `quotation-charge-{quotationId}`  (set internally by this file)
 *     - `paypal-order-{orderId}`          (Phase 10 webhook)
 *     - `admin-grant-{id}`                (Phase 13 admin tool)
 *     - `promo-{campaignId}-{providerId}` (Phase 13 promotions)
 *     - `refund-{originalLedgerEntryId}`  (Phase 10 refunds)
 *
 *   `grantCredits` accepts the key from the caller (not derived) so
 *   each source can namespace appropriately. `consumeResponseForQuotation`
 *   derives its own key from the quotationId because there is exactly
 *   one valid charge per quotation.
 *
 * ═════════════════════════════════════════════════════════════════════
 * CREDIT-COST CONSTANT
 * ═════════════════════════════════════════════════════════════════════
 *
 *   A quotation response costs exactly 1 credit. This is a hard-coded
 *   constant for now. When per-lead credit pricing becomes a product
 *   need, promote it to `PlatformConfig` and pass it in as an argument
 *   here — do NOT branch on provider type or lead attributes inside
 *   this file.
 *
 * ESM import note:
 *   `mongoose` is imported as a default so we can call
 *   `mongoose.connection.startSession()`. The connection must be open
 *   by the time this service runs — the API boot sequence opens it
 *   before mounting routes.
 */

import mongoose from 'mongoose';

import { ApiError } from '../../shared/core/ApiError';

import { computeEntitlement } from './entitlement.service';
import * as repo from './subscription.repository';

import type { CreditLedgerReason } from '@businessplus/shared-types';
import type {
  LeanCreditWallet,
} from './subscription.repository';

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The number of credits consumed by a single quotation response.
 * Fixed at 1 for Phase 8.4; promote to PlatformConfig when per-lead
 * pricing becomes a product requirement.
 */
const CREDITS_PER_QUOTATION_RESPONSE = 1;

/**
 * The `referenceType` value recorded on ledger rows created by
 * `consumeResponseForQuotation`. Matches the eventual `Quotation`
 * collection name so cross-collection audit joins work without a
 * mapping table.
 */
const QUOTATION_REFERENCE_TYPE = 'quotation';

// ─────────────────────────────────────────────────────────────────────────────
// Outcome types
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The four possible successful outcomes of
 * `consumeResponseForQuotation`. Callers narrow on `kind`.
 *
 * The empty-state errors (422 `PROVIDER_CANNOT_RESPOND`,
 * 422 `PROVIDER_INSUFFICIENT_CREDITS`) are THROWN, not returned —
 * this union describes only successful (or idempotently replayed)
 * outcomes.
 */
export type ConsumeResponseOutcome =
  | FullTierOutcome
  | QuotaConsumedOutcome
  | CreditConsumedOutcome
  | ReplayOutcome;

/**
 * The provider is on `full` tier. The subscription covers the
 * response; no counter, no ledger. The caller records the response
 * event via its own domain model (e.g. `LeadAssignment` state
 * transition).
 */
export interface FullTierOutcome {
  readonly kind: 'full_tier';
  readonly subscriptionId: null;
}

/**
 * The provider is on `limited` tier with an active subscription. One
 * quota slot was consumed. `responsesUsed` is the post-increment
 * value from the subscription document.
 */
export interface QuotaConsumedOutcome {
  readonly kind: 'quota_consumed';
  readonly subscriptionId: string;
  readonly responsesUsed: number;
}

/**
 * One credit was debited and a corresponding ledger row was written,
 * both inside a single transaction. `balanceAfter` is the post-debit
 * wallet balance; `ledgerEntryId` is the new row's primary key.
 */
export interface CreditConsumedOutcome {
  readonly kind: 'credit_consumed';
  readonly walletId: string;
  readonly ledgerEntryId: string;
  readonly balanceAfter: number;
}

/**
 * The operation was already applied under the same idempotency key.
 * The returned identifiers and balance reflect the ORIGINAL winning
 * write; nothing was mutated on this call.
 */
export interface ReplayOutcome {
  readonly kind: 'idempotent_replay';
  readonly walletId: string;
  readonly ledgerEntryId: string;
  readonly balanceAfter: number;
}

/**
 * The two possible outcomes of `grantCredits`. Same shape as the
 * consumption outcomes minus the tier/quota variants, since a grant
 * is always a wallet operation.
 */
export type GrantCreditsResult =
  | GrantedOutcome
  | ReplayOutcome;

export interface GrantedOutcome {
  readonly kind: 'granted';
  readonly walletId: string;
  readonly ledgerEntryId: string;
  readonly balanceAfter: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Sentinel error
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Thrown from inside a transaction callback when `debitWalletAtomically`
 * returns `null` (the `$gte` guard rejected the debit). Caught by the
 * outer try/catch and translated into the correct `ApiError`.
 *
 * WHY A SENTINEL CLASS, NOT A NULL CHECK
 *
 *   `session.withTransaction(fn)` re-throws whatever the callback
 *   throws. A nullable return value would be swallowed by the
 *   transaction wrapper and read as `undefined` outside — losing the
 *   "insufficient balance" signal. Throwing a distinguishable error
 *   is unambiguous: the outer catch can tell insufficient-credits
 *   apart from a duplicate-key race, a transient failure, or a bug.
 *
 * The class is NOT exported. It is an internal control-flow device;
 * callers see the translated `ApiError` instead.
 */
class InsufficientCreditsError extends Error {
  constructor() {
    super('Insufficient credit balance for the requested debit.');
    this.name = 'InsufficientCreditsError';
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API — consumeResponseForQuotation
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Charge the provider for a single quotation response against the
 * given `quotationId`.
 *
 * Flow:
 *   1. Fast-path idempotency pre-check (OUTSIDE transaction). A hit
 *      returns `idempotent_replay` immediately — entitlement is NOT
 *      re-evaluated (see file header for rationale).
 *   2. `computeEntitlement` — the single source of truth for
 *      "who can do what". A `!canRespond` verdict throws 422
 *      `PROVIDER_CANNOT_RESPOND` with the entitlement's upgrade
 *      prompt as the human-readable message.
 *   3. `full` tier → `full_tier` outcome (no counter, no ledger).
 *   4. `limited` tier with an active subscription → increment the
 *      subscription's `responsesUsed` counter; return
 *      `quota_consumed`.
 *   5. Otherwise → transactional credit debit + ledger insert; return
 *      `credit_consumed`, or `idempotent_replay` if a racing request
 *      won the same key.
 *
 * Throws:
 *   - 400 `MISSING_QUOTATION_ID` — empty quotationId was passed.
 *   - 404 `PROVIDER_PROFILE_NOT_FOUND` — propagated from entitlement.
 *   - 422 `PROVIDER_CANNOT_RESPOND` — entitlement says no. Includes
 *     the upgrade prompt when actionable.
 *   - 422 `PROVIDER_INSUFFICIENT_CREDITS` — the credit path was
 *     reached and the debit failed (either no wallet, or `$gte`
 *     guard rejected).
 *   - 500 `PLATFORM_CONFIG_MISSING` — propagated from entitlement.
 *   - 500 `SUBSCRIPTION_DISAPPEARED` — a race between the entitlement
 *     read and the quota increment. Should not happen under normal
 *     operation; loud failure is correct.
 */
export async function consumeResponseForQuotation(
  providerId: string,
  quotationId: string,
): Promise<ConsumeResponseOutcome> {
  // ── Argument validation ──
  const trimmedQuotationId = quotationId.trim();
  if (trimmedQuotationId.length === 0) {
    throw ApiError.badRequest('quotationId is required.', {
      code: 'MISSING_QUOTATION_ID',
    });
  }

  const idempotencyKey = `quotation-charge-${trimmedQuotationId}`;

  // ── Layer 1: fast-path idempotency pre-check ──
  //
  // Runs BEFORE entitlement so a replay of an already-successful
  // charge is not blocked by a subsequent entitlement change. See
  // the file header ("WHY FAST-PATH PRECHECK RUNS BEFORE ENTITLEMENT").
  const priorEntry = await repo.findLedgerByIdempotencyKey(idempotencyKey);
  if (priorEntry !== null) {
    return {
      kind: 'idempotent_replay',
      walletId: priorEntry.walletId.toString(),
      ledgerEntryId: priorEntry._id.toString(),
      balanceAfter: priorEntry.balanceAfter,
    };
  }

  // ── Entitlement gate ──
  //
  // `computeEntitlement` composes PlatformConfig + ProviderProfile +
  // Subscription + Wallet into a single answer. It is the SINGLE
  // source of truth for response capability — this service does not
  // re-implement any tier logic.
  const entitlement = await computeEntitlement(providerId);

  if (!entitlement.canRespond) {
    throw ApiError.unprocessableEntity(
      entitlement.upgradePrompt ?? 'You cannot respond to this lead.',
      ['Provider is not entitled to submit a quotation.'],
      { code: 'PROVIDER_CANNOT_RESPOND' },
    );
  }

  // ── Full tier — no-op ──
  //
  // The subscription covers unlimited responses. No counter, no
  // ledger. The LeadAssignment state transition (Phase 9) is the
  // audit trail. See file header.
  if (entitlement.tier === 'full') {
    return { kind: 'full_tier', subscriptionId: null };
  }

  // ── Limited tier with an active subscription — quota increment ──
  //
  // `computeEntitlement` already verified `responsesRemaining > 0` for
  // the limited case (else `canRespond` would be false). We re-read
  // the subscription here to get the `_id` needed for the atomic
  // `$inc`. Between the entitlement read and this read, the
  // subscription could theoretically have been expired by a
  // concurrent renewal process — hence the null check below.
  if (entitlement.tier === 'limited') {
    const activeSubscription = await repo.findActiveSubscription(providerId);
    if (activeSubscription !== null) {
      const updated = await repo.incrementResponsesUsed(
        activeSubscription._id.toString(),
      );
      if (updated === null) {
        throw ApiError.internal(
          'Active subscription disappeared during quota increment. ' +
            'This indicates a race between entitlement evaluation and ' +
            'the increment write; investigate concurrent renewal or ' +
            'admin expiry activity.',
          { code: 'SUBSCRIPTION_DISAPPEARED' },
        );
      }
      return {
        kind: 'quota_consumed',
        subscriptionId: updated._id.toString(),
        responsesUsed: updated.responsesUsed,
      };
    }
    // Limited without an active subscription is unreachable in the
    // current entitlement rules (it would have failed `canRespond`),
    // but the code is structured to fall through to the credit path
    // as a defensive default rather than throwing an uninformative
    // error. If this branch ever executes in production, the
    // entitlement rules and this file have diverged and the credit
    // path will surface a clear 422.
  }

  // ── Fallback — transactional credit consumption ──
  return consumeCreditForQuotation(providerId, trimmedQuotationId, idempotencyKey);
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API — grantCredits
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Add credits to a provider's wallet. Idempotent by the caller-
 * supplied `idempotencyKey`.
 *
 * The wallet is created on demand if absent. This matters because the
 * first grant for a provider is often the FIRST write to the credit
 * system for that provider — no prior purchase, no prior debit. Making
 * the caller create the wallet first would push an idempotency
 * concern onto every grant source.
 *
 * Both the credit and the ledger insert run inside a single
 * transaction. The fast-path pre-check runs first so obvious retries
 * do not open a transaction.
 *
 * Throws:
 *   - 400 `INVALID_GRANT_AMOUNT` — amount is not a positive integer.
 *   - 400 `MISSING_IDEMPOTENCY_KEY` — empty key was passed.
 *   - 500 — unrecoverable write failure. Idempotent-replay races are
 *     handled internally and returned as `idempotent_replay`.
 */
export async function grantCredits(
  providerId: string,
  amount: number,
  reason: CreditLedgerReason,
  idempotencyKey: string,
  refType: string | null,
  refId: string | null,
): Promise<GrantCreditsResult> {
  // ── Argument validation ──
  if (!Number.isInteger(amount) || amount <= 0) {
    throw ApiError.badRequest(
      `Grant amount must be a positive integer, received ${amount}.`,
      { code: 'INVALID_GRANT_AMOUNT' },
    );
  }

  const trimmedKey = idempotencyKey.trim();
  if (trimmedKey.length === 0) {
    throw ApiError.badRequest('idempotencyKey is required.', {
      code: 'MISSING_IDEMPOTENCY_KEY',
    });
  }

  // ── Layer 1: fast-path idempotency pre-check ──
  const priorEntry = await repo.findLedgerByIdempotencyKey(trimmedKey);
  if (priorEntry !== null) {
    return {
      kind: 'idempotent_replay',
      walletId: priorEntry.walletId.toString(),
      ledgerEntryId: priorEntry._id.toString(),
      balanceAfter: priorEntry.balanceAfter,
    };
  }

  // ── Ensure the wallet exists ──
  //
  // Outside the transaction, because wallet creation is itself
  // idempotent-by-unique-index (provider_wallet_unique) and because a
  // grant to a fresh provider would otherwise have to open a
  // transaction just to discover the wallet is missing. Doing it here
  // means the transaction below only handles the two writes that MUST
  // be atomic together: the balance `$inc` and the ledger insert.
  //
  // The returned document is discarded — the transactional
  // `creditWalletAtomically` below re-reads the post-credit wallet
  // (with `{ returnDocument: 'after' }`), so there is no need to thread the value
  // through.
  await ensureWallet(providerId);

  // ── Layer 2: transactional credit + ledger insert ──
  const session = await mongoose.connection.startSession();
  try {
    const outcome = await session.withTransaction(async () => {
      const credited = await repo.creditWalletAtomically(
        providerId,
        amount,
        session,
      );
      if (credited === null) {
        // The wallet existed moments ago (ensureWallet returned it).
        // A null here means it was deleted between that read and this
        // write. This is a data-integrity anomaly — throw, let the
        // transaction roll back, and surface loudly.
        throw new Error(
          'grantCredits: wallet disappeared between ensureWallet and ' +
            'creditWalletAtomically. Concurrent deletion suspected.',
        );
      }

      const ledger = await repo.insertLedgerEntry(
        {
          walletId: credited._id.toString(),
          providerId,
          reason,
          delta: amount,
          balanceAfter: credited.balance,
          referenceType: refType,
          referenceId: refId,
          idempotencyKey: trimmedKey,
        },
        session,
      );

      // Inside a session, `insertLedgerEntry` re-throws E11000 rather
      // than returning `{ created: false }` — the transaction must
      // abort so the prior `$inc` rolls back. So if we reach this line,
      // the insert was created fresh.
      return {
        kind: 'granted' as const,
        walletId: credited._id.toString(),
        ledgerEntryId: ledger.entry._id.toString(),
        balanceAfter: credited.balance,
      };
    });

    return outcome;
  } catch (err) {
    // Duplicate key inside the transaction → a concurrent caller with
    // the same idempotencyKey won the race. Re-read the winner OUTSIDE
    // the transaction and return its data as an idempotent replay.
    if (isDuplicateKeyError(err)) {
      const winner = await repo.findLedgerByIdempotencyKey(trimmedKey);
      if (winner !== null) {
        return {
          kind: 'idempotent_replay',
          walletId: winner.walletId.toString(),
          ledgerEntryId: winner._id.toString(),
          balanceAfter: winner.balanceAfter,
        };
      }
      // Duplicate key but no re-readable row — the index and the
      // collection are inconsistent. Fail loudly; do not swallow.
      throw ApiError.internal(
        `grantCredits: duplicate-key on '${trimmedKey}' but the winning ` +
          `ledger row could not be re-read. Index/collection inconsistency ` +
          `requires investigation.`,
        { code: 'LEDGER_INDEX_INCONSISTENT' },
      );
    }
    throw err;
  } finally {
    await session.endSession();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Private helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The credit-consuming arm of `consumeResponseForQuotation`. Runs the
 * debit and the ledger insert inside a single transaction, using the
 * caller-supplied `idempotencyKey`.
 *
 * The fast-path pre-check for this key has ALREADY run (in the caller)
 * — this function is only reached when no prior ledger row exists.
 * The only remaining race is a concurrent request inserting the same
 * key between the caller's pre-check and this transaction; that race
 * is handled below via E11000 → re-read → `idempotent_replay`.
 *
 * `wallet` lookup is outside the transaction for the same reason as
 * `grantCredits` — a missing wallet is a terminal 422, not a
 * retryable condition.
 */
async function consumeCreditForQuotation(
  providerId: string,
  quotationId: string,
  idempotencyKey: string,
): Promise<CreditConsumedOutcome | ReplayOutcome> {
  const wallet = await repo.findWalletByProviderId(providerId);
  if (wallet === null) {
    // No wallet at all means no credits have ever been purchased or
    // granted for this provider. Surface as the same 422 a zero-balance
    // wallet produces — from the caller's perspective, both mean
    // "you need to buy credits".
    throw ApiError.unprocessableEntity(
      'You need at least one credit to respond to this lead. ' +
        'Purchase credits to continue.',
      ['No credit wallet exists for this provider.'],
      { code: 'PROVIDER_INSUFFICIENT_CREDITS' },
    );
  }

  const session = await mongoose.connection.startSession();
  try {
    const outcome = await session.withTransaction(async () => {
      const debited = await repo.debitWalletAtomically(
        providerId,
        CREDITS_PER_QUOTATION_RESPONSE,
        session,
      );
      if (debited === null) {
        // The `$gte` guard rejected the debit — the wallet's balance
        // is below CREDITS_PER_QUOTATION_RESPONSE. Throw the sentinel
        // so the outer catch can distinguish this from an E11000 race.
        throw new InsufficientCreditsError();
      }

      const ledger = await repo.insertLedgerEntry(
        {
          walletId: debited._id.toString(),
          providerId,
          reason: 'quotation_charge',
          delta: -CREDITS_PER_QUOTATION_RESPONSE,
          balanceAfter: debited.balance,
          referenceType: QUOTATION_REFERENCE_TYPE,
          referenceId: quotationId,
          idempotencyKey,
        },
        session,
      );

      // Reaching this line means the insert was created fresh —
      // inside a session, `insertLedgerEntry` throws on duplicate
      // rather than returning `{ created: false }`. So the ledger's
      // `_id` is always present here.
      return {
        kind: 'credit_consumed' as const,
        walletId: debited._id.toString(),
        ledgerEntryId: ledger.entry._id.toString(),
        balanceAfter: debited.balance,
      };
    });

    return outcome;
  } catch (err) {
    // ── Insufficient credits (the $gte guard) ──
    if (err instanceof InsufficientCreditsError) {
      throw ApiError.unprocessableEntity(
        'You have no credits available to respond to this lead. ' +
          'Purchase credits to continue.',
        ['Insufficient credit balance.'],
        { code: 'PROVIDER_INSUFFICIENT_CREDITS' },
      );
    }

    // ── Duplicate key → concurrent request won the same key ──
    if (isDuplicateKeyError(err)) {
      const winner = await repo.findLedgerByIdempotencyKey(idempotencyKey);
      if (winner !== null) {
        return {
          kind: 'idempotent_replay',
          walletId: winner.walletId.toString(),
          ledgerEntryId: winner._id.toString(),
          balanceAfter: winner.balanceAfter,
        };
      }
      throw ApiError.internal(
        `consumeCreditForQuotation: duplicate-key on '${idempotencyKey}' ` +
          `but the winning ledger row could not be re-read. ` +
          `Index/collection inconsistency requires investigation.`,
        { code: 'LEDGER_INDEX_INCONSISTENT' },
      );
    }

    throw err;
  } finally {
    await session.endSession();
  }
}

/**
 * Return the provider's wallet, creating it on demand if absent.
 *
 * Idempotent under concurrency: if two callers race to create, one
 * wins the `provider_wallet_unique` index, the loser catches E11000
 * and re-reads the winner. If the re-read still returns null after a
 * duplicate-key, the database is in an inconsistent state and we
 * fail loudly.
 */
async function ensureWallet(providerId: string): Promise<LeanCreditWallet> {
  const existing = await repo.findWalletByProviderId(providerId);
  if (existing !== null) {
    return existing;
  }

  try {
    return await repo.createWallet(providerId);
  } catch (err) {
    if (!isDuplicateKeyError(err)) {
      throw err;
    }
    // Race lost — another caller created the wallet first.
    const reRead = await repo.findWalletByProviderId(providerId);
    if (reRead === null) {
      throw ApiError.internal(
        'ensureWallet: duplicate-key on wallet create but the winning ' +
          'row could not be re-read. Index/collection inconsistency ' +
          'requires investigation.',
        { code: 'WALLET_INDEX_INCONSISTENT' },
      );
    }
    return reRead;
  }
}

/**
 * True if `err` is a MongoDB duplicate-key error (code 11000).
 * Same `unknown`-aware narrowing pattern used in
 * `subscription.repository.ts` — duplicated here rather than exported
 * from the repository because it is an internal implementation detail
 * of that module, not part of its public surface.
 */
function isDuplicateKeyError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) {
    return false;
  }
  const e = err as { code?: unknown; name?: unknown };
  return e.code === 11000 || e.name === 'MongoServerError';
}