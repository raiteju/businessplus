/**
 * @businessplus/api -- pricing catalog version history backfill
 *
 * One-shot script that seeds `PricingCatalog.versions[]` for every
 * catalog that predates the version-history slice. Run ONCE, after
 * the schema change ships and BEFORE the admin console is used to
 * activate any catalog. Skipping this step would leave the
 * platform's existing catalogs (AE, NP, US, AU, AX) with an empty
 * history, and their next activation would push a snapshot at
 * version N+1 while version N remained unrecorded.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS
 * ─────────────────────────────────────────────────────────────────
 *
 *   `Order.pricingCatalogVersion` (see `Order.model.ts`) already
 *   snapshots the catalog version that priced each order. Until
 *   `versions[]` landed, that integer pointed at nothing once the
 *   catalog moved on -- the price book it referenced was
 *   overwritten on the next activation.
 *
 *   `versions[]` closes the gap going forward. This script closes
 *   the gap BACKWARD, as far as the data allows.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHAT IT DOES (AND CRITICALLY, WHAT IT DOES NOT DO)
 * ─────────────────────────────────────────────────────────────────
 *
 *   For every catalog with `isActive: true` and an empty
 *   `versions[]`, push ONE entry representing the catalog's CURRENT
 *   state at its CURRENT version.
 *
 *   It does NOT reconstruct prior versions. There is no data to
 *   reconstruct them from -- the price book was overwritten in
 *   place on every activation before this slice. Inventing entries
 *   for v1, v2, v3, v4 of the AE catalog (which is currently at v5)
 *   would be fabricating history we cannot verify. The honest
 *   position is: "history starts at the current version; anything
 *   before it is unrecoverable."
 *
 *   In practice this means:
 *
 *     AE (active, v5)  →  versions: [v5]     (v1..v4 remain a gap)
 *     NP (active, v1)  →  versions: [v1]     (complete history)
 *     US (active, v1)  →  versions: [v1]     (complete history)
 *     AU (draft,  v2)  →  SKIPPED            (see "WHY DRAFTS ARE
 *                                             SKIPPED" below)
 *     AX (not enabled) →  no catalog exists, nothing to do
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY DRAFTS ARE SKIPPED
 * ─────────────────────────────────────────────────────────────────
 *
 *   A catalog with `isActive: false` is a DRAFT. Its top-level
 *   fields may have been edited since the last time it was LIVE --
 *   the admin console's `deactivateCatalog` preserves the fields,
 *   but the subsequent draft-edit path can (and does) mutate them.
 *
 *   Example, from the recent smoke test on AU:
 *
 *     1. AU seeded at v1, live.
 *     2. Admin activates  → v2 live.
 *     3. Admin deactivates → v2 draft.
 *     4. Admin edits a credit pack price 25 → 26 while draft.
 *     5. Now: version = 2, top-level pack price = 26.
 *
 *   v2 was LIVE with price 25. The top-level now shows 26. If this
 *   script wrote the current top-level as a v2 history entry, it
 *   would record a price book that was NEVER live -- a lie told to
 *   every future reader of the history, including support chasing a
 *   billing dispute. That is worse than an empty history.
 *
 *   Skipping is the honest choice. A draft that was previously live
 *   will have a GAP in `versions[]` between its last recorded entry
 *   (none) and its next activation's entry (v3, after the current
 *   draft bumps to 3). That gap is real -- it reflects a period in
 *   which we genuinely do not know what the price book looked like
 *   when it was live. A gap is a fact; a fabricated entry is a lie.
 *
 *   A draft that has NEVER been live (fresh `enablePricingForCountry`
 *   at v1, or a seed-created catalog that was never activated) has
 *   nothing to skip -- its history is legitimately empty because
 *   nothing has ever been live. Its first activation will push v2.
 *
 * ─────────────────────────────────────────────────────────────────
 * IDEMPOTENCY -- SKIP BY DEFAULT, NO `--force`
 * ─────────────────────────────────────────────────────────────────
 *
 *   Running this script with no arguments will:
 *
 *     - For each catalog: IF `versions[]` is already non-empty, log
 *       a skip and touch nothing.
 *     - ELSE IF the catalog is a draft, log a skip and touch nothing.
 *     - ELSE IF the catalog is active but `activatedAt` is null (a
 *       data-integrity anomaly -- should be impossible), log a skip
 *       and touch nothing.
 *     - ELSE: push the snapshot.
 *
 *   Re-running is safe: a catalog that was backfilled on the first
 *   run has a non-empty `versions[]` and is skipped on the second.
 *
 *   There is deliberately NO `--force` flag. Overwriting a
 *   backfilled entry would destroy the record of a live price book,
 *   which is the exact thing this script exists to protect. If a
 *   bug in this script requires a re-run, the operator must clear
 *   `versions[]` for the affected catalogs manually (or via a
 *   dedicated repair script), and that act of clearing is the
 *   intended friction: it makes the destructive action explicit.
 *
 *   A `--dry-run` flag IS supported. It performs every read and
 *   computes every decision, but writes nothing. Use it first to
 *   verify which catalogs will be touched before committing.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY IT WRITES THROUGH THE MODEL, NOT THROUGH A REPOSITORY
 * ─────────────────────────────────────────────────────────────────
 *
 *   `admin-pricing.repository.setActiveState` is the runtime path
 *   that appends to `versions[]`, but it is coupled to the admin
 *   console's transition semantics: it requires a valid countryId
 *   string, expects the caller to have already validated the
 *   catalog's state, and performs an atomic activate/deactivate
 *   flip alongside the append. None of that fits a backfill -- this
 *   script neither activates nor deactivates anything; it only
 *   appends a snapshot to an already-live catalog.
 *
 *   Direct `PricingCatalog.updateOne({ _id }, { $push: { versions } })`
 *   is the correct primitive here. Same rationale as `seed-pricing.ts`
 *   ("WHY THE REPOSITORY IS NOT USED FOR THE EXISTENCE CHECK"):
 *   scripts perform setup operations the runtime path has no reason
 *   to expose, and a wrapper method used by exactly one script is
 *   worse than a one-line direct write in that script.
 *
 * ─────────────────────────────────────────────────────────────────
 * CONNECTION VIA `config/database.ts` (NOT RAW mongoose.connect)
 * ─────────────────────────────────────────────────────────────────
 *
 *   Matches `seed-pricing.ts`. The shared `connectDatabase` and
 *   `disconnectDatabase` helpers own retry, logging, DB-name
 *   selection, and graceful shutdown. See the seed's header
 *   "CONNECTION VIA `config/database.ts`" for the full rationale --
 *   it applies identically here.
 *
 * ─────────────────────────────────────────────────────────────────
 * RUNNING
 * ─────────────────────────────────────────────────────────────────
 *
 *   From `apps/api`:
 *
 *     npx tsx src/scripts/backfill-pricing-catalog-versions.ts --dry-run
 *     npx tsx src/scripts/backfill-pricing-catalog-versions.ts
 *
 *   Or, if a workspace script is added to package.json:
 *
 *     npm run backfill:pricing-versions --workspace=@businessplus/api
 *
 *   Requires the same MongoDB connection env vars as the API
 *   (`MONGODB_URI`, loaded by `config/env.ts`).
 *
 *   After this script runs successfully, the operator should NOT
 *   need to run it again. If new countries are enabled later via
 *   the admin console, their first activation writes a v2 entry
 *   through `setActiveState` -- no backfill required for them.
 */

