/**
 * @businessplus/web -- /admin/platform-config
 *
 * The admin console's platform config editor. Server Component; the
 * form (the only interactive piece) is a Client Component
 * (`PlatformConfigForm`).
 *
 * -------------------------------------------------------------------
 * WHY A SERVER COMPONENT (THE FORM IS THE ONLY CLIENT PIECE)
 * -------------------------------------------------------------------
 *
 *   Same split as every other admin edit page. The page only READS --
 *   `fetchPlatformConfig()`, then render. The client-side form owns
 *   its own `useState`, `useTransition`, and the field-level dirty
 *   tracking; the page never touches them.
 *
 *   This means the config fetch happens server-side with the
 *   request's auth cookie available, and the client only ever sees
 *   the wire-shape `PlatformConfig`.
 *
 * -------------------------------------------------------------------
 * WHY NO searchParams
 * -------------------------------------------------------------------
 *
 *   Every other admin LIST page in this codebase reads `searchParams`
 *   for its filter tabs (`?status=`, `?role=`, `?verificationStatus=`,
 *   etc.). This page has NO filters -- there is one document, and no
 *   tabbed view of it.
 *
 *   The page therefore takes no route props. Same shape as
 *   `/admin/media/[id]/page.tsx` (a detail page with no query), but
 *   for a resource that is its own root.
 *
 * -------------------------------------------------------------------
 * WHY THE MISSING-SINGLETON CASE IS CAUGHT HERE (NOT IN THE FETCHER)
 * -------------------------------------------------------------------
 *
 *   `fetchPlatformConfig()` propagates every failure as an
 *   `ApiError`. The fetcher does NOT translate 404-to-null (there is
 *   no 404 for a singleton -- see `lib/admin-platform-config.ts`
 *   "WHY THERE IS NO 404 -> NULL TRANSLATION"). It also does NOT
 *   translate the 500-with-`PLATFORM_CONFIG_NOT_FOUND` case to
 *   null. That would collapse "the seed hasn't run" with every other
 *   5xx failure -- two different operator experiences.
 *
 *   So the PAGE catches. It branches on ONE specific case:
 *
 *     - `ApiError` with `code === 'PLATFORM_CONFIG_NOT_FOUND'`
 *       -> render the recovery strip (the seed needs to run). This
 *          is a KNOWN, ACTIONABLE failure state, and the operator
 *          should see exactly what happened and what to do.
 *
 *     - Every OTHER `ApiError` (network, timeout, other 5xx)
 *       -> re-throw. Next.js's error boundary handles it -- the
 *          "something is wrong with the API" UI, which is the
 *          correct shape for "we don't know why this failed".
 *
 *   The catch-and-maybe-rethrow is a deliberate filter, not a
 *   swallow. Only one specific code is handled here; everything
 *   else propagates exactly as if there were no try/catch.
 *
 * -------------------------------------------------------------------
 * WHY THE FORM GETS A KEY ON `config.updatedAt`
 * -------------------------------------------------------------------
 *
 *   `PlatformConfigForm` seeds several `useState` hooks from the
 *   `config` prop in their initializers. React runs `useState`
 *   initializers on FIRST MOUNT ONLY -- not on prop changes. After a
 *   successful PATCH, `revalidatePath('/', 'layout')` triggers a
 *   re-render of this Server Component with a NEW `config` prop --
 *   but React reuses the form instance (same tree position, same
 *   component type) and does NOT re-run the initializers.
 *
 *   Without a key, the form's local field values would silently
 *   diverge from the server state after any re-render that was not
 *   triggered by the form's own submit. (The form's own submit path
 *   already reconciles locally, so it does not depend on the remount
 *   -- but a second tab saving the config while this tab is open
 *   would.)
 *
 *   The key forces React to remount the form when `updatedAt`
 *   changes. Same pattern as every sibling admin edit page -- see
 *   `admin/countries/[id]/page.tsx` "WHY <CountryForm> IS KEYED ON
 *   `${country.id}:${country.updatedAt}`" for the full rationale.
 *
 *   Note: unlike those pages, this key is JUST `updatedAt` -- there
 *   is no `id` to include (the id is the constant `'singleton'`).
 *
 * -------------------------------------------------------------------
 * WHY NO `export const dynamic = 'force-dynamic'`
 * -------------------------------------------------------------------
 *
 *   The parent layout is already force-dynamic (it reads cookies
 *   for the role gate), and `authedApiFetch` uses `cache: 'no-store'`
 *   by default. A page cannot be LESS dynamic than its layout.
 */

import { PlatformConfigForm } from '../../../../components/admin/PlatformConfigForm';
import { fetchPlatformConfig } from '../../../../lib/admin-platform-config';
import { ApiError } from '../../../../lib/api';

import styles from './page.module.css';

import type { PlatformConfig } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function PlatformConfigRoute() {
  let config: PlatformConfig | null = null;
  let errorCode: string | null = null;

  try {
    config = await fetchPlatformConfig();
  } catch (err) {
    // Only ONE case is handled here -- the "seed hasn't run" case.
    // Every other failure re-throws and bubbles to Next.js's error
    // boundary. See the file header "WHY THE MISSING-SINGLETON CASE
    // IS CAUGHT HERE (NOT IN THE FETCHER)".
    if (
      err instanceof ApiError &&
      err.code === 'PLATFORM_CONFIG_NOT_FOUND'
    ) {
      errorCode = err.code;
    } else {
      throw err;
    }
  }

  return (
    <div className={styles.wrapper}>
      <header className={styles.header}>
        <h1 className={styles.title}>Platform config</h1>
        <p className={styles.subtitle}>
          The platform-wide toggles and tunables. Changes take effect
          immediately: the platform mode gates monetization and enables
          maintenance posture, and every other field drives a specific
          subsystem&rsquo;s behavior.
        </p>
      </header>

      {errorCode !== null ? (
        <MissingSingletonStrip code={errorCode} />
      ) : config !== null ? (
        <PlatformConfigForm key={config.updatedAt} config={config} />
      ) : null}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Sub-components
// -----------------------------------------------------------------------------

/**
 * The "seed hasn't run" recovery strip. Rendered when the fetcher
 * throws with `PLATFORM_CONFIG_NOT_FOUND`. See the file header for
 * why this is a dedicated state rather than a generic error.
 */
function MissingSingletonStrip({ code }: { readonly code: string }) {
  return (
    <div className={styles.errorStrip}>
      <h2 className={styles.errorTitle}>
        Platform configuration is not initialized
      </h2>
      <p className={styles.errorText}>
        The singleton config document does not exist. This is a
        boot-time problem -- the platform config seed creates the
        document with launch-mode defaults, and no runtime path ever
        removes it. Restore it by running the seed script on the API
        host:
      </p>
      <p className={styles.errorText}>
        <code>npm run seed:config --workspace=@businessplus/api</code>
      </p>
      <p className={styles.errorText}>
        The seed is create-only; running it against a populated
        database is a no-op. Until the singleton exists, the platform
        falls back to the schema&rsquo;s launch-mode defaults on read,
        and the admin editor cannot function.
      </p>
      <span className={styles.errorCode}>code: {code}</span>
    </div>
  );
}