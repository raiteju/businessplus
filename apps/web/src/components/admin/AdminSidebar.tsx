'use client';

/**
 * @businessplus/web -- admin sidebar navigation
 *
 * The left-hand nav column of the admin console. Grouped into four
 * sections (OVERVIEW / CONTENT / MARKET / SYSTEM), each holding one
 * or more nav items. The active item is highlighted based on the
 * current URL.
 *
 * Supports a COLLAPSED mode: at 64px wide, only the icons show. The
 * labels, section headers, and "Soon" chips hide. Links get `title`
 * and `aria-label` so sighted users get a native tooltip and screen
 * readers still announce the destination.
 *
 * ---------------------------------------------------------------------
 * CURRENT STATE -- ALL ITEMS ARE LIVE
 * ---------------------------------------------------------------------
 *
 *   Live (href points at a real route):
 *     Dashboard       -> /admin
 *     Pages           -> /admin/pages
 *     Categories      -> /admin/categories
 *     Services        -> /admin/services
 *     Banners         -> /admin/banners
 *     Media           -> /admin/media
 *     Blogs           -> /admin/blogs
 *     Users           -> /admin/users
 *     Providers       -> /admin/providers
 *     Countries       -> /admin/countries
 *     Cities          -> /admin/cities
 *     Pricing         -> /admin/pricing
 *     Moderation      -> /admin/moderation
 *     Platform config -> /admin/platform-config
 *     Homepage        -> /admin/homepage-config
 *
 *   Soon (href: undefined; disabled chip):
 *     -- NONE.
 *
 *   THE `href: undefined` CONVENTION IS CURRENTLY UNUSED. Every
 *   admin nav entry that was a "Soon" placeholder has now been
 *   flipped live:
 *
 *     - Cities shipped in the City CRUD slice.
 *     - Pricing shipped in the Pricing Management slice.
 *     - Media shipped in the Admin Media Console slice.
 *     - Moderation shipped in the Admin Moderation slice.
 *     - Platform config shipped in the Admin Platform Config slice
 *       -- the last remaining "Soon" entry, which retired the
 *       placeholder CONVENTION for the current repo state.
 *
 *   SEVEN ITEMS WERE NEVER PLACEHOLDERS -- THEY CLOSED CAPABILITY
 *   GAPS. Categories, Services, Banners, Homepage config, and Blogs
 *   were never on the sidebar at all before their respective
 *   slices; ServiceArea remains pending. The gap CLASS differs per
 *   slice:
 *
 *     - Categories shipped in the catalog-taxonomy slice -- the
 *       `categories` collection was seed-only.
 *     - Services shipped in the catalog-taxonomy slice -- the
 *       `services` collection was seed-only.
 *     - Banners shipped in the banner CRUD slice -- the `banners`
 *       collection was seed-only (first NON-taxonomy gap).
 *     - Homepage config shipped in the homepage-config slice --
 *       the marketing copy on the public homepage was HARDCODED
 *       IN JSX with no admin surface ever contemplated (the first
 *       gap whose collection did not exist before this slice;
 *       the singleton was created to close it).
 *     - Blogs shipped in the Blog CMS slice -- the `<BlogsRow>`
 *       section on the public homepage was MOCK DATA (three
 *       hardcoded posts) with a full editorial CMS behind it (the
 *       first gap whose content was fabricated on the read path;
 *       the `blogs` collection was created to close it).
 *     - ServiceArea remains open -- the pause-toggle endpoints and
 *       the toggle grid will land as their own slice.
 *
 *   The distinction matters for anyone reading the history: the
 *   "flipped live" narrative above ends at Platform config. The
 *   capability-gap entries start a new narrative -- adding surfaces
 *   that were never on the sidebar.
 *
 *   The `href: undefined` convention is NOT removed. The `NavRow`
 *   component still branches on `href === undefined` and renders
 *   the disabled chip; a future admin slice that ships as a
 *   placeholder will use it again. Deleting the branch now would be
 *   premature -- the cost of keeping it is zero (one unreachable
 *   code path per render), and the cost of re-adding it is the same
 *   churn we paid to build it the first time.
 *
 * ---------------------------------------------------------------------
 * WHY BLOGS SITS IN CONTENT, AFTER MEDIA
 * ---------------------------------------------------------------------
 *
 *   Blog posts are EDITORIAL CONTENT -- the same category as Pages.
 *   Both are slug-addressed CMS documents with a draft/publish
 *   lifecycle, both served by a public read surface and an admin
 *   CRUD surface, both edited through a Markdown body. Placing
 *   Blogs in Content is the natural extension of the section's
 *   existing membership.
 *
 *   Position within the section: APPENDED AT THE END, after Media.
 *   Every existing entry stays in place; the new one is appended.
 *   Same discipline the Homepage entry followed when it landed in
 *   System (see "WHY HOMEPAGE SITS IN SYSTEM" below). An
 *   operator's muscle memory for Pages / Categories / Services /
 *   Banners / Media is preserved.
 *
 *   A future re-grouping might distinguish "CMS content" (Pages,
 *   Blogs) from "Catalog content" (Categories, Services, Banners)
 *   from "Assets" (Media). That is a legitimate re-organization
 *   once the section reaches critical mass -- not a slice for the
 *   day Blogs ships.
 *
 * ---------------------------------------------------------------------
 * WHY HOMEPAGE SITS IN SYSTEM, ADJACENT TO PLATFORM CONFIG
 * ---------------------------------------------------------------------
 *
 *   Both entries are SINGLETONS -- exactly one document each, both
 *   admin-only, both created by a seed script, both edited through
 *   a bare resource path with GET + PATCH.
 *
 *   The Content section, by contrast, holds COLLECTIONS: Pages,
 *   Categories, Services, Banners, Media, and Blogs all render
 *   lists of many rows. Putting a singleton in a list-section
 *   would break the mental model an operator uses to scan the
 *   sidebar.
 *
 *   Within System, Homepage is placed AFTER Platform config. The
 *   System section is ordered by SHIP DATE, matching the codebase's
 *   editorial discipline. Every existing entry stays in place; the
 *   new one is appended. An operator's muscle memory for Pricing /
 *   Moderation / Platform config is preserved.
 *
 * ---------------------------------------------------------------------
 * WHY A CLIENT COMPONENT
 * ---------------------------------------------------------------------
 *
 *   `usePathname()` is a Client hook -- the only way to read the
 *   current route from within a component in the App Router.
 *   Layouts in Next.js App Router do not receive the current
 *   pathname (the framework removed that capability in Next 13
 *   because it broke layouts' cache-ability in the Server
 *   Components model).
 *
 *   Every TailAdmin-style dashboard ships its sidebar as a Client
 *   Component for exactly this reason.
 *
 * ---------------------------------------------------------------------
 * WHY <Link>, NOT <a>
 * ---------------------------------------------------------------------
 *
 *   Every active nav item renders through Next.js's `<Link>`, not a
 *   bare `<a href>`. This is the codebase rule -- see handoff §16,
 *   Web-specific rules: "Internal navigation uses `<Link>`, not
 *   `<a href>`." A bare anchor triggers a full document reload that
 *   discards the RSC payload, resets the collapsed/expanded shell
 *   state, and re-runs the admin layout's auth gate from scratch on
 *   every single sidebar click.
 *
 * ---------------------------------------------------------------------
 * WHY `collapsed` IS A PROP, NOT INTERNAL STATE
 * ---------------------------------------------------------------------
 *
 *   The collapsed/expanded toggle belongs to the SHELL, not the
 *   sidebar. The shell also uses it to change the grid track that
 *   holds the sidebar. If the sidebar owned the state, the shell
 *   would have to read it from a child -- a React anti-pattern
 *   (lift state to the lowest common common ancestor, do not push
 *   it down and then read it back up).
 *
 * ---------------------------------------------------------------------
 * ACCESSIBILITY -- WHEN LABELS HIDE
 * ---------------------------------------------------------------------
 *
 *   When collapsed, `.label` gets `display: none`. Two attributes
 *   fix the resulting "unnamed link" problem:
 *
 *     - `aria-label={item.label}` gives the link its accessible
 *       name back.
 *
 *     - `title={item.label}` gives SIGHTED users a native browser
 *       tooltip on hover -- the standard "icon rail" affordance.
 *
 *   Both are applied ONLY when collapsed. When expanded, the
 *   visible label text is the accessible name (default link
 *   semantics), and no title is needed.
 *
 * ---------------------------------------------------------------------
 * ICONS
 * ---------------------------------------------------------------------
 *
 *   Inline SVG paths, 20x20 viewBox, `stroke="currentColor"` so
 *   active/hover colors propagate without per-icon overrides. Same
 *   pattern the dashboard's KPI icons use.
 *
 *   Not an icon library. Adding one -- lucide-react, heroicons,
 *   react-feather -- is a package install and a bundler decision
 *   that should be made once, deliberately, for the whole app.
 *   For fifteen icons in one file, inline is the right trade.
 */

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import type { ReactNode } from 'react';