import { Types } from 'mongoose';

import { connectDatabase, disconnectDatabase } from '../config/database';
import { PricingCatalog } from '../shared/models/PricingCatalog.model';

import type {
  CreditPackSubdoc,
  PricingCatalogVersionSubdoc,
  SubscriptionTierSubdoc,
  TaxConfigurationSubdoc,
} from '../shared/models/PricingCatalog.model';

// ─────────────────────────────────────────────────────────────────
// CLI parsing
// ─────────────────────────────────────────────────────────────────

const DRY_RUN = process.argv.slice(2).includes('--dry-run');

// ─────────────────────────────────────────────────────────────────
// Read shape -- one row per catalog
//
// Built via aggregation so the parent Country's code/name can be
// joined in a single round-trip for the log output. A pure
// `.find()` + a second `Country.find()` would work too, but the
// aggregation makes the join explicit and keeps the script to one
// DB read regardless of catalog count.
// ─────────────────────────────────────────────────────────────────

interface CatalogBackfillRow {
  readonly _id: Types.ObjectId;
  readonly countryId: Types.ObjectId;
  readonly countryCode: string | null;
  readonly countryName: string | null;
  readonly isActive: boolean;
  readonly version: number;
  readonly activatedAt: Date | null;
  readonly versions: readonly PricingCatalogVersionSubdoc[] | undefined;
  readonly creditPurchaseEnabled: boolean;
  readonly subscriptionEnabled: boolean;
  readonly creditPacks: readonly CreditPackSubdoc[];
  readonly subscriptions: readonly SubscriptionTierSubdoc[];
  readonly tax: TaxConfigurationSubdoc;
}

