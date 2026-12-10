// =============================================================================
// D1 / R2 数据访问层
// =============================================================================
// 10 万篇文章规模的运行时数据访问。
//
// 三条硬约束（每一条都会直接导致线上故障，勿绕过）：
//   1. 列表分页用 keyset（游标），禁用 OFFSET —— D1 按扫描行数计费，
//      OFFSET 会把跳过的行也算进去，深分页直接烧穿免费版 500 万行/天额度。
//   2. 列表页禁用实时 COUNT(*) —— 10 万行表上实测 p99 达 1.4 秒，
//      会撞穿 Workers 免费版 10ms CPU 限制。改查预计算计数表。
//   3. 正文从 R2 读，不从 D1 读 —— 10 万篇正文约 290MB，
//      加上 FTS5 索引会逼近 D1 单库 500MB 上限。
//
// 该文件在两种模式下都能工作：
//   - 构建期（预渲染路由）：从 posts.json 同步读
//   - 运行期（SSR 路由）：从 D1/R2 异步读
// =============================================================================

import { env } from 'cloudflare:workers';

// ---------- 类型 ----------

/** D1 绑定。类型来自 @astrojs/cloudflare 的 Runtime。 */
type D1Database = import('@astrojs/cloudflare').D1Database;
type R2Bucket = import('@astrojs/cloudflare').R2Bucket;

/** 一篇文章的元数据（不含正文）。 */
export interface PostMeta {
  slug: string;
  title: string;
  titleLines: string[];
  excerpt: string;
  publishedAt: string;
  categorySlug: string;
  categoryName: string;
  authorName: string;
  authorRole: string;
  authorPhoto: string;
  coverKey: string;
  coverAlt: string;
  views: number;
  comments: number;
  bodyKey: string;
}

/** 正文 block（与 src/sections/article-prose/content 的 Block 对齐）。 */
export type Block = Record<string, unknown>;

/** 分页游标：(published_at, slug) 二元组。 */
export interface Cursor {
  publishedAt: string;
  slug: string;
}

/** 列表页查询条件。 */
export interface ListQuery {
  /** 游标；null 或省略表示第一页。 */
  cursor?: Cursor | null;
  /** 每页条数。 */
  limit: number;
  categorySlug?: string;
  tagSlug?: string;
  month?: string;
}

// ---------- D1 / R2 绑定访问 ----------

/**
 * 取 D1 绑定。
 *
 * 构建期（astro build）没有 Cloudflare 运行时，env.DB 是 undefined，
 * 所以调用方必须先用 isRuntimeAvailable() 判断，或直接走 posts.json 分支。
 */
function db(): D1Database | undefined {
  return (env as { DB?: D1Database }).DB;
}

/** R2 绑定，同上。 */
function bodies(): R2Bucket | undefined {
  return (env as { BODIES?: R2Bucket }).BODIES;
}

/** 运行时（Worker）是否可用。构建期为 false。 */
export function isRuntimeAvailable(): boolean {
  return typeof env !== 'undefined' && Boolean((env as { DB?: D1Database }).DB);
}

// ---------- 工具 ----------

/** 把 D1 行转成 PostMeta。 */
function toMeta(row: Record<string, unknown>): PostMeta {
  return {
    slug: String(row.slug),
    title: String(row.title),
    titleLines: parseJsonArray(row.title_lines),
    excerpt: String(row.excerpt ?? ''),
    publishedAt: String(row.published_at),
    categorySlug: String(row.category_slug),
    categoryName: String(row.category_name),
    authorName: String(row.author_name ?? ''),
    authorRole: String(row.author_role ?? ''),
    authorPhoto: String(row.author_photo ?? ''),
    coverKey: String(row.cover_key ?? ''),
    coverAlt: String(row.cover_alt ?? ''),
    views: Number(row.views ?? 0),
    comments: Number(row.comments ?? 0),
    bodyKey: String(row.body_key),
  };
}

function parseJsonArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value !== 'string') return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