import styles from './AdminSidebar.module.css';

// -----------------------------------------------------------------------------
// Nav structure
// -----------------------------------------------------------------------------

interface NavItem {
  readonly label: string;

  /**
   * The route. `undefined` means the section is planned but not yet
   * built -- the item renders as a disabled row with a "Soon" chip.
   *
   * NO ENTRY CURRENTLY USES `undefined`. See the file header
   * "CURRENT STATE -- ALL ITEMS ARE LIVE". The shape is preserved
   * for a future placeholder.
   */
  readonly href: string | undefined;

  /** 20x20 SVG rendered in the left gutter of the item. */
  readonly icon: ReactNode;
}

interface NavSection {
  readonly label: string;
  readonly items: readonly NavItem[];
}

const NAV_SECTIONS: readonly NavSection[] = [
  {
    label: 'Overview',
    items: [
      {
        label: 'Dashboard',
        href: '/admin',
        icon: <DashboardIcon />,
      },
    ],
  },
  {
    label: 'Content',
    items: [
      {
        label: 'Pages',
        href: '/admin/pages',
        icon: <PageIcon />,
      },
      {
        label: 'Categories',
        href: '/admin/categories',
        icon: <CategoryIcon />,
      },
      {
        label: 'Services',
        href: '/admin/services',
        icon: <ServicesIcon />,
      },
      {
        label: 'Banners',
        href: '/admin/banners',
        icon: <BannerIcon />,
      },
      {
        label: 'Media',
        href: '/admin/media',
        icon: <MediaIcon />,
      },
      {
        label: 'Blogs',
        href: '/admin/blogs',
        icon: <BlogIcon />,
      },
    ],
  },
  {
    label: 'Market',
    items: [
      {
        label: 'Users',
        href: '/admin/users',
        icon: <UsersIcon />,
      },
      {
        label: 'Providers',
        href: '/admin/providers',
        icon: <ProvidersIcon />,
      },
      {
        label: 'Countries',
        href: '/admin/countries',
        icon: <GlobeIcon />,
      },
      {
        label: 'Cities',
        href: '/admin/cities',
        icon: <CityIcon />,
      },
    ],
  },
  {
    label: 'System',
    items: [
      {
        label: 'Pricing',
        href: '/admin/pricing',
        icon: <PriceTagIcon />,
      },
      {
        label: 'Moderation',
        href: '/admin/moderation',
        icon: <ShieldIcon />,
      },
      {
        label: 'Platform config',
        href: '/admin/platform-config',
        icon: <CogIcon />,
      },
      {
        label: 'Homepage',
        href: '/admin/homepage-config',
        icon: <HomepageIcon />,
      },
    ],
  },
];

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

