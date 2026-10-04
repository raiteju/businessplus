/**
 * @businessplus/api -- Blog CMS seed
 *
 * Seeds the `blogs` collection with three launch articles. Run ONCE
 * at launch, then never again -- from that point forward the admin
 * console is the only writer.
 *
 * The three posts:
 *
 *   /blog/how-to-prepare-your-home-for-a-deep-clean
 *   /blog/choosing-the-right-plumber-for-emergency-repairs
 *   /blog/understanding-service-pricing-in-dubai
 *
 * ---------------------------------------------------------------------
 * WHY A SEED FOR THE FIRST THREE POSTS
 * ---------------------------------------------------------------------
 *
 *   The homepage's `<BlogsRow>` renders the three most-recent
 *   published posts. Before this seed, the section rendered `null`
 *   on a fresh install because zero posts existed. That is correct
 *   behavior (see BlogsRow.tsx's "EMPTY STATE") but it means the
 *   marketing homepage ships with a gap until an operator writes
 *   three articles.
 *
 *   Seeding three real, publishable articles closes that gap: a
 *   fresh install has content on the homepage strip and the /blog
 *   listing page from day one. The operator's job is review, not
 *   authoring from scratch.
 *
 *   WHY NOT FOUR OR FIVE: the homepage strip is exactly three cards.
 *   Extra seeds would sit unused on the homepage and dilute the
 *   signal that these are starter content. Three is the number that
 *   fills the strip. Additional posts are the operator's job.
 *
 * ---------------------------------------------------------------------
 * WHY EVERYTHING SEEDS AS DRAFT (NOT PUBLISHED)
 * ---------------------------------------------------------------------
 *
 *   Same discipline as seed-pages.ts and seed-pricing.ts. The seed's
 *   job is to CREATE the initial content; publishing is a conscious
 *   editorial decision the operator makes from the admin console.
 *
 *   CONSEQUENCE: after this seed runs, the homepage strip STILL
 *   renders `null` and /blog STILL shows the empty state. The three
 *   posts go live when the operator reviews them and clicks Publish
 *   from `/admin/blogs/<id>`. That is intentional: the operator
 *   should read what was shipped before it reaches customers.
 *
 *   A technical operator can publish via the admin API in the
 *   interim:
 *
 *     POST /api/v1/admin/blogs/:id/publish
 *
 * ---------------------------------------------------------------------
 * CONTENT QUALITY -- SUBSTANTIVE, NOT PLACEHOLDER
 * ---------------------------------------------------------------------
 *
 *   Every post seeds with real, publishable content: 400-800 words
 *   of prose that an operator can review as-is. Not lorem ipsum,
 *   not "[insert content here]".
 *
 *   THE THREE TOPICS are chosen to cover the breadth of the
 *   platform's value proposition without over-committing to a voice
 *   the marketing team may want to change:
 *
 *     1. HOW-TO      -- "How to prepare your home for a deep clean"
 *                       (a practical checklist -- evergreen,
 *                        unopinionated, useful)
 *
 *     2. GUIDE       -- "Choosing the right plumber for emergency
 *                       repairs" (decision-making content --
 *                        positions BusinessPlus as an advisor)
 *
 *     3. MARKET      -- "Understanding service pricing in Dubai"
 *                       (local-market insight -- reinforces the
 *                        platform's per-city focus)
 *
 *   A VOICE NOTE FOR THE OPERATOR: every post is written in a
 *   neutral, practical register. It reads as advice from a
 *   knowledgeable peer, not sales copy. If the marketing team wants
 *   a different voice, they should edit these posts in the admin
 *   console -- the markdown editor is the intended surface.
 *
 * ---------------------------------------------------------------------
 * IMAGES ARE NULL -- DELIBERATE
 * ---------------------------------------------------------------------
 *
 *   Every post seeds with `coverImagePublicId: null` and
 *   `authorAvatarPublicId: null`. Cards and the detail hero render
 *   their placeholder frames until an operator attaches images.
 *
 *   WHY NOT SHIP BUNDLED IMAGES: the seeded public IDs would need to
 *   reference real Cloudinary assets that exist in the environment
 *   running the seed. We do not know what those are (they vary per
 *   environment), and a hardcoded public ID that resolves in dev
 *   would 404 in production. Better to seed null and let the
 *   operator pick a cover from the media library via the picker --
 *   which is a five-second operation.
 *
 *   An operator who wants images can attach them from the edit page
 *   in `/admin/blogs/<id>`; the two `<BlogImagePicker>` instances
 *   are already wired.
 *
 * ---------------------------------------------------------------------
 * AUTHOR -- "BUSINESSPLUS TEAM", NOT A NAMED INDIVIDUAL
 * ---------------------------------------------------------------------
 *
 *   The `authorName` on every seeded post is "BusinessPlus Team"
 *   with a short bio. This is honest (the content was written for
 *   the platform, not attributed to a specific person) and
 *   operators can replace it with a real byline when they are ready
 *   to attach a name.
 *
 *   The alternative -- "Jane Doe, Founder" -- would put a real
 *   person's name on content they did not personally write. Not a
 *   reasonable default for a fresh install.
 *
 * ---------------------------------------------------------------------
 * IDEMPOTENCY -- SKIP BY DEFAULT, --force TO OVERWRITE
 * ---------------------------------------------------------------------
 *
 *   Same as seed-pages.ts:
 *
 *     - No arguments: for each slug, IF a post already exists, skip
 *       and log. Otherwise create as draft.
 *     - `--force`: overwrite the content fields. `status` and
 *       `publishedAt` are PRESERVED (see `blog.repository.upsertBySlug`
 *       -- they live in `$setOnInsert`, not `$set`). A published
 *       post that is --force'd remains published with new content.
 *
 *   Do NOT use --force in production.
 *
 * ---------------------------------------------------------------------
 * WHY THE REPOSITORY IS USED FOR THE WRITE, DIRECT MODEL FOR THE CHECK
 * ---------------------------------------------------------------------
 *
 *   Same pattern as seed-pages.ts and seed-pricing.ts: the existence
 *   check uses a direct `Blog.findOne({ slug })` so the seed can log
 *   a human-readable summary before writing, and the write uses
 *   `blogRepo.upsertBySlug` so the `$setOnInsert` discipline is
 *   enforced in exactly one place (the repository).
 *
 * ---------------------------------------------------------------------
 * CONNECTION VIA `config/database.ts` (NOT RAW mongoose.connect)
 * ---------------------------------------------------------------------
 *
 *   Same as every other seed script. The shared helpers own retry
 *   logic, structured logging, and DB-name selection.
 *
 * ---------------------------------------------------------------------
 * RUNNING
 * ---------------------------------------------------------------------
 *
 *   From `apps/api`:
 *
 *     npx tsx src/scripts/seed-blogs.ts              (safe)
 *     npx tsx src/scripts/seed-blogs.ts --force      (overwrite)
 *
 *   Or from the repo root via the dotenv-cli pattern used by the
 *   other seeds:
 *
 *     npx dotenv-cli -e .env -- npx tsx apps/api/src/scripts/seed-blogs.ts
 *
 *   Requires the same MongoDB connection env vars as the API
 *   (`MONGODB_URI`, loaded by `config/env.ts`).
 */

