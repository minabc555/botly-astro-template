-- =============================================================================
-- 10 万篇文章规模的 D1 表结构
-- =============================================================================
-- 用法：
--   npx wrangler d1 create blog-db          # 记下返回的 database_id
--   npx wrangler d1 execute blog-db --file=./migrations/0001_init.sql
--
-- 设计约束（每一条都有硬理由，勿随意改动）：
--   1. 正文 blocks 不进 D1 —— 10 万篇约 290MB，单库 500MB 装不下正文+索引
--   2. 列表页禁用实时 COUNT(*) —— 见 §4.4，改查预计算计数表
--   3. 深分页禁用 OFFSET —— 改用 keyset 游标，见 idx_posts_pub 索引
--   4. 所有会出现在 WHERE / ORDER BY 里的列都必须有索引（D1 按扫描行数计费）
-- =============================================================================

-- ---------- 元数据表 ----------
-- 列表页、详情页头部、相关推荐都从这里读。
-- 正文正文（blocks JSON）存在 R2，这里只存 body_key 指针。
CREATE TABLE IF NOT EXISTS posts (
  slug            TEXT PRIMARY KEY,
  title           TEXT NOT NULL,
  title_lines     TEXT,                    -- JSON 数组，详情页大标题两行拆���
  excerpt         TEXT NOT NULL,
  published_at    TEXT NOT NULL,           -- ISO 8601，'2026-12-10T12:00:00.000Z'
  category_slug   TEXT NOT NULL,
  category_name   TEXT NOT NULL,
  author_name     TEXT NOT NULL,
  author_role     TEXT NOT NULL,
  author_photo    TEXT,                    -- photos.ts 里的 key
  cover_key       TEXT,                    -- photos.ts 里的 key
  cover_alt       TEXT,
  views           INTEGER NOT NULL DEFAULT 0,
  comments        INTEGER NOT NULL DEFAULT 0,
  body_key        TEXT NOT NULL,           -- R2 对象路径，如 bodies/2026/12/slug.json
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 列表页主查询：WHERE published_at < ? ORDER BY published_at DESC, slug DESC
-- 这是 keyset 分页的关键索引，缺了会退化成全表扫，直接烧穿行读额度。
CREATE INDEX IF NOT EXISTS idx_posts_pub ON posts(published_at DESC, slug DESC);

-- 分类页列表：WHERE category_slug = ? ORDER BY published_at DESC, slug DESC
CREATE INDEX IF NOT EXISTS idx_posts_cat_pub ON posts(category_slug, published_at DESC, slug DESC);

-- 归档页列表：按月份过滤
CREATE INDEX IF NOT EXISTS idx_posts_month_pub ON posts(substr(published_at, 1, 7), published_at DESC, slug DESC);

-- 热点判定（预渲染时按阅读量排序）
CREATE INDEX IF NOT EXISTS idx_posts_views ON posts(views DESC, published_at DESC);

-- ---------- 标签关联表 ----------
CREATE TABLE IF NOT EXISTS post_tags (
  slug     TEXT NOT NULL,
  tag_slug TEXT NOT NULL,
  tag_name TEXT NOT NULL,
  PRIMARY KEY (slug, tag_slug)
);

-- 标签页列表：WHERE tag_slug = ? ORDER BY published_at DESC, slug DESC
CREATE INDEX IF NOT EXISTS idx_post_tags_tag ON post_tags(tag_slug, slug);

-- 标签页的排序专用索引表。
--
-- ⚠️ 为什么需要它：post_tags 按 (tag_slug, slug) 排，但标签页要按文章的
--    published_at 排序。直接 JOIN posts 会导致 "USE TEMP B-TREE FOR ORDER BY"
--    —— 全量临时排序，10 万篇时很慢。
--    把 (tag_slug, published_at, slug) 预先按发布顺序写进这张表，
--    标签页查询就能直接按索引顺序输出，无需排序。
CREATE TABLE IF NOT EXISTS post_tag_index (
  tag_slug     TEXT NOT NULL,
  published_at TEXT NOT NULL,
  slug         TEXT NOT NULL,
  PRIMARY KEY (tag_slug, published_at, slug)
);

-- 查询用：WHERE tag_slug = ? AND (published_at, slug) < (?, ?)
--         ORDER BY published_at DESC, slug DESC
CREATE INDEX IF NOT EXISTS idx_post_tag_index ON post_tag_index(tag_slug, published_at DESC, slug DESC);

-- ---------- 预计算计数表（禁止用实时 COUNT(*) 替代）----------
-- 列表页要显示"共 N 篇"，实时 COUNT 在 10 万行表上 p99 达 1.4 秒，
-- 会直接撞穿 Workers 免费版 10ms CPU 限制。这些表由发布流程维护。
CREATE TABLE IF NOT EXISTS categories (
  slug  TEXT PRIMARY KEY,
  name  TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS tags (
  slug  TEXT PRIMARY KEY,
  name  TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS archives (
  month TEXT PRIMARY KEY,                  -- 'YYYY-MM'
  label TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0
);

-- ---------- 页码 → 游标映射（让 /page/N 这种可索引 URL 走 keyset）----------
-- keyset 分页本身不支持"跳到第 N 页"，但 SEO 需要页码 URL。
-- 维护一张 N 页 → 游标的映射表即可，10 万篇 / 12 篇每页 ≈ 8300 行，很小。
CREATE TABLE IF NOT EXISTS page_cursors (
  scope      TEXT NOT NULL,                -- '' 表示全站列表，'category:tutorial' 等
  page       INTEGER NOT NULL,
  cursor_at  TEXT NOT NULL,                -- 该页最后一条的 published_at
  cursor_slug TEXT NOT NULL,               -- 该页最后一条的 slug
  PRIMARY KEY (scope, page)
);

-- ---------- 全文搜索 ----------
-- 独立索引表，不与 posts 联动（content='' 表示不自动同步）。
-- 中文用 trigram 分词器：unicode61 按字切分，搜中文子串效果差很多。
CREATE VIRTUAL TABLE IF NOT EXISTS posts_fts USING fts5(
  title,
  excerpt,
  body_text,
  content='',
  tokenize='trigram'
);

-- FTS5 的 slug ↔ rowid 映射表（独立索引表没有 rowid 对应关系，需要显式映射）
CREATE TABLE IF NOT EXISTS posts_fts_map (
  slug TEXT PRIMARY KEY,
  rowid INTEGER NOT NULL
);

-- ---------- 视图与评论计数（后台更新）----------
CREATE TABLE IF NOT EXISTS post_stats (
  slug     TEXT PRIMARY KEY,
  views    INTEGER NOT NULL DEFAULT 0,
  comments INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
