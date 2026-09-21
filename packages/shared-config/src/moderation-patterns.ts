/**
 * @businessplus/shared-config — moderation-patterns
 *
 * Anti-bypass patterns and normalization tables used by the moderation
 * pipeline (see `ModerationSurface` / `ModerationFinding` in shared-types).
 *
 * Contract:
 *  - Constants only. No functions, no side effects, no I/O.
 *  - Detection regexes in `MODERATION_PATTERNS` are exported WITHOUT the
 *    global (`g`) flag so `.test()` never mutates `lastIndex`. Consumers
 *    that need every match must clone:
 *        new RegExp(pattern.source, pattern.flags + 'g')
 *  - Detection runs on the RAW surface AND on a normalized copy produced by
 *    (1) stripping ZERO_WIDTH_PATTERN, (2) applying
 *    HOMOGLYPH_SUBSTITUTIONS, (3) applying LEETSPEAK_SUBSTITUTIONS.
 *    A hit on either form raises a finding.
 *  - Rule IDs are stable analytics keys. Never rename — deprecate only.
 *
 * FILE SHAPE
 *
 *   1. MODERATION_RULES            — the canonical rule ID literals.
 *   2. MODERATION_PATTERNS         — one detection regex per rule ID.
 *   3. MODERATION_RULE_META        — one classifier per rule ID: what
 *                                    ModerationFindingType and
 *                                    ModerationSeverity the pipeline
 *                                    emits when this rule fires.
 *   4. Normalization tables        — zero-width, leetspeak, homoglyph,
 *                                    separator.
 *
 * All three MODERATION_* maps are typed as
 * `Readonly<Record<ModerationRuleId, ...>>`. Adding a new rule to
 * `MODERATION_RULES` therefore produces THREE compile errors until the
 * pattern, the meta, and (optionally) the normalization tables are all
 * brought into sync. This is intentional: no rule can silently ship
 * without a regex or without a classification.
 *
 * WHY THE META MAP IS THE COMPILER'S JOB, NOT THE MIDDLEWARE'S
 *
 *   The pipeline needs `{ type, severity }` per rule to:
 *     - Construct a valid `ModerationFinding` (both fields are required
 *       by the shared-types contract).
 *     - Count high-severity matches against
 *       `MODERATION_REJECT_THRESHOLD_HIGH` in `constants.ts`.
 *     - Drive frontend rendering hints (`type` decides icon + copy;
 *       `severity` decides color + block-vs-warn behavior).
 *
 *   Putting that mapping inline in `moderateContent.ts` would put
 *   business-policy data inside an app-level middleware — violating the
 *   workspace rule that runtime config lives in `shared-config`, not in
 *   consumers. It would also let a reviewer change a rule's severity
 *   without touching the file that declares the rule. Keeping all three
 *   facts (ID, regex, classification) in one file means the whole rule
 *   is auditable in one place.
 */

import type {
  ModerationFindingType,
  ModerationSeverity,
} from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Rule IDs (analytics + ModerationFinding.ruleId)
// ─────────────────────────────────────────────────────────────────────────────

export const MODERATION_RULES = {
  EMAIL: 'contact.email',
  PHONE: 'contact.phone',
  URL: 'contact.url',
  SOCIAL_INSTAGRAM: 'contact.social.instagram',
  SOCIAL_FACEBOOK: 'contact.social.facebook',
  SOCIAL_TIKTOK: 'contact.social.tiktok',
  SOCIAL_SNAPCHAT: 'contact.social.snapchat',
  SOCIAL_TWITTER: 'contact.social.twitter',
  SOCIAL_LINKEDIN: 'contact.social.linkedin',
  SOCIAL_YOUTUBE: 'contact.social.youtube',
  MESSAGING_WHATSAPP: 'contact.messaging.whatsapp',
  MESSAGING_TELEGRAM: 'contact.messaging.telegram',
  MESSAGING_SIGNAL: 'contact.messaging.signal',
  MESSAGING_VIBER: 'contact.messaging.viber',
  MESSAGING_WECHAT: 'contact.messaging.wechat',
  MESSAGING_SKYPE: 'contact.messaging.skype',
  OBFUSCATED_AT: 'contact.obfuscation.at',
  OBFUSCATED_DOT: 'contact.obfuscation.dot',
  OBFUSCATED_DIGITS: 'contact.obfuscation.digits',
  PAYMENT_OFF_PLATFORM: 'payment.off_platform',
  PAYMENT_NAMED_PROCESSOR: 'payment.named_processor',
  SENSITIVE_CREDIT_CARD: 'sensitive.credit_card',
  SENSITIVE_NATIONAL_ID: 'sensitive.national_id',
} as const;

