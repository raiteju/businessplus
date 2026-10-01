'use client';

/**
 * @businessplus/web -- CityCatalogSearch
 *
 * The debounced typeahead widget at the top of the city form. The
 * operator picks a parent country, types a search term, and clicks a
 * result to prefill the form fields.
 *
 * ---------------------------------------------------------------------
 * WHY THIS IS A SEPARATE COMPONENT FROM CityForm
 * ---------------------------------------------------------------------
 *
 *   `CityForm` owns the shape of a city (name, slug, coordinates,
 *   radius, timezone, isActive) and the submit lifecycle. This
 *   component owns the ADOPTION-ASSIST flow: search the reference
 *   catalog, present candidates, hand the chosen entry to the parent
 *   via a callback.
 *
 *   The two concerns are orthogonal. Manual entry (typing name and
 *   coordinates by hand) is a supported path that does NOT use this
 *   component at all -- the operator ignores the search box and types
 *   the fields directly. Search is a shortcut for the common case.
 *
 *   If the component were inlined into `CityForm`, every form field
 *   would gain conditional logic for "did the operator pick a
 *   catalog entry or type by hand?" -- the coupling that this split
 *   exists to prevent.
 *
 * ---------------------------------------------------------------------
 * WHY DEBOUNCED SEARCH-AS-YOU-TYPE (250 MS)
 * ---------------------------------------------------------------------
 *
 *   The picker fires a search on every keystroke, debounced by
 *   250 ms. This is the industry-standard pattern (Google's search
 *   box, Algolia, Downshift all default to 200-300 ms):
 *
 *     - Short enough to feel instant when the operator pauses to
 *       read the results.
 *     - Long enough that a fast typist's keystrokes coalesce into
 *       ONE request per word, not one per character.
 *
 *   The API answers in under 50 ms locally (<200 ms over a
 *   continent), so the debounce is the ONLY rate-limiting mechanism
 *   needed. No throttle, no request queue.
 *
 * ---------------------------------------------------------------------
 * WHY COUNTRY-SCOPE RESET USES THE "ADJUST STATE DURING RENDER" PATTERN
 * ---------------------------------------------------------------------
 *
 *   When the parent's `countryCode` prop changes, this component
 *   must:
 *
 *     - Reset `query` to '' (a new country, a new search)
 *     - Reset `entries` to null (haven't searched the new country yet)
 *     - Reset `error` to null (any previous error is now stale)
 *
 *   Doing that from a `useEffect` on `[countryCode]` would cause a
 *   DOUBLE effect fire: React would run the reset effect, then the
 *   search effect would see the OLD `query` (state updates from
 *   effects are batched, but effects on the SAME render see the old
 *   values), schedule a debounce, then re-render with the new
 *   `query`, run the search effect cleanup, and schedule ANOTHER
 *   debounce. One search fires -- but only because of React's
 *   effect-cleanup semantics, which is fragile ground to stand on.
 *
 *   The "adjust state during render" pattern -- React's officially
 *   documented way to reset state derived from props -- avoids the
 *   double fire entirely. The reset happens SYNCHRONOUSLY during
 *   render, before effects run. The search effect sees the final
 *   reset state and fires exactly once.
 *
 *   Reference:
 *   https://react.dev/reference/react/useState#storing-information-from-previous-renders
 *
 * ---------------------------------------------------------------------
 * WHY entries IS `readonly CityCatalogEntry[] | null` (THREE STATES)
 * ---------------------------------------------------------------------
 *
 *   The three renderable states are:
 *
 *     null     -- haven't received a response yet (initial mount,
 *                 country just changed, search in flight)
 *     []       -- received a response, no matches
 *     [...]    -- received a response, N matches
 *
 *   A single array with a separate `hasSearched` boolean would work,
 *   but the two fields can drift out of sync (set `hasSearched=true`
 *   before the array is populated, then re-render with an empty
 *   array -- is that "no matches" or "not yet"?). The single `| null`
 *   field makes the three states mutually exclusive by type.
 *
 *   The array type is READONLY because it holds the wire result from
 *   `CityCatalogSearchResult.entries`, which is declared
 *   `readonly CityCatalogEntry[]` in `@businessplus/shared-types`.
 *   The component never mutates this array -- it renders it. Using
 *   the mutable `CityCatalogEntry[]` here would be a lie to the
 *   type system (we would be promising to allow mutations we never
 *   perform) AND would fail compilation, because the wire result is
 *   readonly and cannot be assigned to a mutable state slot.
 *
 * ---------------------------------------------------------------------
 * WHY THE STALE-RESPONSE GUARD EXISTS
 * ---------------------------------------------------------------------
 *
 *   Scenario: the operator types "kat", waits 260 ms (search fires),
 *   then types "mandu" before the first response arrives. Now two
 *   requests are in flight. The second response arrives first (it
 *   was sent later but the server happened to answer faster);
 *   results render. Then the FIRST response arrives, and without a
 *   guard, it would OVERWRITE the newer results with the stale
 *   "kat" matches.
 *
 *   `requestIdRef` fixes this: each request increments a counter,
 *   captures the new value in a closure, and checks it after the
 *   response arrives. If the counter has since advanced, the
 *   response is discarded. Only the LATEST request's response is
 *   ever applied.
 *
 *   This is the standard pattern. `AbortController` would also work
 *   but is not usable here -- Server Actions do not expose an abort
 *   signal to the client.
 *
 * ---------------------------------------------------------------------
 * WHY THE `isMountedRef` GUARD EXISTS
 * ---------------------------------------------------------------------
 *
 *   If the component unmounts while a request is in flight, the
 *   `.then` callback still runs (React does not cancel promises).
 *   Calling `setState` on an unmounted component is a no-op in
 *   React 18+, so this is not a bug -- but guarding keeps the code
 *   explicit about intent and matches the codebase's preference for
 *   defensive discipline over relying on framework behavior.
 *
 * ---------------------------------------------------------------------
 * WHY ENTRIES ARE <button> ELEMENTS, NOT role="option"
 * ---------------------------------------------------------------------
 *
 *   The full ARIA combobox pattern (input with `role="combobox"`,
 *   popup with `role="listbox"`, items with `role="option"`,
 *   `aria-activedescendant` tracking, arrow-key navigation) is the
 *   correct end state for a production typeahead. It is also
 *   substantially more code.
 *
 *   For this iteration, each result is a `<button>` inside a `<li>`.
 *   Buttons provide, for free:
 *
 *     - Enter/Space activation (native)
 *     - Focus management on Tab (native)
 *     - Disabled state with correct semantics (native)
 *     - Screen-reader announcement of "button" with the label
 *
 *   What is MISSING relative to the full pattern:
 *
 *     - Arrow-key navigation between results (operator must Tab)
 *     - `aria-activedescendant` tracking
 *
 *   The trade-off is explicit and tracked. A polish pass can layer
 *   the arrow-key navigation on top without restructuring -- the
 *   buttons remain the focusable elements, they just gain a key
 *   handler and a keyboard-focus ring distinct from mouse hover.
 *
 * ---------------------------------------------------------------------
 * WHY THE STATUS REGION EXISTS
 * ---------------------------------------------------------------------
 *
 *   Screen-reader users get no automatic announcement when a search
 *   completes. The visible list changes, but the input's value does
 *   not, so nothing is spoken. A hidden `aria-live="polite"` region
 *   fixes this: when its text changes, the screen reader announces
 *   the new content at the next pause.
 *
 *   React dedupes identical content across renders, so typing
 *   "kata" and re-rendering with `statusText === 'Searching...'`
 *   four times does NOT speak "Searching" four times -- it speaks
 *   once, when the text first changes. This is why the region is
 *   populated with a dynamic message rather than an on-every-
 *   keystroke announcement.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS COMPONENT DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No form fields. Field state lives in the parent (`CityForm`);
 *     this component hands over a `CityCatalogEntry` and lets the
 *     parent decide which fields to prefill.
 *   - No `countryCode` state. The parent owns it; this component
 *     is purely reactive to the prop.
 *   - No slug auto-generation. The parent decides how to derive a
 *     slug from the selected entry's name.
 *   - No prefill logic. The parent's `onSelect` handler does the
 *     prefill; this component just passes the entry.
 */

