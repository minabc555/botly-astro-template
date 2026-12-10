// =============================================================================
// Cache API 中间件 —— SSR 页面的边缘缓存
// =============================================================================
// 为什么不用 Cloudflare 的顶层 Workers Cache（"cache": { "enabled": true }）：
//
//   官方定价文档脚注 4 明确写着，开启 Workers Caching 后，
//   「requests served from the Worker's cache are billed at the same
//   per-request rate as requests that invoke the Worker.
//   **This includes requests to static assets**」
//
//   也就是说，原本"免费无限"的图片 / CSS / JS 请求会开始占用
//   每天 10 万次的请求额度。对一个静态资源占绝大多数流量的内容站，
//   这是纯亏 —— 收益（省 CPU）只在 SSR 长尾页上，代价却是全站流量。
//
//   所以这里改用 Worker 内部的 caches.default：
//   - 命中时 Worker 仍然执行，但跳过 D1 查询与模板渲染，CPU ≈ 1ms
//   - 静态资源完全不进这段逻辑，依然免费无限
//
// 升到 Workers Paid 之后，可以改用 Astro 7 官方的 cacheCloudflare() provider
// （@astrojs/cloudflare@14+），那时静态资源计费不心疼了。
// =============================================================================

import { defineMiddleware } from 'astro:middleware';

/** 缓存的 TTL（秒）。1 小时。 */
const TTL_SECONDS = 3600;

/**
 * 需要缓存的路径。
 *
 * 只缓存「内容相同即可」的页面。搜索结果、后台、API 一律不缓存。
 */
function isCacheable(pathname: string): boolean {
  if (pathname.startsWith('/admin')) return false;
  if (pathname.startsWith('/api/')) return false;
  if (pathname.startsWith('/search')) return false;
  if (pathname === '/rss.xml') return false;   // RSS 由自己的端点控制
  if (pathname === '/sitemap-index.xml') return false;
  if (pathname.endsWith('.json')) return false;

  return (
    pathname.startsWith('/blog/') ||
    pathname.startsWith('/category/') ||
    pathname.startsWith('/tag/') ||
    pathname.startsWith('/archive/')
  );
}

/**
 * 带查询串的请求不缓存。
 *
 * 分页的 cursor 是查询参数，缓存它可以，但搜索类的参数不行。
 * 这里保守处理：只缓存没有查询串的请求。
 */
function hasSafeQuery(url: URL): boolean {
  return url.search.length === 0;
}

export const onRequest = defineMiddleware(async (context, next) => {
  const { request, url } = context;

  // 只缓存 GET。
  if (request.method !== 'GET') return next();

  if (!isCacheable(url.pathname) || !hasSafeQuery(url)) return next();

  // caches 是 Workers 运行时才有的全局对象。
  // 构建期（预渲染，在 Node 里跑）和本地 dev 都没有它 —— 此时直接跳过缓存，
  // 不影响页面渲染。
  if (typeof caches === 'undefined') return next();

  const cache = caches.default;

  // 1. 查缓存。
  const cached = await cache.match(request);
  if (cached) return cached;

  // 2. 没命中，走正常的渲染。
  const response = await next();

  // 只缓存成功的 HTML 响应 —— 404 / 500 不该被缓存住。
  if (response.status !== 200) return response;
  if (!response.headers.get('content-type')?.includes('text/html')) return response;

  // 3. 存进缓存。
  //    body 只能读一次，所以先复制一份再存。
  try {
    const clone = response.clone();
    await cache.put(request, clone, {
      expiration: { ttl: TTL_SECONDS },
    });
  } catch {
    // 缓存写失败不应该让页面挂掉 —— 返回原响应即可。
  }

  return response;
});
