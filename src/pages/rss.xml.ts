/**
 * RSS 2.0 feed for the blog, at /rss.xml.
 *
 * Feed readers and "follow" buttons poll this file; without it a reader has no
 * way to learn that new articles exist. The feed carries the newest articles
 * first and links each one to its canonical page.
 */
import type { APIRoute } from 'astro';
import { posts, postCover, postDate } from '../content/blog';
import { site } from '../data/site';

const FEED_LIMIT = 50;

/** Escape the five XML entities so article text can never break the feed. */
function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export const GET: APIRoute = ({ site: astroSite, url }) => {
  const base = astroSite ?? url;
  const feedUrl = new URL('/rss.xml', base).href;
  const siteUrl = new URL('/', base).href;

  /** Newest first: the feed is read top-down. */
  const items = [...posts]
    .sort((a, b) => postDate(b).getTime() - postDate(a).getTime())
    .slice(0, FEED_LIMIT);

  const body = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${esc(site.name)}</title>
    <link>${esc(siteUrl)}</link>
    <description>${esc(site.description)}</description>
    <language>${esc(site.locale)}</language>
    <atom:link href="${esc(feedUrl)}" rel="self" type="application/rss+xml" />
${items
    .map(
      (post) => `    <item>
      <title>${esc(post.title)}</title>
      <link>${esc(new URL(`/blog/${post.slug}`, base).href)}</link>
      <guid isPermaLink="true">${esc(new URL(`/blog/${post.slug}`, base).href)}</guid>
      <description>${esc(post.excerpt)}</description>
      <pubDate>${postDate(post).toUTCString()}</pubDate>
      <author>${esc(site.email)} (${esc(post.author.name)})</author>
      <enclosure url="${esc(postCover(post, 1104, 680))}" type="image/jpeg" />
    </item>`
    )
    .join('\n')}
  </channel>
</rss>
`;

  return new Response(body, {
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
};
