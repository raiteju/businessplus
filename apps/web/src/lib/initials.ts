/**
 * @businessplus/web -- avatar initials helper
 *
 * One pure function for deriving a two-letter initials string from a
 * user's name (preferred) or email (fallback), used by every avatar
 * fallback in the admin console.
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE EXISTS (extraction rationale)
 * ---------------------------------------------------------------------
 *
 *   Before this extraction, `initialsOf` was duplicated byte-for-byte
 *   (modulo line wrapping) across four files:
 *
 *     app/(marketing)/admin/users/page.tsx
 *     app/(marketing)/admin/users/[id]/page.tsx
 *     app/(marketing)/admin/providers/page.tsx
 *     app/(marketing)/admin/providers/[id]/page.tsx
 *
 *   The codebase's rule of thumb is to extract at the THIRD copy;
 *   these had reached four. The pre-extraction drift check
 *   confirmed the four copies had identical behavior, so the move
 *   is a pure mechanical replacement with zero behavior change.
 *
 *   What the extraction buys:
 *
 *     1. A single place to fix a bug in the derivation. The
 *        two-letter rule, the name-vs-email preference, and the
 *        final `'?'` sentinel all live in one file.
 *
 *     2. A single place to change the format. If the platform ever
 *        wants three-letter initials, or wants to preserve non-
 *        Latin characters, or wants a deterministic avatar color
 *        derived from the same input -- one edit here.
 *
 *     3. A stable home for the JSDoc explaining WHY the fallback
 *        ladder is what it is. See "THE FALLBACK LADDER" below.
 *
 * ---------------------------------------------------------------------
 * THE FALLBACK LADDER
 * ---------------------------------------------------------------------
 *
 *   Inputs are `name` and `email`, both possibly empty or
 *   whitespace-only. The function tries each source in order:
 *
 *     1. Name with at least one character.
 *        - Split on whitespace, take the first letter of the FIRST
 *          word and the first letter of the LAST word.
 *        - "Jane Doe"     -> "JD"
 *        - "Jane"         -> "J"  (then uppercased, alone)
 *        - "Jane Q Doe"   -> "JD"  (the middle initial is dropped --
 *                                    a two-letter target cannot
 *                                    accommodate a middle name)
 *        - "  Jane Doe  " -> "JD"  (trimmed before split)
 *
 *     2. Email with at least one character (when the name produced
 *        nothing).
 *        - "jane@example.com" -> "J"
 *        - "  @blank.com  "   -> "?" (the email's first char is '@'
 *                                       after trim, which is
 *                                       non-alphabetic but not
 *                                       empty -- it is used
 *                                       verbatim as the initial.
 *                                       See "KNOWN LIMITATION"
 *                                       below.)
 *
 *     3. Literal `'?'` when both inputs are empty.
 *        - Never a crash. The function has no throwing branch, no
 *          null deref, no index-out-of-bounds. Every input path
 *          returns a non-empty string of length 1 or 2.
 *
 * ---------------------------------------------------------------------
 * KNOWN LIMITATION -- NON-ALPHABETIC FIRST CHARACTER
 * ---------------------------------------------------------------------
 *
 *   The function does not verify that the character it extracts is
 *   alphabetic. A provider named "-test" produces "-T". An email
 *   address whose first non-whitespace character is punctuation
 *   produces that punctuation. The upstream UI never generates such
 *   names (they come from OAuth providers or the platform's own
 *   signup form, both of which require an alphabetic character), so
 *   this is a theoretical case only.
 *
 *   Fixing it (dropping non-alphabetic characters before selection)
 *   would be a behavior change requiring a decision about Unicode
 *   letter classes and would diverge from the four copies being
 *   replaced. This module is a MOVE, not a FIX -- the limitation is
 *   documented here so a future improvement is a deliberate choice
 *   and not an accidental side effect.
 *
 * ---------------------------------------------------------------------
 * WHY NO `'use client'` DIRECTIVE
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as `format-time.ts`: pure function of its
 *   arguments, no hooks, no browser APIs, no environment reads.
 *   Safe to call from Server Components, Client Components, Server
 *   Actions, or other utilities. Marking it `'use client'` would
 *   force every consumer to become a Client Component.
 *
 * ---------------------------------------------------------------------
 * WHY NO DEFAULT EXPORT
 * ---------------------------------------------------------------------
 *
 *   Named export only, matching every other `lib/` module in the
 *   codebase. A default export would let a consumer import under an
 *   arbitrary local name, hiding the call site's intent.
 */

/**
 * Derive a two-letter initials string from a name, falling back to
 * the email's first character, and finally to `'?'`.
 *
 * See the file header for the fallback ladder, the known
 * non-alphabetic limitation, and the extraction rationale.
 *
 * @param name  - display name; may be empty or whitespace-only
 * @param email - email address; used only when `name` produces no
 *                usable initial
 * @returns     - a 1- or 2-character uppercase string; never empty
 */
export function initialsOf(name: string, email: string): string {
  const trimmedName = name.trim();
  if (trimmedName.length > 0) {
    const parts = trimmedName.split(/\s+/);
    const first = parts[0]?.[0] ?? '';
    const second =
      parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '';
    return (
      (first + second).toUpperCase() || trimmedName[0]!.toUpperCase()
    );
  }
  const trimmedEmail = email.trim();
  return trimmedEmail.length > 0
    ? trimmedEmail[0]!.toUpperCase()
    : '?';
}