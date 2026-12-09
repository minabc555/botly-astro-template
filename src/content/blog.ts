// Blog: posts, index copy and article page props.
import type { ComponentProps } from 'astro/types';
import { type Photo, covers, people, scenes, unsplash } from '../data/photos';
import type ArticleProse from '../sections/article-prose/ArticleProse.astro';
import type { Block } from '../sections/article-prose/content';
import type BlogFeatured from '../sections/blog-featured/BlogFeatured.astro';
import type BlogGrid from '../sections/blog-grid/BlogGrid.astro';
import type PostHero from '../sections/post-hero/PostHero.astro';
import postsData from '../data/posts.json';

export interface PostAuthor {
  name: string;
  role: string;
  photo: Photo;
}

export interface BlogPost {
  slug: string;
  /** Title on cards. */
  title: string;
  /** The same title split into its two desktop lines for the article hero. */
  titleLines: string[];
  excerpt: string;
  /** Publish date as shown. */
  date: string;
  /** Publish date as an ISO 8601 string (timezone-independent). */
  publishedAt: string;
  cover: Photo;
  author: PostAuthor;
  /** Article body, in reading order. */
  blocks: Block[];
}

/** Sample author kept for other sections that import it. */
export const sampleAuthor: PostAuthor = { name: 'Ryan Mercer', role: 'Marketing Ops Lead', photo: people.glasses };

/** Shared intro paragraph (also opens the case studies). */
export const sampleIntro =
  'Marketing teams today juggle more channels, more data and more tools than ever before. With daily campaigns, shifting budgets and competing launches, a clear automation setup is what keeps the work moving without late nights. In this article, we look at why marketing automation matters and share practical steps for building flows that save time, cut busywork and help your whole team reach the targets it sets for itself each quarter.';

/** Shared pull quote (also used in the case studies). */
export const sampleQuote =
  'Teams that hand routine marketing tasks to automation get their time back for real thinking. The best campaigns start when people stop chasing spreadsheets and begin testing fresh ideas every week.';

/** Resolve a cover key (from covers or scenes) to a Photo. */
function resolveCover(key: string): Photo {
  return (covers as Record<string, Photo>)[key] ?? (scenes as Record<string, Photo>)[key] ?? covers.rocket;
}

/** Resolve an author photo key to a Photo. */
function resolvePhoto(key: string): Photo {
  return (people as Record<string, Photo>)[key] ?? people.glasses;
}

/**
 * Convert the display date ("09 Dec, 2026") to a Date.
 *
 * `new Date('09 Dec, 2026')` is parsed in the *build machine's* local timezone,
 * so the same article would land on a different day depending on where the
 * build ran (local machine vs Cloudflare's UTC builders). Parsing the parts by
 * hand and pinning noon UTC keeps the date identical everywhere, and noon
 * rather than midnight leaves a 12-hour margin on either side of the
 * date line.
 */
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export function postDate(post: { date: string }): Date {
  const match = post.date.match(/(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s*,?\s*(\d{4})/);
  if (!match) return new Date(post.date);
  const day = Number(match[1]);
  const month = MONTHS.indexOf(match[2].toLowerCase());
  const year = Number(match[3]);
  if (month < 0 || Number.isNaN(day) || Number.isNaN(year)) return new Date(post.date);
  return new Date(Date.UTC(year, month, day, 12, 0, 0));
}

/** The post's publish date as an ISO 8601 string, for feeds and sitemaps. */
export function postDateISO(post: { date: string }): string {
  return postDate(post).toISOString();
}

/** All posts, newest first. The first one is the featured post on /blog. */
/** Only public posts are published; drafts (status: 'draft') stay hidden. */
export const posts: BlogPost[] = postsData.posts.filter((p) => p.status !== 'draft').map((p) => ({
  slug: p.slug,
  title: p.title,
  titleLines: p.titleLines,
  excerpt: p.excerpt,
  date: p.date,
  publishedAt: postDateISO(p),
  cover: resolveCover(p.cover),
  author: { name: p.author.name, role: p.author.role, photo: resolvePhoto(p.author.photo) },
  blocks: p.blocks as Block[],
}));

/** Cover URL for a post at the given size. */
export function postCover(post: BlogPost, width: number, height: number): string {
  return unsplash(post.cover.id, width, height);
}
// Excerpts sized to wrap to two lines on desktop and phone.

// /blog page copy: the heading with the featured post and the recent posts grid.

const [featured, ...recent] = posts;

/** Articles shown per page in the blog list. */
export const POSTS_PER_PAGE = 12;

/** The post featured at the top of /blog (the newest one). */
export const featuredPost = featured;

/**
 * The article grid is paginated. Rendering every article into one page made
 * /blog grow with the archive — a few thousand articles produced a multi-
 * megabyte HTML file that browsers could not open.
 */
export const paginatedPosts = (() => {
  const pages: (typeof posts)[] = [];
  for (let i = 0; i < recent.length; i += POSTS_PER_PAGE) {
    pages.push(recent.slice(i, i + POSTS_PER_PAGE));
  }
  return pages;
})();

/** Total number of list pages (at least one, even when there are no articles). */
export const totalPostPages = Math.max(1, paginatedPosts.length);

/** One grid card for a post. */
function gridPost(post: BlogPost) {
  return {
    href: `/blog/${post.slug}`,
    date: post.date,
    title: post.title,
    excerpt: post.excerpt,
    image: postCover(post, 1104, 680),
    imageAlt: post.cover.alt,
  };
}

/** Props for the featured block on /blog. */
export const blogFeatured = {
  badge: 'Insights',
  title: 'News & Notes',
  post: {
    href: `/blog/${featured.slug}`,
    date: featured.date,
    title: featured.title,
    excerpt: featured.excerpt,
    image: postCover(featured, 1364, 746),
    imageAlt: featured.cover.alt,
  },
} satisfies ComponentProps<typeof BlogFeatured>;

/** Props for the article grid on /blog (page 1). */
export const blogGrid = {
  title: 'Recent Posts',
  posts: (paginatedPosts[0] ?? []).map(gridPost),
} satisfies ComponentProps<typeof BlogGrid>;

/** Props for the article grid on /blog/page/N. */
export function blogGridPage(page: number) {
  return {
    title: 'Recent Posts',
    posts: (paginatedPosts[page - 1] ?? []).map(gridPost),
  } satisfies ComponentProps<typeof BlogGrid>;
}

// /blog/<slug> page copy, built from a post in blog-posts.ts.

/** Props for the article hero of one post. */
export function postHero(post: BlogPost) {
  return {
    dateLabel: 'Publish Date',
    date: post.date,
    title: post.titleLines,
    author: {
      name: post.author.name,
      role: post.author.role,
      photo: unsplash(post.author.photo.id, 128, 128),
      photoAlt: post.author.photo.alt,
    },
    image: postCover(post, 2032, 1000),
    imageAlt: post.cover.alt,
  } satisfies ComponentProps<typeof PostHero>;
}

/** Props for the article body of one post. */
export function postBody(post: BlogPost) {
  return { blocks: post.blocks, headingSize: 'sm' } satisfies ComponentProps<typeof ArticleProse>;
}
