// =============================================================================
// 从私有仓库拉取核心内容（构建期执行）
// =============================================================================
// 公开仓库只保留页面骨架与组件，文章数据、站点配置、后台系统等核心资产放在
// 私有仓库 minabc555/botly-private-content。Cloudflare 构建时先跑这个脚本，
// 把私有内容覆盖进来，再执行构建 —— 线上产物与完整仓库一致。
//
// 需要的环境变量（在 Cloudflare Dashboard → Settings → Build → Build variables
// 与 secrets 中配置，仓库里不要出现）：
//   PRIVATE_REPO        私有仓库地址，如 https://github.com/minabc555/botly-private-content.git
//   PRIVATE_REPO_TOKEN  只读访问令牌（GitHub Fine-grained PAT，权限限定该私有仓库的 Contents:Read）
//
// 本地开发时，如果这些变量不存在，脚本会跳过并使用仓库内的占位内容，
// 这样公开仓库 clone 下来依然能构建（得到一个空壳站点）。
//
// 为什么用 Node 而不是 shell 脚本：
//   1. Workers Builds 的构建镜像不一定带 bash，shell 脚本会直接失败；
//   2. 走 GitHub REST API 下载，不依赖容器里有没有 git。
// =============================================================================
import fs from 'node:fs';
import path from 'node:path';

const PRIVATE_REPO = process.env.PRIVATE_REPO || '';
const PRIVATE_REPO_TOKEN = process.env.PRIVATE_REPO_TOKEN || '';

if (!PRIVATE_REPO || !PRIVATE_REPO_TOKEN) {
  console.log('[fetch-private] 未配置 PRIVATE_REPO / PRIVATE_REPO_TOKEN，跳过（使用仓库内占位内容）');
  process.exit(0);
}

const ROOT = process.cwd();
const API = 'https://api.github.com';

/** 私有仓库里真实存在的文件，按目录分组。 */
const PRIVATE_DIRS = ['src', 'public', 'scripts'];

/**
 * 列出仓库里某个目录下的所有文件（递归）。
 * 走 API 而不是 git clone：容器里可能没有 git，且 clone 会把整个历史拉下来。
 */
async function listFiles(dir) {
  const out = [];
  const queue = [''];

  while (queue.length) {
    const current = queue.shift();
    const url = `${API}/repos/${REPO}/contents/${dir}${current ? '/' + current : ''}`;
    const res = await fetchWithRetry(url).catch((err) => {
      if (err.message.includes('HTTP 404')) return null;
      throw err;
    });
    if (!res) return out;
    const items = await res.json();
    for (const item of items) {
      if (item.type === 'dir') {
        queue.push(`${current ? current + '/' : ''}${item.name}`);
      } else if (item.type === 'file') {
        out.push({ path: item.path, url: item.download_url, sha: item.sha });
      }
    }
  }
  return out;
}

// 仓库标识：从完整 URL 里拆出 owner/repo
const REPO = PRIVATE_REPO
  .replace(/^https?:\/\/github\.com\//, '')
  .replace(/\.git$/, '')
  .replace(/^\/+|\/+$/g, '');

const HEADERS = {
  Authorization: `Bearer ${PRIVATE_REPO_TOKEN}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'botly-build',
};

/**
 * 带重试的 fetch。构建容器的网络抖动是常态，
 * 单次失败就中断构建会让线上无故停留在旧版本。
 */
async function fetchWithRetry(url, attempts = 4) {
  let lastErr = '';
  for (let i = 1; i <= attempts; i++) {
    try {
      const res = await fetch(url, { headers: HEADERS });
      if (res.status === 404) {
        // 404 是确定性结果（路径不存在），重试没意义
        const err = new Error(`HTTP 404`);
        err.status = 404;
        throw err;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res;
    } catch (err) {
      if (err.status === 404) throw err;
      lastErr = err.message;
      if (i < attempts) {
        console.warn(`[fetch-private] 第 ${i} 次请求失败（${lastErr}），重试中...`);
        await new Promise((r) => setTimeout(r, 2000 * i));
      }
    }
  }
  throw new Error(`${url} -> ${lastErr}`);
}

async function main() {
  console.log(`[fetch-private] 拉取私有内容: ${PRIVATE_REPO}`);

  const files = [];
  for (const dir of PRIVATE_DIRS) {
    const list = await listFiles(dir);
    console.log(`[fetch-private] ${dir}: ${list.length} 个文件`);
    files.push(...list);
  }

  if (files.length === 0) {
    console.error('[fetch-private] 私有仓库没有拉到任何文件，构建中止（线上将无法部署）');
    process.exit(1);
  }

  let written = 0;
  for (const file of files) {
    const target = path.join(ROOT, file.path);
    fs.mkdirSync(path.dirname(target), { recursive: true });

    // 走 API 的 blob 接口下载，不要用 list 返回的 download_url：
    // download_url 指向 raw.githubusercontent.com，那个域名在部分网络环境
    // 下不可用（返回 404），而 api.github.com 是通的。
    const res = await fetchWithRetry(`${API}/repos/${REPO}/git/blobs/${file.sha}`);
    if (!res.ok) throw new Error(`下载 ${file.path} -> HTTP ${res.status}`);
    const json = await res.json();
    const buf = Buffer.from(json.content || '', 'base64');
    fs.writeFileSync(target, buf);
    written++;
  }
  console.log(`[fetch-private] 写入 ${written} 个文件`);

  // 清理可能残留的占位标记文件
  for (const p of [
    'src/data/posts.json.placeholder',
    'src/data/site-settings.json.placeholder',
    'public/admin/index.html.placeholder',
  ]) {
    const abs = path.join(ROOT, p);
    if (fs.existsSync(abs)) fs.rmSync(abs);
  }

  console.log('[fetch-private] 完成');
}

main().catch((err) => {
  console.error(`[fetch-private] 失败: ${err.message}`);
  process.exit(1);
});