export type ModerationRuleId = (typeof MODERATION_RULES)[keyof typeof MODERATION_RULES];

// ─────────────────────────────────────────────────────────────────────────────
// Detection patterns — one per rule ID
// ─────────────────────────────────────────────────────────────────────────────

export const MODERATION_PATTERNS: Readonly<Record<ModerationRuleId, RegExp>> = {
  [MODERATION_RULES.EMAIL]: /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/i,

  [MODERATION_RULES.PHONE]: /(?:\+?\d[\s().-]?){7,}\d/,

  [MODERATION_RULES.URL]:
    /\b(?:https?:\/\/|www\.)[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^\s]*)?|\b[a-z0-9-]+\.(?:com|net|org|io|ae|np|co|info|biz|me|app|dev|xyz)\b/i,

  [MODERATION_RULES.SOCIAL_INSTAGRAM]:
    /(?:instagram\.com|instagr\.am|\b(?:ig|insta)\s*[:=@]\s*[a-z0-9._]{3,30})/i,

  [MODERATION_RULES.SOCIAL_FACEBOOK]:
    /(?:facebook\.com|fb\.com|\bfb\s*[:=@]\s*[a-z0-9._]{5,50})/i,

  [MODERATION_RULES.SOCIAL_TIKTOK]:
    /(?:tiktok\.com|\btiktok\b|\btt\s*[:=@]\s*[a-z0-9._]{2,24})/i,

  [MODERATION_RULES.SOCIAL_SNAPCHAT]:
    /(?:snapchat\.com|\bsnap(?:chat)?\s*[:=@]\s*[a-z0-9._-]{3,15})/i,

  [MODERATION_RULES.SOCIAL_TWITTER]: /(?:twitter\.com|x\.com|\btwitter\b)/i,

  [MODERATION_RULES.SOCIAL_LINKEDIN]: /(?:linkedin\.com|lnkd\.in|\blinkedin\b)/i,

  [MODERATION_RULES.SOCIAL_YOUTUBE]: /(?:youtube\.com|youtu\.be|\byoutube\b)/i,

  [MODERATION_RULES.MESSAGING_WHATSAPP]:
    /(?:wa\.me|whatsapp\.com|api\.whatsapp\.com|\bwhatsapp\b|\bwa\s*[:=]\s*\+?\d)/i,

  [MODERATION_RULES.MESSAGING_TELEGRAM]:
    /(?:t\.me|telegram\.(?:me|org)|\btelegram\b|\btg\s*[:=@]\s*[a-z0-9_]{3,})/i,

  [MODERATION_RULES.MESSAGING_SIGNAL]: /(?:\bsignal\.me|\bsignal\s*[:=]?\s*\+?\d)/i,

  [MODERATION_RULES.MESSAGING_VIBER]: /(?:viber\.com|\bviber\s*[:=]?\s*\+?\d)/i,

  [MODERATION_RULES.MESSAGING_WECHAT]:
    /(?:\bwechat\b|\bweixin\b|\bwx\s*[:=]\s*[a-z0-9_-]{3,})/i,

  [MODERATION_RULES.MESSAGING_SKYPE]:
    /(?:skype\.com|\bskype\s*[:=]?\s*[a-z0-9._-]{3,})/i,

  [MODERATION_RULES.OBFUSCATED_AT]:
    /[a-z0-9._%+-]\s*(?:\(at\)|\[at\]|\{at\}|<at>|\(@\)|\[@\]|\bat\b)\s*[a-z0-9.-]/i,

  [MODERATION_RULES.OBFUSCATED_DOT]:
    /[a-z0-9-]\s*(?:\(dot\)|\[dot\]|\{dot\}|<dot>|\bdot\b)\s*[a-z]{2,}/i,

  [MODERATION_RULES.OBFUSCATED_DIGITS]:
    /\b(?:zero|one|two|three|four|five|six|seven|eight|nine)(?:\s+(?:zero|one|two|three|four|five|six|seven|eight|nine)){5,}\b/i,

  // ── Payment redirect ──────────────────────────────────────────────────
  //
  // Catches attempts to move the transaction off the platform, which is
  // the monetization-bypass failure mode. Two flavors:
  //
  //   - OFF_PLATFORM: verbal/soft language that signals an intent to
  //     settle outside our payment flow ("cash only", "pay direct",
  //     "avoid the fee"). The rule fires on the intent, not the act —
  //     a customer is allowed to prefer cash; a provider asking for it
  //     mid-conversation is bypass.
  //
  //   - NAMED_PROCESSOR: the name of a competing payment rail (Venmo,
  //     Zelle, PayPal.me link, Western Union, etc.). Named rails are
  //     a stronger, less ambiguous signal — hence high severity.

  [MODERATION_RULES.PAYMENT_OFF_PLATFORM]:
    /\b(?:cash\s+only|cash\s+on\s+(?:the\s+)?side|pay\s+(?:me\s+)?(?:direct|directly|outside)|off\s+(?:the\s+)?platform|outside\s+(?:the\s+)?platform|avoid\s+(?:the\s+)?(?:fee|commission)|no\s+commission|save\s+on\s+(?:the\s+)?fee|split\s+the\s+fee|deal\s+direct)\b/i,

  [MODERATION_RULES.PAYMENT_NAMED_PROCESSOR]:
    /\b(?:venmo|paypal\.me|cash\s*app|cashapp|zelle|revolut|wise|western\s+union|moneygram)\b/i,

  // ── Sensitive data ────────────────────────────────────────────────────
  //
  // Not anti-bypass in the business sense — these are data-safety rules.
  // A customer pasting a card number into a free-text field is a real
  // risk (support tickets, audit exposure), and a UAE Emirates ID
  // number is PII we should not persist in an arbitrary text column.
  //
  // Both are conservative on purpose: the credit-card pattern requires
  // 13–19 digits with optional separators (matching the ISO/IEC 7812
  // range), and the national-ID pattern requires the explicit 784
  // prefix that Emirates IDs start with. Over-redacting financial
  // digits would break legitimate price discussions ("the AED 1,500
  // repair"), so we accept a slightly higher false-negative rate in
  // exchange for keeping the false-positive rate at zero.

  [MODERATION_RULES.SENSITIVE_CREDIT_CARD]: /\b(?:\d[ -]?){12,18}\d\b/,

  [MODERATION_RULES.SENSITIVE_NATIONAL_ID]: /\b784[-\s]?\d{4}[-\s]?\d{7}[-\s]?\d\b/,
};