import { Types } from 'mongoose';

import { connectDatabase, disconnectDatabase } from '../config/database';
import { Blog } from '../shared/models/Blog.model';

import * as blogRepo from '../modules/blog/blog.repository';

import type { BlogSeoSubdoc } from '../shared/models/Blog.model';
import type { InsertBlogInput } from '../modules/blog/blog.repository';

// ---------------------------------------------------------------------
// CLI parsing
// ---------------------------------------------------------------------

const FORCE = process.argv.slice(2).includes('--force');

// ---------------------------------------------------------------------
// Post definitions
//
// Each definition is the exact `InsertBlogInput` shape the repository
// accepts (minus `updatedBy`, which is always null for seed writes --
// no admin User is the author of seed content).
// ---------------------------------------------------------------------

interface BlogDefinition {
  readonly slug: string;
  readonly title: string;
  readonly excerpt: string;
  readonly coverImagePublicId: string | null;
  readonly authorName: string;
  readonly authorBio: string | null;
  readonly authorAvatarPublicId: string | null;
  readonly tags: readonly string[];
  readonly bodyMarkdown: string;
  readonly seo: BlogSeoSubdoc;
}

/**
 * The default author byline used on every seeded post. See "AUTHOR"
 * in the file header for why it is not a named individual.
 */
