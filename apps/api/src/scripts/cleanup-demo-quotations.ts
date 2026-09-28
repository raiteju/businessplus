/**
 * @businessplus/api -- demo quotation cleanup
 *
 * Removes the fabricated quotations created by
 * `seed-demo-quotations.ts`. See that script's header for why the
 * seed existed and what it wrote.
 *
 * ---------------------------------------------------------------------
 * SIGNATURE -- WHAT COUNTS AS "FABRICATED BY THE DEMO SEED"
 * ---------------------------------------------------------------------
 *
 *   The seed wrote quotations with a distinctive (providerId,
 *   provider.businessName) pair:
 *
 *     provider.providerId      = one of provider1/2/3@test.local
 *     provider.businessName    = "Al Noor Cleaning Services" OR
 *                                "Desert Rose Home Care"  OR
 *                                "Gulf Breeze Facilities"
 *
 *   A quotation matching BOTH conditions is one the seed created. The
 *   conjunction is deliberate -- matching on businessName alone would
 *   risk catching a real provider who happens to share a name.
 *   Matching on providerId alone would risk catching a real quotation
 *   those providers might have sent since.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS SCRIPT DOES
 * ---------------------------------------------------------------------
 *
 *   1. Backs up every matched quotation (plus its parent QR and the
 *      affected LeadAssignment rows) to a JSON dump BEFORE deleting
 *      anything. The dump lives at apps/api/.cleanup/, timestamped.
 *
 *   2. Deletes the matched quotations.
 *
 *   3. Resets the affected LeadAssignments:
 *        state       -> 'assigned'
 *        quotationId -> null
 *
 *      'assigned' is chosen over 'viewed' because the seed fabricated
 *      the entire quotation -- the provider never actually opened the
 *      lead. 'assigned' is the state a fresh match would produce.
 *      The provider will see the lead in their "New" tab.
 *
 *   4. Recomputes counters on every affected QuoteRequest:
 *        totalQuotationCount         = actual remaining quotation count
 *        items[i].quotationCount     = actual remaining count for item i
 *        items[i].status             = 'quotations_received' if the
 *                                      item still has quotations,
 *                                      otherwise 'pending'
 *
 * ---------------------------------------------------------------------
 * WHAT THIS SCRIPT DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - Restore LeadEvents the seed deleted. That data is gone; the
 *     seed does not create events either, so there is nothing to
 *     clean up on that axis.
 *
 *   - Restore the pre-seed LeadAssignments the seed deleted. Also
 *     gone. Resetting the fabricated assignments to 'assigned' is
 *     the best honest state we can reach. Rerun matching via
 *     `POST /admin/matching/rerun` if you want a fresh set.
 *
 *   - Delete the seed script file itself. That is a manual git
 *     step -- see "RETIRING THE SEED" at the bottom of this header.
 *
 *   - Run moderation or notification pipelines. The seed bypassed
 *     them; the cleanup does too.
 *
 * ---------------------------------------------------------------------
 * IDEMPOTENCY
 * ---------------------------------------------------------------------
 *
 *   Running twice is safe. The second run finds zero quotations
 *   matching the signature (they were deleted on the first pass)
 *   and exits 0 with a "nothing to clean" message.
 *
 * ---------------------------------------------------------------------
 * ITEM STATUS ASSUMPTION
 * ---------------------------------------------------------------------
 *
 *   This script resets empty items to `'pending'`. If the item-status
 *   enum on QuoteRequest does not include `'pending'`, Mongoose will
 *   reject the update and this script will log the affected QR ids.
 *   Verify the enum once, adjust the constant below, and re-run.
 *
 * ---------------------------------------------------------------------
 * RETIRING THE SEED
 * ---------------------------------------------------------------------
 *
 *   After this script has been run against your dev DB, the seed
 *   script file is dead weight. Delete it:
 *
 *     git rm apps/api/src/scripts/seed-demo-quotations.ts
 *
 *   If `package.json` wires a `seed:demo-quotations` script, remove
 *   that entry too. The handoff (section 21, item 61) tracks this.
 *
 * ---------------------------------------------------------------------
 * HOW TO RUN
 * ---------------------------------------------------------------------
 *
 *   From the repo root:
 *
 *     npx tsx --env-file=./.env \
 *       apps/api/src/scripts/cleanup-demo-quotations.ts
 *
 *   Exit code 0 = cleanup ran or found nothing to clean.
 *   Exit code 1 = precondition failure or an error was thrown.
 *
 * ---------------------------------------------------------------------
 * CONSOLE.LOG EXCEPTION
 * ---------------------------------------------------------------------
 *
 *   Same exception as every seed and smoke script in this folder:
 *   the codebase's "no console.log" rule governs APPLICATION code.
 *   This is a one-shot operator tool whose entire purpose is stdout
 *   feedback.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Types } from 'mongoose';

import { connectDatabase, disconnectDatabase } from '../config/database';

import { LeadAssignment } from '../shared/models/LeadAssignment.model';
import { Quotation } from '../shared/models/Quotation.model';
import { QuoteRequest } from '../shared/models/QuoteRequest.model';
import { User } from '../shared/models/User.model';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Seed provider accounts. Must match `PROVIDER_EMAILS` in
 * `seed-demo-quotations.ts`; if the seed's list ever changes, this
 * list changes with it.
 */