import { useEffect, useRef, useState } from 'react';

import type { CityCatalogEntry } from '@businessplus/shared-types';

import { searchCityCatalogAction } from '../../lib/actions/admin-city-catalog.action';

import styles from './CityCatalogSearch.module.css';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Debounce window in milliseconds. See "WHY DEBOUNCED SEARCH-AS-YOU-
 * TYPE (250 MS)" in the file header.
 */
const DEBOUNCE_MS = 250;

/**
 * Rows requested per search. Matches the server's default. The
 * server hard-caps at 50; a picker does not need more.
 */
const RESULT_LIMIT = 20;

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

interface CityCatalogSearchProps {
  /**
   * The parent country's ISO 3166-1 alpha-2 code (e.g. 'NP', 'AE').
   * Empty string means "no country picked yet" -- the component
   * renders the "pick a country" hint and disables the input.
   *
   * NOTE: this is the alpha-2 CODE, not the Mongo ObjectId. The API
   * endpoint takes `?countryCode=XX`. The parent (`CityForm`)
   * derives the code from the selected country's id by looking it
   * up in its own `countries` prop.
   */
  readonly countryCode: string;

  /**
   * Fires when the operator picks a catalog entry. The parent
   * pre-fills its form fields from the entry's `name`, `center`,
   * `timezone`, and possibly `admin1Name`. Called BEFORE the search
   * input is cleared, so a future version could animate a "picked"
   * state if needed.
   */
  readonly onSelect: (entry: CityCatalogEntry) => void;

