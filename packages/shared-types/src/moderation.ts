/**
 * Moderation contracts.
 *
 * Covers the anti-bypass pipeline output (findings, actions, logs)
 * and the admin review queue.
 */

// ─────────────────────────────────────────────────────────────
// Findings
// ─────────────────────────────────────────────────────────────

/**
 * What kind of bypass attempt was detected.
 *
 * `sensitive_data` was added in Phase 6 alongside the
 * `sensitive.credit_card` and `sensitive.national_id` rules in
 * shared-config. Credit-card and national-ID detection is not
 * "anti-bypass" in the business sense — it is a data-safety concern
 * — but it shares the finding shape, the audit table, and the admin
 * review queue with the rest of the pipeline. Adding a dedicated
 * union member keeps the classifier honest: a finding's `type` always
 * tells the reviewer exactly what category of risk they are looking
 * at, rather than forcing credit-card finds to masquerade as some
 * other category.
 */
export type ModerationFindingType =
  | 'email'
  | 'phone'
  | 'url'
  | 'social_handle'
  | 'messaging_handle'
  | 'obfuscated_contact'
  | 'payment_redirect'
  | 'sensitive_data';

/**
 * Severity of a finding.
 *
 * - `low`    — single isolated match, likely accidental
 * - `medium` — match after obfuscation normalization, likely intentional
 * - `high`   — repeated attempts, evasion patterns, or fraud signals
 */
export type ModerationSeverity = 'low' | 'medium' | 'high';

/**
 * A single detected contact-info attempt within a piece of text.
 */
export interface ModerationFinding {
  readonly type: ModerationFindingType;
  readonly severity: ModerationSeverity;

  /**
   * The exact substring that matched, as it appeared in the input
   * BEFORE normalization. Used for building the redacted output.
   */
  readonly original: string;

  /**
   * The normalized form that triggered the match. Helps debugging
   * false positives and false negatives.
   */
  readonly normalized: string;

  /**
   * Character offsets within the original text. Inclusive start,
   * exclusive end.
   */
  readonly startIndex: number;
  readonly endIndex: number;

  /**
   * A regex or rule identifier. Used for analytics to see which
   * pattern catches the most bypass attempts.
   */
  readonly ruleId: string;
}

// ─────────────────────────────────────────────────────────────
// Actions
// ─────────────────────────────────────────────────────────────

/**
 * What the pipeline did with the content.
 */
export type ModerationAction =
  | 'allowed'   // No findings; content stored as-is
  | 'redacted'  // Findings found; content stored with matches replaced
  | 'rejected'  // Content rejected; user must revise
  | 'flagged';  // Content stored as-is but flagged for admin review

/**
 * Where in the platform the content appeared. Determines the mode
 * used by the pipeline (`redact`, `reject`, or `flag`).
 */
export type ModerationSurface =
  | 'quote_request_note'
  | 'quote_request_form'
  | 'quotation_message'
  | 'review_body'
  | 'review_reply'
  | 'review_comment'
  | 'provider_profile_bio'
  | 'address_notes'
  | 'support_message';

// ─────────────────────────────────────────────────────────────
// Moderation log
// ─────────────────────────────────────────────────────────────

/**
 * An immutable audit record of a moderation scan.
 *
 * Every scan writes one of these, regardless of action. Admin
 * dashboard reads this collection to review flagged content and
 * tune rules.
 */
export interface ModerationLog {
  readonly id: string;

  /**
   * Who submitted the content. Null for guest submissions (rare).
   */
  readonly userId: string | null;

  readonly surface: ModerationSurface;

  /**
   * The original text before any redaction. Stored so admins can
   * review what was redacted and, if needed, restore it.
   */
  readonly original: string;

  /**
   * The text after redaction. Identical to `original` when action
   * is `allowed` or `flagged`. Contains `[hidden]` placeholders
   * where contact info was redacted.
   */
  readonly sanitized: string;

  readonly findings: readonly ModerationFinding[];
  readonly action: ModerationAction;

  /**
   * Highest severity among findings. Null when there were none.
   */
  readonly maxSeverity: ModerationSeverity | null;

  /**
   * The entity the content belongs to, once resolved. Null at the
   * moment of scanning — populated afterwards by the owning service.
   */
  readonly entityType: string | null;
  readonly entityId: string | null;

  /**
   * Whether an admin has reviewed a `flagged` or `rejected` entry.
   */
  readonly reviewedByAdmin: boolean;
  readonly reviewedAt: string | null;

  readonly createdAt: string;
}

// ─────────────────────────────────────────────────────────────
// OCR scan result
// ─────────────────────────────────────────────────────────────

/**
 * Result of scanning an attachment (image) via the OCR provider.
 *
 * A single attachment produces one of these. If OCR is disabled
 * (`ENABLE_OCR_SCAN=false`), attachments skip this step entirely
 * and no `OcrScanResult` is recorded.
 */
export interface OcrScanResult {
  readonly attachmentPublicId: string;

  /**
   * The raw text extracted by the OCR provider. Empty if no text
   * was found.
   */
  readonly extractedText: string;

  /**
   * Confidence score from the OCR provider, 0–1. Varies by provider;
   * normalized to 0–1 so downstream logic is provider-agnostic.
   */
  readonly confidence: number;

  /**
   * Findings detected in the extracted text. Same shape as the
   * text-based scan.
   */
  readonly findings: readonly ModerationFinding[];

  readonly action: ModerationAction;

  /**
   * Name of the OCR provider that produced this result
   * (`'ocr-space'`, `'google-vision'`, `'tesseract'`).
   */
  readonly provider: string;

  readonly createdAt: string;
}

// ─────────────────────────────────────────────────────────────
// Admin review
// ─────────────────────────────────────────────────────────────

/**
 * Request body for `POST /admin/moderation/:logId/review`.
 */
export interface ReviewModerationLogInput {
  readonly decision: 'approve' | 'reject' | 'restore_original';
  readonly note?: string;
}