interface AdminSidebarProps {
  /**
   * When `true`, render a 64px icon rail with labels hidden.
   * See the file header "WHY `collapsed` IS A PROP, NOT INTERNAL
   * STATE".
   */
  readonly collapsed?: boolean;
}

export function AdminSidebar({ collapsed = false }: AdminSidebarProps) {
  const pathname = usePathname();

  return (
    <nav
      className={`${styles.sidebar} ${collapsed ? styles.sidebarCollapsed : ''}`}
      aria-label="Admin navigation"
    >
      {NAV_SECTIONS.map((section) => (
        <section key={section.label} className={styles.section}>
          {!collapsed && (
            <h2 className={styles.sectionLabel}>{section.label}</h2>
          )}
          <ul className={styles.list}>
            {section.items.map((item) => (
              <li key={item.label} className={styles.item}>
                <NavRow
                  item={item}
                  pathname={pathname}
                  collapsed={collapsed}
                />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </nav>
  );
}

// -----------------------------------------------------------------------------
// Nav row
// -----------------------------------------------------------------------------

function NavRow({
  item,
  pathname,
  collapsed,
}: {
  readonly item: NavItem;
  readonly pathname: string;
  readonly collapsed: boolean;
}) {
  // Disabled / "soon" item. No link, no interactivity.
  //
  // NO ITEM CURRENTLY HITS THIS BRANCH -- see the file header
  // "CURRENT STATE". The branch is preserved so a future placeholder
  // renders correctly without modifying this file's structure.
  if (item.href === undefined) {
    return (
      <span
        className={`${styles.link} ${styles.linkSoon}${
          collapsed ? ` ${styles.linkCollapsed}` : ''
        }`}
        aria-disabled="true"
        title={
          collapsed ? `${item.label} (coming soon)` : undefined
        }
      >
        <span className={styles.icon} aria-hidden="true">
          {item.icon}
        </span>
        {!collapsed && (
          <>
            <span className={styles.label}>{item.label}</span>
            <span className={styles.soonChip}>Soon</span>
          </>
        )}
      </span>
    );
  }

  const active = isActive(pathname, item.href);

  return (
    <Link
      href={item.href}
      className={`${styles.link} ${active ? styles.linkActive : ''}${
        collapsed ? ` ${styles.linkCollapsed}` : ''
      }`}
      aria-current={active ? 'page' : undefined}
      {...(collapsed
        ? { 'aria-label': item.label, title: item.label }
        : {})}
    >
      <span className={styles.icon} aria-hidden="true">
        {item.icon}
      </span>
      {!collapsed && <span className={styles.label}>{item.label}</span>}
    </Link>
  );
}

/**
 * See "WHY THE ACTIVE-STATE RULE IS NOT SIMPLE startsWith" in the
 * previous revision of this file (the rule is unchanged). The rule:
 *
 *   - `/admin` matches ONLY the exact dashboard URL. A bare
 *     `startsWith('/admin/')` would highlight Dashboard on every
 *     admin page.
 *
 *   - Every other href matches on exact equality OR prefix, so
 *     `/admin/moderation/[id]` keeps the Moderation item active,
 *     `/admin/banners/[id]` keeps the Banners item active, and
 *     `/admin/blogs/[id]` keeps the Blogs item active. The prefix
 *     behavior is what makes a future
 *     `/admin/homepage-config/preview` — if a preview pane ever
 *     lands — automatically keep the parent nav row highlighted
 *     without a code change here.
 */
function isActive(pathname: string, href: string): boolean {
  if (href === '/admin') {
    return pathname === '/admin' || pathname === '/admin/';
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

// -----------------------------------------------------------------------------
// Icons
// -----------------------------------------------------------------------------

function DashboardIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="7" height="9" />
      <rect x="14" y="3" width="7" height="5" />
      <rect x="14" y="12" width="7" height="9" />
      <rect x="3" y="16" width="7" height="5" />
    </svg>
  );
}

function PageIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="9" y1="13" x2="15" y2="13" />
      <line x1="9" y1="17" x2="15" y2="17" />
    </svg>
  );
}

function CategoryIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 2L2 7l10 5 10-5-10-5z" />
      <polyline points="2 17 12 22 22 17" />
      <polyline points="2 12 12 17 22 12" />
    </svg>
  );
}

function ServicesIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
    </svg>
  );
}