const SEED_AUTHOR_NAME = 'BusinessPlus Team';
const SEED_AUTHOR_BIO =
  'Practical guides and local-market insight from the BusinessPlus team.';

const BLOG_DEFS: readonly BlogDefinition[] = [
  // -----------------------------------------------------------------
  // Post 1 -- how-to
  // -----------------------------------------------------------------
  {
    slug: 'how-to-prepare-your-home-for-a-deep-clean',
    title: 'How to prepare your home for a deep clean',
    excerpt:
      'A tidy home lets your cleaner focus on the deep work. Here is a short checklist that makes every minute count.',
    coverImagePublicId: null,
    authorName: SEED_AUTHOR_NAME,
    authorBio: SEED_AUTHOR_BIO,
    authorAvatarPublicId: null,
    tags: ['home', 'cleaning', 'checklist'],
    bodyMarkdown: `A professional deep clean is a different job from a regular tidy-up. Your cleaner is coming to get at the grime you cannot reach in fifteen minutes on a Sunday evening -- behind the appliances, inside the oven, under the sofa. The more time they spend on that work, the more value you get from the visit.

Fifteen minutes of preparation on your end translates into an hour of extra deep-cleaning time. Here is what actually moves the needle.

## Before the cleaner arrives

**Clear horizontal surfaces.** Counters, desks, dining tables, bedside tables. A cleaner can move three or four small objects, but a surface covered in papers, chargers, and empty mugs costs them time they could spend cleaning.

**Pick up the floor.** Clothes, toys, shoes, cables, anything underfoot. Vacuums work best when they are not navigating around debris.

**Clear the sink and stovetop.** Not because the cleaner will not clean them -- they will -- but because cleaning a sink full of dishes takes four times as long as cleaning an empty one.

**Put away personal items in bathrooms.** Toothbrushes, razors, cosmetics, jewelry. Your cleaner will clean around them if they have to, but they would rather not touch your personal things.

## Tell them what matters most

Every deep clean has a priority list. If your kitchen has been the focus of your attention, tell them that. If the bathrooms are the priority, tell them that. A cleaner who knows your top three targets can sequence their work to hit them while they still have full energy.

The forms on BusinessPlus have a "Notes for the provider" field -- use it. Tell them about pets, allergies, areas to avoid, or anything fragile.

## Pets and children

If you have a dog or cat, decide in advance where they will be during the clean. Most cleaners are comfortable with pets, but a nervous animal or a dog that wants to play can slow things down and stress the animal.

Small children are the same -- tell the cleaner if a child will be home, or arrange for them to be out.

## Secure valuables

Not because every cleaner is a risk -- the vast majority are trustworthy professionals -- but because lost jewelry and cash are ambiguous situations you would rather not have. Put them somewhere obvious and out of the way.

## After the clean

Walk through and check the priorities. If something was missed, mention it politely and immediately -- a good cleaner will fix it on the spot or on the next visit. If you are happy, leave a review. Reviews are how good cleaners get more work, and they are how bad ones get weeded out.

## The bottom line

The best deep clean you will ever get happens when your cleaner spends every minute on the deep work and none on moving your stuff around. Fifteen minutes of prep is the difference.`,
    seo: {
      title: 'How to Prepare Your Home for a Deep Clean | BusinessPlus',
      description:
        'A short pre-clean checklist that gets you more value from every professional deep clean: clear surfaces, pick up the floor, focus the cleaner.',
      ogImageUrl: null,
    },
  },

  // -----------------------------------------------------------------
  // Post 2 -- decision guide
  // -----------------------------------------------------------------
  {
    slug: 'choosing-the-right-plumber-for-emergency-repairs',
    title: 'Choosing the right plumber for emergency repairs',
    excerpt:
      'Not every plumbing problem needs an emergency call. Learn the signals that mean "call now" versus "call tomorrow."',
    coverImagePublicId: null,
    authorName: SEED_AUTHOR_NAME,
    authorBio: SEED_AUTHOR_BIO,
    authorAvatarPublicId: null,
    tags: ['plumbing', 'emergency', 'home-maintenance'],
    bodyMarkdown: `A burst pipe at 2 AM and a dripping tap are not the same problem, and they do not need the same response. Learning to tell them apart saves you money, saves you stress, and gets the right plumber to your door for the right job.

## Call immediately -- these are true emergencies

**Burst or leaking pipe.** If water is actively flowing into a room, shut off the main water valve and call a plumber. Every minute counts.

**No water at all.** If the taps in your home produce nothing, the problem is likely upstream of your fixtures. Check with a neighbour first -- if they have the same issue, it is a building-wide problem and the building management is the right call. If it is only you, that is a plumber.

**Sewage backing up into the home.** Anywhere raw sewage is coming up through a drain, this is an emergency. Do not run water in other fixtures; call a plumber.

**Water heater leaking.** A leaking water heater can flood a room, and depending on the age and condition, the fix may be a replacement. Call now.

**Gas smell near a water heater.** If you smell gas, leave the home, call the gas emergency line first, then call a plumber once the building is cleared. This is not a plumbing call -- it is a safety call.

## Call today -- urgent but not an emergency

**Clogged toilet with no other usable toilet.** Not urgent enough to call at 2 AM in most places, but you want it fixed same-day.

**Slow drain that has been slowing for a week and is now nearly stopped.** The slow drain has been giving you warning. Do not let it become a burst-pipe situation.

**Toilet running continuously.** Water waste plus a rising bill. Fixable in one visit.

**Water heater producing lukewarm water.** Not an emergency unless you have a medical need. Schedule for today or tomorrow.

## Call this week -- non-urgent

**Dripping tap.** Annoying, wasteful, rarely urgent. A plumber can fix multiple taps in one visit.

**Slow drain that still drains.** Same as above -- get a plumber on the calendar before it becomes urgent.

**Running toilet that you can live with.** Fix it, but you do not need to pay emergency rates.

## What "emergency rates" actually means

Plumbers who answer calls outside business hours charge a premium. That premium is compensation for disrupting their evening or weekend -- it is not a scam. The question is whether the problem justifies it.

A call at 11 PM for a dripping tap will cost three times what the same fix costs on a Tuesday morning. A call at 11 PM for a burst pipe is the cheapest way to avoid a flooded apartment.

## Choosing a plumber under pressure

When it is a true emergency, you do not have time to compare ten quotes. Three things to check quickly:

1. **Are they reachable right now?** A plumber who answers their phone at 2 AM is who you want. BusinessPlus lists response times on provider profiles.

2. **Will they quote before starting?** Any plumber who refuses to give a range before beginning the work is a red flag. A legitimate emergency call can have an unclear final number, but the plumber should be able to explain the *likely* range.

3. **Do they have a review history?** Even a fast five-minute scan of reviews tells you whether the plumber is reliable. If they are new with no reviews, that is not automatically disqualifying -- but be more careful about the quoting conversation.

## After the emergency

Save the plumber's number. A plumber who has already seen your system is faster on the next visit. Leave a review -- it helps the next person in an emergency make a good choice under pressure.`,
    seo: {
      title: 'Choosing a Plumber for Emergency Repairs | BusinessPlus',
      description:
        'Learn which plumbing problems are true emergencies and which can wait, plus how to pick a plumber under pressure.',
      ogImageUrl: null,
    },
  },

  // -----------------------------------------------------------------
  // Post 3 -- local market insight
  // -----------------------------------------------------------------
  {
    slug: 'understanding-service-pricing-in-dubai',
    title: 'Understanding service pricing in Dubai',
    excerpt:
      'Quotations vary. Here is what actually drives the price of a job -- and what you should never pay extra for.',
    coverImagePublicId: null,
    authorName: SEED_AUTHOR_NAME,
    authorBio: SEED_AUTHOR_BIO,
    authorAvatarPublicId: null,
    tags: ['dubai', 'pricing', 'local-market'],
    bodyMarkdown: `If you have ever received three quotations for the same job in Dubai and seen three different prices, you are not alone. This is the most common source of frustration for customers new to the market, and it is also the most easily explained.

## What actually drives the price

**Scope.** The single biggest variable. "Clean my apartment" ranges from a light tidy to a full move-out deep clean. Two quotes can be for entirely different jobs while carrying the same one-line description.

**Access.** A fourth-floor apartment with a working lift is different from a fourth-floor walk-up. A villa with a driveway is different from one where the van has to park three streets away. Providers factor in how much time they will spend just getting to the work.

**Timing.** A standard slot on a Tuesday morning is cheaper than a Friday evening or a public holiday. Emergency or out-of-hours work carries a premium that is legitimate, not extractive.

**Materials.** For anything involving parts -- plumbing fixtures, AC refrigerant, paint -- materials are a line item. Some providers quote with materials included, some separate them. Make sure you know which you are comparing.

**Experience and reputation.** A provider with 200 completed jobs and a 4.9 rating charges more than a new provider. That premium is real: they have demonstrated reliability you can actually verify.

**Volume.** A big job that takes a full day is priced at a different rate per hour than a one-hour fix. Providers who give you their hourly rate for a full-day job are doing you a favour, but it does not mean a small job uses the same rate.

## What should NOT drive the price

**The assumption that a foreign customer will pay more.** A provider who quotes you 30% higher because of your accent or your address is not charging a premium for quality -- they are testing you. Get a second quote.

**Urgency on non-urgent work.** A dripping tap that has been dripping for a month is not urgent. If the provider quotes you "same-day emergency rates" for it, ask them for a standard-rate quote for a slot next week.

**Materials as a hidden markup.** Providers can and should charge for materials, but a 200% markup on a part you can price yourself online is a warning sign. Ask for itemised materials if the number is large.

## How to compare quotations fairly

BusinessPlus shows you every quotation for your request in one place. To compare fairly:

1. **Make sure the scopes match.** If one quote says "clean kitchen" and another says "deep clean kitchen, including oven and fridge," they are not the same job.

2. **Check what is included vs. what costs extra.** Materials, VAT, disposal fees, call-out fees -- ask the provider directly. A good provider will explain without hesitation.

3. **Look at the review history, not just the star rating.** Fifty 5-star reviews from one-off jobs are less informative than twenty 5-star reviews where the reviewer describes a specific positive interaction.

4. **Check response time.** A provider who responds to your quote request in ten minutes and a provider who responds in twenty-four hours are telling you something about how they will communicate during the job.

## Why quotes legitimately vary

Two providers can quote the same job at very different prices and both be correct. One runs a high-volume operation with a large team and low overhead per job. The other is a solo operator who does every job personally and can only take two or three per day. The first is cheaper. The second may be better for a job that needs continuity and judgment.

There is no single "correct" price for a service. There is only the price that is fair for the scope, timing, and quality you are actually buying.

## When to walk away

Walk away from a provider who:

- Refuses to give you a written quotation
- Will not explain what is included
- Pushes you to pay a large deposit before starting a standard job
- Quotes dramatically below the market range for a complex job (undercutting that cannot be sustainable)
- Pressures you to accept a quote "today only"

Those are not pricing signals. They are provider signals. BusinessPlus lets you filter by verified providers for exactly this reason.`,
    seo: {
      title: 'Understanding Service Pricing in Dubai | BusinessPlus',
      description:
        'What actually drives the price of a service job in Dubai, what should never drive it, and how to compare quotations fairly.',
      ogImageUrl: null,
    },
  },
];