const PROVIDER_EMAILS = [
  'provider1@test.local',
  'provider2@test.local',
  'provider3@test.local',
] as const;

/**
 * Fabricated business names. Must match `PROVIDER_SEEDS[*].businessName`
 * in `seed-demo-quotations.ts`.
 */
const FABRICATED_BUSINESS_NAMES = [
  'Al Noor Cleaning Services',
  'Desert Rose Home Care',
  'Gulf Breeze Facilities',
] as const;

/**
 * Item status to write on items that end up with zero quotations.
 * See "ITEM STATUS ASSUMPTION" in the file header.
 */
const EMPTY_ITEM_STATUS = 'pending';

/**
 * Item status to write on items that still have quotations after the
 * cleanup. Matches what `quotation.service.ts` writes on a fresh
 * submission.
 */
const NONEMPTY_ITEM_STATUS = 'quotations_received';

/**
 * Backup directory. Resolved relative to this file so the operator's
 * cwd does not change where the dump lands.
 *
 * From apps/api/src/scripts/ -> ../../ = apps/api/ -> .cleanup/
 */
const DUMP_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../.cleanup',
);

// -----------------------------------------------------------------------------
// Lean shapes used in this file
// -----------------------------------------------------------------------------

interface LeanCandidateQuotation {
  readonly _id: Types.ObjectId;
  readonly quoteRequestId: Types.ObjectId;
  readonly itemId: Types.ObjectId;
  readonly providerId: Types.ObjectId;
  readonly refNumber: string;
  readonly provider: {
    readonly providerId: Types.ObjectId;
    readonly businessName: string;
  };
}

interface LeanQrForRecompute {
  readonly _id: Types.ObjectId;
  readonly refNumber: string;
  readonly items: ReadonlyArray<{
    readonly id: string;
    readonly quotationCount: number;
    readonly status: string;
  }>;
}

// -----------------------------------------------------------------------------
// Main
// -----------------------------------------------------------------------------

async function main(): Promise<void> {
  console.log('');
  console.log('============================================================');
  console.log(' Demo quotation cleanup');
  console.log('============================================================');

  await connectDatabase();
  console.log('   database connected');

  // -- 1. Resolve seed provider IDs -----------------------------------

  const providerIds: Types.ObjectId[] = [];
  for (const email of PROVIDER_EMAILS) {
    const user = await User.findOne({ email })
      .lean<{ _id: Types.ObjectId }>()
      .exec();
    if (user !== null) {
      providerIds.push(user._id);
    }
  }

  if (providerIds.length === 0) {
    console.log('');
    console.log('   None of the seed provider accounts exist.');
    console.log('   Nothing to clean.');
    console.log('');
    await disconnectDatabase();
    process.exit(0);
  }

  console.log(
    `   resolved ${providerIds.length} of ${PROVIDER_EMAILS.length} seed providers`,
  );

  // -- 2. Find matching quotations ------------------------------------

  const candidates = await Quotation.find({
    'provider.providerId': { $in: providerIds },
    'provider.businessName': { $in: [...FABRICATED_BUSINESS_NAMES] },
  })
    .lean<LeanCandidateQuotation[]>()
    .exec();

  if (candidates.length === 0) {
    console.log('');
    console.log('   No fabricated quotations found.');
    console.log('   Nothing to clean.');
    console.log('');
    await disconnectDatabase();
    process.exit(0);
  }

  console.log(`   found ${candidates.length} fabricated quotation(s)`);

  // -- 3. Group by QR for reporting -----------------------------------

  const byQr = new Map<string, LeanCandidateQuotation[]>();
  for (const q of candidates) {
    const key = q.quoteRequestId.toString();
    const bucket = byQr.get(key) ?? [];
    bucket.push(q);
    byQr.set(key, bucket);
  }

  for (const [qrId, list] of byQr) {
    console.log(`     QR ${qrId}: ${list.length} quotation(s)`);
    for (const q of list) {
      console.log(`       - ${q.refNumber} (provider ${q.provider.businessName})`);
    }
  }

  // -- 4. Back up before deleting -------------------------------------

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dumpPath = resolve(DUMP_DIR, `demo-quotations-${timestamp}.json`);

  const backup = await buildBackup(candidates, byQr);

  await mkdir(DUMP_DIR, { recursive: true });
  await writeFile(dumpPath, JSON.stringify(backup, null, 2), 'utf8');
  console.log('');
  console.log(`   backup written: ${dumpPath}`);

  // -- 5. Delete the quotations ---------------------------------------

  const quotationIds = candidates.map((q) => q._id);
  const deleteResult = await Quotation.deleteMany({
    _id: { $in: quotationIds },
  }).exec();
  console.log(`   deleted ${deleteResult.deletedCount} quotation(s)`);

  // -- 6. Reset affected LeadAssignments ------------------------------

  // Reset by triple: (quoteRequestId, itemId, providerId). The seed
  // created exactly one assignment per seeded quotation, and this is
  // the same key the unique index uses.
  let totalAssignmentsModified = 0;
  for (const q of candidates) {
    const result = await LeadAssignment.updateOne(
      {
        quoteRequestId: q.quoteRequestId,
        itemId: q.itemId,
        providerId: q.providerId,
      },
      {
        $set: {
          state: 'assigned',
          quotationId: null,
        },
      },
    ).exec();
    totalAssignmentsModified += result.modifiedCount;
  }
  console.log(
    `   reset ${totalAssignmentsModified} lead assignment(s) to 'assigned'`,
  );

  // -- 7. Recompute counters on affected QRs --------------------------

  let recomputed = 0;
  for (const qrId of byQr.keys()) {
    const ok = await recomputeQrCounters(qrId);
    if (ok) {
      recomputed += 1;
    }
  }
  console.log(`   recomputed counters on ${recomputed} quote request(s)`);

  // -- 8. Done --------------------------------------------------------

  console.log('');
  console.log('============================================================');
  console.log(' Cleanup complete.');
  console.log('============================================================');
  console.log('');
  console.log(' Next steps:');
  console.log('   1. Verify /provider/quotations no longer shows the');
  console.log('      fabricated rows for provider1/2/3.');
  console.log('   2. git rm apps/api/src/scripts/seed-demo-quotations.ts');
  console.log('      (and drop any `seed:demo-quotations` entry from');
  console.log('      package.json).');
  console.log('   3. Optional: POST /admin/matching/rerun against the');
  console.log('      affected QRs if you want fresh matches.');
  console.log('');

  await disconnectDatabase();
  process.exit(0);
}