/**
 * Every catalog in the collection, joined with the parent Country's
 * code and name (both nullable -- a catalog whose Country was
 * deleted out-of-band still loads, with a visible `(unknown)` in
 * the log).
 *
 * The `$lookup` mirrors `admin-pricing.repository.findCatalogByCountryId`
 * (see "WHY $lookup (matching admin-provider.repository)" there).
 * The `$ifNull` wrappers handle the empty-array case -- the same
 * bug/fix pattern documented in that same file's header.
 */
async function loadAllCatalogs(): Promise<readonly CatalogBackfillRow[]> {
  return PricingCatalog.aggregate<CatalogBackfillRow>([
    {
      $lookup: {
        from: 'countries',
        localField: 'countryId',
        foreignField: '_id',
        as: 'countryArr',
      },
    },
    {
      $unwind: {
        path: '$countryArr',
        preserveNullAndEmptyArrays: true,
      },
    },
    {
      $project: {
        _id: 1,
        countryId: 1,
        countryCode: { $ifNull: ['$countryArr.code', null] },
        countryName: { $ifNull: ['$countryArr.name', null] },
        isActive: 1,
        version: 1,
        activatedAt: 1,
        versions: 1,
        creditPurchaseEnabled: 1,
        subscriptionEnabled: 1,
        creditPacks: 1,
        subscriptions: 1,
        tax: 1,
      },
    },
    // Deterministic order for readable output.
    { $sort: { countryId: 1 } },
  ]).exec();
}

// ─────────────────────────────────────────────────────────────────
// Decision logic
// ─────────────────────────────────────────────────────────────────

type BackfillDecision =
  | { readonly kind: 'backfill'; readonly snapshot: PricingCatalogVersionSubdoc }
  | { readonly kind: 'skip_already_has_history'; readonly detail: string }
  | { readonly kind: 'skip_draft'; readonly detail: string }
  | { readonly kind: 'skip_corrupt'; readonly detail: string };

/**
 * Decide what to do with one catalog. Pure function -- no DB writes,
 * no side effects. Testable in isolation if that ever becomes
 * worthwhile.
 *
 * Order of checks matters:
 *
 *   1. Already-has-history takes priority. A catalog that was
 *      ALREADY backfilled (or that has shipped its first activation
 *      through the runtime path since the schema change) must never
 *      be touched, regardless of its current state.
 *
 *   2. Draft next. Drafts are skipped for the reasons documented in
 *      the file header ("WHY DRAFTS ARE SKIPPED").
 *
 *   3. Active-but-no-activatedAt is a data anomaly. It should be
 *      impossible (the service layer sets `activatedAt` on every
 *      activate), but if it happened -- a manual DB edit, a future
 *      bug -- the honest response is to skip and let a human
 *      investigate. Writing a snapshot with a fabricated
 *      `activatedAt` would corrupt the history.
 *
 *   4. Otherwise: backfill.
 */
function decide(row: CatalogBackfillRow): BackfillDecision {
  const existingHistoryCount = row.versions?.length ?? 0;

  if (existingHistoryCount > 0) {
    return {
      kind: 'skip_already_has_history',
      detail: `already has ${existingHistoryCount} version entr${
        existingHistoryCount === 1 ? 'y' : 'ies'
      }`,
    };
  }

  if (!row.isActive) {
    return {
      kind: 'skip_draft',
      detail:
        `DRAFT at v${row.version} -- current fields may not match what ` +
        `was last live; backfilling would fabricate history`,
    };
  }

  if (row.activatedAt === null) {
    return {
      kind: 'skip_corrupt',
      detail:
        `ACTIVE at v${row.version} but activatedAt is null -- data ` +
        `anomaly, refusing to write a snapshot with a fabricated ` +
        `activation date`,
    };
  }

  return {
    kind: 'backfill',
    snapshot: {
      version: row.version,
      activatedAt: row.activatedAt,
      creditPurchaseEnabled: row.creditPurchaseEnabled,
      subscriptionEnabled: row.subscriptionEnabled,
      // Shallow copies: the lean result is `readonly T[]`, but the
      // subdoc type requires `T[]`. Same reasoning as
      // `admin-pricing.service.activateCatalog` -- see Lesson 420.
      creditPacks: [...row.creditPacks],
      subscriptions: [...row.subscriptions],
      tax: row.tax,
    },
  };
}

// ─────────────────────────────────────────────────────────────────
// Apply
// ─────────────────────────────────────────────────────────────────

/**
 * Push the snapshot into `versions[]` for one catalog.
 *
 * `$push` is safe here because `decide` already guaranteed the array
 * is empty -- this is the first entry. A future maintainer adding a
 * `--force` path would need to reason about duplicate versions; the
 * absence of `--force` (documented in the file header) removes that
 * concern by construction.
 */