// ---------------------------------------------------------------------
// Seed orchestration
// ---------------------------------------------------------------------

interface SeedOutcome {
  readonly slug: string;
  readonly status: 'created' | 'overwritten' | 'skipped';
  readonly detail: string;
}

async function seedOne(def: BlogDefinition): Promise<SeedOutcome> {
  // -- Existing check (any status, including drafts) --
  //
  // Direct model query, matching seed-pages.ts's pattern -- seeds may
  // bypass the repository for existence probes so they can produce a
  // human-readable summary before deciding to write.
  const existing = await Blog.findOne({ slug: def.slug })
    .select('_id status')
    .lean<{ _id: Types.ObjectId; status: string }>()
    .exec();

  if (existing !== null && !FORCE) {
    return {
      slug: def.slug,
      status: 'skipped',
      detail: `Post already exists (status: ${existing.status}). Pass --force to overwrite.`,
    };
  }

  // -- Build the upsert input --
  const input: InsertBlogInput = {
    slug: def.slug,
    title: def.title,
    excerpt: def.excerpt,
    coverImagePublicId: def.coverImagePublicId,
    authorName: def.authorName,
    authorBio: def.authorBio,
    authorAvatarPublicId: def.authorAvatarPublicId,
    tags: def.tags,
    bodyMarkdown: def.bodyMarkdown,
    seo: def.seo,
    // Seed writes are attributable to "system", not to a User.
    updatedBy: null,
  };

  await blogRepo.upsertBySlug(input);

  // `upsertBySlug` preserves `status` and `publishedAt` on update
  // (they are in `$setOnInsert`, not `$set`). On insert, the repo
  // hardcodes `status: 'draft'` and `publishedAt: null`. So a fresh
  // seed produces three drafts; a --force re-run on a post an
  // operator has already published leaves that post published with
  // new content.
  return {
    slug: def.slug,
    status: existing !== null ? 'overwritten' : 'created',
    detail: `Title: "${def.title}", body: ${def.bodyMarkdown.length} chars, tags: ${def.tags.length}`,
  };
}

