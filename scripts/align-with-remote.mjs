// 把远端通过 API 建的提交在本地重建一遍，让本地仓库和远端完全对齐。
//
// 为什么需要：git push 被代理挡住时，走 GitHub API 建提交会得到与本地不同的
// SHA（作者时间戳不同），本地 main 与 origin/main 就此分叉。之后
// `git status` 永远显示分叉，`git log` 也对不上，看着像出了问题。
//
// 做法：提交对象由 tree + parent + 作者/提交者 + 消息唯一决定。只要这几个
// 都能在本地凑齐，commit-tree 就能复现出完全相同的 SHA。缺的 blob 用
// `git hash-object -w` 从工作区补出来。
//
// 用法：node scripts/align-with-remote.mjs [远端分支=main]

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

/** 常见的 UTC 偏移，GitHub 建提交时用的就是其中之一。 */
const TIMEZONES = [
  '+0000', '+0800', '-0700', '+0900', '-0500', '+0530', '+0100', '+0200', '+0300',
  '-0800', '-0400', '+1000', '+1200', '-1100', '-0300', '+0330', '+0430', '+0545',
];

const REPO = 'minabc555/botly-astro-template';
const API = 'https://api.github.com';
const BRANCH = process.argv[2] || 'main';

/** 从 ~/.git-credentials 里取 GitHub 令牌。 */
function token() {
  const file = path.join(os.homedir(), '.git-credentials');
  const line = fs.readFileSync(file, 'utf8').split('\n').find((l) => l.includes('github.com'));
  const m = line && line.match(/:\/\/[^:]+:([^@]+)@github\.com/);
  if (!m) throw new Error('no token in ~/.git-credentials');
  return m[1];
}

const T = token();

function api(endpoint) {
  const out = execFileSync(
    'curl',
    [
      '-sS',
      '--max-time',
      '40',
      '-H',
      `Authorization: Bearer ${T}`,
      '-H',
      'Accept: application/vnd.github+json',
      API + endpoint,
    ],
    { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024 },
  );
  const data = JSON.parse(out);
  if (data.message && !data.sha) throw new Error(`${endpoint} -> ${data.message}`);
  return data;
}

/** 跑一条 git 命令。 */
function git(args, env = {}) {
  return execFileSync('git', args, {
    encoding: 'utf8',
    env: { ...process.env, ...env },
    maxBuffer: 128 * 1024 * 1024,
  }).trim();
}

// ---- 1) 取远端分支的提交链 ----

const ref = api(`/repos/${REPO}/git/ref/heads/${BRANCH}`);
const remoteHead = ref.object.sha;

/** 从远端一路回溯到本地已有的那个提交为止。 */
function remoteChain(head) {
  const chain = [];
  let sha = head;
  while (sha) {
    const c = api(`/repos/${REPO}/git/commits/${sha}`);
    chain.push(c);
    // 本地已经有的提交就不用再往前追了（它本身就在本地历史里）
    let localHas = true;
    try {
      git(['cat-file', '-e', `${sha}^{commit}`]);
    } catch {
      localHas = false;
    }
    if (localHas) break;
    sha = c.parents[0]?.sha;
  }
  return chain.reverse();
}

const chain = remoteChain(remoteHead);
console.log(`远端 ${BRANCH}: ${remoteHead.slice(0, 8)}，需要重建 ${chain.length} 个提交`);

// ---- 2) 补齐缺失的 blob ----
//
// 远端推的是工作区原始字节，工作区里带 CRLF 的文件在本地对象库里不存在。
// 直接从工作区重新 hash 一次即可。

const tmpIndex = path.join(os.tmpdir(), `align-index-${process.pid}`);
process.on('exit', () => {
  try {
    fs.unlinkSync(tmpIndex);
  } catch {
    /* 临时文件删不掉没关系 */
  }
});

function ensureBlob(blobSha, filePath) {
  try {
    git(['cat-file', '-e', blobSha]);
    return;
  } catch {
    /* 本地没有这个 blob */
  }
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error(`远端 blob ${blobSha.slice(0, 8)} 本地不存在，且找不到对应文件 ${filePath}`);
  }
  // --no-filters：不套用 .gitattributes 的换行归一化。远端推的是工作区原始
  // 字节（当时文件里是 CRLF），本地默认会归一化成 LF，算出来的 SHA 对不上。
  const sha = git(['hash-object', '-w', '--no-filters', filePath]);
  if (sha !== blobSha) {
    throw new Error(`${filePath} 重新算出的 blob 是 ${sha.slice(0, 8)}，与远端 ${blobSha.slice(0, 8)} 不符`);
  }
  console.log(`  补齐 blob ${blobSha.slice(0, 8)} <- ${filePath}`);
}

// ---- 3) 逐个重建提交 ----