/**
 * The Banners icon -- a landscape rectangle with two short horizontal
 * lines inside, suggesting the ad's headline and body copy area.
 *
 * Chosen over a few alternatives considered:
 *
 *   - A flag icon reads as "milestone", not "ad".
 *   - A simple filled rectangle is too generic to distinguish from
 *     other layout-ish icons.
 *   - The "picture" icon (Media's) would collide visually with the
 *     Media entry two rows below.
 */
function BannerIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="6" width="20" height="12" rx="2" ry="2" />
      <line x1="6" y1="10" x2="10" y2="10" />
      <line x1="6" y1="14" x2="14" y2="14" />
    </svg>
  );
}

function MediaIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
      <circle cx="8.5" cy="8.5" r="1.5" />
      <polyline points="21 15 16 10 5 21" />
    </svg>
  );
}

/**
 * The Blogs icon -- a pen resting on a horizontal line, suggesting
 * "writing / authoring". Distinct from every other icon in this
 * file:
 *
 *   - PageIcon is a document with a folded corner and two content
 *     lines. It reads as "read a static page".
 *   - BannerIcon is a rectangle with two lines. It reads as "an ad".
 *   - MediaIcon is an image-frame with a mountain. It reads as
 *     "assets".
 *
 * The pen-and-line glyph is the universal signifier for "editorial
 * content" in dashboard and CMS tools (Ghost, Substack, Medium,
 * WordPress). An operator who has never opened this console will
 * read it correctly the first time.
 *
 * Alternatives considered and rejected:
 *
 *   - A newspaper glyph (rectangle with many small lines) reads
 *     close to BannerIcon at 20x20 and loses the "who wrote this"
 *     editorial connotation.
 *   - A "quote" glyph (two speech marks) reads as "testimonials",
 *     not "articles".
 *   - A book glyph reads as "docs" or "help center", not a blog.
 */
function BlogIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
    </svg>
  );
}

function UsersIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}

function ProvidersIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
      <polyline points="9 15 12 18 15 15" />
    </svg>
  );
}

function GlobeIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" />
      <line x1="2" y1="12" x2="22" y2="12" />
      <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
    </svg>
  );
}

function CityIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 21h18" />
      <path d="M5 21V7l8-4v18" />
      <path d="M19 21V11l-6-4" />
      <line x1="9" y1="9" x2="9" y2="9" />
      <line x1="9" y1="12" x2="9" y2="12" />
      <line x1="9" y1="15" x2="9" y2="15" />
      <line x1="9" y1="18" x2="9" y2="18" />
    </svg>
  );
}

function PriceTagIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
      <line x1="7" y1="7" x2="7.01" y2="7" />
    </svg>
  );
}

function ShieldIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    </svg>
  );
}

function CogIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}

/**
 * The Homepage icon -- the classic "home" glyph: a house outline
 * with a door.
 *
 * Chosen for instant recognizability. The house icon is the universal
 * signifier for "the homepage" in every dashboard, CMS, and design
 * system (Webflow, Squarespace, WordPress, Stripe). An operator who
 * has never used this console before will know what this entry does.
 *
 * Distinct from every other icon in this file:
 *
 *   - Dashboard uses four rectangles (a grid).
 *   - Banner uses a rectangle with two lines.
 *   - Page uses a document sheet with a folded corner.
 *   - Blog uses a pen on a line.
 *
 * No visual collision with any of them.
 *
 * A layout-style icon (rectangle with a header bar) was considered
 * and rejected -- it reads as "layout editor" and would suggest the
 * operator can rearrange sections. They cannot; the copy is editable,
 * the structure is not. The house icon says "the homepage" without
 * implying structure editing.
 */
function HomepageIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <polyline points="9 22 9 12 15 12 15 22" />
    </svg>
  );
}