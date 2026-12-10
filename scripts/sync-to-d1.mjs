#!/usr/bin/env node
// =============================================================================
// posts.json → D1 / R2 迁移脚本
// =============================================================================
// 把 src/data/posts.json 里的文章灌进 D1（元数据 + FTS5 索引）和 R2（正文）。
//
// 用法：
//   # 本地干跑（只打印计划，不写任何东西）
//   node scripts/sync-to-d1.mjs --dry-run
//
//   # 导入到远程 D1/R2（需要 wrangler 登录）
//   node scripts/sync-to-d1.mjs --remote
//
//   # 只导入部分（比如先导最近 100 篇试水）
//   node scripts/sync-to-d1.mjs --remote --limit 100
//
// ⚠️ 三条必须遵守的规则：
//   1. D1 行写上限 10 万/天（免费版）—— 脚本按批提交，每批 500 条。
//   2. D1 查询结果超过 50MB 会失败 —— 分批查询，不一次性拉全量。
//   3. 导入是幂等的：重复跑会覆盖同名 slug，不会产生重复。
// =============================================================================

import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { pinyin } from 'pinyin-pro';

// ESM 里没有 require，用动态导入补上（临时文件读写用）。
const require = createRequire(import.meta.url);

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

const D1_NAME = process.env.D1_NAME || 'blog-db';
const R2_BUCKET = process.env.R2_BUCKET || 'blog-bodies';
const BATCH_SIZE = 500;

// ---------- 命令行参数 ----------
const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const REMOTE = args.includes('--remote');
const DUMP_SQL = args.includes('--dump-sql');   // 只打印将要执行的 SQL，不写入
const limitArg = args.indexOf('--limit');
const LIMIT = limitArg >= 0 ? Number(args[limitArg + 1]) : Infinity;

// ---------- 读取源数据 ----------
const postsFile = join(ROOT, 'src/data/posts.json');
const raw = JSON.parse(readFileSync(postsFile, 'utf8'));
const allPosts = (raw.posts || []).filter((p) => p.status !== 'draft');
const posts = Number.isFinite(LIMIT) ? allPosts.slice(0, LIMIT) : allPosts;

console.log(`源文件：${postsFile}`);
console.log(`待导入：${posts.length} 篇（公开文章 ${allPosts.length} 篇${Number.isFinite(LIMIT) ? `，本次限制 ${LIMIT}` : ''}）`);
console.log(`目标：D1=${D1_NAME}  R2=${R2_BUCKET}  模式=${DRY_RUN ? '干跑' : REMOTE ? '远程' : '本地'}`);

if (!REMOTE && !DRY_RUN && !DUMP_SQL) {
  console.log('\n⚠️  未指定 --remote 或 --dry-run，已退出。');
  console.log('   本地 D1 需要先运行：npx wrangler d1 execute blog-db --local --file=...');
  process.exit(1);
}

// ---------- slug 映射（与站点 resolveSlugs 一致）----------

const categorySlugs = resolveSlugs(
  posts.map((post) => ({
    name: post.category || '未分类',
    explicit: post.categorySlug || '',
  })),
);

const tagSlugs = resolveSlugs(
  posts.flatMap((post) => (post.tags || []).map((name) => ({ name, explicit: '' }))),
);

/** 分类名 → slug（用全站映射，保证撞名处理一致）。 */
function categorySlugOf(post) {
  return categorySlugs.get(post.category || '未分类') || 'uncategorized';
}

/** 标签名 → slug。 */
function tagSlugOf(name) {
  return tagSlugs.get(name) || termSlug(name);
}

// ---------- 工具函数 ----------

/**
 * 给所有分类和标签名分配 slug，处理同名撞名。
 *
 * 必须与 src/content/blog.ts 的 resolveSlugs() 完全一致：
 * 两个不同的中文名可能转成同一个拼音（「知识」和「知十」都是 zhi-shi），
 * 第一个保留原样，后面的追加 -2、-3。站点现有 URL 是这么生成的，
 * 迁移必须复刻，否则链接全部对不上。
 */
