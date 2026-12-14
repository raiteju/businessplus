'use client';

/**
 * CategoriesMenu -- "Categories ▾" in the header, opening a dropdown of
 * service categories.
 *
 * Each category links to `/catalog?category=<slug>` (the filtered
 * catalog -- the canonical category URL; see the note on
 * `/categories/<slug>` in categories/page.tsx). "View all categories"
 * goes to the `/categories` index.
 *
 * The trigger reuses the header's own link class (passed in), so it
 * looks like its neighbours on both the blue hero header and the white
 * standard header. Opens on click; closes on outside click, Esc, or
 * after picking a link.
 */

import { useCallback, useEffect, useId, useRef, useState } from 'react';

import styles from './CategoriesMenu.module.css';

export interface CategoryLink {
  readonly name: string;
  readonly slug: string;
}

export interface CategoriesMenuProps {
  readonly categories: readonly CategoryLink[];
  /** The header's nav-link class, so the trigger matches its siblings. */
  readonly triggerClassName: string | undefined;
  /** The header's chevron class. */
  readonly chevronClassName?: string | undefined;
  readonly label?: string;
}

/** Most categories shown in the dropdown before "View all". */
const MAX_ITEMS = 12;

export function CategoriesMenu({
  categories,
  triggerClassName,
  chevronClassName,
  label = 'Categories',
}: CategoriesMenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target !== null && !rootRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const shown = categories.slice(0, MAX_ITEMS);

  return (
    <div ref={rootRef} className={styles.root}>
      <button
        ref={triggerRef}
        type="button"
        className={triggerClassName}
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((v) => !v)}
      >
        {label}
        <svg
          className={`${chevronClassName ?? ''} ${open ? styles.chevronOpen : ''}`}
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {open && (
        <div id={menuId} className={styles.panel}>
          <p className={styles.heading}>Browse by category</p>
          <ul className={styles.grid}>
            {shown.map((category) => (
              <li key={category.slug}>
                <a
                  href={`/catalog?category=${encodeURIComponent(category.slug)}`}
                  className={styles.item}
                  onClick={close}
                >
                  {category.name}
                </a>
              </li>
            ))}
          </ul>
          <a href="/categories" className={styles.viewAll} onClick={close}>
            View all categories
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M5 12h14" />
              <path d="m13 6 6 6-6 6" />
            </svg>
          </a>
        </div>
      )}
    </div>
  );
}
