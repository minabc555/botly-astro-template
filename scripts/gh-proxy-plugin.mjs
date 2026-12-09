// GitHub API 本地代理（仅开发模式生效）。
//
// 背景：文章管理后台 public/admin/index.html 需要读写 GitHub 上的
// src/data/posts.json。让浏览器直连 api.github.com 有三个问题：
//   1. 浏览器直连 GitHub 一旦不稳，后台只显示 "Failed to fetch"，无从排查；
//   2. 令牌必须留在浏览器里（localStorage 明文保存），页面一旦被分享就泄露；
//   3. 每次请求都要多一个 CORS 预检来回。
//
// 这个插件在 dev server 上挂一个 /api/gh-proxy 端点，由 Node 代为请求 GitHub：
//   - 浏览器只跟本机通信，跨域和直连问题一并消失；
//   - 令牌由服务端保管，默认从环境变量 GITHUB_TOKEN 或 ~/.git-credentials
//     读取，仓库代码里不再出现任何令牌；
//   - 前端仍可用 X-GitHub-Token 头临时覆盖令牌（手动登录模式）。
//
// 用法（后台侧）：
//   fetch('/api/gh-proxy/user')                              → GET  https://api.github.com/user
//   fetch('/api/gh-proxy/repos/OWNER/REPO/contents/FILE')   → 同上，前缀之后原样转发
//
// 安全约束：
// 1. configureServer 只在 dev server 启动时执行，生产构建不会注册该端点。
// 2. 仅接受来自本机回环地址的请求。
// 3. 仅转发 /user 与 /repos/ 开头的路径，避免被当成任意代理使用。
// 4. 请求体有大小上限（GitHub 写入接口本身限制在 100MB 以内）。
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import https from 'node:https';

const PROXY_PREFIX = '/api/gh-proxy';
const GH_ORIGIN = 'https://api.github.com';
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const MAX_BODY = 110 * 1024 * 1024; // 110MB：base64 会让明文膨胀约 33%

/** 只有回环地址可以调用本地代理。 */
function isLoopback(req) {
  const addr = req.socket && req.socket.remoteAddress;
  return !!addr && LOOPBACK.has(addr);
}

/**
 * 读取本机保存的 GitHub 令牌。
 *
 * 优先级：请求头指定的令牌 > GITHUB_TOKEN 环境变量 > ~/.git-credentials。
 * 都不存在时返回空串，调用方会返回 401 并说明怎么配置。
 * @param {import('node:http').IncomingMessage} req
 * @returns {string}
 */
function resolveToken(req) {
  const fromHeader = req.headers['x-github-token'];
  if (typeof fromHeader === 'string' && fromHeader.trim()) return fromHeader.trim();

  const fromEnv = (process.env.GITHUB_TOKEN || '').trim();
  if (fromEnv) return fromEnv;

  // git 已经把同一个令牌存在凭据文件里，直接复用，不再问用户要第二份。
  try {
    const raw = readFileSync(join(homedir(), '.git-credentials'), 'utf8');
    const match = raw.match(/https:\/\/[^:@\s]+:([^@\s]+)@/);
    if (match) return decodeURIComponent(match[1]);
  } catch {
    // 没有凭据文件，下面按"未配置"处理。
  }
  return '';
}

/** 只允许转发 GitHub 的用户信息与仓库接口。 */
function isAllowedPath(rest) {
  return rest === '/user' || rest.startsWith('/user/') || rest.startsWith('/repos/');
}

/** 读取请求体，超过上限就中断。 */
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/**
 * 向 GitHub 发一个请求。
 *
 * 这里用 Node 原生的 https 而不是全局 fetch：dev server 里全局 fetch 会被
 * 框架改写，实测出现过瞬时失败（代理返回 502，而同一时刻用命令行请求却是
 * 正常的）。原生 https 的行为稳定，也便于精确设置超时。
 *
 * @param {string} path 已经带查询串的路径
 * @param {{ method: string, headers: Record<string,string>, body?: Buffer }} options
 * @returns {Promise<{ status: number, headers: Record<string,any>, body: Buffer }>}
 */
function requestUpstream(path, options) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      GH_ORIGIN + path,
      { method: options.method, headers: options.headers, timeout: 60000 },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () =>
          resolve({ status: res.statusCode || 502, headers: res.headers, body: Buffer.concat(chunks) })
        );
      }
    );
    req.on('timeout', () => req.destroy(new Error('请求 GitHub 超时')));
    req.on('error', reject);
    if (options.body && options.body.length) req.write(options.body);
    req.end();
  });
}

/**
 * 带重试的请求。
 *
 * 到 GitHub 的偶发失败（连接重置、TLS 抖动）不该让后台弹一个"保存失败"，
 * 所以这里重试两次再放弃。
 */
async function requestWithRetry(path, options, attempts = 3) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await requestUpstream(path, options);
    } catch (e) {
      lastError = e;
      if (attempt < attempts - 1) {
        await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
      }
    }
  }
  throw lastError;
}

export function ghProxyPlugin() {
  return {
    name: 'botly-gh-proxy',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(PROXY_PREFIX, async (req, res, next) => {
        if (!isLoopback(req)) {
          res.statusCode = 403;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ ok: false, error: '仅允许本机访问' }));
          return;
        }

        // Vite 的中间件匹配后会把前缀从 req.url 上剥掉，所以这里用
        // originalUrl 还原完整路径，再截掉 /api/gh-proxy 前缀。
        const originalUrl = req.originalUrl || req.url;
        const rest = originalUrl.startsWith(PROXY_PREFIX)
          ? originalUrl.slice(PROXY_PREFIX.length) || '/'
          : req.url;
        // 白名单只看路径部分，查询串原样转发给 GitHub。
        const pathname = rest.split('?')[0];
        if (!isAllowedPath(pathname)) {
          res.statusCode = 403;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ ok: false, error: `不允许的路径：${rest}` }));
          return;
        }

        const token = resolveToken(req);
        if (!token) {
          res.statusCode = 401;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(
            JSON.stringify({
              ok: false,
              error:
                '本机没有可用的 GitHub 令牌。请设置环境变量 GITHUB_TOKEN，或在后台页面手动粘贴令牌登录。',
            })
          );
          return;
        }

        /** @type {Record<string,string>} */
        const headers = {
          authorization: 'token ' + token,
          'user-agent': 'botly-local-admin',
        };
        // Accept 决定响应形态：默认 JSON，raw 时是文件原文。必须原样透传。
        const accept = req.headers['accept'];
        if (typeof accept === 'string' && accept) headers.accept = accept;
        const contentType = req.headers['content-type'];
        if (typeof contentType === 'string' && contentType) headers['content-type'] = contentType;

        let body;
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          try {
            body = await readBody(req);
          } catch (e) {
            res.statusCode = 413;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ ok: false, error: e.message }));
            return;
          }
        }

        try {
          const upstream = await requestWithRetry(rest, {
            method: req.method,
            headers,
            body: body && body.length ? body : undefined,
          });

          res.statusCode = upstream.status;
          res.setHeader('Content-Type', upstream.headers['content-type'] || 'application/json; charset=utf-8');
          // 透传限流信息，前端可以据此提示用户稍后再试。
          const remaining = upstream.headers['x-ratelimit-remaining'];
          if (remaining) res.setHeader('X-RateLimit-Remaining', remaining);
          res.end(upstream.body);
        } catch (e) {
          res.statusCode = 502;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(
            JSON.stringify({
              ok: false,
              error: `本地代理请求 GitHub 失败：${e.message}`,
            })
          );
        }
      });
    },
  };
}