function resolveSlugs(entries) {
  const used = new Set();
  const result = new Map();
  for (const { name, explicit } of entries) {
    if (result.has(name)) continue;
    let slug = explicit || termSlug(name);
    if (used.has(slug)) {
      let suffix = 2;
      while (used.has(`${slug}-${suffix}`)) suffix++;
      slug = `${slug}-${suffix}`;
    }
    used.add(slug);
    result.set(name, slug);
  }
  return result;
}

/** 转义 SQL 字符串字面量。 */
function sqlString(value) {
  if (value === null || value === undefined) return 'NULL';
  return `'${String(value).replace(/'/g, "''")}'`;
}

/** 日期转 ISO 8601（UTC）。 */
function toISO(dateLike) {
  const date = new Date(dateLike);
  if (Number.isNaN(date.getTime())) return new Date().toISOString();
  return date.toISOString();
}

/** body blocks 数组 → 纯文本（给 FTS5 用）。 */
function blocksToText(blocks) {
  const parts = [];
  for (const block of blocks || []) {
    if (block.type === 'paragraph' || block.type === 'heading' || block.type === 'quote') {
      if (block.text) parts.push(block.text);
    } else if (block.type === 'list' && Array.isArray(block.items)) {
      parts.push(block.items.join(' '));
    } else if (block.type === 'code' && block.code) {
      parts.push(block.code);
    }
  }
  return parts.join('\n');
}

/**
 * 生成 slug。
 *
 * 必须与 src/utils/slug.ts 的逻辑完全一致，否则迁移后 /tag/xxx/ 地址
 * 会和站点现有链接对不上（等于全站 301）。中文走 pinyin-pro 转拼音，
 * 例如「汉字」→ han-zi，与站点当前生成的 URL 保持一致。
 */
