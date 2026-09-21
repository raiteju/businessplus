/**
 * @businessplus/web — marketing route group layout
 *
 * The outermost shell for every marketing page. As of this revision
 * it owns exactly TWO things and nothing else:
 *
 *   1. <AuthModalProvider> — the client-side context that powers the
 *      auth modal. It must wrap every marketing page so any trigger
 *      (HeroNav, MarketingHeader, GetStarted, future inline Sign In
 *      buttons) can call `useAuthModal()` and open the same modal
 *      instance.
 *
 *   2. The skip-to-content link — the first focusable element on
 *      every marketing page, so keyboard users can jump past the
 *      chrome to `#main-content`.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY <main> AND <SiteFooter /> MOVED OUT OF THIS FILE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Until this revision, this layout wrapped ALL marketing pages in
 *   a single `<main id="main-content">` and rendered `<SiteFooter />`
 *   once at the bottom. That works for the homepage — its hero
 *   banner sits inside `<main>`, harmless — but it created a real
 *   semantic problem on inner pages:
 *
 *     The nested `(standard)/layout.tsx` renders <MarketingHeader />
 *     above the page content. Because this outer layout's `<main>`
 *     wraps the entire tree of children, the header ended up
 *     rendered INSIDE `<main>`, not above it. That makes the
 *     `<header>` element a *section* header in the accessibility
 *     tree (not a page banner), and it makes the skip link land on
 *     the header itself rather than past it.
 *
 *   THE FIX — one layer at a time:
 *
 *     a. This file stops rendering <main> or <SiteFooter />. Its job
 *        is now purely "provide context + skip link, render children."
 *
 *     b. Each sibling route group that composes under `(marketing)/`
 *        supplies its OWN <main id="main-content"> and <SiteFooter />:
 *
 *          (marketing)/(homepage)/layout.tsx — homepage
 *          (marketing)/(standard)/layout.tsx — every inner page
 *
 *        Route groups in parentheses do not appear in URLs, so the
 *        homepage route is still `/` and `/catalog` still resolves
 *        to the standard group. The URLs are unchanged.
 *
 *   WHY TWO GROUPS, NOT ONE SHARED SHELL: the homepage and inner
 *   pages want different chrome around `<main>`. The homepage has
 *   its own hero with an integrated nav; inner pages get the
 *   2-tier MarketingHeader. Encoding those differences in the group
 *   layout — rather than sprinkling conditionals into one shared
 *   layout — keeps each shell honest about what it renders.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHAT THIS FILE STILL OWNS — AND WHY IT HAS NO CSS IMPORT
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The old `./layout.module.css` provided `.shell` (flex column,
 *   min-height 100vh) and `.main` (flex: 1). Both rules migrate to
 *   the two group layouts — each now owns its own shell and main.
 *   This file therefore has no CSS module to import; the skip link
 *   uses the global `.visually-hidden-focusable` utility that
 *   already lives in `globals.css`.
 *
 *   The orphaned `layout.module.css` in this directory is harmless
 *   dead weight. Delete when convenient; not urgent.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY SERVER COMPONENT
 * ═════════════════════════════════════════════════════════════════════
 *
 *   No hooks, no state, no browser APIs. The AuthModalProvider
 *   import is a Client Component boundary — it ships its own JS
 *   bundle, and this file only references it as a JSX tag. The
 *   layout itself stays server-rendered with zero JS from this file.
 *
 *   All the page content under {children} remains server-rendered
 *   unless a specific component opts into 'use client' on its own.
 */

import type { ReactNode } from 'react';

import { AuthModalProvider } from '../../components/marketing/AuthModalProvider';

// ─────────────────────────────────────────────────────────────────────────────
// Layout
// ─────────────────────────────────────────────────────────────────────────────

interface MarketingLayoutProps {
  readonly children: ReactNode;
}

export default function MarketingLayout({
  children,
}: MarketingLayoutProps) {
  return (
    <AuthModalProvider>
      {/*
        Skip link. Hidden visually until keyboard-focused (via the
        global `.visually-hidden-focusable` utility). Its `href`
        targets `#main-content`, which the group layouts render on
        their <main> element. Placed here — in the outermost layout
        — so it is the FIRST focusable element on every marketing
        page, before any header chrome the group layout renders.

        Note that the target element is now INSIDE the group layouts,
        which means on inner pages the skip link correctly jumps past
        the header. That was the whole point of moving <main> out of
        this file.
      */}
      <a href="#main-content" className="visually-hidden-focusable">
        Skip to main content
      </a>

      {children}
    </AuthModalProvider>
  );
}