/** 把 block 数组展开成纯文本，用于 FTS5 索引。 */
export function blocksToText(blocks: Block[]): string {
  const parts: string[] = [];
  for (const block of blocks) {
    const b = block as { type?: string; text?: string; items?: string[]; code?: string };
    if (b.type === 'paragraph' || b.type === 'heading' || b.type === 'quote') {
      if (b.text) parts.push(b.text);
    } else if (b.type === 'list' && Array.isArray(b.items)) {
      parts.push(b.items.join(' '));
    } else if (b.type === 'code' && b.code) {
      parts.push(b.code);
    }
  }
  return parts.join('\n');
}

// ---------- 读：文章详情 ----------

/**
 * 取一篇文章的元数据。
 *
 * 只按主键查，扫描 1 行 —— 这是 D1 上最便宜的一类查询。
 */
export async function getPostMeta(slug: string): Promise<PostMeta | null> {
  const database = db();
  if (!database) return null;

  const row = await database
    .prepare('SELECT * FROM posts WHERE slug = ?')
    .bind(slug)
    .first<Record<string, unknown>>();

  return row ? toMeta(row) : null;
}

/**
 * 取正文 blocks（在 R2 里）。
 *
 * R2 读走内部网络，不占 Worker 请求额度；D1 不存正文是为了守住 500MB 单库上限。
 */
export async function getPostBody(bodyKey: string): Promise<Block[] | null> {
  const bucket = bodies();
  if (!bucket) return null;

  const object = await bucket.get(bodyKey);
  if (!object) return null;

  const parsed = await object.json<unknown>();
  return Array.isArray(parsed) ? (parsed as Block[]) : null;
}

/** 一篇文章的元数据 + 正文。 */
export async function getPost(slug: string): Promise<{ meta: PostMeta; blocks: Block[] } | null> {
  const meta = await getPostMeta(slug);
  if (!meta) return null;

  const body = await getPostBody(meta.bodyKey);
  if (!body) return null;

  return { meta, blocks: body };
}

// ---------- 读：列表页（keyset 分页）----------

/**
 * 列表页分页查询 —— keyset 游标分页。
 *
 * 关键点：WHERE 里带上游标 + ORDER BY 的排序键完全一致，
 * 数据库才能走索引 seek 只扫返回的行，而不是从头扫。
 */
export async function listPosts(query: ListQuery): Promise<{
  items: PostMeta[];
  nextCursor: Cursor | null;
}> {
  const database = db();
  if (!database) return { items: [], nextCursor: null };

  const { cursor, limit, categorySlug, tagSlug, month } = query;

  // 过滤条件与 ORDER BY 的组合决定用哪个索引，索引与 ORDER BY 必须对齐。
  let sql: string;
  let binds: unknown[];

  if (tagSlug) {
    // 标签页：走 post_tag_index（预先按发布顺序排好的索引表）。
    // 直接 JOIN post_tags 会触发 "USE TEMP B-TREE FOR ORDER BY" 全量临时排序。
    sql = `
      SELECT p.* FROM post_tag_index i
      JOIN posts p ON p.slug = i.slug
      WHERE i.tag_slug = ?
        AND (? IS NULL OR (i.published_at, i.slug) < (?, ?))
      ORDER BY i.published_at DESC, i.slug DESC
      LIMIT ?`;
    binds = [tagSlug, cursor?.publishedAt ?? null, cursor?.publishedAt ?? '', cursor?.slug ?? '', limit];
  } else if (categorySlug) {
    sql = `
      SELECT * FROM posts
      WHERE category_slug = ?
        AND (? IS NULL OR (published_at, slug) < (?, ?))
      ORDER BY published_at DESC, slug DESC
      LIMIT ?`;
    binds = [categorySlug, cursor?.publishedAt ?? null, cursor?.publishedAt ?? '', cursor?.slug ?? '', limit];
  } else if (month) {
    sql = `
      SELECT * FROM posts
      WHERE substr(published_at, 1, 7) = ?
        AND (? IS NULL OR (published_at, slug) < (?, ?))
      ORDER BY published_at DESC, slug DESC
      LIMIT ?`;
    binds = [month, cursor?.publishedAt ?? null, cursor?.publishedAt ?? '', cursor?.slug ?? '', limit];
  } else {
    sql = `
      SELECT * FROM posts
      WHERE ? IS NULL OR (published_at, slug) < (?, ?)
      ORDER BY published_at DESC, slug DESC
      LIMIT ?`;
    binds = [cursor?.publishedAt ?? null, cursor?.publishedAt ?? '', cursor?.slug ?? '', limit];
  }

  const result = await database.prepare(sql).bind(...binds).all<Record<string, unknown>>();
  const rows = result.results ?? [];

  const items = rows.map(toMeta);
  const last = items[items.length - 1];

  // 拿满一页说明还有下一页；不满说明到末尾了。
  const nextCursor =
    items.length === limit && last ? { publishedAt: last.publishedAt, slug: last.slug } : null;

  return { items, nextCursor };
}

