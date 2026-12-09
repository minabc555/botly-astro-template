// @ts-check
import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';
import react from '@astrojs/react';
import sitemap from '@astrojs/sitemap';
import { localSyncPlugin } from './scripts/local-sync-plugin.mjs';
import { ghProxyPlugin } from './scripts/gh-proxy-plugin.mjs';
import { posts } from './src/content/blog';
import { postDateISO } from './src/content/blog';

/**
 * Publish dates by slug, so a sitemap entry can carry the article's real
 * publish date. `lastmod` set to the build time would tell crawlers that every
 * article changed on every deploy — that is noise, and it makes crawlers
 * revisit the whole site for no reason.
 */
const publishDates = new Map(posts.map((post) => [post.slug, postDateISO(post)]));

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
  site: process.env.SITE_URL ?? 'https://botly-astro-template.workers.dev',
  output: 'static',
  // React powers the interactive islands (menus, toggles, marquees, scroll effects).
  integrations: [
    react(),
    // Generates /sitemap-index.xml (sharded at 45,000 URLs per file) so search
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