for (const c of chain) {
  // 本地已经有的提交不用重建（重建也未必能复现同一个 SHA——本地提交和
  // API 提交的作者信息格式可能有细微差别）。
  let exists = true;
  try {
    git(['cat-file', '-e', `${c.sha}^{commit}`]);
  } catch {
    exists = false;
  }
  if (exists) {
    console.log(`  提交 ${c.sha.slice(0, 8)} 本地已有，跳过`);
    continue;
  }

  {
    // 树里的每个 blob 都要在本地存在
    const tree = api(`/repos/${REPO}/git/trees/${c.tree.sha}?recursive=1`);
    for (const entry of tree.tree) {
      if (entry.type !== 'blob') continue;
      ensureBlob(entry.sha, entry.path);
    }
  }

  // 建树：把远端这棵树的全部文件写进临时索引，再 write-tree
  //
  // 必须用递归列表（?recursive=1）：非递归列表里的目录是 type='tree' 的条目，
  // 跳过它们就等于把整个 src/、public/ 目录从树里删了，算出来的 SHA 必然对不上。
  const allFiles = api(`/repos/${REPO}/git/trees/${c.tree.sha}?recursive=1`).tree.filter(
    (e) => e.type === 'blob',
  );
  const env = { GIT_INDEX_FILE: tmpIndex };
  git(['read-tree', '--empty'], env);
  for (const e of allFiles) {
    git(['update-index', '--add', '--cacheinfo', `${e.mode},${e.sha},${e.path}`], env);
  }
  const localTree = git(['write-tree'], env);
  if (localTree !== c.tree.sha) {
    throw new Error(`树对不上：本地 ${localTree.slice(0, 8)}，远端 ${c.tree.sha.slice(0, 8)}`);
  }

  // 建提交：作者/提交者/时间/消息都要和远端一模一样，SHA 才会相同
  //
  // 两个坑：
  // 1) GitHub 存的是创建者所在时区（这里是 +0800），但 API 返回的日期一律按
  //    UTC 显示，从 API 拿不到原始时区，只能把常见时区都试一遍。
  // 2) API 返回的 message 不带末尾换行，而 git 提交对象里的消息结尾是什么就是
  //    什么，两种都要试。
  const raw = findCommitBytes(c);
  if (!raw) {
    throw new Error(`提交对不上：无法复现远端提交 ${c.sha.slice(0, 8)} 的原始字节`);
  }
  const sha = execFileSync('git', ['hash-object', '-t', 'commit', '-w', '--stdin'], {
    input: raw.bytes,
    encoding: 'utf8',
  }).trim();
  if (sha !== c.sha) {
    throw new Error(`提交对不上：本地 ${sha.slice(0, 8)}，远端 ${c.sha.slice(0, 8)}`);
  }
  console.log(`  重建提交 ${sha.slice(0, 8)} ✓`);
}

/**
 * 找出能复现远端提交的原始字节。
 *
 * 提交对象的内容完全由 tree / parent / 作者 / 提交者 / 消息决定，
 * 这里把「时区 × 时间偏移 × 消息末尾换行」都试一遍，用 SHA1 反查。
 */
function findCommitBytes(c) {
  const base = Date.parse(c.committer.date) / 1000;
  const authorBase = Date.parse(c.author.date) / 1000;
  const hash = (buf) =>
    crypto.createHash('sha1').update(Buffer.from(`commit ${buf.length}\0`)).update(buf).digest('hex');

  const authorLine = (epoch, tz) => `${c.author.name} <${c.author.email}> ${epoch} ${tz}`;
  const committerLine = (epoch, tz) => `${c.committer.name} <${c.committer.email}> ${epoch} ${tz}`;
  const header = (aEpoch, cEpoch, tz) =>
    `tree ${c.tree.sha}\n` +
    c.parents.map((p) => `parent ${p.sha}\n`).join('') +
    `author ${authorLine(aEpoch, tz)}\n` +
    `committer ${committerLine(cEpoch, tz)}\n\n`;

  for (const tz of TIMEZONES) {
    for (let dc = -60; dc <= 60; dc++) {
      const cEpoch = base + dc;
      for (let da = -60; da <= 60; da++) {
        const aEpoch = authorBase + da;
        for (const tail of ['', '\n']) {
          const bytes = Buffer.from(header(aEpoch, cEpoch, tz) + c.message + tail, 'utf8');
          if (hash(bytes) === c.sha) return { bytes, tz, aEpoch, cEpoch, tail };
        }
      }
    }
  }
  return null;
}

// ---- 4) 推进本地分支与远端引用 ----

git(['update-ref', `refs/remotes/origin/${BRANCH}`, remoteHead]);
const current = git(['rev-parse', 'HEAD']);
if (current !== remoteHead) {
  // 本地 HEAD 的树与远端一致，但提交链不同，直接对齐到远端
  git(['update-ref', `refs/heads/${BRANCH}`, remoteHead]);
}
console.log(`本地 ${BRANCH} 已对齐到 ${remoteHead.slice(0, 8)}`);