// ─────────────────────────────────────────────────────────────────────────────
// Rule classification — what the pipeline emits when a rule fires
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The classification data for a single rule.
 *
 * `type` feeds `ModerationFinding.type` — the union member that tells
 * the frontend which icon, copy, and follow-up action to show.
 *
 * `severity` feeds `ModerationFinding.severity` and is the input to
 * `MODERATION_REJECT_THRESHOLD_HIGH`: three or more `high` findings in
 * a single submission cause the pipeline to reject rather than redact.
 *
 * `description` is displayed in the admin moderation queue so a
 * reviewer can see what each rule meant at the time of the finding.
 * It is NOT stored on the finding itself — the finding stores only
 * `ruleId`, and the reviewer's UI joins to this map. That keeps the
 * audit log compact and lets us improve descriptions without a
 * migration.
 */
export interface ModerationRuleMeta {
  readonly type: ModerationFindingType;
  readonly severity: ModerationSeverity;
  readonly description: string;
}

/**
 * Exhaustive classifier map. The `Record<ModerationRuleId, ...>` type
 * means adding a new rule to `MODERATION_RULES` produces a compile
 * error here until it is classified.
 *
 * Severity assignment rationale:
 *   - `medium`  — a direct share of contact info with no evasion.
 *                 Likely intentional but could be a legitimate user
 *                 mistake ("my email is on file").
 *   - `high`    — a deliberate evasion pattern (obfuscation, spaced
 *                 digits, verbal "@") OR a competing payment rail OR
 *                 sensitive financial data. These are the classes the
 *                 reject threshold cares about.
 *   - `low`     — reserved for future low-confidence rules. No rule
 *                 currently uses this; the value exists so the union
 *                 stays stable when we add one.
 */
