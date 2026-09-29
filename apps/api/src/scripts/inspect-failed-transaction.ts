/**
 * @businessplus/api -- inspect a failed PaymentTransaction (READ-ONLY)
 *
 * Prints the most recent failed PaymentTransaction for a given order
 * OR the most recent failed transaction overall. Uses the
 * `providerPayload` field, which the checkout path writes from
 * `PaypalApiError.rawBody` -- the exact JSON PayPal returned.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY THIS SCRIPT EXISTS
 * ─────────────────────────────────────────────────────────────────
 *
 *   When PayPal rejects a checkout with a 4xx, our API wraps it in a
 *   generic `PAYPAL_API_ERROR` for the frontend. The FRONTEND sees
 *   only "PayPal rejected the checkout request." -- a user-friendly
 *   message that hides the actual diagnostic.
 *
 *   The actual diagnostic (exact PayPal error code, name, message,
 *   debug_id, and field-level issues) is in:
 *
 *     PaymentTransaction.providerPayload
 *
 *   This script fetches it without requiring a Mongo shell, without
 *   needing to know the model internals, and prints it in a shape
 *   that is easy to act on.
 *
 * ─────────────────────────────────────────────────────────────────
 * READ-ONLY GUARANTEE
 * ─────────────────────────────────────────────────────────────────
 *
 *   Only `.find()` / `.findOne()` calls. No writes.
 *
 * ─────────────────────────────────────────────────────────────────
 * USAGE
 * ─────────────────────────────────────────────────────────────────
 *
 *   Most recent failed transaction (any order):
 *     npx tsx --env-file=../../.env src/scripts/inspect-failed-transaction.ts
 *
 *   Most recent failed transaction for a specific order:
 *     npx tsx --env-file=../../.env src/scripts/inspect-failed-transaction.ts <orderId>
 */

import { Types } from 'mongoose';

import { connectDatabase, disconnectDatabase } from '../config/database';
import { PaymentTransaction } from '../shared/models/PaymentTransaction.model';

const args = process.argv.slice(2);
const orderIdArg = args[0];
const HAS_ORDER_FILTER =
  orderIdArg !== undefined && Types.ObjectId.isValid(orderIdArg);

interface LeanTx {
  readonly _id: Types.ObjectId;
  readonly orderId: Types.ObjectId;
  readonly status: string;
  readonly amount: { readonly amountMinor: number; readonly currency: string };
  readonly idempotencyKey: string;
  readonly failureReason: string | null;
  readonly providerPayload: Record<string, unknown>;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

async function main(): Promise<void> {
  await connectDatabase();
  console.log('[inspect-failed-transaction] connected to MongoDB');

  try {
    const filter: Record<string, unknown> = { status: 'failed' };
    if (HAS_ORDER_FILTER) {
      filter.orderId = new Types.ObjectId(orderIdArg);
      console.log(
        `[inspect-failed-transaction] filtering by orderId=${orderIdArg}`,
      );
    }

    const tx = await PaymentTransaction.findOne(filter)
      .sort({ createdAt: -1 })
      .lean<LeanTx>()
      .exec();

    if (tx === null) {
      console.log(
        '[inspect-failed-transaction] no failed transactions found for the given filter.',
      );
      return;
    }

    console.log('');
    console.log('════════════════════════════════════════════════════════════════');
    console.log('MOST RECENT FAILED TRANSACTION');
    console.log('════════════════════════════════════════════════════════════════');
    console.log(`  _id:             ${tx._id.toString()}`);
    console.log(`  orderId:         ${tx.orderId.toString()}`);
    console.log(`  status:          ${tx.status}`);
    console.log(
      `  amount:          ${tx.amount.amountMinor} minor / ${tx.amount.currency}`,
    );
    console.log(`  idempotencyKey:  ${tx.idempotencyKey}`);
    console.log(`  createdAt:       ${tx.createdAt.toISOString()}`);
    console.log(`  updatedAt:       ${tx.updatedAt.toISOString()}`);
    console.log('');
    console.log('────────────────────────────────────────────────────────────────');
    console.log('failureReason (human string from PaypalApiError.message)');
    console.log('────────────────────────────────────────────────────────────────');
    console.log(`  ${tx.failureReason ?? '(none)'}`);
    console.log('');
    console.log('────────────────────────────────────────────────────────────────');
    console.log('providerPayload (raw JSON response from PayPal)');
    console.log('────────────────────────────────────────────────────────────────');
    console.log(JSON.stringify(tx.providerPayload, null, 2));
    console.log('');
  } finally {
    await disconnectDatabase();
    console.log('[inspect-failed-transaction] disconnected');
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[inspect-failed-transaction] FATAL: ${message}`);
  if (err instanceof Error && err.stack !== undefined) {
    console.error(err.stack);
  }
  process.exitCode = 1;
});