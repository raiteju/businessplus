/**
 * replay-webhooks.ts -- re-run stored PayPal webhook events that failed.
 *
 * Every webhook PayPal sends is stored before it is processed. If
 * processing throws (a bug, a database hiccup), the event stays
 * `processed: false` with a `processingError`. PayPal's own "resend"
 * does NOT help: the event ID is already stored, so it is skipped as a
 * duplicate. This script re-runs those stored events through the same
 * handler (`processWebhookEvent`), which is idempotent.
 *
 * USAGE (from the repo root)
 *   npm run webhooks:replay --workspace=apps/api            list only
 *   npm run webhooks:replay --workspace=apps/api -- --apply replay them
 */

import { connectDatabase, disconnectDatabase } from '../config/database';
import { processWebhookEvent } from '../modules/payment/paypal-webhook.service';
import { WebhookEvent } from '../shared/models/WebhookEvent.model';

function line(text = ''): void {
  process.stdout.write(`${text}\n`);
}

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  await connectDatabase();

  const events = await WebhookEvent.find({ processed: false })
    .sort({ receivedAt: 1 })
    .lean()
    .exec();

  line(`Unprocessed webhook events: ${events.length}`);
  for (const event of events) {
    line(
      `  ${event._id.toString()}  ${event.eventType}  ` +
        `${event.receivedAt.toISOString()}  error: ${event.processingError ?? '-'}`,
    );
  }

  if (!apply || events.length === 0) {
    line();
    line(apply ? 'Nothing to replay.' : 'Nothing changed. Re-run with --apply to replay them.');
    return;
  }

  line();
  for (const event of events) {
    const id = event._id.toString();
    try {
      await processWebhookEvent(id);
      line(`  OK      ${id}  ${event.eventType}`);
    } catch (err) {
      line(`  FAILED  ${id}  ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

main()
  .catch((err: unknown) => {
    process.stderr.write(`replay-webhooks failed: ${String(err)}\n`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDatabase().catch(() => undefined);
  });
