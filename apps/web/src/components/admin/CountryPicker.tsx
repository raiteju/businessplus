'use client';

/**
 * @businessplus/web -- CountryPicker
 *
 * The Client Component behind the `/admin/countries/new` route. It
 * replaces the old manual create form with a searchable list of
 * every ISO country that is NOT currently active, and enables one
 * with a single click.
 *
 * ---------------------------------------------------------------------
 * WHAT "ENABLE" MEANS
 * ---------------------------------------------------------------------
 *
 *   Each entry in the picker is a country that can be turned on. When
 *   the operator clicks it, this component calls the `enableCountry`
 *   Server Action. The server handles two cases transparently:
 *
 *     - Country not yet in the DB  -> created from canonical ISO
 *                                     data, then activated
 *     - Country in DB as inactive  -> activated
 *
 *   The client does not distinguish the cases. The action returns
 *   the resulting `AdminCountryView` regardless; on success this
 *   component navigates to `/admin/countries/[id]`.
 *
 * ---------------------------------------------------------------------
 * WHY THIS IS A CLIENT COMPONENT
 * ---------------------------------------------------------------------
 *
 *   The search filter needs `useState` and the click handler needs
 *   the router. Both are client-only. The parent Server Component
 *   (`admin/countries/new/page.tsx`) fetches the catalog and passes
 *   it in as a prop -- the picker itself does no fetching, which
 *   means the Server Component can await the data and render the
 *   picker with a fully-populated prop on first paint. No loading
 *   state, no suspense, no client-side fetch waterfall.
 *
 * ---------------------------------------------------------------------
 * WHY SEARCH IS CLIENT-SIDE, NOT SERVER-SIDE
 * ---------------------------------------------------------------------
 *
 *   The catalog is ~246 entries today, bounded by the ISO 3166-1
 *   list size (~249). Every entry is small -- a name, a code, a
 *   currency, a boolean. The entire payload is on the order of 20KB
 *   uncompressed, well under the threshold where server-side search
 *   becomes worthwhile.
 *
 *   Client-side filtering means every keystroke is instant -- no
 *   network round-trip, no loading flash, no debounce gymnastics.
 *   The operator types "germ" and Germany appears as fast as their
 *   keyboard can deliver the letters.
 *
 *   If the catalog grows past ~2000 entries, we revisit and move
 *   search server-side. It will not.
 *
 * ---------------------------------------------------------------------
 * WHY ONLY ONE ROW CAN BE PENDING AT A TIME
 * ---------------------------------------------------------------------
 *
 *   `pendingCode` is a single string, not a Set. While any enable
 *   is in flight, every other row is disabled. Two reasons:
 *
 *     1. The success path navigates away (`router.push`). If two
 *        enables were in flight and both resolved, they would race
 *        on the navigation -- the second push would win, silently
 *        discarding the first. Serializing eliminates the race.
 *
 *     2. The failure path shows an inline banner. If two enables
 *        failed simultaneously, which error message would the
 *        banner show? Serializing makes the answer obvious.
 *
 *   The trade-off is that an operator cannot click "enable" on ten
 *   countries in a rapid-fire sequence. At ~1 second per action
 *   (a Mongo write plus a page transition), ten countries is ten
 *   seconds. That is acceptable for an admin tool.
 *
 * ---------------------------------------------------------------------
 * WHY THE DISABLED ROWS STILL RENDER
 * ---------------------------------------------------------------------
 *
 *   Countries with `currencySupported: false` cannot be enabled --
 *   the platform cannot price them. They still appear in the list,
 *   greyed out, with the label "Currency not yet supported".
 *
 *   Hiding them would be worse: an operator searching for "Pakistan"
 *   (PKR, not yet supported) would see nothing and have no way to
 *   learn WHY. Showing them disabled with an explanation turns an
 *   invisible gap into an explicit roadmap.
 *
 *   When a currency is added to the `CurrencyCode` union, the
 *   `currencySupported` flag flips to `true` on the next catalog
 *   fetch -- the picker does not need to know which currencies are
 *   supported. That decision lives server-side, in the service.
 *
 * ---------------------------------------------------------------------
 * WHY THE SEARCH MATCHES CODE AS WELL AS NAME
 * ---------------------------------------------------------------------
 *
 *   An operator who is used to reading country codes (in support
 *   tickets, in logs, in URLs) types "AE" to find the UAE. An
 *   operator who is not types "emirates". Both must work.
 *
 *   The match is a substring `.includes()`, not a prefix -- so
 *   "kingdom" finds "United Kingdom" and "korea" finds both North
 *   and South Korea. Case is normalized before comparison.
 *
 * ---------------------------------------------------------------------
 * EMPTY STATES -- TWO OF THEM, DISTINCT
 * ---------------------------------------------------------------------
 *
 *   Two different "no results" cases appear in this component:
 *
 *     - EMPTY CATALOG: `entries` is empty. Every supported country
 *       is already enabled. The user landed on this page by mistake
 *       (bookmark, stale link).
 *
 *     - NO MATCHES: entries exist, but the search term matches
 *       nothing. The user is mid-search and needs to know the
 *       term is the problem, not the data.
 *
 *   The two cases have different copy and different next actions
 *   (one is "clear the search", the other is "go back to the list").
 *   Rendering the same empty state for both would be misleading.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS COMPONENT DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No pagination. The list is short and scrolls fine.
 *
 *   - No grouping by continent or region. Alphabetical is the only
 *     sort -- see `admin-country.service.ts` `listPickerCatalog` for
 *     the reasoning.
 *
 *   - No keyboard navigation between rows. Tab order follows the
 *     DOM order, which is the sorted list. Arrow-key navigation
 *     would be a nice addition; it is not needed for the launch
 *     use case (an operator enables a country once, on one screen).
 */

