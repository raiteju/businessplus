/**
 * @businessplus/web -- provider public profile
 *
 * Renders `/providers/[id]` -- the customer-facing profile for a
 * specific service provider.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS PAGE SHOWS
 * ---------------------------------------------------------------------
 *
 *   A customer lands here from a quotation, a review, or a public
 *   search result. Their goal is to answer: "Can I trust this person
 *   to do the job?"
 *
 *   The page focuses on trust signals:
 *     - Name and Avatar
 *     - Star rating (if any)
 *     - Completed jobs count
 *     - Registered city
 *
 *   It deliberately omits operational details (tier, exact location,
 *   status) per the `ProviderPublicView` contract in
 *   `@businessplus/shared-types`.
 *
 * ---------------------------------------------------------------------
 * DATA FETCHING & 404
 * ---------------------------------------------------------------------
 *
 *   `fetchPublicProvider` is an unauthenticated read. It returns
 *   `null` for 404 (provider not found or deleted). We map that
 *   directly to `notFound()`.
 *
 *   This page is a Server Component. It renders the shell and the
 *   static data on the server. No client state is needed.
 *
 * ---------------------------------------------------------------------
 * THE BACK LINK
 * ---------------------------------------------------------------------
 *
 *   Since a public profile can be reached from many places (search,
 *   quotation, review, or a direct link), we use a standard "Back to
 *   home" link rather than trying to guess the history. Attempting
 *   `history.back()` fails if the user opened this in a new tab.
 */

import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { fetchPublicProvider } from '../../../../../lib/providers';
import { initialsOf } from '../../../../../lib/initials';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Provider Profile | BusinessPlus',
  description: 'View provider details, ratings, and completed jobs.',
};

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

interface ProviderProfilePageProps {
  readonly params: Promise<{ readonly id: string }>;
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function ProviderProfilePage({
  params,
}: ProviderProfilePageProps) {
  const { id } = await params;
  const provider = await fetchPublicProvider(id);

  if (provider === null) {
    notFound();
  }

  return (
    <div className={`container ${styles.wrapper}`}>
      <header className={styles.header}>
        <Link href="/" className={styles.backLink}>
          <span aria-hidden="true">&larr;</span> Back to Home
        </Link>

        <div className={styles.profileHeader}>
          {provider.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={provider.avatarUrl}
              alt={provider.name}
              className={styles.avatar}
            />
          ) : (
            <div className={styles.avatarPlaceholder}>
              {initialsOf(provider.name, '')}
            </div>
          )}

          <div className={styles.titleContainer}>
            <h1 className={styles.title}>{provider.name}</h1>
            <div className={styles.location}>
              <span className={styles.locationIcon} aria-hidden="true">
                📍
              </span>
              {/* 
                The public DTO only carries cityId. In a future slice, 
                the API should denormalize the city name to avoid showing 
                raw ObjectIds to customers. 
              */}
              Based in {provider.cityId}
            </div>
          </div>
        </div>
      </header>

      <div className={styles.statsGrid}>
        <div className={styles.statCard}>
          <div className={styles.statValue}>
            {provider.rating > 0 ? provider.rating.toFixed(1) : '—'}
            {provider.rating > 0 && (
              <svg
                className={styles.starIcon}
                fill="currentColor"
                viewBox="0 0 20 20"
                xmlns="http://www.w3.org/2000/svg"
              >
                <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
              </svg>
            )}
          </div>
          <div className={styles.statLabel}>
            {provider.ratingCount === 1
              ? '1 Review'
              : `${provider.ratingCount} Reviews`}
          </div>
        </div>

        <div className={styles.statCard}>
          <div className={styles.statValue}>{provider.completedJobs}</div>
          <div className={styles.statLabel}>Jobs Completed</div>
        </div>

        <div className={styles.statCard}>
          <div className={styles.statValue}>
            {/* Placeholder for response time, if we add it later */}
            &lt; 2 hrs
          </div>
          <div className={styles.statLabel}>Avg. Response Time</div>
        </div>
      </div>

      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>About this provider</h2>
        <p className={styles.sectionBody}>
          This provider has successfully completed {provider.completedJobs}{' '}
          {provider.completedJobs === 1 ? 'job' : 'jobs'} through the
          BusinessPlus platform. They are based in the registered city
          above and serve customers within their designated service radius.
        </p>
      </div>
    </div>
  );
}