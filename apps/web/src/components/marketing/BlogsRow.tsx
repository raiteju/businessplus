/**
 * @businessplus/web — BlogsRow section
 *
 * Three article cards + a "Read All Blogs" link. Server Component.
 * Mock data now, blog API later — same swap pattern as ServiceGrid.
 */

import styles from './BlogsRow.module.css';

interface BlogCardData {
  readonly id: string;
  readonly title: string;
  readonly excerpt: string;
  readonly href: string;
}

const MOCK_BLOGS: readonly BlogCardData[] = [
  {
    id: 'post-1',
    title: 'How to prepare your home for a deep clean',
    excerpt:
      'A tidy home lets your cleaner focus on the deep work. Here is a ' +
      'short checklist that makes every minute count.',
    href: '/blog/post-1',
  },
  {
    id: 'post-2',
    title: 'Choosing the right plumber for emergency repairs',
    excerpt:
      'Not every plumbing problem needs an emergency call. Learn the ' +
      'signals that mean "call now" versus "call tomorrow".',
    href: '/blog/post-2',
  },
  {
    id: 'post-3',
    title: 'The truth about service pricing in Dubai',
    excerpt:
      'Quotations vary. Here is what actually drives the price of a ' +
      'job — and what you should never pay extra for.',
    href: '/blog/post-3',
  },
];

export function BlogsRow() {
  return (
    <section className={styles.root}>
      <div className="container">
        <div className={styles.header}>
          <span className={styles.eyebrow} aria-hidden="true" />
          <h2 className={styles.title}>Blogs and Articles</h2>
          <a href="/blog" className={styles.browseAll}>
            Read All Blogs
          </a>
        </div>

        <div className={styles.grid}>
          {MOCK_BLOGS.map((post) => (
            <article key={post.id} className={styles.card}>
              <a href={post.href} className={styles.cardLink}>
                <div className={styles.imageWrap}>
                  <div className={styles.imagePlaceholder} aria-hidden="true" />
                </div>
                <h3 className={styles.cardTitle}>{post.title}</h3>
                <p className={styles.cardExcerpt}>{post.excerpt}</p>
                <span className={styles.readMore}>Read More</span>
              </a>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}