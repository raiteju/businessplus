/**
 * @businessplus/api — moderation scanner (service-layer library)
 *
 * The engine behind the anti-bypass pipeline. Pure detection, redaction,
 * and audit logging. Consumed by service-layer code (quote-request
 * submission, quotation messages, review bodies) — NOT by request
 * middleware, because the moderation result has to influence the
 * service's business logic (attach warnings to the response, decide
 * whether to reject before inserting, back-fill the entity reference
 * after the insert commits).
 *
 * WHY A LIBRARY, NOT A MIDDLEWARE
 *
 *   A request-scoped middleware can read `req.body`, run patterns, and
 *   attach findings to `req`. But it CANNOT:
 *     - Return the sanitized text into a service's own data flow so the
 *       service can decide "redact + warn" vs "reject with 422".
 *     - Attach a per-item warning to a `CreateQuoteRequestResult` that
 *       the caller shapes and returns.
 *     - Back-fill the ModerationLog with an `entityId` that does not
 *       exist until after the owning document is inserted.
 *
 *   A library gives the service full control over these decisions while
 *   keeping the detection logic in one place. Same discipline as
 *   `shared/core/ApiError` — infrastructure that services call, not
 *   middleware that services hide behind.
 *
 * TWO ENTRY POINTS — PURE vs LOGGED
 *
 *   - `moderateText(text, surface)` — pure scan. No DB, no I/O, no side
 *     effects. Use in tests, admin "what would this catch?" tooling, or
 *     dry-run previews.
 *
 *   - `moderateTextAndLog(text, surface, { userId })` — scan plus a
 *     ModerationLog insert. Use in production submission paths. Writes
 *     the log with `entityType`/`entityId` = null, then the caller
 *     invokes `backfillModerationEntity()` after its own insert
 *     succeeds.
 *
 * WHY A SEPARATE BACK-FILL STEP
 *
 *   The scan happens BEFORE the entity exists. On a quote-request
 *   submission, the customer note is moderated inside the service
 *   before the QuoteRequest is inserted. We could not reference an
 *   entity that does not yet have an _id. Options were:
 *
 *     (a) Buffer the log in memory, write it once after insert. Loses
 *         the log if the insert throws — bad, because failed scans on
 *         rejected submissions are exactly the data admins want.
 *
 *     (b) Write the log first (entityId null), back-fill after insert.
 *         Two writes, one log, always present.
 *
 *   We chose (b). The cost is one additional `updateOne` per scanned
 *   submission — negligible — and the payoff is that every scan is
 *   durably recorded even when the surrounding transaction fails.
 *
 * DETECTION ALGORITHM (the whole of it)
 *
 *   1. Normalize the input:
 *        - lowercased
 *        - zero-width chars stripped
 *        - homoglyph substitutions applied (Cyrillic, Greek, fullwidth → ASCII)
 *        - leetspeak substitutions applied (0→o, 3→e, $→s, ...)
 *      Build a position map `normalized[i] → original[j]` so matches
 *      found in the normalized form can be reported at their ORIGINAL
 *      offsets. This is what makes "redact at the right place" possible
 *      even when the user inserted zero-widths.
 *
 *   2. Run every rule's pattern against BOTH the raw text and the
 *      normalized text. A hit on either form produces a finding.
 *
 *   3. Deduplicate:
 *        - Same (ruleId, startIndex, endIndex) → one finding.
 *        - Sort by severity desc, then by span length desc.
 *        - Drop findings whose span is entirely contained within an
 *          already-kept span.
 *
 *   4. Build the sanitized text by replacing surviving spans with
 *      `MODERATION_REDACTION_PLACEHOLDER`, applied from the end of
 *      the string backwards so earlier replacements don't shift the
 *      offsets of later ones.
 *
 *   5. Decide the action:
 *        - no findings                                → 'allowed'
 *        - highCount >= MODERATION_REJECT_THRESHOLD_HIGH → 'rejected'
 *        - otherwise                                  → 'redacted'
 *
 *      `'flagged'` is a valid action in the contract but is not emitted
 *      yet. It is reserved for a future surface whose policy is "store
 *      as-is but alert admins" — for example, a review body that a
 *      human should read even if the pipeline auto-allows it. No such
 *      surface exists in Phase 6, so we do not fabricate one.
 *
 * WHY WE SCAN BOTH RAW AND NORMALIZED
 *
 *   Normalization is lossy. A match that fires on the normalized text
 *   might not fire on the raw text (because the user obfuscated), and a
 *   match that fires on the raw text might be destroyed by normalization
 *   (e.g. a numeric pattern where leetspeak substitution mangles the
 *   digits). Running both maximises recall without sacrificing precision
 *   — the dedupe step removes the inevitable double-hits.
 *
 * WHO CALLS THIS, AND HOW
 *
 *   Phase 6 wires the scanner into `quote-request.service.ts`:
 *
 *       const modResult = await moderateTextAndLog(
 *         input.customerNote,
 *         'quote_request_note',
 *         { userId },
 *       );
 *       // ... insert the quote request with modResult.sanitized ...
 *       // ... attach a 'moderation_redacted' warning when action === 'redacted' ...
 *       // ... backfillModerationEntity(modResult.logId, 'quote_request', quoteRequestId) ...
 *
 *   Phases 9 and 11 (quotation messages, review bodies) reuse the same
 *   call shape with different `surface` values.
 */

