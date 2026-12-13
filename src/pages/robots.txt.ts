import type { APIRoute } from 'astro';

/**
 * robots.txt —— 在构建时生成，域名跟随 astro.config.mjs 的 site。
 * 写成静态 public/robots.txt 的话，换域名后 sitemap 那一行永远会指向旧地址。
 */
export const GET: APIRoute = ({ site }) => {
  const base = site ?? new URL('https://botly-astro-template.707225630.workers.dev');

  const body = [
    'User-agent: *',
    'Allow: /',
    '',
    '# The admin panel is a local-only authoring tool and must never be indexed.',
    'Disallow: /admin',
    '',
    '# Sitemap: search engines use this to discover every article.',
    `Sitemap: ${new URL('/sitemap-index.xml', base).href}`,
    '',
  ].join('\n');

  return new Response(body, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
};
