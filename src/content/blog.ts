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

/** All posts, newest first. The first one is the featured post on /blog. */
/** Only public posts are published; drafts (status: 'draft') stay hidden. */
export const posts: BlogPost[] = postsData.posts.filter((p) => p.status !== 'draft').map((p) => ({
  slug: p.slug,
  title: p.title,
  titleLines: p.titleLines,
  excerpt: p.excerpt,
  date: p.date,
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

export const blogGrid = {
  title: 'Recent Posts',
  posts: recent.map((post) => ({
    href: `/blog/${post.slug}`,
    date: post.date,
    title: post.title,
    excerpt: post.excerpt,
    image: postCover(post, 1104, 680),
    imageAlt: post.cover.alt,
  })),
} satisfies ComponentProps<typeof BlogGrid>;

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
