/**
 * @businessplus/api -- inspect a single Order + its transactions
 * (READ-ONLY)
 *
 * Prints the full document for one Order, all PaymentTransactions
 * attached to it, and all WebhookEvents correlated to it (usually
 * zero on localhost -- PayPal cannot reach 127.0.0.1).
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY THIS SCRIPT EXISTS
 * ─────────────────────────────────────────────────────────────────
 *
 *   After a sandbox test, we need to verify that the full persistence
 *   chain landed correctly:
 *
 *     Order.created
 *       ├── pricingCatalogVersion snapshotted
 *       ├── items[].unitPrice snapshot
 *       ├── total
 *       ├── paypalOrderId attached
 *       └── PaymentTransaction (status: 'completed')
 *
 *   Rather than manually query Mongo, this script prints everything
 *   in a format designed to answer "did the write path work?" in a
 *   single read.
 *
 * ─────────────────────────────────────────────────────────────────
 * READ-ONLY GUARANTEE
 * ─────────────────────────────────────────────────────────────────
 *
 *   Only `.findById()` and `.find()` calls. No writes.
 *
 * ─────────────────────────────────────────────────────────────────
 * USAGE
 * ─────────────────────────────────────────────────────────────────
 *
 *   Inspect a specific order:
 *     npx tsx --env-file=../../.env src/scripts/inspect-order.ts <orderId>
 *
 *   Inspect the most recently created order:
 *     npx tsx --env-file=../../.env src/scripts/inspect-order.ts
 */

import { Types } from 'mongoose';

import { connectDatabase, disconnectDatabase } from '../config/database';
import { Order } from '../shared/models/Order.model';
import { PaymentTransaction } from '../shared/models/PaymentTransaction.model';
import { WebhookEvent } from '../shared/models/WebhookEvent.model';

// ─────────────────────────────────────────────────────────────────
// Arg parsing
// ─────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const orderIdArg = args[0];
const HAS_ORDER_ID =
  orderIdArg !== undefined && Types.ObjectId.isValid(orderIdArg);

// ─────────────────────────────────────────────────────────────────
// Lean shapes -- only the fields this script reads
// ─────────────────────────────────────────────────────────────────

interface LeanOrderDoc {
  readonly _id: Types.ObjectId;
  readonly userId: Types.ObjectId | null;
  readonly guestEmail: string | null;
  readonly kind: string;
  readonly status: string;
  readonly items: readonly {
    readonly id: string;
    readonly description: string;
    readonly quantity: number;
    readonly unitPrice: {
      readonly amountMinor: number;
      readonly currency: string;
    };
    readonly subtotal: {
      readonly amountMinor: number;
      readonly currency: string;
    };
    readonly referenceType: string | null;
    readonly referenceId: string | null;
  }[];
  readonly total: {
    readonly amountMinor: number;
    readonly currency: string;
  };
  readonly paymentProvider: string;
  readonly paypalOrderId: string | null;
  readonly fulfillmentReferenceId: Types.ObjectId | null;
  readonly pricingCatalogVersion: number | null;
  readonly paidAt: Date | null;
  readonly fulfilledAt: Date | null;
  readonly refundedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

interface LeanTxDoc {
  readonly _id: Types.ObjectId;
  readonly type: string;
  readonly status: string;
  readonly amount: {
    readonly amountMinor: number;
    readonly currency: string;
  };
  readonly paypalTransactionId: string | null;
  readonly failureReason: string | null;
  readonly idempotencyKey: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

interface LeanWebhookDoc {
  readonly _id: Types.ObjectId;
  readonly paypalEventId: string;
  readonly eventType: string;
  readonly processed: boolean;
  readonly receivedAt: Date;
}

// ─────────────────────────────────────────────────────────────────
// Formatting
// ─────────────────────────────────────────────────────────────────

function section(label: string): void {
  console.log('');
  console.log('════════════════════════════════════════════════════════════════');
  console.log(label);
  console.log('════════════════════════════════════════════════════════════════');
}

function fmtDate(d: Date | null): string {
  return d === null ? '(null)' : d.toISOString();
}

function fmtMoney(m: {
  readonly amountMinor: number;
  readonly currency: string;
}): string {
  return `${m.amountMinor} minor / ${m.currency}`;
}

// ─────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  await connectDatabase();
  console.log('[inspect-order] connected to MongoDB');