async function applyBackfill(
  row: CatalogBackfillRow,
  snapshot: PricingCatalogVersionSubdoc,
): Promise<void> {
  await PricingCatalog.updateOne(
    { _id: row._id },
    { $push: { versions: snapshot } },
  ).exec();
}

// ─────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────

interface Outcomes {
  backfilled: number;
  skippedAlreadyHasHistory: number;
  skippedDraft: number;
  skippedCorrupt: number;
  total: number;
}

async function main(): Promise<void> {
  const startedAt = Date.now();

  console.log(
    `[backfill-pricing-versions] starting ` +
      `(mode: ${DRY_RUN ? 'DRY RUN -- no writes' : 'APPLY'})`,
  );

  await connectDatabase();
  console.log('[backfill-pricing-versions] connected to MongoDB');

  try {
    const rows = await loadAllCatalogs();
    console.log(`[backfill-pricing-versions] loaded ${rows.length} catalog(s)`);

    const outcomes: Outcomes = {
      backfilled: 0,
      skippedAlreadyHasHistory: 0,
      skippedDraft: 0,
      skippedCorrupt: 0,
      total: rows.length,
    };

    console.log('');
    for (const row of rows) {
      const label = `${row.countryCode ?? '??'} (${row.countryName ?? 'unknown'})`;
      const decision = decide(row);

      switch (decision.kind) {
        case 'backfill': {
          if (DRY_RUN) {
            console.log(
              `  [WOULD BACKFILL] ${label} -- push snapshot at v${decision.snapshot.version}`,
            );
          } else {
            // eslint-disable-next-line no-await-in-loop -- sequential
            // by design: the console output must stay readable and
            // the volume of catalogs is bounded (a few dozen at
            // most, ever).
            await applyBackfill(row, decision.snapshot);
            console.log(
              `  [BACKFILLED] ${label} -- pushed snapshot at v${decision.snapshot.version}`,
            );
          }
          outcomes.backfilled += 1;
          break;
        }
        case 'skip_already_has_history': {
          console.log(`  [SKIP] ${label} -- ${decision.detail}`);
          outcomes.skippedAlreadyHasHistory += 1;
          break;
        }
        case 'skip_draft': {
          console.log(`  [SKIP] ${label} -- ${decision.detail}`);
          outcomes.skippedDraft += 1;
          break;
        }
        case 'skip_corrupt': {
          console.log(`  [SKIP] ${label} -- ${decision.detail}`);
          outcomes.skippedCorrupt += 1;
          break;
        }
      }
    }
    console.log('');

    // ── Summary ──
    console.log('[backfill-pricing-versions] summary:');
    console.log(`  scanned:                   ${outcomes.total}`);
    console.log(
      `  backfilled:                ${outcomes.backfilled}${
        DRY_RUN ? ' (would have been)' : ''
      }`,
    );
    console.log(
      `  skipped (has history):     ${outcomes.skippedAlreadyHasHistory}`,
    );
    console.log(
      `  skipped (draft):           ${outcomes.skippedDraft}`,
    );
    console.log(
      `  skipped (corrupt state):   ${outcomes.skippedCorrupt}`,
    );
    console.log('');

    if (outcomes.skippedCorrupt > 0) {
      console.error(
        `[backfill-pricing-versions] WARNING: ${outcomes.skippedCorrupt} ` +
          `catalog(s) in an anomalous state (active but activatedAt null). ` +
          `Investigate before relying on version history for those catalogs.`,
      );
    }

    if (DRY_RUN) {
      console.log(
        '[backfill-pricing-versions] DRY RUN complete -- no writes performed.',
      );
      console.log(
        '[backfill-pricing-versions] Re-run without --dry-run to apply.',
      );
    }

    const elapsedMs = Date.now() - startedAt;
    console.log(`[backfill-pricing-versions] done in ${elapsedMs}ms`);

    // Exit code: success unless a corrupt state was found. A corrupt
    // state is a real data-integrity signal that a CI pipeline (or
    // a monitoring probe) should surface, not swallow.
    process.exitCode = outcomes.skippedCorrupt > 0 ? 2 : 0;
  } finally {
    await disconnectDatabase();
    console.log('[backfill-pricing-versions] disconnected');
  }
}

// ─────────────────────────────────────────────────────────────────
// Entry point
//
// Wrapped so an unexpected throw exits non-zero with a clear message
// rather than an unhandled-rejection stack trace. Matches
// `seed-pricing.ts`.
// ─────────────────────────────────────────────────────────────────

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[backfill-pricing-versions] FATAL: ${message}`);
  if (err instanceof Error && err.stack !== undefined) {
    console.error(err.stack);
  }
  process.exitCode = 1;
});