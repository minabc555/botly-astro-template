// 本地同步插件（仅开发模式生效）。
//
// 背景：文章管理后台 public/admin/index.html 通过本地 GitHub 代理
// （scripts/gh-proxy-plugin.mjs）读写远端仓库的 src/data/posts.json；
// 而本地 Astro dev 渲染时读的是本地文件副本。后台保存只改远端，
// 本地永远看不到新文章，两边持续分叉。
//
// 这个插件在 dev server 上挂一个 /api/sync-local 端点，把后台当前的文章数组写回本地
// src/data/posts.json，Vite 随即触发热更新，本地预览立刻生效。
//
// 安全约束：
// 1. configureServer 只在 dev server 启动时执行，生产构建不会注册该端点。
// 2. 仅接受来自本机回环地址的请求。
// 3. 仅接受 POST，且限制请求体大小。
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SYNC_PATH = '/api/sync-local';
const MAX_BODY = 8 * 1024 * 1024; // 8MB
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function isLoopback(req) {
  const addr = req.socket && req.socket.remoteAddress;
  return !!addr && LOOPBACK.has(addr);
}

export function localSyncPlugin() {
  return {
    name: 'botly-local-sync',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(SYNC_PATH, (req, res, next) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ ok: false, error: '只支持 POST' }));
          return;
        }
        if (!isLoopback(req)) {
          res.statusCode = 403;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ ok: false, error: '仅允许本机访问' }));
          return;
        }

        let size = 0;
        const chunks = [];
        req.on('data', (chunk) => {
          size += chunk.length;
          if (size > MAX_BODY) {
            res.statusCode = 413;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ ok: false, error: '数据过大' }));
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });

        req.on('end', () => {
          try {
            const raw = Buffer.concat(chunks).toString('utf8');
            const data = JSON.parse(raw);
            if (!data || !Array.isArray(data.posts)) {
              throw new Error('数据格式不正确：缺少 posts 数组');
            }
            // 空数组视为异常请求：整站文章清空是不可逆事故，直接拒绝写入。
            if (data.posts.length === 0) {
              throw new Error('拒绝写入空文章列表');
            }
            const bad = data.posts.find((p) => !p || typeof p.slug !== 'string' || !p.slug);
            if (bad) throw new Error('数据格式不正确：存在缺少 slug 的文章');

            const file = join(process.cwd(), 'src', 'data', 'posts.json');
            // 与远端仓库保持同样的序列化格式，避免无意义的 diff。
            writeFileSync(file, JSON.stringify({ posts: data.posts }, null, 2) + '\n', 'utf8');

            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ ok: true, count: data.posts.length }));
          } catch (e) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ ok: false, error: e.message }));
          }
        });
      });
    },
  };
}
