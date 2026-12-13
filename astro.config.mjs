// @ts-check
import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';
import react from '@astrojs/react';
import sitemap from '@astrojs/sitemap';
import { localSyncPlugin } from './scripts/local-sync-plugin.mjs';
import { ghProxyPlugin } from './scripts/gh-proxy-plugin.mjs';
import { posts, postDateISO, postsByCategory, postsByTag, postsByMonth } from './src/content/blog';

/**
 * Publish dates by slug, so a sitemap entry can carry the article's real
 * publish date. `lastmod` set to the build time would tell crawlers that every
 * article changed on every deploy — that is noise, and it makes crawlers
 * revisit the whole site for no reason.
 */
const publishDates = new Map(posts.map((post) => [post.slug, postDateISO(post)]));

/**
 * The newest publish date in a list of posts.
 *
 * A listing page — a category, a tag, a month — is as fresh as its newest
 * article. Reporting the build time there would be the same noise as above,
 * one level up.
 * @param {{ date: string }[]} list
 * @returns {string | undefined}
 */
function newestDate(list) {
  const dates = list.map((post) => postDateISO(post)).sort();
  return dates.length > 0 ? dates[dates.length - 1] : undefined;
}

/**
 * The slug of a blog URL, e.g. /blog/my-post/ -> my-post.
 * @param {string} url
 * @returns {string | null}
 */
function slugFromUrl(url) {
  const match = url.match(/\/blog\/([^/]+)\/?$/);
  return match ? match[1] : null;
}
export default defineConfig({
  // The production URL. It is used for canonical links, absolute Open Graph
  // URLs, the sitemap and the RSS feed — so it must be the real domain, or
  // search engines will be told the site lives somewhere else.
  //
  // Override it per environment with SITE_URL (e.g. in Cloudflare Builds):
  //   SITE_URL=https://blog.example.com pnpm build
  // Falls back to the workers.dev address of this project.
  site: process.env.SITE_URL ?? 'https://botly-astro-template.707225630.workers.dev',
  output: 'static',
  // React powers the interactive islands (menus, toggles, marquees, scroll effects).
  integrations: [
    react(),
    // Generates /sitemap-index.xml (sharded at 50,000 URLs per file) so search
    // engines can discover every article. The /rss.xml feed is a separate page.
    sitemap({
      // The admin panel must never be indexed — it is a local-only tool.
      filter: (page) => !page.includes('/admin'),
      changefreq: 'weekly',
      priority: 0.7,
      lastmod: new Date(),
      serialize(item) {
        // Articles carry a publish date; give them a higher priority so the
        // crawler works through them first, and report the publish date as
        // lastmod rather than the build time.
        const slug = slugFromUrl(item.url);
        if (slug) {
          return /** @type {import('@astrojs/sitemap').SitemapItem} */ ({
            url: item.url,
            changefreq: 'monthly',
            priority: 0.8,
            lastmod: publishDates.get(slug),
          });
        }
        // Category and tag pages are how a crawler walks the archive sideways.
        // Their lastmod is the newest article they hold.
        const category = item.url.match(/\/category\/([^/]+)\/?$/);
        if (category) {
          return /** @type {import('@astrojs/sitemap').SitemapItem} */ ({
            url: item.url,
            changefreq: 'weekly',
            priority: 0.6,
            lastmod: newestDate(postsByCategory(category[1])),
          });
        }
        const tag = item.url.match(/\/tag\/([^/]+)\/?$/);
        if (tag) {
          return /** @type {import('@astrojs/sitemap').SitemapItem} */ ({
            url: item.url,
            changefreq: 'weekly',
            priority: 0.6,
            lastmod: newestDate(postsByTag(tag[1])),
          });
        }
        // The monthly archives are the second way into the archive.
        const month = item.url.match(/\/archive\/(\d{4}-\d{2})\/?$/);
        if (month) {
          return /** @type {import('@astrojs/sitemap').SitemapItem} */ ({
            url: item.url,
            changefreq: 'weekly',
            priority: 0.6,
            lastmod: newestDate(postsByMonth(month[1])),
          });
        }
        // The home page changes whenever an article is published.
        if (/^https?:\/\/[^/]+\/?$/.test(item.url)) {
          return /** @type {import('@astrojs/sitemap').SitemapItem} */ ({
            url: item.url,
            changefreq: 'daily',
            priority: 1,
          });
        }
        return item;
      },
    }),
  ],
  trailingSlash: 'ignore',
  vite: {
    plugins: [
      tailwindcss(),
      localSyncPlugin(),
      // 本地代理 GitHub API：后台页面不再由浏览器直连 GitHub，令牌也留在服务端。
      ghProxyPlugin(),
    ],
  },
});