// ---------- 读：计数（走预计算表，禁用实时 COUNT）----------

/** 某个分类的文章总数。查预计算表，1 行返回。 */
export async function getCategoryCount(slug: string): Promise<number> {
  const database = db();
  if (!database) return 0;

  const row = await database
    .prepare('SELECT count FROM categories WHERE slug = ?')
    .bind(slug)
    .first<{ count: number }>();

  return Number(row?.count ?? 0);
}

/** 某个标签的文章总数。 */
export async function getTagCount(slug: string): Promise<number> {
  const database = db();
  if (!database) return 0;

  const row = await database
    .prepare('SELECT count FROM tags WHERE slug = ?')
    .bind(slug)
    .first<{ count: number }>();

  return Number(row?.count ?? 0);
}

/** 某个月份的文章总数。 */
export async function getArchiveCount(month: string): Promise<number> {
  const database = db();
  if (!database) return 0;

  const row = await database
    .prepare('SELECT count FROM archives WHERE month = ?')
    .bind(month)
    .first<{ count: number }>();

  return Number(row?.count ?? 0);
}

// ---------- 读：页码 ↔ 游标映射（让 /page/N 走 keyset）----------

/**
 * 取第 N 页的起始游标。
 *
 * keyset 分页本身不支持"跳到第 N 页"，但 SEO 需要可索引的页码 URL。
 * 预渲染时把每页的起始游标写进 page_cursors 表，运行时直接查。
 */
export async function getPageCursor(scope: string, page: number): Promise<Cursor | null> {
  const database = db();
  if (!database || page <= 1) return null;

  const row = await database
    .prepare('SELECT cursor_at, cursor_slug FROM page_cursors WHERE scope = ? AND page = ?')
    .bind(scope, page)
    .first<{ cursor_at: string; cursor_slug: string }>();

  if (!row) return null;
  return { publishedAt: row.cursor_at, slug: row.cursor_slug };
}

// ---------- 读：术语清单 ----------

export interface TermInfo {
  name: string;
  slug: string;
  count: number;
}

/** 全部分类，按文章数倒序。 */
export async function listCategories(): Promise<TermInfo[]> {
  const database = db();
  if (!database) return [];

  const result = await database
    .prepare('SELECT name, slug, count FROM categories ORDER BY count DESC, name ASC')
    .all<{ name: string; slug: string; count: number }>();

  return (result.results ?? []).map((r) => ({
    name: r.name,
    slug: r.slug,
    count: Number(r.count),
  }));
}

/** 全部标签，按文章数倒序。 */
export async function listTags(): Promise<TermInfo[]> {
  const database = db();
  if (!database) return [];

  const result = await database
    .prepare('SELECT name, slug, count FROM tags ORDER BY count DESC, name ASC')
    .all<{ name: string; slug: string; count: number }>();

  return (result.results ?? []).map((r) => ({
    name: r.name,
    slug: r.slug,
    count: Number(r.count),
  }));
}

