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
  ];

  // 请求体走临时文件：pnpm-lock.yaml 这类文件的 base64 装不进 Windows 的
  // 命令行长度上限（spawnSync 会报 ENAMETOOLONG）。
  let bodyFile = null;
  if (body !== undefined) {
    bodyFile = path.join(os.tmpdir(), `gh-push-${process.pid}-${Date.now()}.json`);
    fs.writeFileSync(bodyFile, JSON.stringify(body));
    args.push('--data-binary', `@${bodyFile}`);
  }
  args.push(API + endpoint);

  let lastErr = '';
  try {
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
          execFileSync('sleep', ['3'], { shell: true });
        }
      }
    }
  } finally {
    if (bodyFile) {
      try {
        fs.unlinkSync(bodyFile);
      } catch {
        /* 临时文件删不掉不影响推送 */
      }
    }
  }
  throw new Error(`${method} ${endpoint} failed: ${lastErr}`);
}

const MESSAGE = process.argv[2] || '更新';

// ---- 先拿到远端当前的 main ----

const ref = await api('GET', `/repos/${REPO}/git/ref/heads/main`);
const baseCommit = await api('GET', `/repos/${REPO}/git/commits/${ref.object.sha}`);
const baseTree = baseCommit.tree.sha;
console.log('base:', ref.object.sha.slice(0, 8), 'tree:', baseTree.slice(0, 8));

// ---- 找出本地与远端不一致的文件 ----
//
// 不能拿本地 HEAD 当基准：脚本通常在本地 commit 之后才跑，那样算出来是空列表，
// 看起来像"没有改动"，实际远端落后了。git fetch 在代理下也不可靠。
// 所以直接问远端要文件树，再用 git 的 blob SHA 逐个比对——SHA 相同就是内容相同。

const remoteTree = await api('GET', `/repos/${REPO}/git/trees/${baseTree}?recursive=1`);
const remoteFiles = new Map(
  remoteTree.tree.filter((e) => e.type === 'blob').map((e) => [e.path, e.sha]),
);

/** 本地索引里的每个文件及其 blob SHA（index 与工作区一致时即为工作区内容）。 */
function localFiles() {
  // core.quotepath=false：git 默认把中文路径转义成 "docs/\346\224\271..."，
  // 那样拿到的路径打不开文件。
  const out = execFileSync('git', ['-c', 'core.quotepath=false', 'ls-files', '-s'], {
    encoding: 'utf8',
  });
  const map = new Map();
  for (const line of out.split('\n')) {
    if (!line.trim()) continue;
    // 格式：<mode> <sha> <stage>\t<path>
    const m = line.match(/^\d+ ([0-9a-f]{40}) \d+\t(.+)$/);
    if (m) map.set(m[2].replace(/\\/g, '/'), m[1]);
  }
  return map;
}

const local = localFiles();

/** 需要推送的文件：内容与远端不同，或远端根本没有。 */
const FILES = [];
for (const [path, sha] of local) {
  if (remoteFiles.get(path) !== sha) FILES.push(path);
}
// 工作区里还没被 git 跟踪的新文件（一般先 git add 过，这里兜底）
for (const line of execFileSync(
  'git',
  ['-c', 'core.quotepath=false', 'ls-files', '--others', '--exclude-standard'],
  { encoding: 'utf8' },
)
  .split('\n')
  .map((l) => l.trim())
  .filter(Boolean)) {
  const path = line.replace(/\\/g, '/');
  if (!FILES.includes(path)) FILES.push(path);
}

/** 远端有、本地没有的文件：从远端删掉。 */
const DELETED = [...remoteFiles.keys()].filter(
  (path) => !local.has(path) && !fs.existsSync(path),
);

if (FILES.length === 0 && DELETED.length === 0) {
  console.log('没有待推送的改动');
  process.exit(0);
}
console.log(`待推送 ${FILES.length} 个文件，待删除 ${DELETED.length} 个`);
if (DELETED.length > 0) console.log('  删除:', DELETED.join(', '));

// 1) 每个文件建一个 blob
const treeEntries = [];
for (const file of FILES) {
  // 内容取自 git 对象库，而不是工作区文件：
  // .gitattributes 规定仓库内统一 LF，git add 时会把 CRLF 归一化。
  // 直接推工作区原始字节，推上去的是 CRLF 版本，和本地索引对不上
  // （表现为"本地和远端内容不一致"，而且每次推送都会翻一次）。
  const sha = local.get(file) ?? execFileSync('git', ['hash-object', '-w', '--path', file, file], { encoding: 'utf8' }).trim();
  const content = execFileSync('git', ['cat-file', 'blob', sha], {
    encoding: 'buffer',
    maxBuffer: 128 * 1024 * 1024,
  });
  const blob = await api('POST', `/repos/${REPO}/git/blobs`, {
    content: content.toString('base64'),
    encoding: 'base64',
  });
  if (blob.sha !== sha) {
    console.warn(`  注意：${file} 远端算出的 blob ${blob.sha.slice(0, 8)} 与本地 ${sha.slice(0, 8)} 不一致`);
  }
  treeEntries.push({ path: file, mode: '100644', type: 'blob', sha: blob.sha });
  console.log('blob', file.slice(0, 46).padEnd(48), blob.sha.slice(0, 8));
}

// 2) 基于当前树建新树
const tree = await api('POST', `/repos/${REPO}/git/trees`, {
  base_tree: baseTree,
  tree: [...treeEntries, ...DELETED.map((path) => ({ path, mode: '100644', type: 'blob', sha: null }))],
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