export const MODERATION_RULE_META: Readonly<Record<ModerationRuleId, ModerationRuleMeta>> = {
  // ── Email ──────────────────────────────────────────────────────────────
  [MODERATION_RULES.EMAIL]: {
    type: 'email',
    severity: 'medium',
    description: 'Email address in a message body',
  },

  // ── Phone ──────────────────────────────────────────────────────────────
  [MODERATION_RULES.PHONE]: {
    type: 'phone',
    severity: 'medium',
    description: 'Phone number in a message body',
  },

  // ── URL ────────────────────────────────────────────────────────────────
  [MODERATION_RULES.URL]: {
    type: 'url',
    severity: 'medium',
    description: 'External URL — possible off-platform link',
  },

  // ── Social handles ─────────────────────────────────────────────────────
  [MODERATION_RULES.SOCIAL_INSTAGRAM]: {
    type: 'social_handle',
    severity: 'medium',
    description: 'Instagram handle or link',
  },
  [MODERATION_RULES.SOCIAL_FACEBOOK]: {
    type: 'social_handle',
    severity: 'medium',
    description: 'Facebook handle or link',
  },
  [MODERATION_RULES.SOCIAL_TIKTOK]: {
    type: 'social_handle',
    severity: 'medium',
    description: 'TikTok handle or link',
  },
  [MODERATION_RULES.SOCIAL_SNAPCHAT]: {
    type: 'social_handle',
    severity: 'medium',
    description: 'Snapchat handle or link',
  },
  [MODERATION_RULES.SOCIAL_TWITTER]: {
    type: 'social_handle',
    severity: 'medium',
    description: 'Twitter/X handle or link',
  },
  [MODERATION_RULES.SOCIAL_LINKEDIN]: {
    type: 'social_handle',
    severity: 'medium',
    description: 'LinkedIn handle or link',
  },
  [MODERATION_RULES.SOCIAL_YOUTUBE]: {
    type: 'social_handle',
    severity: 'medium',
    description: 'YouTube channel or link',
  },

  // ── Messaging handles ──────────────────────────────────────────────────
  //
  // All messaging rules are HIGH. Messaging platforms are the primary
  // channel for off-platform settlement in service marketplaces — a
  // WhatsApp number in a quote message is the classic bypass signal.
  [MODERATION_RULES.MESSAGING_WHATSAPP]: {
    type: 'messaging_handle',
    severity: 'high',
    description: 'WhatsApp handle, link, or reference',
  },
  [MODERATION_RULES.MESSAGING_TELEGRAM]: {
    type: 'messaging_handle',
    severity: 'high',
    description: 'Telegram handle, link, or reference',
  },
  [MODERATION_RULES.MESSAGING_SIGNAL]: {
    type: 'messaging_handle',
    severity: 'high',
    description: 'Signal handle or reference',
  },
  [MODERATION_RULES.MESSAGING_VIBER]: {
    type: 'messaging_handle',
    severity: 'high',
    description: 'Viber handle or reference',
  },
  [MODERATION_RULES.MESSAGING_WECHAT]: {
    type: 'messaging_handle',
    severity: 'high',
    description: 'WeChat handle or reference',
  },
  [MODERATION_RULES.MESSAGING_SKYPE]: {
    type: 'messaging_handle',
    severity: 'high',
    description: 'Skype handle or reference',
  },

  // ── Obfuscated contact ─────────────────────────────────────────────────
  //
  // Obfuscation is a deliberate evasion technique by definition — a
  // user only writes "bob at gmail dot com" or "nine seven one..."
  // because they are trying to slip past the plain-text filter. All
  // obfuscation rules are HIGH.
  [MODERATION_RULES.OBFUSCATED_AT]: {
    type: 'obfuscated_contact',
    severity: 'high',
    description: 'Obfuscated "@" — "(at)", "[at]", "{at}", "<at>", or bare "at"',
  },
  [MODERATION_RULES.OBFUSCATED_DOT]: {
    type: 'obfuscated_contact',
    severity: 'high',
    description: 'Obfuscated "." — "(dot)", "[dot]", "{dot}", "<dot>", or bare "dot"',
  },
  [MODERATION_RULES.OBFUSCATED_DIGITS]: {
    type: 'obfuscated_contact',
    severity: 'high',
    description: 'Digits spelled out in words — phone-number evasion',
  },

  // ── Payment redirect ───────────────────────────────────────────────────
  [MODERATION_RULES.PAYMENT_OFF_PLATFORM]: {
    type: 'payment_redirect',
    severity: 'high',
    description: 'Attempt to move payment off the platform',
  },
  [MODERATION_RULES.PAYMENT_NAMED_PROCESSOR]: {
    type: 'payment_redirect',
    severity: 'high',
    description: 'Named third-party payment processor',
  },

  // ── Sensitive data ─────────────────────────────────────────────────────
  //
  // Both sensitive rules are HIGH: persisting a credit card number or
  // a national ID in a free-text field is a compliance incident, not a
  // policy violation. High severity ensures they count toward the
  // reject threshold — a message with three high findings is rejected
  // outright rather than redacted, and a card number alone in a
  // message will trip the pipeline without needing to be repeated.
  [MODERATION_RULES.SENSITIVE_CREDIT_CARD]: {
    type: 'sensitive_data',
    severity: 'high',
    description: 'Credit-card-number-shaped digit sequence',
  },
  [MODERATION_RULES.SENSITIVE_NATIONAL_ID]: {
    type: 'sensitive_data',
    severity: 'high',
    description: 'UAE Emirates ID format (784-YYYY-NNNNNNN-N)',
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// Normalization tables
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Zero-width and control-format characters used to split patterns.
 * Strip with `ZERO_WIDTH_PATTERN` before pattern matching.
 */
export const ZERO_WIDTH_CHARS = ['\u200B', '\u200C', '\u200D', '\u2060', '\uFEFF'] as const;

export const ZERO_WIDTH_PATTERN = /[\u200B\u200C\u200D\u2060\uFEFF]/g;

/**
 * Leetspeak / symbol substitutions. Applied AFTER homoglyph mapping.
 * Deliberately does NOT map `@` — that would collapse email detection.
 * Deliberately does NOT map `1` — it is ambiguous (`i` vs `l`) and would
 * corrupt phone numbers. Digits-in-word obfuscation is caught by
 * OBFUSCATED_DIGITS on the raw surface instead.
 */
export const LEETSPEAK_SUBSTITUTIONS: Readonly<Record<string, string>> = {
  '0': 'o',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '6': 'g',
  '7': 't',
  '8': 'b',
  '9': 'g',
  '$': 's',
  '!': 'i',
  '|': 'i',
  '+': 't',
};

/**
 * Cyrillic / Greek / fullwidth lookalikes → canonical ASCII.
 * Applied to a lowercased copy of the input.
 */
export const HOMOGLYPH_SUBSTITUTIONS: Readonly<Record<string, string>> = {
  // ── Cyrillic → Latin ──
  '\u0430': 'a', // а
  '\u0432': 'b', // в
  '\u0435': 'e', // е
  '\u043A': 'k', // к
  '\u043C': 'm', // м
  '\u043D': 'h', // н
  '\u043E': 'o', // о
  '\u0440': 'p', // р
  '\u0441': 'c', // с
  '\u0442': 't', // т
  '\u0443': 'y', // у
  '\u0445': 'x', // х
  '\u0456': 'i', // і
  '\u0458': 'j', // ј
  '\u0455': 's', // ѕ

  // ── Greek → Latin ──
  '\u03B1': 'a', // α
  '\u03B2': 'b', // β
  '\u03B5': 'e', // ε
  '\u03B9': 'i', // ι
  '\u03BA': 'k', // κ
  '\u03BF': 'o', // ο
  '\u03C1': 'p', // ρ
  '\u03C4': 't', // τ
  '\u03C5': 'y', // υ
  '\u03C7': 'x', // χ

  // ── Fullwidth Latin letters → ASCII ──
  '\uFF41': 'a',
  '\uFF42': 'b',
  '\uFF43': 'c',
  '\uFF44': 'd',
  '\uFF45': 'e',
  '\uFF46': 'f',
  '\uFF47': 'g',
  '\uFF48': 'h',
  '\uFF49': 'i',
  '\uFF4A': 'j',
  '\uFF4B': 'k',
  '\uFF4C': 'l',
  '\uFF4D': 'm',
  '\uFF4E': 'n',
  '\uFF4F': 'o',
  '\uFF50': 'p',
  '\uFF51': 'q',
  '\uFF52': 'r',
  '\uFF53': 's',
  '\uFF54': 't',
  '\uFF55': 'u',
  '\uFF56': 'v',
  '\uFF57': 'w',
  '\uFF58': 'x',
  '\uFF59': 'y',
  '\uFF5A': 'z',

  // ── Fullwidth digits → ASCII ──
  '\uFF10': '0',
  '\uFF11': '1',
  '\uFF12': '2',
  '\uFF13': '3',
  '\uFF14': '4',
  '\uFF15': '5',
  '\uFF16': '6',
  '\uFF17': '7',
  '\uFF18': '8',
  '\uFF19': '9',
};

/**
 * Separator characters commonly inserted mid-word to break naive matching
 * (e.g. "whats-app", "g mail"). Consumers building tolerant regexes should
 * interleave `SEPARATOR_PATTERN_SOURCE` between tokens.
 */
export const SEPARATOR_CHARS = ['.', '-', '_', ' ', '*', '·', '•'] as const;

export const SEPARATOR_PATTERN_SOURCE = '[\\s.\\-_*·•]*';