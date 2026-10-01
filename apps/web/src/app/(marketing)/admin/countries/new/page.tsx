/**
 * @businessplus/web -- /admin/countries/new (create country)
 *
 * The admin console's country creation page. A thin Server
 * Component wrapper around the shared `CountryForm` Client
 * Component (in `mode: 'create'`).
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE IS SO SMALL
 * ---------------------------------------------------------------------
 *
 *   All the interactive work -- field state, validation, submit,
 *   error banner, pending flag -- lives in `CountryForm.tsx`. This
 *   file exists only to:
 *
 *     1. Provide the route segment (`/admin/countries/new`).
 *     2. Render page chrome that is shared across the admin console
 *        (a back link to the parent list, a page title).
 *     3. Hand off to `<CountryForm mode="create" />`.
 *
 *   Same shape as `admin/pages/new/page.tsx`. The chrome belongs
 *   here because it is route-level; the form belongs in the Client
 *   Component because it is behavior.
 *
 * ---------------------------------------------------------------------
 * WHY THE FORM IS A CLIENT COMPONENT BOUNDARY, NOT THIS FILE
 * ---------------------------------------------------------------------
 *
 *   This page has no `'use client'` directive and no client-side
 *   state. Only the form does. Keeping the Server/Client boundary
 *   at the form (rather than at the page) means the page's chrome
 *   -- title, back link -- stays a zero-JS Server Component render.
 *
 *   Same split as `admin/users/[id]` (Server page + Client
 *   `UserActionsPanel`) and `admin/providers/[id]` (Server page +
 *   Client `ProviderActionsPanel`).
 *
 * ---------------------------------------------------------------------
 * WHY NO REDIRECT-ON-CREATE LOGIC HERE
 * ---------------------------------------------------------------------
 *
 *   When the operator submits successfully, `CountryForm` calls
 *   `router.push('/admin/countries/[id]')` itself. The redirect
 *   target depends on the newly-created country's id, which only
 *   the form knows (it comes back in the Server Action's success
 *   payload). This page cannot perform that redirect because it
 *   never sees the id.
 *
 *   The alternative -- have the form call a `redirect()` from
 *   `next/navigation` -- is not viable inside a try/catch, which
 *   the Server Action layer requires. `router.push` from a Client
 *   Component is the correct tool.
 *
 * ---------------------------------------------------------------------
 * NO `export const dynamic = 'force-dynamic'`
 * ---------------------------------------------------------------------
 *
 *   The parent layout (`admin/layout.tsx`) reads cookies for the
 *   role gate and is already force-dynamic. A page cannot be LESS
 *   dynamic than its parent layout. No fetch happens in this file,
 *   so there is nothing to opt out of caching either.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No form fields. All fields are in `CountryForm`.
 *   - No validation. All validation is in `CountryForm` (mirroring
 *     the server's Zod schemas).
 *   - No Server Action calls. All mutations go through the form.
 *   - No `notFound()` handling. There is no id to resolve in this
 *     route.
 */

import type { Metadata } from 'next';
import Link from 'next/link';

import { CountryForm } from '../../../../../components/admin/CountryForm';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'New country - Admin',
  description: 'Add a country to the platform.',
};

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default function NewCountryPage() {
  return (
    <div className={styles.wrapper}>
      <header className={styles.header}>
        <Link href="/admin/countries" className={styles.backLink}>
          <span aria-hidden="true">&larr;</span> Countries
        </Link>
        <div>
          <h1 className={styles.title}>New country</h1>
          <p className={styles.subtitle}>
            Add a market the platform will operate in. The country
            is created active; deactivate it later to hide it and
            its cities from the public geo selector.
          </p>
        </div>
      </header>

      <CountryForm mode="create" />
    </div>
  );
}