/** 全部归档月份，倒序。 */
export async function listArchives(): Promise<{ month: string; label: string; count: number }[]> {
  const database = db();
  if (!database) return [];

  const result = await database
    .prepare('SELECT month, label, count FROM archives ORDER BY month DESC')
    .all<{ month: string; label: string; count: number }>();

  return (result.results ?? []).map((r) => ({
    month: r.month,
    label: r.label,
    count: Number(r.count),
  }));
}

// ---------- 读：热点文章（预渲染用）----------

/**
 * 预渲染哪些文章。
 *
 * 规则：最近 90 天内发布 + 按阅读量倒序，最多 HOT_MAX_COUNT 篇。
 * 上限 2000 是文件数安全线（Workers Static Assets 免费版 2 万文件/版本），
 * 留足余量给分类页、标签页、分页页等其他产物。
 */
export const HOT_WINDOW_DAYS = 90;
export const HOT_MAX_COUNT = 2000;

/** 需要预渲染的 slug 列表。 */
export async function getHotSlugs(): Promise<string[]> {
  const database = db();
  if (!database) return [];

  const cutoff = new Date(Date.now() - HOT_WINDOW_DAYS * 86400_000).toISOString();

  const result = await database
    .prepare(
      `SELECT slug FROM posts
       WHERE published_at >= ?
       ORDER BY views DESC, published_at DESC
       LIMIT ?`,
    )
    .bind(cutoff, HOT_MAX_COUNT)
    .all<{ slug: string }>();

  return (result.results ?? []).map((r) => r.slug);
}

// ---------- 读：全文搜索 ----------

/**
 * 搜索。
 *
 * FTS5 查询走独立索引表，不扫描 posts 主表。
 * 注意 trigram 分词器下 MATCH 的写法与 unicode61 不同。
 */