  try {
    // ── Resolve the Order ──
    const order = HAS_ORDER_ID
      ? await Order.findById(orderIdArg).lean<LeanOrderDoc>().exec()
      : await Order.findOne({})
          .sort({ createdAt: -1 })
          .lean<LeanOrderDoc>()
          .exec();

    if (order === null) {
      console.log(
        HAS_ORDER_ID
          ? `[inspect-order] no Order with _id=${orderIdArg}`
          : '[inspect-order] no Orders in the DB at all.',
      );
      return;
    }

    // ── ORDER ──
    section('ORDER');
    console.log(`  _id:                     ${order._id.toString()}`);
    console.log(
      `  userId:                  ${order.userId !== null ? order.userId.toString() : '(null)'}`,
    );
    console.log(`  guestEmail:              ${order.guestEmail ?? '(null)'}`);
    console.log(`  kind:                    ${order.kind}`);
    console.log(`  status:                  ${order.status}`);
    console.log(`  paymentProvider:         ${order.paymentProvider}`);
    console.log(`  paypalOrderId:           ${order.paypalOrderId ?? '(null)'}`);
    console.log(
      `  fulfillmentReferenceId:  ${order.fulfillmentReferenceId !== null ? order.fulfillmentReferenceId.toString() : '(null)'}`,
    );
    console.log(
      `  pricingCatalogVersion:   ${order.pricingCatalogVersion ?? '(null)'}  ← snapshot of the price book that priced this order`,
    );
    console.log(`  paidAt:                  ${fmtDate(order.paidAt)}`);
    console.log(`  fulfilledAt:             ${fmtDate(order.fulfilledAt)}`);
    console.log(`  refundedAt:              ${fmtDate(order.refundedAt)}`);
    console.log(`  createdAt:               ${fmtDate(order.createdAt)}`);
    console.log(`  updatedAt:               ${fmtDate(order.updatedAt)}`);

    console.log('');
    console.log(`  total:                   ${fmtMoney(order.total)}`);

    console.log('');
    console.log(`  items (${order.items.length}):`);
    for (const item of order.items) {
      console.log(`    ├─ id:              ${item.id}`);
      console.log(`    │  description:     ${item.description}`);
      console.log(`    │  quantity:        ${item.quantity}`);
      console.log(`    │  unitPrice:       ${fmtMoney(item.unitPrice)}`);
      console.log(`    │  subtotal:        ${fmtMoney(item.subtotal)}`);
      console.log(`    │  referenceType:   ${item.referenceType ?? '(null)'}`);
      console.log(`    │  referenceId:     ${item.referenceId ?? '(null)'}`);
      console.log(`    └─`);
    }

    // ── PAYMENT TRANSACTIONS ──
    section('PAYMENT TRANSACTIONS');
    const txs = await PaymentTransaction.find({ orderId: order._id })
      .sort({ createdAt: 1 })
      .lean<LeanTxDoc[]>()
      .exec();

    if (txs.length === 0) {
      console.log('  (none)');
    } else {
      for (const tx of txs) {
        console.log(`  _id:                     ${tx._id.toString()}`);
        console.log(`    type:                  ${tx.type}`);
        console.log(`    status:                ${tx.status}`);
        console.log(`    amount:                ${fmtMoney(tx.amount)}`);
        console.log(
          `    paypalTransactionId:   ${tx.paypalTransactionId ?? '(null)'}`,
        );
        console.log(`    idempotencyKey:        ${tx.idempotencyKey}`);
        console.log(
          `    failureReason:         ${tx.failureReason ?? '(none)'}`,
        );
        console.log(`    createdAt:             ${fmtDate(tx.createdAt)}`);
        console.log(`    updatedAt:             ${fmtDate(tx.updatedAt)}`);
        console.log('');
      }
    }

    // ── WEBHOOK EVENTS ──
    section('WEBHOOK EVENTS');
    const webhooks = await WebhookEvent.find({ relatedOrderId: order._id })
      .sort({ receivedAt: 1 })
      .lean<LeanWebhookDoc[]>()
      .exec();

    if (webhooks.length === 0) {
      console.log('  (none)');
      console.log('');
      console.log(
        '  On localhost this is EXPECTED. PayPal cannot reach 127.0.0.1',
      );
      console.log(
        '  from their servers, so the webhook is never delivered here.',
      );
      console.log(
        '  The Order will remain `pending` until it runs against a',
      );
      console.log(
        '  deployed API with a public URL (or an ngrok tunnel).',
      );
    } else {
      for (const w of webhooks) {
        console.log(`  _id:                     ${w._id.toString()}`);
        console.log(`    paypalEventId:         ${w.paypalEventId}`);
        console.log(`    eventType:             ${w.eventType}`);
        console.log(`    processed:             ${w.processed}`);
        console.log(`    receivedAt:            ${fmtDate(w.receivedAt)}`);
        console.log('');
      }
    }

    console.log('');
  } finally {
    await disconnectDatabase();
    console.log('[inspect-order] disconnected');
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[inspect-order] FATAL: ${message}`);
  if (err instanceof Error && err.stack !== undefined) {
    console.error(err.stack);
  }
  process.exitCode = 1;
});