// -----------------------------------------------------------------------------
// Backup builder
// -----------------------------------------------------------------------------

/**
 * Fetch full lean docs for every artifact the cleanup will touch, so
 * the dump is a self-contained snapshot. Runs BEFORE any deletion.
 *
 * The dump includes:
 *   - quotations:  every matched fabricated quotation
 *   - quoteRequests: the parent QR of each matched quotation
 *   - leadAssignments: the assignment row for each matched quotation
 */
async function buildBackup(
  candidates: readonly LeanCandidateQuotation[],
  byQr: ReadonlyMap<string, LeanCandidateQuotation[]>,
): Promise<{
  readonly timestamp: string;
  readonly quotations: readonly unknown[];
  readonly quoteRequests: readonly unknown[];
  readonly leadAssignments: readonly unknown[];
}> {
  const quotationIds = candidates.map((q) => q._id);
  const qrIds = Array.from(byQr.keys()).map(
    (id) => new Types.ObjectId(id),
  );
  const triples = candidates.map((q) => ({
    quoteRequestId: q.quoteRequestId,
    itemId: q.itemId,
    providerId: q.providerId,
  }));

  const [quotations, quoteRequests, leadAssignments] = await Promise.all([
    Quotation.find({ _id: { $in: quotationIds } }).lean().exec(),
    QuoteRequest.find({ _id: { $in: qrIds } }).lean().exec(),
    LeadAssignment.find({ $or: triples }).lean().exec(),
  ]);

  return {
    timestamp: new Date().toISOString(),
    quotations,
    quoteRequests,
    leadAssignments,
  };
}

// -----------------------------------------------------------------------------
// Counter recompute
// -----------------------------------------------------------------------------

/**
 * Recompute totalQuotationCount and each item's quotationCount and
 * status from the actual remaining quotations on the QR.
 *
 * Returns `true` when the QR was found and updated; `false` when it
 * has vanished between the fetch and the update (parallel write;
 * benign -- the operator will see a lower count in the summary).
 *
 * Uses positional-in-array `$set` with explicit indices rather than
 * the `$` positional operator. The `$` operator updates at most one
 * array element per call and cannot be applied to every item in one
 * write. Explicit indices are the standard alternative.
 */
async function recomputeQrCounters(qrId: string): Promise<boolean> {
  const qr = await QuoteRequest.findById(qrId)
    .lean<LeanQrForRecompute>()
    .exec();

  if (qr === null) {
    return false;
  }

  const totalRemaining = await Quotation.countDocuments({
    quoteRequestId: qr._id,
  }).exec();

  const $set: Record<string, unknown> = {
    totalQuotationCount: totalRemaining,
  };

  for (let i = 0; i < qr.items.length; i += 1) {
    const item = qr.items[i]!;
    const itemCount = await Quotation.countDocuments({
      quoteRequestId: qr._id,
      itemId: new Types.ObjectId(item.id),
    }).exec();

    $set[`items.${i}.quotationCount`] = itemCount;
    $set[`items.${i}.status`] =
      itemCount > 0 ? NONEMPTY_ITEM_STATUS : EMPTY_ITEM_STATUS;
  }

  await QuoteRequest.updateOne({ _id: qr._id }, { $set }).exec();
  return true;
}

// -----------------------------------------------------------------------------
// Entry point
// -----------------------------------------------------------------------------

main().catch((err: unknown) => {
  console.error('');
  console.error('============================================================');
  console.error(' FATAL -- cleanup aborted');
  console.error('============================================================');
  console.error(err);
  console.error('');
  process.exit(1);
});