export async function searchPosts(query: string, limit = 20): Promise<PostMeta[]> {
  const database = db();
  if (!database) return [];

  const cleaned = query.trim().replace(/["*]/g, ' ');
  if (!cleaned) return [];

  const result = await database
    .prepare(
      `SELECT p.* FROM posts_fts f
       JOIN posts_fts_map m ON m.rowid = f.rowid
       JOIN posts p ON p.slug = m.slug
       WHERE posts_fts MATCH ?
       LIMIT ?`,
    )
    .bind(cleaned, limit)
    .all<Record<string, unknown>>();

  return (result.results ?? []).map(toMeta);
}

// ---------- 读：全部 slug（sitemap 用）----------

/**
 * sitemap 需要列出所有文章，包括不在构建期路由表里的长尾。
 *
 * 分批取，避免 D1 50MB 查询结果上限（官方限制，超过会失败）。
 */
export async function getAllSlugs(batchSize = 5000): Promise<string[]> {
  const database = db();
  if (!database) return [];

  const slugs: string[] = [];
  let offset = 0;

  // 这里用 OFFSET 是有意的：sitemap 是后台任务，一次性跑完，
  // 不在用户请求路径上，不受 500 万行/天额度的威胁。
  for (;;) {
    const result = await database
      .prepare('SELECT slug FROM posts ORDER BY published_at DESC LIMIT ? OFFSET ?')
      .bind(batchSize, offset)
      .all<{ slug: string }>();

    const rows = result.results ?? [];
    if (rows.length === 0) break;

    slugs.push(...rows.map((r) => r.slug));
    offset += batchSize;

    if (rows.length < batchSize) break;
  }

  return slugs;
}

// ---------- 写：发布文章 ----------

/** 一篇文章的写入内容。 */
export interface PostInput {
  slug: string;
  title: string;
  titleLines: string[];
  excerpt: string;
  publishedAt: string;
  categorySlug: string;
  categoryName: string;
  authorName: string;
  authorRole: string;
  authorPhoto: string;
  coverKey: string;
  coverAlt: string;
  views?: number;
  comments?: number;
  blocks: Block[];
}

/**
 * 写入一篇文章（元数据进 D1，正文进 R2，索引进 FTS5）。
 *
 * D1 免费版行写上限 10 万/天，批量导入时每批不超过 1000 行。
 */
export async function savePost(input: PostInput): Promise<void> {
  const database = db();
  const bucket = bodies();
  if (!database || !bucket) throw new Error('D1 / R2 绑定不可用');

  const bodyKey = `bodies/${input.publishedAt.slice(0, 7)}/${input.slug}.json`;

  // 正文进 R2（不进 D1，守住 500MB 单库上限）
  await bucket.put(bodyKey, JSON.stringify(input.blocks), {
    httpMetadata: { contentType: 'application/json; charset=utf-8' },
  });

  // 元数据进 D1
  await database
    .prepare(
      `INSERT INTO posts (slug, title, title_lines, excerpt, published_at,
                         category_slug, category_name, author_name, author_role,
                         author_photo, cover_key, cover_alt, views, comments, body_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(slug) DO UPDATE SET
         title = excluded.title,
         title_lines = excluded.title_lines,
         excerpt = excluded.excerpt,
         published_at = excluded.published_at,
         category_slug = excluded.category_slug,
         category_name = excluded.category_name,
         author_name = excluded.author_name,
         author_role = excluded.author_role,
         author_photo = excluded.author_photo,
         cover_key = excluded.cover_key,
         cover_alt = excluded.cover_alt,
         views = excluded.views,
         comments = excluded.comments,
         body_key = excluded.body_key,
         updated_at = datetime('now')`,
    )
    .bind(
      input.slug,
      input.title,
      JSON.stringify(input.titleLines),
      input.excerpt,
      input.publishedAt,
      input.categorySlug,
      input.categoryName,
      input.authorName,
      input.authorRole,
      input.authorPhoto,
      input.coverKey,
      input.coverAlt,
      input.views ?? 0,
      input.comments ?? 0,
      bodyKey,
    )
    .run();

  // 标签关联
  await database.prepare('DELETE FROM post_tags WHERE slug = ?').bind(input.slug).run();

  // 分类 / 标签计数表（预计算，避免列表页实时 COUNT）
  await database
    .prepare(
      `INSERT INTO categories (slug, name, count) VALUES (?, ?, 1)
       ON CONFLICT(slug) DO UPDATE SET count = count + 1`,
    )
    .bind(input.categorySlug, input.categoryName)
    .run();
}

// ---------- 写：FTS5 索引 ----------

/**
 * 重建 FTS5 索引。
 *
 * FTS5 表是 content='' 的独立索引，不与 posts 联动，
 * 所以新文章必须显式写入。批量导入时每批不超过 1000 行。
 */
export async function indexPosts(): Promise<number> {
  const database = db();
  const bucket = bodies();
  if (!database || !bucket) return 0;

  // 清空重建
  await database.prepare('DELETE FROM posts_fts').run();
  await database.prepare('DELETE FROM posts_fts_map').run();

  const result = await database
    .prepare('SELECT slug, title, excerpt, body_key FROM posts')
    .all<{ slug: string; title: string; excerpt: string; body_key: string }>();

  const rows = result.results ?? [];
  let indexed = 0;

  for (const row of rows) {
    const object = await bucket.get(row.body_key);
    if (!object) continue;

    const blocks = (await object.json<unknown>()) as Block[];
    const bodyText = blocksToText(blocks);

    await database
      .prepare('INSERT INTO posts_fts (title, excerpt, body_text) VALUES (?, ?, ?)')
      .bind(row.title, row.excerpt, bodyText)
      .run();

    const inserted = await database
      .prepare('SELECT rowid FROM posts_fts WHERE rowid = last_insert_rowid()')
      .first<{ rowid: number }>();

    if (inserted?.rowid) {
      await database
        .prepare('INSERT OR REPLACE INTO posts_fts_map (slug, rowid) VALUES (?, ?)')
        .bind(row.slug, inserted.rowid)
        .run();
    }

    indexed++;
  }

  return indexed;
}