  /**
   * Disables the input and every result button. Set to `true` while
   * the parent form is submitting, so the operator cannot mutate
   * the search state mid-save.
   */
  readonly disabled?: boolean;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function CityCatalogSearch({
  countryCode,
  onSelect,
  disabled = false,
}: CityCatalogSearchProps) {
  // -- Search state ------------------------------------------------------
  //
  // The array is READONLY because it holds the wire result from
  // `CityCatalogSearchResult.entries`, which is declared readonly
  // in shared-types. See "WHY entries IS `readonly CityCatalogEntry[]
  // | null`" in the file header.
  const [query, setQuery] = useState('');
  const [entries, setEntries] = useState<
    readonly CityCatalogEntry[] | null
  >(null);
  const [isSearching, setIsSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // -- Country-scope reset (adjust state during render) -----------------
  //
  // See "WHY COUNTRY-SCOPE RESET USES THE ADJUST STATE DURING RENDER
  // PATTERN" in the file header. The pattern runs synchronously
  // during render -- React discards the current render's output and
  // re-renders immediately with the new state, without committing
  // the intermediate frame.
  const [prevCountryCode, setPrevCountryCode] = useState(countryCode);
  if (prevCountryCode !== countryCode) {
    setPrevCountryCode(countryCode);
    setQuery('');
    setEntries(null);
    setError(null);
    setIsSearching(countryCode !== '');
  }

  // -- Refs --------------------------------------------------------------
  const requestIdRef = useRef(0);
  const isMountedRef = useRef(true);
  const inputRef = useRef<HTMLInputElement>(null);

  // -- Mounted guard -----------------------------------------------------
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // -- Debounced search --------------------------------------------------
  useEffect(() => {
    if (countryCode === '') {
      return;
    }

    // Optimistically flip to searching BEFORE the debounce. The
    // operator sees "Searching..." for the full round-trip window
    // (250 ms debounce + network), not just the network part. If
    // they pause typing, the message is accurate throughout.
    setIsSearching(true);
    setError(null);

    const timer = setTimeout(() => {
      const thisRequest = ++requestIdRef.current;
      const trimmed = query.trim();

      searchCityCatalogAction({
        countryCode,
        ...(trimmed.length > 0 ? { q: trimmed } : {}),
        limit: RESULT_LIMIT,
      })
        .then((response) => {
          if (!isMountedRef.current) return;
          if (thisRequest !== requestIdRef.current) return;

          setIsSearching(false);

          if (!response.success) {
            setError(response.error);
            setEntries([]);
            return;
          }

          setEntries(response.result.entries);
        })
        .catch(() => {
          if (!isMountedRef.current) return;
          if (thisRequest !== requestIdRef.current) return;

          setIsSearching(false);
          setError('Search failed. Please try again.');
          setEntries([]);
        });
    }, DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
    };
  }, [countryCode, query]);

  // -- Handlers ----------------------------------------------------------

  function handleSelect(entry: CityCatalogEntry): void {
    onSelect(entry);
    setQuery('');
    setEntries([]);
    inputRef.current?.blur();
  }

  // -- Derived render state ----------------------------------------------

  const hasCountry = countryCode !== '';

  // Screen-reader status message. See "WHY THE STATUS REGION EXISTS".
  let statusText: string;
  if (!hasCountry) {
    statusText = 'Select a country to search its cities.';
  } else if (error !== null) {
    statusText = `Error: ${error}`;
  } else if (entries === null) {
    statusText = 'Searching.';
  } else if (entries.length === 0) {
    statusText = 'No matches.';
  } else {
    statusText = `${entries.length} ${
      entries.length === 1 ? 'result' : 'results'
    } found.`;
  }

  // ---------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------

  return (
    <div className={styles.container}>
      <label htmlFor="city-catalog-search" className={styles.label}>
        Search the catalog
      </label>

      <input
        id="city-catalog-search"
        ref={inputRef}
        type="text"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={
          hasCountry
            ? 'Type a city name...'
            : 'Pick a country to enable search'
        }
        className={styles.input}
        disabled={disabled || !hasCountry}
        autoComplete="off"
        spellCheck={false}
        aria-describedby="city-catalog-search-hint"
        aria-busy={isSearching}
      />

      <p id="city-catalog-search-hint" className={styles.hint}>
        Search the GeoNames reference catalog for cities in the
        selected country. Pick a result to prefill the form, or
        ignore this and type the fields directly for a city that is
        not listed.
      </p>

      <div className={styles.srOnly} role="status" aria-live="polite">
        {statusText}
      </div>

      {error !== null ? (
        <div className={styles.error} role="alert">
          {error}
        </div>
      ) : null}

      {!hasCountry ? (
        <p className={styles.empty}>Pick a country first.</p>
      ) : entries === null ? (
        <p className={styles.empty}>Searching...</p>
      ) : entries.length === 0 ? (
        <p className={styles.empty}>No matches.</p>
      ) : (
        <ul
          className={`${styles.results} ${
            isSearching ? styles.resultsDimmed : ''
          }`}
        >
          {entries.map((entry) => {
            const meta = formatEntryMeta(entry);
            return (
              <li key={entry.id} className={styles.resultItem}>
                <button
                  type="button"
                  className={styles.entry}
                  onClick={() => handleSelect(entry)}
                  disabled={disabled}
                >
                  <span className={styles.entryName}>{entry.name}</span>
                  {meta.length > 0 ? (
                    <span className={styles.entryMeta}>{meta}</span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Build the disambiguation line for a result row. Format:
 *
 *   "Bagmati . 1.4M"   (region + population)
 *   "Bagmati"          (region only)
 *   "1.4M"             (population only)
 *   ""                 (neither)
 *
 * The region falls back to `admin1Code` when `admin1Name` is null
 * (the current state for every country except the US -- see
 * `seed-city-catalog.ts` "WHY admin1Name IS DENORMALIZED FOR US
 * ONLY (v1)").
 *
 * Population is formatted via `Intl.NumberFormat` compact notation
 * so 1,442,271 renders as "1.4M" and 20,000 renders as "20K". This
 * matches how every modern geographic picker formats population.
 *
 * The middle dot is U+00B7 (`\u00B7`), written as the escape rather
 * than the literal character per the codebase's "no non-ASCII
 * punctuation in delivered source" rule.
 */
function formatEntryMeta(entry: CityCatalogEntry): string {
  const parts: string[] = [];

  const region = entry.admin1Name ?? entry.admin1Code;
  if (region !== null && region.length > 0) {
    parts.push(region);
  }

  if (entry.population !== null) {
    const formatted = new Intl.NumberFormat('en', {
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(entry.population);
    parts.push(formatted);
  }

  return parts.join(' \u00B7 ');
}