// ---------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------

async function main(): Promise<void> {
  const startedAt = Date.now();

  console.log(
    `[seed-blogs] starting (mode: ${FORCE ? 'FORCE (will overwrite content, preserve status)' : 'safe (skip existing)'})`,
  );

  await connectDatabase();
  console.log('[seed-blogs] connected to MongoDB');

  try {
    const outcomes: SeedOutcome[] = [];
    for (const def of BLOG_DEFS) {
      // eslint-disable-next-line no-await-in-loop -- sequential by
      // design: each upsert hits the unique index, and running them
      // sequentially makes the console output readable.
      const outcome = await seedOne(def);
      outcomes.push(outcome);
    }

    // -- Summary --
    console.log('');
    console.log('[seed-blogs] summary:');
    for (const o of outcomes) {
      const marker =
        o.status === 'created'
          ? 'CREATED'
          : o.status === 'overwritten'
            ? 'OVERWROTE'
            : 'SKIPPED';
      console.log(`  [${marker}] /blog/${o.slug} -- ${o.detail}`);
    }
    console.log('');

    // -- Post-run instructions --
    const createdCount = outcomes.filter(
      (o) => o.status === 'created',
    ).length;
    const overwrittenCount = outcomes.filter(
      (o) => o.status === 'overwritten',
    ).length;
    const skippedCount = outcomes.filter(
      (o) => o.status === 'skipped',
    ).length;

    const elapsedMs = Date.now() - startedAt;
    console.log(
      `[seed-blogs] done in ${elapsedMs}ms ` +
        `(created: ${createdCount}, overwritten: ${overwrittenCount}, skipped: ${skippedCount})`,
    );

    if (createdCount + overwrittenCount > 0) {
      console.log('');
      console.log(
        '[seed-blogs] NOTE: every post was seeded as DRAFT. The homepage ' +
          'blog strip and the /blog listing will continue to render their ' +
          'empty states until each post is published. Review the content, ' +
          'attach cover images if you want them, then publish from ' +
          '/admin/blogs/<id>.',
      );
    }

    process.exitCode = 0;
  } finally {
    // Always disconnect -- a hung connection prevents the Node
    // process from exiting, which would break CI.
    await disconnectDatabase();
    console.log('[seed-blogs] disconnected');
  }
}

// ---------------------------------------------------------------------
// Entry point
//
// Wrapped so an unexpected throw exits non-zero with a clear message
// rather than an unhandled-rejection stack trace. CI pipelines read
// the exit code; a human reads the message.
// ---------------------------------------------------------------------

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[seed-blogs] FATAL: ${message}`);
  if (err instanceof Error && err.stack !== undefined) {
    console.error(err.stack);
  }
  process.exitCode = 1;
});