import { Types } from 'mongoose';

import {
  HOMOGLYPH_SUBSTITUTIONS,
  LEETSPEAK_SUBSTITUTIONS,
  MODERATION_PATTERNS,
  MODERATION_REJECT_THRESHOLD_HIGH,
  MODERATION_REDACTION_PLACEHOLDER,
  MODERATION_RULES,
  MODERATION_RULE_META,
  ZERO_WIDTH_CHARS,
  type ModerationRuleId,
} from '@businessplus/shared-config';

import { ModerationLog } from '../models/ModerationLog.model';

import type {
  ModerationAction,
  ModerationFinding,
  ModerationFindingType,
  ModerationSeverity,
  ModerationSurface,
} from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Public types
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The result of a moderation scan. Immutable — callers cannot mutate
 * the pipeline's output, which keeps the audit record consistent with
 * what the caller stored.
 */
export interface ModerationResult {
  /** The input with all surviving findings replaced by the placeholder. */
  readonly sanitized: string;

  /** Every finding that survived deduplication, in pipeline order. */
  readonly findings: readonly ModerationFinding[];

  /** What the pipeline recommends doing with the content. */
  readonly action: ModerationAction;

  /** Highest severity among findings, or null when there were none. */
  readonly maxSeverity: ModerationSeverity | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Internal helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Zero-width membership test. Built as a Set once so the hot loop does
 * not pay for `Array.prototype.includes` on every character. Also
 * avoids the `lastIndex` footgun of `.test()` on the global regex form.
 */
const ZERO_WIDTH_SET: ReadonlySet<string> = new Set(ZERO_WIDTH_CHARS);

/**
 * Severity ranking used by the dedupe sort. Higher number = kept first.
 */
const SEVERITY_RANK: Readonly<Record<ModerationSeverity, number>> = {
  high: 3,
  medium: 2,
  low: 1,
};

interface NormalizedText {
  readonly value: string;
  /**
   * `originalIndex[i]` is the index in the ORIGINAL string of the
   * character that produced `value[i]`. Length equals `value.length`.
   * Used to map a match position in the normalized text back to a
   * span in the original text.
   */
  readonly originalIndex: readonly number[];
}

/**
 * Normalize the input for the obfuscation-tolerant pass.
 *
 * Substitutions are all 1:1 (single char in → single char out), so the
 * only length change comes from stripping zero-width characters. The
 * position map handles that case correctly: a zero-width char at
 * original index 5 simply does not contribute an entry to the map, and
 * the next character's index is preserved.
 */
function normalize(input: string): NormalizedText {
  const lowered = input.toLowerCase();
  const outChars: string[] = [];
  const originalIndex: number[] = [];

  for (let i = 0; i < lowered.length; i += 1) {
    const ch = lowered[i];
    if (ch === undefined) {
      continue;
    }
    if (ZERO_WIDTH_SET.has(ch)) {
      continue;
    }

    const homoglyph = HOMOGLYPH_SUBSTITUTIONS[ch];
    if (homoglyph !== undefined) {
      outChars.push(homoglyph);
      originalIndex.push(i);
      continue;
    }

    const leet = LEETSPEAK_SUBSTITUTIONS[ch];
    if (leet !== undefined) {
      outChars.push(leet);
      originalIndex.push(i);
      continue;
    }

    outChars.push(ch);
    originalIndex.push(i);
  }

  return {
    value: outChars.join(''),
    originalIndex,
  };
}

interface RawMatch {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/**
 * Collect every non-empty match of `pattern` in `text`.
 *
 * `pattern` has no `g` flag by design (see shared-config/moderate-*
 * header). We compile a fresh global copy here so this call cannot
 * corrupt a shared `lastIndex` — the whole point of the source/flags
 * split in shared-config.
 *
 * Empty matches are skipped: a zero-length match would produce a
 * zero-length redaction and an infinite loop in the `exec` walk.
 */
function findAllMatches(text: string, pattern: RegExp): RawMatch[] {
  const flags = pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g';
  const re = new RegExp(pattern.source, flags);
  const matches: RawMatch[] = [];
  let m: RegExpExecArray | null;

  while ((m = re.exec(text)) !== null) {
    const matched = m[0];
    if (matched.length === 0) {
      re.lastIndex += 1;
      continue;
    }
    matches.push({
      start: m.index,
      end: m.index + matched.length,
      text: matched,
    });
    if (re.lastIndex === m.index) {
      re.lastIndex += 1;
    }
  }

  return matches;
}

/**
 * Produce a finding from a raw-text match. Positions are direct — no
 * mapping required because the match was found in the original text.
 */
function findingFromRawMatch(
  match: RawMatch,
  ruleId: ModerationRuleId,
  original: string,
): ModerationFinding {
  const meta = MODERATION_RULE_META[ruleId];
  return {
    type: meta.type,
    severity: meta.severity,
    original: original.slice(match.start, match.end),
    normalized: match.text,
    startIndex: match.start,
    endIndex: match.end,
    ruleId,
  };
}

/**
 * Produce a finding from a match on the normalized text. Positions in
 * `match` refer to indices in `normalized.value`; we translate them to
 * spans in `original` via the position map.
 *
 * The mapping is inclusive on both ends: a match at normalized [n0, n1)
 * corresponds to original [map[n0], map[n1-1] + 1).
 */
function findingFromNormalizedMatch(
  match: RawMatch,
  ruleId: ModerationRuleId,
  original: string,
  map: readonly number[],
): ModerationFinding | null {
  if (match.end <= match.start) {
    return null;
  }
  const startOrig = map[match.start];
  const endOrigChar = map[match.end - 1];
  if (startOrig === undefined || endOrigChar === undefined) {
    // The map is exhaustive over the normalized string's indices, so
    // this branch is unreachable in practice. Returning null rather
    // than throwing keeps a hypothetical off-by-one from crashing a
    // user-facing request.
    return null;
  }
  const endOrig = endOrigChar + 1;
  const meta = MODERATION_RULE_META[ruleId];
  return {
    type: meta.type,
    severity: meta.severity,
    original: original.slice(startOrig, endOrig),
    normalized: match.text,
    startIndex: startOrig,
    endIndex: endOrig,
    ruleId,
  };
}

/**
 * Deduplicate and rank findings. Same (ruleId, start, end) collapses to
 * one entry; the survivors are sorted severity-desc then length-desc;
 * findings whose span is fully inside a previously kept span are
 * dropped.
 *
 * Result ordering is deterministic: given the same input, the same
 * findings array comes out. This is what makes the audit log
 * reproducible and diffable.
 */
function dedupeFindings(findings: readonly ModerationFinding[]): ModerationFinding[] {
  const seen = new Set<string>();
  const unique: ModerationFinding[] = [];

  for (const f of findings) {
    const key = `${f.ruleId}|${f.startIndex}|${f.endIndex}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    unique.push(f);
  }

  unique.sort((a, b) => {
    const bySeverity = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
    if (bySeverity !== 0) {
      return bySeverity;
    }
    const aLen = a.endIndex - a.startIndex;
    const bLen = b.endIndex - b.startIndex;
    if (bLen !== aLen) {
      return bLen - aLen;
    }
    // Stable tiebreak so ordering is fully deterministic.
    return a.ruleId.localeCompare(b.ruleId);
  });

  const kept: ModerationFinding[] = [];
  for (const f of unique) {
    const covered = kept.some(
      (k) => f.startIndex >= k.startIndex && f.endIndex <= k.endIndex,
    );
    if (!covered) {
      kept.push(f);
    }
  }
  return kept;
}

/**
 * Replace every kept finding's span with the redaction placeholder.
 * Applied from the end of the string backwards so earlier replacements
 * do not invalidate later offsets.
 */
function applyRedactions(
  original: string,
  findings: readonly ModerationFinding[],
): string {
  const ordered = [...findings].sort((a, b) => b.startIndex - a.startIndex);
  let out = original;
  for (const f of ordered) {
    out = out.slice(0, f.startIndex) + MODERATION_REDACTION_PLACEHOLDER + out.slice(f.endIndex);
  }
  return out;
}

/**
 * Compute the recommended action from the findings.
 *
 * `'flagged'` is not emitted here — see file header.
 */
function decideAction(findings: readonly ModerationFinding[]): ModerationAction {
  if (findings.length === 0) {
    return 'allowed';
  }
  const highCount = findings.filter((f) => f.severity === 'high').length;
  if (highCount >= MODERATION_REJECT_THRESHOLD_HIGH) {
    return 'rejected';
  }
  return 'redacted';
}

/**
 * Highest severity among the findings, or null when there were none.
 */
function maxSeverityOf(findings: readonly ModerationFinding[]): ModerationSeverity | null {
  let max: ModerationSeverity | null = null;
  let rank = 0;
  for (const f of findings) {
    const r = SEVERITY_RANK[f.severity];
    if (r > rank) {
      rank = r;
      max = f.severity;
    }
  }
  return max;
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API — pure scan
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Scan `text` for contact-info and sensitive-data patterns. Pure — no
 * DB, no I/O, no side effects. Safe to call in tests and admin preview
 * tooling.
 *
 * `surface` is currently informational: it is stored on the eventual
 * ModerationLog and reported to the client. Phase 6 does not yet vary
 * behavior by surface — every surface uses the same redact-or-reject
 * policy. When per-surface policy lands (e.g. "review bodies reject
 * high-severity instead of redacting"), this function is where the
 * branch will go.
 */
export function moderateText(text: string, surface: ModerationSurface): ModerationResult {
  void surface; // Reserved for future per-surface policy.

  if (text.length === 0) {
    return {
      sanitized: '',
      findings: [],
      action: 'allowed',
      maxSeverity: null,
    };
  }

  const { value: normalizedText, originalIndex } = normalize(text);
  const rawFindings: ModerationFinding[] = [];

  for (const ruleId of Object.values(MODERATION_RULES) as ModerationRuleId[]) {
    const pattern = MODERATION_PATTERNS[ruleId];

    for (const match of findAllMatches(text, pattern)) {
      rawFindings.push(findingFromRawMatch(match, ruleId, text));
    }

    if (normalizedText !== text) {
      for (const match of findAllMatches(normalizedText, pattern)) {
        const finding = findingFromNormalizedMatch(
          match,
          ruleId,
          text,
          originalIndex,
        );
        if (finding !== null) {
          rawFindings.push(finding);
        }
      }
    } else {
      // When normalization is a no-op (no zero-widths, no homoglyphs,
      // no leetspeak), the raw scan has already covered every match.
      // Skipping the duplicate pass keeps the common case fast without
      // changing results — the dedupe would have collapsed them anyway.
    }
  }

  const findings = dedupeFindings(rawFindings);
  const sanitized = applyRedactions(text, findings);
  const action = decideAction(findings);
  const maxSeverity = maxSeverityOf(findings);

  return { sanitized, findings, action, maxSeverity };
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API — scan + audit log
// ─────────────────────────────────────────────────────────────────────────────

export interface ModerationLogContext {
  readonly userId: string | null;
}

export interface ModerationLogResult {
  readonly result: ModerationResult;
  /**
   * The `_id` of the ModerationLog document that was just written. Pass
   * this to `backfillModerationEntity()` after the owning entity is
   * inserted, so the log can be linked to the entity it moderated.
   */
  readonly logId: string;
}

/**
 * Scan `text` and write one ModerationLog document. Called from the
 * service layer on every content-submission path.
 *
 * The log is written with `entityType` and `entityId` = null. The
 * caller is responsible for calling `backfillModerationEntity()` once
 * the owning document has been inserted and its `_id` is known.
 *
 * `userId` is nullable for guest submissions. On authenticated flows
 * the caller passes `req.user.id`.
 *
 * Errors from the log write propagate to the caller. This is
 * intentional: if the audit log cannot be written, the submission
 * should fail loudly rather than silently bypass the pipeline. The
 * trade-off is a slightly higher failure rate on a flaky DB for a
 * stronger compliance guarantee — the right call for a moderation
 * system.
 */
export async function moderateTextAndLog(
  text: string,
  surface: ModerationSurface,
  context: ModerationLogContext,
): Promise<ModerationLogResult> {
  const result = moderateText(text, surface);

  const userId = context.userId !== null ? new Types.ObjectId(context.userId) : null;

  const doc = await ModerationLog.create({
    userId,
    surface,
    original: text,
    sanitized: result.sanitized,
    findings: result.findings.map((f) => ({
      type: f.type,
      severity: f.severity,
      original: f.original,
      normalized: f.normalized,
      startIndex: f.startIndex,
      endIndex: f.endIndex,
      ruleId: f.ruleId,
    })),
    action: result.action,
    maxSeverity: result.maxSeverity,
    entityType: null,
    entityId: null,
    reviewedByAdmin: false,
    reviewedAt: null,
  });

  return {
    result,
    logId: doc._id.toString(),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API — entity back-fill
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Link a ModerationLog to the entity it moderated.
 *
 * Called by the owning service AFTER its own document has been inserted
 * and its `_id` is known. Idempotent: calling twice with the same
 * arguments produces the same result. If the log does not exist (e.g.
 * it was cleaned up by a retention job between scan and back-fill),
 * this call is a no-op rather than an error — the log is ancillary
 * state, not a primary key, and its absence must not fail the owning
 * write.
 *
 * Returns true when a document was updated, false when no log matched.
 */
export async function backfillModerationEntity(
  logId: string,
  entityType: string,
  entityId: string,
): Promise<boolean> {
  if (!Types.ObjectId.isValid(logId)) {
    return false;
  }
  const result = await ModerationLog.updateOne(
    { _id: new Types.ObjectId(logId) },
    { $set: { entityType, entityId } },
  ).exec();
  return result.modifiedCount > 0;
}

// ─────────────────────────────────────────────────────────────────────────────
// Type re-export for consumers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Convenience re-export. Consumers wiring moderation into a new service
 * should be able to `import type { ModerationFindingType }` from here
 * without reaching into `@businessplus/shared-types` — keeps the
 * moderation module self-contained from the caller's perspective.
 */
export type { ModerationFindingType, ModerationFinding, ModerationAction, ModerationSeverity, ModerationSurface };