function termSlug(name) {
  const trimmed = String(name || '').trim();
  if (!trimmed) return '';
  const parts = pinyin(trimmed, {
    toneType: 'none',
    type: 'array',
    nonZh: 'consecutive',
    v: true,
  });
  const slug = parts
    .map((part) => part.toLowerCase().replace(/[^a-z0-9]+/g, '-'))
    .join('-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 't' + hashSlug(trimmed);
}

/** 无法转写时的兜底哈希（与站点逻辑一致）。 */
function hashSlug(name) {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/** 把 slug 映射到 R2 的对象路径。 */
function bodyKey(publishedAt, slug) {
  const month = publishedAt.slice(0, 7);
  return `bodies/${month}/${slug}.json`;
}

/** 执行一条 wrangler 命令，返回 stdout。 */
function wrangler(args, input) {
  const cmd = ['npx', 'wrangler', ...args];
  const options = {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  };
  if (input !== undefined) {
    options.input = input;
    options.stdio = ['pipe', 'pipe', 'pipe'];
  }
  return execFileSync(cmd[0], cmd.slice(1), options);
}

/** 执行 SQL（走临时文件，避免 Windows 命令行长度限制）。 */
function execSql(sql, remote) {
  if (DUMP_SQL) {
    console.log('--- SQL ---');
    console.log(sql.trim());
    console.log('--- END ---');
    return '';
  }
  const tmp = join(ROOT, '.wrangler-tmp.sql');
  writeFileSync(tmp, sql, 'utf8');
  try {
    const args = ['d1', 'execute', D1_NAME, '--file=' + tmp];
    if (remote) args.push('--remote');
    return wrangler(args);
  } finally {
    try {
      unlinkSync(tmp);
    } catch {}
  }
}

// ---------- 1. 先把所有正文写进 R2 ----------

console.log('\n[1/4] 写入 R2 正文…');

let r2Count = 0;
for (const post of posts) {
  const publishedAt = toISO(post.date);
  const key = bodyKey(publishedAt, post.slug);
  const payload = JSON.stringify(post.blocks || []);

  if (DRY_RUN) {
    r2Count++;
    continue;
  }

  if (DUMP_SQL) {
    console.log(`R2 PUT ${R2_BUCKET}/${key}  (${payload.length} bytes)`);
    r2Count++;
    continue;
  }

  // 用 wrangler r2 object put 写入。文件大小 2.9KB，直接走命令行参数没问题。
  const tmpFile = join(ROOT, '.wrangler-tmp-body.json');
  writeFileSync(tmpFile, payload, 'utf8');
  try {
    const args = ['r2', 'object', 'put', `${R2_BUCKET}/${key}`, '--file=' + tmpFile];
    if (REMOTE) args.push('--remote');
    wrangler(args);
    r2Count++;
  } finally {
    try {
      unlinkSync(tmpFile);
    } catch {}
  }
}
console.log(`      R2 对象：${r2Count} 个${DRY_RUN ? '（干跑，未写入）' : ''}`);

// ---------- 2. 元数据进 D1（分批）----------

console.log('\n[2/4] 写入 D1 元数据…');

const values = [];
for (const post of posts) {
  const publishedAt = toISO(post.date);
  const categorySlug = categorySlugOf(post);
  const categoryName = post.category || '未分类';
  const key = bodyKey(publishedAt, post.slug);

  values.push(
    `(${sqlString(post.slug)}, ${sqlString(post.title)}, ${sqlString(JSON.stringify(post.titleLines || []))}, ` +
      `${sqlString(post.excerpt || '')}, ${sqlString(publishedAt)}, ` +
      `${sqlString(categorySlug)}, ${sqlString(categoryName)}, ` +
      `${sqlString(post.author?.name || '')}, ${sqlString(post.author?.role || '')}, ${sqlString(post.author?.photo || '')}, ` +
      `${sqlString(post.cover || '')}, ${sqlString('')}, ` +
      `${Number(post.views || 0)}, ${Number(post.comments || 0)}, ${sqlString(key)})`,
  );
}

let inserted = 0;
for (let i = 0; i < values.length; i += BATCH_SIZE) {
  const chunk = values.slice(i, i + BATCH_SIZE);
  const sql = `
    INSERT INTO posts (slug, title, title_lines, excerpt, published_at,
                       category_slug, category_name, author_name, author_role,
                       author_photo, cover_key, cover_alt, views, comments, body_key)
    VALUES ${chunk.join(',\n      ')}
    ON CONFLICT(slug) DO UPDATE SET
      title = excluded.title, title_lines = excluded.title_lines,
      excerpt = excluded.excerpt, published_at = excluded.published_at,
      category_slug = excluded.category_slug, category_name = excluded.category_name,
      author_name = excluded.author_name, author_role = excluded.author_role,
      author_photo = excluded.author_photo, cover_key = excluded.cover_key,
      cover_alt = excluded.cover_alt, views = excluded.views,
      comments = excluded.comments, body_key = excluded.body_key,
      updated_at = datetime('now');`;

  if (DRY_RUN) {
    inserted += chunk.length;
    continue;
  }
  execSql(sql, REMOTE);
  inserted += chunk.length;
  console.log(`      已写入 ${inserted}/${values.length}`);
}
console.log(`      D1 posts：${inserted} 行${DRY_RUN ? '（干跑，未写入）' : ''}`);

// ---------- 3. 标签关联 + 计数表 ----------

console.log('\n[3/4] 写入标签关联与计数表…');

const tagRows = [];
const tagIndexRows = [];
const categoryCount = new Map();   // slug -> { name, count }
const tagCount = new Map();        // slug -> { name, count }
const archiveCount = new Map();

for (const post of posts) {
  const publishedAt = toISO(post.date);
  const categorySlug = categorySlugOf(post);
  const categoryName = post.category || '未分类';

  const cat = categoryCount.get(categorySlug) || { name: categoryName, count: 0 };
  cat.count++;
  categoryCount.set(categorySlug, cat);

  const month = publishedAt.slice(0, 7);
  archiveCount.set(month, (archiveCount.get(month) || 0) + 1);

  for (const tagName of post.tags || []) {
    const tagSlug = tagSlugOf(tagName);
    tagRows.push(`(${sqlString(post.slug)}, ${sqlString(tagSlug)}, ${sqlString(tagName)})`);
    // 排序索引表：让标签页查询免去临时排序（见 migrations/0001_init.sql 注释）
    tagIndexRows.push(`(${sqlString(tagSlug)}, ${sqlString(publishedAt)}, ${sqlString(post.slug)})`);
    const tag = tagCount.get(tagSlug) || { name: tagName, count: 0 };
    tag.count++;
    tagCount.set(tagSlug, tag);
  }
}

if (tagRows.length > 0) {
  if (DRY_RUN) {
    console.log(`      post_tags：${tagRows.length} 行（干跑，未写入）`);
  } else {
    // 先清空再写，保证重跑幂等
    execSql('DELETE FROM post_tags; DELETE FROM post_tag_index;', REMOTE);
    for (let i = 0; i < tagRows.length; i += BATCH_SIZE) {
      const chunk = tagRows.slice(i, i + BATCH_SIZE);
      execSql(
        `INSERT OR REPLACE INTO post_tags (slug, tag_slug, tag_name) VALUES ${chunk.join(',\n      ')};`,
        REMOTE,
      );
    }
    console.log(`      post_tags：${tagRows.length} 行`);

    // 排序索引表（让标签页查询免去 TEMP B-TREE 排序）
    for (let i = 0; i < tagIndexRows.length; i += BATCH_SIZE) {
      const chunk = tagIndexRows.slice(i, i + BATCH_SIZE);
      execSql(
        `INSERT OR REPLACE INTO post_tag_index (tag_slug, published_at, slug) VALUES ${chunk.join(',\n      ')};`,
        REMOTE,
      );
    }
    console.log(`      post_tag_index：${tagIndexRows.length} 行`);
  }
}

// 计数表：先清空再按实际统计写入，避免重复导入时计数翻倍。
if (!DRY_RUN) {
  execSql('DELETE FROM categories; DELETE FROM tags; DELETE FROM archives;', REMOTE);
}

for (const [slug, { name, count }] of categoryCount) {
  if (!DRY_RUN) {
    execSql(
      `INSERT OR REPLACE INTO categories (slug, name, count)
       VALUES (${sqlString(slug)}, ${sqlString(name)}, ${count});`,
      REMOTE,
    );
  }
}
for (const [slug, { name, count }] of tagCount) {
  if (!DRY_RUN) {
    execSql(
      `INSERT OR REPLACE INTO tags (slug, name, count)
       VALUES (${sqlString(slug)}, ${sqlString(name)}, ${count});`,
      REMOTE,
    );
  }
}
for (const [month, count] of archiveCount) {
  if (!DRY_RUN) {
    const label = `${month.slice(0, 4)} 年 ${Number(month.slice(5, 7))} 月`;
    execSql(
      `INSERT OR REPLACE INTO archives (month, label, count)
       VALUES (${sqlString(month)}, ${sqlString(label)}, ${count});`,
      REMOTE,
    );
  }
}
console.log(
  `      分类 ${categoryCount.size} 个、标签 ${tagCount.size} 个、归档 ${archiveCount.size} 个月${DRY_RUN ? '（干跑，未写入）' : ''}`,
);

// ---------- 4. FTS5 索引 ----------

console.log('\n[4/4] 建立 FTS5 全文索引…');

if (DRY_RUN) {
  console.log('      干跑，跳过。');
} else {
  execSql('DELETE FROM posts_fts; DELETE FROM posts_fts_map;', REMOTE);

  let indexed = 0;
  for (const post of posts) {
    const publishedAt = toISO(post.date);
    const key = bodyKey(publishedAt, post.slug);
    const bodyText = blocksToText(post.blocks || []);

    // 插入 FTS5 并拿到 rowid，再建立 slug ↔ rowid 映射
    execSql(
      `INSERT INTO posts_fts (title, excerpt, body_text)
       VALUES (${sqlString(post.title)}, ${sqlString(post.excerpt || '')}, ${sqlString(bodyText)});`,
      REMOTE,
    );
    execSql(
      `INSERT OR REPLACE INTO posts_fts_map (slug, rowid)
       VALUES (${sqlString(post.slug)}, (SELECT rowid FROM posts_fts ORDER BY rowid DESC LIMIT 1));`,
      REMOTE,
    );
    indexed++;
    if (indexed % 50 === 0) console.log(`      已索引 ${indexed}/${posts.length}`);
  }
  console.log(`      FTS5 索引：${indexed} 篇`);
}

// ---------- 完成 ----------

console.log('\n✅ 完成');
if (DRY_RUN) {
  console.log('   这是干跑，没有写入任何数据。去掉 --dry-run 加上 --remote 即可真正导入。');
} else {
  console.log(`   验证：npx wrangler d1 execute ${D1_NAME}${REMOTE ? ' --remote' : ''} --command="SELECT COUNT(*) FROM posts;"`);
}