import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { enableCountry } from '../../lib/actions/admin-countries.action';

import styles from './CountryPicker.module.css';

import type { AdminCountryPickerEntry } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

interface CountryPickerProps {
  /**
   * The catalog, fetched server-side by the parent page. Already
   * sorted alphabetically by name -- this component does not
   * re-sort.
   */
  readonly entries: readonly AdminCountryPickerEntry[];
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function CountryPicker({ entries }: CountryPickerProps) {
  const router = useRouter();

  // -- Search filter. Fully client-side, no debounce. --
  const [search, setSearch] = useState<string>('');

  // -- Which country is currently being enabled (by code). `null`
  //    when nothing is in flight. See "WHY ONLY ONE ROW CAN BE
  //    PENDING AT A TIME" in the file header. --
  const [pendingCode, setPendingCode] = useState<string | null>(null);

  // -- Error banner. Cleared at the start of every action attempt. --
  const [error, setError] = useState<string | null>(null);

  // ---------------------------------------------------------------------------
  // Derived -- filtered list
  // ---------------------------------------------------------------------------

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (q.length === 0) {
      return entries;
    }
    return entries.filter(
      (entry) =>
        entry.name.toLowerCase().includes(q) ||
        entry.code.toLowerCase().includes(q),
    );
  }, [entries, search]);

  const trimmedSearch = search.trim();
  const showEmptyCatalog = entries.length === 0;
  const showNoMatches =
    !showEmptyCatalog && filteredEntries.length === 0;

  // ---------------------------------------------------------------------------
  // Handlers
  // ---------------------------------------------------------------------------

  async function handleEnable(code: string): Promise<void> {
    // Defensive: the rows are disabled when this is non-null, but a
    // rapid double-click on a fast machine can race past the DOM
    // state update. This check makes the second call a no-op.
    if (pendingCode !== null) {
      return;
    }

    setError(null);
    setPendingCode(code);

    const result = await enableCountry(code);

    if (!result.success) {
      // Failure: clear the pending flag so the row becomes clickable
      // again, show the error banner. Do NOT navigate.
      setPendingCode(null);
      setError(result.error);
      return;
    }

    // Success: navigate to the enabled country's detail page. The
    // Server Action already revalidated the geo cache and the root
    // layout, so the destination page reads fresh data.
    //
    // The `pendingCode` state is intentionally NOT reset -- the
    // page unmounts during the navigation, and resetting it would
    // produce a flash of "Enable" text before the transition.
    router.push(`/admin/countries/${result.country.id}`);
  }

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  return (
    <div className={styles.wrapper}>
      {/* -- Search bar + result count -- */}
      <div className={styles.searchRow}>
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by name or ISO code..."
          className={styles.searchInput}
          autoComplete="off"
          autoFocus
          spellCheck={false}
        />
        <span className={styles.searchMeta}>
          {showEmptyCatalog
            ? ''
            : trimmedSearch.length === 0
              ? `${entries.length} countries available`
              : `${filteredEntries.length} of ${entries.length} match`}
        </span>
      </div>

      {/* -- Error banner -- */}
      {error !== null ? (
        <div className={styles.banner} role="alert">
          {error}
        </div>
      ) : null}

      {/* -- List or empty state -- */}
      {showEmptyCatalog ? (
        <div className={styles.emptyState}>
          <p className={styles.emptyText}>
            Every supported country is already enabled. Nothing left
            to turn on.
          </p>
        </div>
      ) : showNoMatches ? (
        <div className={styles.emptyState}>
          <p className={styles.emptyText}>
            No countries match &ldquo;{trimmedSearch}&rdquo;. Try a
            different name or ISO code.
          </p>
        </div>
      ) : (
        <ul className={styles.list}>
          {filteredEntries.map((entry) => {
            const isPending = pendingCode === entry.code;
            const anyPending = pendingCode !== null;
            const disabled = !entry.currencySupported || anyPending;

            return (
              <li key={entry.code} className={styles.row}>
                <button
                  type="button"
                  className={`${styles.rowButton} ${
                    !entry.currencySupported ? styles.rowButtonDisabled : ''
                  }`}
                  onClick={() => handleEnable(entry.code)}
                  disabled={disabled}
                  aria-disabled={disabled}
                >
                  <span className={styles.rowMain}>
                    <span className={styles.rowName}>{entry.name}</span>
                    <span className={styles.rowCode}>{entry.code}</span>
                  </span>
                  <span className={styles.rowMeta}>
                    <span className={styles.rowCurrency}>
                      {entry.currency}
                    </span>
                    {!entry.currencySupported ? (
                      <span className={styles.rowUnsupported}>
                        Currency not yet supported
                      </span>
                    ) : isPending ? (
                      <span className={styles.rowPending}>
                        Enabling&hellip;
                      </span>
                    ) : (
                      <span className={styles.rowCta}>Enable</span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}