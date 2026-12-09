/**
 * The search index, at /search-index.json.
 *
 * The header's search box loads this file the first time it is opened — not
 * with the page — so an ordinary visit never pays for it.
 *
 * Every entry holds only what a result line shows: the title, the link, the
 * category and the tags. The body of an article is left out on purpose: the
 * excerpt would multiply the size of the file for very little gain in a
 * title-and-tag search.
 *
 * When the archive grows past a few thousand articles this file becomes the
 * wrong tool — it is loaded whole into memory. At that point switch to
 * Pagefind, which indexes the built HTML into small shards that the browser
 * loads a piece at a time. The shape of the entries below is what a Pagefind
 * result is mapped to, so only this file and the search box need to change.
 */
import type { APIRoute } from 'astro';
import { posts } from '../content/blog';

export interface SearchEntry {
  /** URL of the article. */
  href: string;
  /** Article title. */
  title: string;
  /** One-line summary. */
  excerpt: string;
  /** Category name. */
  category: string;
  /** Category link. */
  categoryHref: string;
  /** Tags, used for matching. */
  tags: string[];
  /** Publish date as shown. */
  date: string;
}

export const GET: APIRoute = () => {
  const entries: SearchEntry[] = posts.map((post) => ({
    href: `/blog/${post.slug}`,
    title: post.title,
    // The excerpt is trimmed to a single line: a result line is one row tall.
    excerpt: post.excerpt.replace(/\s+/g, ' ').slice(0, 80),
    category: post.category,
    categoryHref: `/category/${post.categorySlug}/`,
    tags: post.tags,
    date: post.date,
  }));

  return new Response(JSON.stringify(entries), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
};
