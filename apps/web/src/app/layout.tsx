/**
 * @businessplus/web — root layout
 *
 * The App Router's top-level Server Component. This file is a BARE
 * SHELL — it renders `<html>`, `<body>`, and imports the two global
 * stylesheets. It does NOT render any chrome.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY THE CHROME LIVES IN ROUTE GROUPS (NOT HERE)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The design calls for TWO distinct chrome variants:
 *
 *     - Marketing chrome — a 2-tier header (dark blue utility strip +
 *       white search row) above marketing pages (home, login, cart,
 *       service detail). Signed-out by default. See the design mockup.
 *
 *     - App chrome — a single white header with nav + bell + avatar
 *       above authenticated pages (dashboard, reviews, jobs).
 *       Signed-in. See the design mockup.
 *
 *   Next.js route groups `(marketing)/` and `(app)/` let each chrome
 *   live in its own `layout.tsx`. Pages are dropped into whichever
 *   group matches their chrome; the URL is unchanged by the group
 *   (parens are a Next.js convention that does not appear in the path).
 *
 *   The root layout's only jobs are the ones that MUST happen exactly
 *   once per document:
 *
 *     1. `<html lang="en">` and `<body>` — the document root.
 *     2. Token CSS import (`tokens.css`) — defines `--bp-*` variables
 *        globally; every chrome variant reads them.
 *     3. Global stylesheet import (`globals.css`) — resets, base
 *        typography, `:focus-visible`, `.container`, a11y utilities.
 *     4. `metadata` and `viewport` exports — Next.js consumes them.
 *
 *   Anything else belongs in a route group. A future third chrome
 *   (e.g. `(admin)/`) is a new folder, not a change here.
 *
 * ═════════════════════════════════════════════════════════════════════
 * IMPORT ORDER MATTERS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `tokens.css` is imported FIRST. Its `:root` block declares the
 *   custom properties (`--bp-*`) that every other stylesheet reads
 *   via `var(...)`. Declaration order in the document does not affect
 *   CSS cascade resolution (variables resolve at use time), but
 *   importing tokens first keeps the mental model correct for a
 *   reader scanning the file.
 *
 * ═════════════════════════════════════════════════════════════════════
 * `suppressHydrationWarning` ON <body> — WHY IT IS THERE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Browser extensions mutate `<body>` between the server sending the
 *   HTML and React hydrating. The recurring culprits are:
 *
 *     Grammarly    → adds `data-new-gr-c-s-check-loaded` and
 *                    `data-gr-ext-installed` to <body> on load
 *     LastPass     → adds `data-lastpass-*` attributes
 *     ColorZilla   → adds `cz-shortcut-listen`
 *
 *   React then diffs the server-rendered <body> against the
 *   post-extension DOM, sees attributes it did not render, and
 *   warns: "A tree hydrated but some attributes of the server
 *   rendered HTML didn't match the client properties."
 *
 *   The warning is accurate but non-actionable. The attributes are
 *   not ours; the mismatch happens entirely outside our code; and
 *   the correct long-term fix is not to fight extensions but to
 *   tell React "I know this element can be mutated by things I do
 *   not control."
 *
 *   `suppressHydrationWarning` is that declaration. It suppresses
 *   the warning ONLY for this element's own attribute comparison —
 *   it does NOT mask hydration mismatches in any descendant, nor
 *   any content mismatch. Real bugs elsewhere in the tree still
 *   surface as normal.
 *
 *   The alternative would be to strip extension attributes in a
 *   `<Script>` before hydration, which is more code, breaks the
 *   extension's own functionality, and is a losing arms race against
 *   every new extension. The attribute is the standard, documented
 *   Next.js answer for this class of noise.
 */

import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';

import './tokens.css';
import './globals.css';

// ─────────────────────────────────────────────────────────────────────────────
// Site configuration
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Absolute origin for the web app. Used as `metadataBase` so that
 * relative Open Graph image paths resolve to real URLs, and as the
 * prefix for canonical link tags the App Router adds automatically
 * when a page sets `alternates.canonical`.
 */
const WEB_URL = process.env.NEXT_PUBLIC_WEB_URL ?? 'http://localhost:3000';

// ─────────────────────────────────────────────────────────────────────────────
// Metadata
// ─────────────────────────────────────────────────────────────────────────────

export const metadata: Metadata = {
  metadataBase: new URL(WEB_URL),

  icons: {
    icon: [
      { url: '/favicon.ico', sizes: 'any' },
      { url: '/brand/favicon.ico', type: 'image/x-icon' },
    ],
    shortcut: '/favicon.ico',
    apple: '/brand/favicon.ico',
  },

  /**
   * `title.template` applies the `%s · BusinessPlus` suffix to every
   * page that sets its own title. A page that exports no title falls
   * back to the `default`.
   */
  title: {
    default: 'BusinessPlus — Local services, real quotes',
    template: '%s · BusinessPlus',
  },

  description:
    'Post a service request, receive up to three quotations from ' +
    'verified local providers, and hire the best one. Free to use.',

  applicationName: 'BusinessPlus',

  authors: [{ name: 'BusinessPlus' }],
  creator: 'BusinessPlus',
  publisher: 'BusinessPlus',

  robots: {
    index: true,
    follow: true,
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#ffffff',
};

// ─────────────────────────────────────────────────────────────────────────────
// Layout
// ─────────────────────────────────────────────────────────────────────────────

interface RootLayoutProps {
  readonly children: ReactNode;
}

export default function RootLayout({ children }: RootLayoutProps) {
  return (
    <html lang="en">
      {/*
        `suppressHydrationWarning` — see the file header section
        "suppressHydrationWarning ON <body>" for the full rationale.
        Browser extensions (Grammarly, LastPass, etc.) inject
        attributes onto <body> between the server render and the
        client hydration; React would otherwise warn about an
        attribute mismatch that we neither caused nor can prevent.
        The flag silences that one warning without masking real
        hydration issues elsewhere in the tree.
      */}
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}