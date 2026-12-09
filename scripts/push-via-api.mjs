// 用 GitHub API 推送：git 协议被代理挡住时（CONNECT 502）的备用通道。
// 走 Git Data API：blob -> tree -> commit -> ref。
//
// 注意：Node 的全局 fetch 不认 http_proxy/https_proxy 环境变量，curl 认。
// 所以这里统一用 curl 发请求。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

const REPO = 'minabc555/botly-astro-template';
const API = 'https://api.github.com';

/** 从 ~/.git-credentials 里取 GitHub 令牌。 */
function token() {
  const file = path.join(os.homedir(), '.git-credentials');
  const line = fs.readFileSync(file, 'utf8').split('\n').find((l) => l.includes('github.com'));
  const m = line && line.match(/:\/\/[^:]+:([^@]+)@github\.com/);
  if (!m) throw new Error('no token in ~/.git-credentials');
  return m[1];
}

const T = token();

/** 发一次 API 请求，代理抽风时自动重试。 */
function api(method, endpoint, body) {
  const args = [
    '-sS',
    '--max-time',
    '40',
    '-X',
    method,
    '-H',
    `Authorization: Bearer ${T}`,
    '-H',
    'Accept: application/vnd.github+json',
    '-H',
    'X-GitHub-Api-Version: 2022-11-28',
    '-H',
    'Content-Type: application/json',
    API + endpoint,
  ];
  if (body !== undefined) args.push('--data-binary', JSON.stringify(body));

  let lastErr = '';
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const out = execFileSync('curl', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
      const data = out ? JSON.parse(out) : null;
      if (data && data.message && !data.sha && !data.tree) {
        throw new Error(`${method} ${endpoint} -> ${data.message}`);
      }
      return data;
    } catch (err) {
      lastErr = (err.stderr || err.message || '').toString().trim();
      if (attempt < 4) {
        console.log(`  retry ${attempt}: ${lastErr.split('\n')[0]}`);
        execFileSync(process.platform === 'win32' ? 'sleep' : 'sleep', ['3'], { shell: true });
      }
    }
  }
  throw new Error(`${method} ${endpoint} failed: ${lastErr}`);
}

/** 本次提交涉及的文件（相对仓库根）。 */
const FILES = [
  '.gitattributes',
  'src/layouts/BaseLayout.astro',
  'src/layouts/SiteLayout.astro',
  'src/pages/blog/[slug].astro',
  'src/pages/index.astro',
  'src/sections/blog-grid/PostCard.astro',
  'src/sections/site-footer/SiteFooter.astro',
  'scripts/push-via-api.mjs',
];

const MESSAGE = process.argv[2] || '更新';

const ref = await api('GET', `/repos/${REPO}/git/ref/heads/main`);
const baseCommit = await api('GET', `/repos/${REPO}/git/commits/${ref.object.sha}`);
const baseTree = baseCommit.tree.sha;
console.log('base:', ref.object.sha.slice(0, 8), 'tree:', baseTree.slice(0, 8));

// 1) 每个文件建一个 blob
const treeEntries = [];
for (const file of FILES) {
  const content = fs.readFileSync(file);
  const blob = await api('POST', `/repos/${REPO}/git/blobs`, {
    content: content.toString('base64'),
    encoding: 'base64',
  });
  treeEntries.push({ path: file, mode: '100644', type: 'blob', sha: blob.sha });
  console.log('blob', file.slice(0, 46).padEnd(48), blob.sha.slice(0, 8));
}

// 2) 基于当前树建新树
const tree = await api('POST', `/repos/${REPO}/git/trees`, {
  base_tree: baseTree,
  tree: treeEntries,
});
console.log('new tree:', tree.sha.slice(0, 8));

// 3) 建提交
const commit = await api('POST', `/repos/${REPO}/git/commits`, {
  message: MESSAGE,
  tree: tree.sha,
  parents: [ref.object.sha],
});
console.log('new commit:', commit.sha.slice(0, 8));

// 4) 推进 main
await api('PATCH', `/repos/${REPO}/git/refs/heads/main`, { sha: commit.sha, force: false });
console.log('main ->', commit.sha);
