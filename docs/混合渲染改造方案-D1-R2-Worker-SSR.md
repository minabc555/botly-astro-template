# 混合渲染改造方案（D1 + R2 + Worker SSR）

> 目标：在**不牺牲现有 SEO 收录表现**的前提下，把站点从「全静态生成」改造成「热点页预渲染 + 长尾页按需渲染」，突破 Workers 静态资源 2 万文件上限，为 10 万篇文章打底。
> 现状基线：Astro **7.4.13** + React 19 + Tailwind CSS 4 + `@astrojs/sitemap`，`output: 'static'`，部署于 Cloudflare Workers Static Assets（`wrangler.jsonc` 仅 `assets.directory`，无 `main`）
> 文档日期：2026-12-10

---

## 〇、先看结论（TL;DR）

| 项 | 结论 |
|---|---|
| 现在要不要做 | **不要**。当前 14 篇，距离 1.5 万篇红线还有三个数量级 |
| 什么时候做 | 文章数逼近 **1 万篇**时启动（对应构建时间明显变长、搜索索引开始吃力） |
| 改造后 SEO | **与现在完全一致**——预渲染页仍是构建期产出的完整静态 HTML，Googlebot 第一遍就能拿到全文 |
| 最关键的技术点 | Astro 5+ 已删除 `output: 'hybrid'`，混合渲染 = `output: 'static'` + 路由级 `export const prerender = false` + 安装 adapter |
| 最大风险 | Workers 免费版 **10ms CPU / 请求**；解法是 Worker 内 **Cache API**（`caches.default`）手动缓存，命中时跳过 D1 查询与渲染，CPU 降到 ≈1ms |
| 顺带的意外收益 | 你的内容源是**结构化 blocks**（不是 markdown），迁 D1 时无需 markdown 解析，运行时 CPU 占用大幅降低 |

---

## 一、为什么是「混合」而不是「全 SSR」

### 1.1 两条路的对比

| 维度 | 全静态（现状） | 全 SSR | **混合（推荐）** |
|---|---|---|---|
| 10 万篇时文件数 | 10 万+ HTML，**超 Workers 上限** | 0 个 HTML 文件 | 只有热点页生成 HTML（数百～数千） |
| 构建耗时 | 随篇数线性增长，10 万篇会撞 20 分钟超时 | 无构建 | **只构建热点页**，耗时恒定 |
| Googlebot 首遍拿到全文 | ✅ | ✅ | ✅（热点页） |
| Googlebot 首遍拿到全文（长尾） | ✅ | ✅ | ✅（Worker 实时返回完整 HTML） |
| 单次访问 CPU | 0 | 10–20ms（易撞 10ms 限制） | 热点页 0；长尾页看缓存命中 |
| 每日 Worker 请求额度 | **0**（CDN 直发） | 全部流量都算 | 只有长尾页算 |

### 1.2 核心判据：Google 只看第一遍响应

Google 的爬虫是两遍模型：

1. **第一遍**：抓原始 HTML，直接入库 —— 快
2. **第二遍**：排队用 Chromium 渲染 JS 再补索引 —— 慢（中位数 5 秒，90 分位几分钟，大站可达数周）

**SSG 和 SSR 都在第一遍就给完整 HTML**，Googlebot 不需要等渲染队列。实测：纯 HTML 的抓取+索引速度约为依赖 JS 页面的 9 倍（Onely 测量）。

所以混合渲染对收录**没有任何负面影响**，前提是：

> Worker 返回给 Googlebot 的第一次响应里，必须包含完整的正文、标题、内链、canonical、JSON-LD。

这与「静态生成」的要求完全一致——只是生成时机从「构建期」挪到了「请求期」。

---

## 二、当前代码现状盘点（改造的起点）

### 2.1 关键事实

| 项 | 现状 | 对方案的影响 |
|---|---|---|
| Astro 版本 | **7.4.13** | `output: 'hybrid'` 已删除，必须用 `static` + 路由级 `prerender = false` |
| 内容源 | **`src/data/posts.json`**（14 篇，69KB） | 不是 markdown，是**结构化 blocks** → 迁 D1 免去 markdown 解析，CPU 省一大截 |
| 正文结构 | `Block[]`：paragraph / heading / list / quote / code | 天然适合存 JSON 列或 R2 对象 |
| 单篇正文体积 | 平均 2890 字节，最大 3566 字节 | 10 万篇约 **290 MB**，D1 单库 500MB 上限下**必须拆库或正文进 R2** |
| 封面图 | Unsplash **外链**（`images.unsplash.com`） | **目前无需图片存储**；将来换自有图才需要 R2 |
| 写入链路 | 后台 → GitHub raw → `src/data/posts.json` → 构建 | 后台要改成「写 D1/R2」或「写 GitHub 后由 Worker 同步」 |
| `@astrojs/cloudflare` | **未安装** | 必须新增 |
| `prerender` 使用 | **零处** | 全部路由当前都是构建期生成 |
| 路由总数 | 16 个 `.astro` + 2 个 `.ts` 端点 | 见 §3 决策表 |

### 2.2 内容体积推算（10 万篇）

| 存放位置 | 单篇 | 10 万篇总量 | 结论 |
|---|---|---|---|
| D1 字段（标题/摘要/元数据） | ~400 B | **~40 MB** | 装得下，但要留索引空间 |
| D1 字段（正文 blocks JSON） | ~2.9 KB | **~290 MB** | ⚠️ 加上 FTS5 索引会逼近 500MB 单库上限 |
| R2 对象（正文 blocks JSON） | ~2.9 KB | **~290 MB** | ✅ R2 免费额度 10GB，绰绰有余 |
| FTS5 索引（标题+摘要+正文） | — | **~150–300 MB** | ⚠️ 这是真正的空间大户 |

**结论：正文进 R2，元数据 + 全文索引进 D1。** D1 存约 200MB（40MB 元数据 + 索引），安全。

---

## 三、路由决策表（改造的核心）

这是整个方案最关键的一张表。原则：**按「文件数增长速度 × 访问价值」决定渲染方式**。

### 3.1 决策表

| 路由 | 当前实现 | 10 万篇时文件数 | 目标模式 | 理由 |
|---|---|---|---|---|
| `/` | 静态 | 1 | **预渲染** | 热点，零成本 |
| `/product` `/pricing` `/case-study/*` | 静态 | 少 | **预渲染** | 营销页，几乎不变 |
| `/blog`（第 1 页） | 静态 | 1 | **预渲染** | 热点 |
| `/blog/page/2..N` | 静态 | 随篇数增长 | **预渲染前 3 页** + 其余 SSR | 深处页几乎无人访问 |
| `/blog/[slug]` | 静态 | **10 万** ← 瓶颈 | **热点预渲染 + 其余 SSR** | 主要矛盾所在 |
| `/category/[slug]` | 静态 | 数十 | **预渲染** | 分类数增长慢 |
| `/category/[slug]/page/N` | 静态 | 少 | **预渲染** | |
| `/tag/[slug]` | 静态 | **数千** ← 次瓶颈 | **SSR** | 标签数随篇数增长，但访问量低 |
| `/tag/[slug]/page/N` | 静态 | 少 | **SSR** | |
| `/archive/[month]` | 静态 | 数百 | **预渲染** | 月份数增长极慢 |
| `/archive/[month]/page/N` | 静态 | 少 | **预渲染** | |
| `/rss.xml` | 静态端点 | 1 | **预渲染**（缓存 1 小时） | 已有 `Cache-Control` 头 |
| `/search-index.json` | 静态端点 | 1 | **SSR** | 5 千篇以上必须换 Pagefind |
| `/sitemap-index.xml` | 静态 | 1 | **预渲染 + 缓存** | 见 §6.2 |
| `/admin/*` | 静态 | — | **排除在 sitemap** | 已有 filter 逻辑 |

### 3.2 「热点预渲染 + 其余 SSR」怎么落地

这是 Astro 的一个实用技巧，**在 `getStaticPaths` 里只返回热点**：

```ts
// src/pages/blog/[slug].astro
import { getHotSlugs } from '../../lib/hot-posts';

export function getStaticPaths() {
  // 只预渲染热点文章，其余走 SSR
  return getHotSlugs().map((slug) => ({ params: { slug } }));
}

// 没有 getStaticPaths 命中的 slug，会落到 SSR 分支
const { post } = Astro.props.post
  ? { post: Astro.props.post }
  : { post: await getPostFromDb(Astro.params.slug!) };  // ← 从 D1+R2 读
```

**热点判定规则**（可调）：

```ts
// src/lib/hot-posts.ts
const HOT_WINDOW_DAYS = 90;     // 90 天内发布
const HOT_MAX_COUNT = 2000;     // 最多预渲染 2000 篇（文件数安全线）

export function getHotSlugs(posts: PostMeta[]): string[] {
  const cutoff = Date.now() - HOT_WINDOW_DAYS * 86400_000;
  return posts
    .filter(p => new Date(p.publishedAt).getTime() >= cutoff)
    .sort((a, b) => b.views - a.views)   // 阅读量高的优先
    .slice(0, HOT_MAX_COUNT)
    .map(p => p.slug);
}
```

**为什么这样安全**：预渲染页和 SSR 页**输出的是同一份模板**（`SiteLayout` + `PostHero` + `ArticleProse` + `BlogToc` + `BlogSidebar`），Googlebot 拿到的 HTML 结构完全一致，只是生成时机不同。

**风险点**：如果 SSR 分支的实现和预渲染分支有细微差异（比如 SSR 少输出了侧栏或 JSON-LD），就会造成**同一模板两种内容**。**必须写一个对比测试**：同一个 slug，分别访问预渲染版和 SSR 版，diff 输出的关键字段。

---

## 四、数据层设计

### 4.1 D1 表结构

```sql
-- 建库
-- npx wrangler d1 create blog-db

-- 元数据表：列表页、详情页头部、相关推荐都从这里读
CREATE TABLE posts (
  slug           TEXT PRIMARY KEY,
  title          TEXT NOT NULL,
  title_lines    TEXT NOT NULL,          -- JSON array
  excerpt        TEXT NOT NULL,
  published_at   TEXT NOT NULL,          -- ISO 8601，UTC
  cover_id       TEXT,
  cover_alt      TEXT,
  author_name    TEXT NOT NULL,
  author_role    TEXT,
  author_photo   TEXT,
  category       TEXT NOT NULL,
  category_slug  TEXT NOT NULL,
  tags           TEXT NOT NULL,          -- JSON array
  views          INTEGER DEFAULT 0,
  comments       INTEGER DEFAULT 0,
  body_key       TEXT NOT NULL,          -- R2 对象键，如 "bodies/2026/12/slug.json"
  status         TEXT NOT NULL DEFAULT 'published',
  updated_at     TEXT NOT NULL
);

-- 按发布时间倒序取列表（列表页主查询）
CREATE INDEX idx_posts_published ON posts(status, published_at DESC);

-- 按分类取（分类页 + 相关推荐）
CREATE INDEX idx_posts_category ON posts(category_slug, published_at DESC);

-- 标签是数组，用关联表更好查
CREATE TABLE post_tags (
  slug     TEXT NOT NULL,
  tag      TEXT NOT NULL,
  tag_slug TEXT NOT NULL,
  PRIMARY KEY (slug, tag_slug)
);
CREATE INDEX idx_post_tags_slug ON post_tags(tag_slug, slug);

-- 分类聚合（侧栏分类计数）
CREATE TABLE categories (
  slug TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0
);

-- 标签聚合
CREATE TABLE tags (
  slug TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0
);

-- 月份归档聚合
CREATE TABLE archives (
  month TEXT PRIMARY KEY,   -- 'YYYY-MM'
  label TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0
);

-- 全文搜索（FTS5）
CREATE VIRTUAL TABLE posts_fts USING fts5(
  title,
  excerpt,
  body_text,                -- 正文的纯文本展开（无 JSON 符号）
  content='',               -- 独立索引，不与 posts 表联动
  tokenize='unicode61'
);
```

**关于 FTS5 与中文**：`unicode61` 分词器对中文按字切分，能搜但召回质量一般。如果搜索是核心功能，考虑用 `trigram` 分词器（SQLite 3.34+ 支持），对中文子串匹配效果好得多：

```sql
CREATE VIRTUAL TABLE posts_fts USING fts5(
  title, excerpt, body_text, tokenize='trigram'
);
```

### 4.2 R2 对象布局

```
bodies/2026/12/my-post-slug.json     ← 正文 blocks JSON（~2.9KB）
bodies/2026/12/my-post-slug.txt      ← 正文纯文本（FTS 索引用）
```

分目录按年月，避免单目录文件过多。

### 4.3 存储量核算（10 万篇）

| 内容 | 位置 | 体积 | 免费额度 | 占比 |
|---|---|---|---|---|
| 元数据 | D1 | ~40 MB | 500 MB/库 | 8% |
| FTS5 索引 | D1 | ~150 MB | 同上 | 30% |
| 正文 blocks | R2 | ~290 MB | 10 GB | 3% |
| 正文纯文本 | R2 | ~200 MB | 同上 | 2% |
| **合计** | | **~680 MB** | | |

⚠️ **D1 免费版单库上限 500MB**，元数据 + FTS 索引约 190MB，安全但不算宽裕。如果逼近上限，选项：
- 升 Workers Paid（$5/月，单库上限 10GB）
- 或**分库**：按 `slug` 哈希分成 2–4 个 D1 库，Worker 里按 slug 路由到对应库（查询时用 `slug % N` 判断）

### 4.4 分页必须用 keyset，禁止 OFFSET 和实时 COUNT（10 万篇的隐形杀手）

D1 的计费口径是**扫描行数（rows scanned）而不是返回行数（rows returned）**。Cloudflare 官方明确：

> Rows read counts rows scanned. `SELECT * FROM users` on a 5,000-row table is 5,000 rows read. A query that filters on a column with no index may return 3 rows but still reads all 5,000 to find them.

而且 **2026-09-01 起，免费版超限会直接让查询失败**（不是降级）：

> D1 queries on the Free plan fail once the account passes its daily row read or row write limit. You get an error like "Your account has exceeded D1's free tier daily row read limit" until midnight UTC.

**两个必须避开的写法**：

**❌ 深分页用 OFFSET** —— `LIMIT 20 OFFSET 3000` 会把跳过的 3000 行也计入扫描。10 万篇翻到第 150 页，单次请求就烧掉 3000 行额度；免费版 500 万行/天，**一天只能扛 1600 次这种请求**。

```sql
-- ❌ 不要这样
SELECT slug, title, published_at FROM posts
ORDER BY published_at DESC LIMIT 20 OFFSET 3000;
```

**✅ 改用 keyset（游标）分页** —— 走索引 seek，只扫实际返回的行：

```sql
-- ✅ 用上一页最后一条的 (published_at, slug) 作为游标
SELECT slug, title, published_at FROM posts
WHERE (published_at, slug) < (?, ?)     -- 游标二元组，slug 做唯一 tie-breaker
ORDER BY published_at DESC, slug DESC
LIMIT 20;
```

配套索引（**必须建，否则 keyset 退化成全表扫**）：

```sql
CREATE INDEX idx_posts_pub ON posts(published_at DESC, slug DESC);
CREATE INDEX idx_posts_cat_pub ON posts(category_slug, published_at DESC, slug DESC);
```

**❌ 不要在列表页做实时 `COUNT(*)`** —— 分类页要显示"共 N 篇"、标签页要显示总数，实时 COUNT 在 10 万行表上会扫大量行。实测数据（欧盟区，10 万行量级）：`COUNT(*)` 聚合查询 p50 **340ms**、p99 **1.4 秒**（未优化）；优化后 p50 142ms、p99 720ms——**单次查询就要几百毫秒，CPU 预算当场爆掉**。

**✅ 用预计算的计数表**（§4.1 已建好 `categories.count` / `tags.count` / `archives.count`）：

```sql
-- ✅ 查计数表，1 行返回
SELECT count FROM categories WHERE slug = ?;
```

计数表在发布文章时同步更新（后台写入时 +1，或定时任务批量校准）。

**分页 UI 的相应调整**：keyset 分页不支持"跳到第 N 页"。SEO 上必须保留可索引的页码 URL，办法是**页码 URL 也走 keyset**——服务端维护"第 N 页对应哪个游标"的映射表（`page_cursors` 表，10 万篇 / 20 篇每页 = 5000 行，很小），或者对**只有前 3 页**做预渲染（页码浅、游标稳定），深页走 cursor 参数。

> **实测提醒**：D1 现在会让**超过 50 MB 的查询结果失败**。10 万篇全量导出 JSON 一定超限，导出必须分批。

---

## 五、代码改造清单

### 5.1 依赖与配置

```bash
npm install @astrojs/cloudflare
```

```js
// astro.config.mjs
import cloudflare from '@astrojs/cloudflare';

export default defineConfig({
  output: 'static',              // ⚠️ 不是 'hybrid'（Astro 5 已删除该值）
  adapter: cloudflare(),         // 新增：装完包必须显式接上，否则 prerender=false 路由构建报错
  // ... 现有配置不动
});
```

```jsonc
// wrangler.jsonc
{
  "name": "botly-astro-template",
  "compatibility_date": "2026-01-01",
  "compatibility_flags": ["nodejs_compat"],   // 若代码里用到 Node API 才需要

  // 新增：SSR 入口
  // ⚠️ Astro 6+ 的 main 指向 adapter 提供的统一入口，不再是 dist/_worker.js/index.js
  "main": "@astrojs/cloudflare/entrypoints/server",

  "assets": {
    "directory": "./dist",
    "binding": "ASSETS",
    "not_found_handling": "none",        // ⚠️ 关键：让未命中静态资源的请求落到 Worker
    // ⚠️ 关键：绝不要设 run_worker_first: true
    // true 会让图片/CSS/JS 也先进 Worker，白烧每天 10 万次请求额度
    // ⚠️ 也绝不要在顶层开 "cache": { "enabled": true }
    // 那会让静态资源请求也计入额度（原本免费无限）→ 见 §5.3 计费陷阱
    "run_worker_first": ["/blog/*", "/tag/*", "/search-index.json"]
  },

  // 新增：D1 绑定
  "d1_databases": [
    {
      "binding": "DB",
      "database_name": "blog-db",
      "database_id": "<建库时返回的 id>"
    }
  ],

  // 新增：R2 绑定
  "r2_buckets": [
    {
      "binding": "BODIES",
      "bucket_name": "blog-bodies"
    }
  ]
}
```

> **`run_worker_first` 的坑**（来自 Cloudflare 官方文档明确警告）：设成 `true` 会让**每一个**静态资源请求都先进 Worker 执行一遍——图片、CSS、JS 全算 Worker 调用。必须用数组模式精确指定路由。

### 5.2 数据访问层

新建 `src/lib/db.ts`，把 D1/R2 访问封装起来，让页面组件不用关心存储细节：

```ts
import { env } from 'cloudflare:workers';

export interface PostMeta {
  slug: string;
  title: string;
  titleLines: string[];
  excerpt: string;
  publishedAt: string;
  cover: { id: string; alt: string };
  author: { name: string; role: string; photo: string };
  category: string;
  categorySlug: string;
  tags: string[];
  views: number;
  comments: number;
}

export interface Post extends PostMeta {
  blocks: Block[];
}

/** 取一篇文章的元数据。 */
export async function getPostMeta(slug: string): Promise<PostMeta | null> {
  const row = await env.DB.prepare(
    `SELECT slug, title, title_lines, excerpt, published_at, cover_id, cover_alt,
            author_name, author_role, author_photo, category, category_slug,
            tags, views, comments
       FROM posts WHERE slug = ? AND status = 'published'`
  ).bind(slug).first();
  return row ? toMeta(row) : null;
}

/** 取正文 blocks（在 R2 里）。 */
export async function getPostBody(slug: string): Promise<Block[] | null> {
  const meta = await getBodyKey(slug);
  if (!meta) return null;
  const obj = await env.BODIES.get(meta.body_key);
  return obj ? (await obj.json()) as Block[] : null;
}

/** 列表页分页查询（keyset 游标分页，禁用 OFFSET —— 见 §4.4）。 */
export async function listPosts(opts: {
  cursor?: { publishedAt: string; slug: string } | null;  // null = 第一页
  limit: number;
  categorySlug?: string; tagSlug?: string; month?: string;
}): Promise<{ items: PostMeta[]; nextCursor: { publishedAt: string; slug: string } | null }> {
  // total 不在这里返回 —— 走 §4.4 的预计算计数表查，避免实时 COUNT(*)
}
```

**关键设计原则**：把现有 `src/content/blog.ts` 的同步函数改造成**异步的数据访问层**。现在这个文件是纯同步、模块级常量（`posts`、`categories`、`tags` 都是构建期算好的），SSR 时必须改成 async。

**过渡期兼容写法**（让同一份页面代码同时支持构建期和运行期）：

```ts
// src/content/blog.ts —— 改造后
// 构建期（预渲染路由）：从内存数组读
// 运行期（SSR 路由）：从 D1 读
export async function resolvePost(slug: string): Promise<Post | null> {
  // 预渲染路由用 Astro.props 传入的 post；SSR 路由走 D1
  if (import.meta.env.SSR) {
    return getPostFromDb(slug);
  }
  return staticPosts.find(p => p.slug === slug) ?? null;
}
```

### 5.3 缓存策略（**最关键的一节**）

Workers 免费版每次请求只有 **10ms CPU**。Cloudflare 官方数据：平均 Worker 约 2.2ms，但「处理身份验证、**服务端渲染**或解析大 payload」通常要 10–20ms。**你的文章页有 TOC 生成、相关推荐查询、侧栏聚合——大概率撞线。**

解法是缓存。但**先纠正一个计费陷阱**——这是 2026-12 核对官方定价文档后必须改的地方。

#### ⚠️ 计费陷阱：开 Workers Cache 会让静态资源开始计费

Cloudflare 官方 Workers 定价页脚注 4 原文：

> When Workers Caching is enabled, requests served from the Worker's cache are billed at the same per-request rate as requests that invoke the Worker. **This includes requests to static assets** and worker-to-worker invocations. CPU time is only billed when the Worker runs (on a cache miss or bypass).

**即：在 `wrangler.jsonc` 顶层写 `"cache": { "enabled": true }` 后，原本"免费无限"的静态资源请求也会开始计入请求额度。**

| | 不开 Workers Cache | 开启 Workers Cache |
|---|---|---|
| 静态资源请求 | **免费无限** | **按标准费率计费**（占用 10 万/天额度） |
| SSR 请求 | 计额度，计 CPU | 计额度，**缓存命中不计 CPU** |
| 命中后 Worker 是否执行 | 是（自己做缓存逻辑） | **否**（平台前置缓存直接返回） |

免费版请求额度是**硬上限**：超了直接返回 **429**，不降级。Workers 静态资产文档明确写：「If you exceed your free tier request limits, these requests will receive a 429 (Too Many Requests) response instead of falling back to static asset serving.」

**本方案的做法：不开顶层 `cache.enabled`，改用 Worker 内部的 `caches.default`（Cache API）自己管缓存。**

理由：你的站点是**静态资源占绝大多数流量**的图片/文章站。开顶层 cache 会把图片、CSS、JS 的流量全部拉进 10 万/天的额度池，而收益（省 CPU）只在 SSR 长尾页上——用 Cache API 同样能拿到，代价小得多。

#### 方案：Cache API 手动缓存 SSR 响应

```ts
// src/middleware.ts
import { defineMiddleware } from 'astro:middleware';

const CACHE = caches.default;

export const onRequest = defineMiddleware(async (context, next) => {
  if (context.request.method !== 'GET') return next();

  // 只缓存 GET 的页面类响应；API / 后台 / 搜索一律不缓存
  const cacheable = /^\/(blog|tag|category|archive)\//.test(context.url.pathname);
  if (!cacheable) return next();

  const cached = await CACHE.match(context.request);
  if (cached) return cached;

  const response = await next();
  if (response.status !== 200) return response;

  const clone = response.clone();   // body 只能读一次，必须先复制
  await CACHE.put(context.request, clone, { expiration: { ttl: 3600 } });
  return response;
});
```

**要点**：
- `caches.default` 是 Worker 原生 Cache API，**命中时 Worker 仍执行**，但不再跑 D1 查询和模板渲染，**CPU 降到 1ms 以内——这就绕开了 10ms 限制**
- 静态资源完全不进这段逻辑，仍然免费无限
- 精确失效用 Astro 7 官方 API（见下），不要用 `ctx.cache.purge()`（那是 Workers Cache 专属）

#### Astro 7 官方缓存 API

Astro **7.0.0** 新增平台无关缓存层，`@astrojs/cloudflare@14.0.0+` 导出 `cacheCloudflare()`：

```js
// astro.config.mjs
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import { cacheCloudflare } from '@astrojs/cloudflare/cache';

export default defineConfig({
  adapter: cloudflare(),
  cache: { provider: cacheCloudflare() },
  routeRules: {
    '/blog/[...slug]': { maxAge: 300, swr: 60 },
    '/tag/[...slug]': { maxAge: 3600, swr: 600 },
    '/category/[...slug]': { maxAge: 3600, swr: 600 },
  },
});
```

⚠️ **但官方文档同时说明**：「The adapter enables the Cloudflare Workers Cache with default settings when a Cloudflare cache provider is used」——**用这个 provider 会自动开启顶层 Workers Cache，同样触发上面的静态资源计费问题。**

**结论：免费版用 Cache API 手动缓存（本节方案）；升到 Workers Paid 后再换 `cacheCloudflare()`，那时静态资源计费不心疼了。**

#### 页面内主动设缓存 + 精确失效

```astro
---
// src/pages/blog/[slug].astro
export const prerender = false;

if (Astro.cache.enabled) {
  Astro.cache.set({ maxAge: 300, swr: 60, tags: [`post:${Astro.params.slug}`] });
}
---
```

发布文章后按路径失效：

```ts
// src/pages/api/revalidate.ts
export const prerender = false;

export async function POST(context) {
  const { slug } = await context.request.json();
  await context.cache.invalidate({ path: `/blog/${slug}/` });
  return Response.json({ purged: true });
}
```

三层缓存叠加：

| 层 | TTL | 作用 |
|---|---|---|
| 浏览器 | `max-age=300`（5 分钟） | 减少回源 |
| Worker 内 Cache API | 3600s（1 小时） | **命中则跳过 D1 查询和渲染，CPU ≈ 1ms** |
| SWR 宽限期 | `stale-while-revalidate=60` | 内容更新时先给旧内容，后台刷新，**不阻塞用户** |

**副作用要注意**：SWR 意味着**改完文章后最多 1 小时内线上还是旧内容**。对内容站可以接受；若要即时生效，发布时主动 invalidate。

### 5.4 后台发布链路改造

现在的链路是：**后台 → GitHub raw → `src/data/posts.json` → 构建 → 上线**。

迁到 D1/R2 后有两种选择：

| 方案 | 做法 | 优点 | 缺点 |
|---|---|---|---|
| **A. 直连 D1/R2** | 后台改为调 Worker API（`/api/admin/save`） | 秒级生效，不用构建 | 要做鉴权；要写 API |
| **B. 保留 GitHub** | 后台仍写 GitHub，构建时同步进 D1/R2 | 改动小，保留 Git 版本管理 | 新文章仍需构建才上线 |

**建议先做 B**（改动小、风险低），跑通后再评估要不要切 A。

方案 B 的同步脚本要点：

```js
// scripts/sync-to-d1.mjs —— 构建前运行
// 1. 读 src/data/posts.json
// 2. 比对 D1 中已有的 slug + updated_at，只同步变化的部分
// 3. 正文 blocks 写入 R2，路径 bodies/YYYY/MM/{slug}.json
// 4. 同时写纯文本版本 bodies/YYYY/MM/{slug}.txt（FTS 用）
// 5. 重建 FTS5 索引（只对新增/变更的行）
// 6. 更新 categories / tags / archives 计数
```

**D1 写额度提醒**：免费版每天 10 万行写。10 万篇全量导入是一次性动作（10 万行 = 一天额度全满），**必须分批**：

```sql
-- 每批 1000 篇，循环执行
-- 单次 SQL 写入超过几百 KB 会被拒绝
```

Cloudflare 文档明确：超过「几十行或几百 KB」的批量 UPDATE/DELETE 会超执行限制，需按 1000 行一批。

---

## 六、SEO 保障清单（迁移后逐条验收）

### 6.1 收录相关的硬性要求

| 项 | 要求 | 检查方法 |
|---|---|---|
| **首遍 HTML 完整** | Worker 返回的响应体包含完整正文 + 标题 + 内链 | `curl -s <url> \| grep "正文关键词"` |
| **不依赖 JS 出正文** | 禁用 JS 后正文仍在 | Chrome DevTools → Settings → 禁用 JS |
| **canonical 指向自身** | 每页有 `<link rel="canonical">`，指向绝对 URL | `grep canonical` |
| **分页页 canonical 指向自己** | `/blog/page/2` 的 canonical 是它自己，**不是**第一页 | 逐页检查 |
| **JSON-LD 完整** | BlogPosting 结构化数据完整，含 datePublished / author / image | `grep application/ld+json` |
| **404 真的返回 404** | 不存在的 slug 返回 404 状态码，不是 200 | `curl -o /dev/null -w "%{http_code}"` |
| **重定向不降权** | 旧地址 301 到新地址（`_redirects` 已有 21 条） | `curl -I` 看 301 |
| **sitemap 覆盖全部文章** | 含预渲染 + SSR 的所有 URL | 比对 D1 的 slug 数 |
| **不索引后台** | `/admin` 不在 sitemap，且有 `noindex` | 已有 filter 逻辑，SSR 后需复查 |

### 6.2 sitemap 的特殊处理

现在 `@astrojs/sitemap` 在构建期生成 `/sitemap-index.xml` + `/sitemap-0.xml`，按 5 万 URL 分片。

**问题**：混合渲染下，SSR 的长尾文章不在构建期的路由表里，sitemap 会**漏掉它们**。

**解法（推荐）**：sitemap 改为 **SSR 端点**，从 D1 查全部 slug 生成：

```ts
// src/pages/sitemap.xml.ts
export const prerender = false;   // 改为按需渲染

export const GET: APIRoute = async ({ site }) => {
  const rows = await env.DB.prepare(
    'SELECT slug, published_at FROM posts WHERE status = ? ORDER BY published_at DESC'
  ).bind('published').all();

  const base = site ?? new URL('https://example.com');
  const urls = rows.results.map(r =>
    `  <url><loc>${new URL(`/blog/${r.slug}`, base).href}</loc>` +
    `<lastmod>${r.published_at}</lastmod></url>`
  ).join('\n');

  // 10 万 URL 约 12MB，超过单文件 50MB/5万 URL 的限制 → 必须分片
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>`,
    { headers: { 'Content-Type': 'application/xml', 'Cache-Control': 'public, max-age=3600, s-maxage=86400' } }
  );
};
```

⚠️ **10 万 URL 必须分片**：Google 官方限制单文件 5 万 URL / 50MB 未压缩。

**分片数怎么算**（`@astrojs/sitemap` 源码 `write-sitemap-chunk.js` 默认 `limit = 5e4`，与 Google 上限一致）：

| 文章数 | 需要的分片文件 |
|---|---|
| 15,000 | **1 个**（`sitemap-0.xml`） |
| 50,000 | 1 个（刚好卡满） |
| 100,000 | **2 个**（`sitemap-0.xml` + `sitemap-1.xml`） |

正确做法是生成 `sitemap-index.xml` + 若干 `sitemap-N.xml`，索引里列出全部分片。

> 注：不是 3 个。早期版本文档里写的「45000 分片 / 3 个分片」有误，已修正。

⚠️ **别忘了 sitemap 也要缓存**：Googlebot 抓 sitemap 是集中时段的高并发请求，不缓存很容易撞 Worker 请求额度。

### 6.3 Googlebot 与 Cloudflare 的连带风险（**与 SSR 无关，现在就该查**）

Cloudflare 在 **2026-09-15** 改了 AI 爬虫策略，有一个反直觉的连带效应：

> **Googlebot 是「多用途爬虫」**（同时服务 Search、AI Overviews、AI Mode），**按最严规则处理**。
> 如果在 Cloudflare 后台开了「Block AI bots」（旧开关）或在新菜单里挡了 **Training** 类，**Googlebot 会跟着一起被挡，搜索收录直接归零**。

**检查方法**：Cloudflare 后台 → 你的域名 → Security → Settings → **Configure AI bot policies** → 确认 **Search = Allow**。

> 注意：`workers.dev` 域名不受你自己域名的 zone 设置控制（zone 设置只管自有域名）。你的正式域名（如 `zbp.30blog.cc`）在 Cloudflare 上，那边的设置才起作用。

**另外两条与 Worker 相关的**：
- **Bot Fight Mode** 无法用 WAF 自定义规则跳过。若它 challenge 了爬虫，爬虫过不去 → 必须关闭，或改用 Super Bot Fight Mode（支持 skip 规则）。
- **Under Attack 模式** 会 challenge 所有访客，爬虫同样过不了。

### 6.4 缓存与收录的平衡

| 路由类型 | 建议 Cache-Control | 理由 |
|---|---|---|
| 预渲染静态页 | `public, max-age=0, s-maxage=86400` | 已在 CDN，不归 Worker 管 |
| SSR 文章页 | `public, max-age=300, s-maxage=3600, stale-while-revalidate=86400` | 兼顾新鲜度与 CPU |
| SSR 列表页 | `public, max-age=300, s-maxage=3600` | 同上 |
| sitemap / RSS | `public, max-age=3600, s-maxage=86400` | 抓取集中，必须缓存 |
| `/admin/*` | `no-store` | 本地工具，绝不能缓存 |

**关键点**：SSR 页一定要带 `stale-while-revalidate`。这让**内容更新时不会阻塞用户**，也不需要为每篇文章做精确 purge。

---

## 七、分阶段实施计划

### 阶段 0：现在（0–1 万篇）—— 不动架构

| 动作 | 说明 |
|---|---|
| 保持 `output: 'static'` | 现有 59 页构建 8.5 秒，远未到瓶颈 |
| 检查 Cloudflare AI bot policies | **今天就做**，5 分钟 |
| 搜索准备 | 逼近 5000 篇时把 `/search-index.json` 换成 Pagefind |
| 监控构建时间 | 构建超过 2 分钟时开始考虑阶段 1 |

**触发阶段 1 的信号**：构建时间 > 2 分钟，或文章数 > 5000，或搜索索引文件 > 5MB。

### 阶段 1：搭好 SSR 骨架（不改内容源）

**目标**：证明 SSR 链路可用，同时**线上行为完全不变**。

| 步 | 动作 | 验收 |
|---|---|---|
| 1.1 | 装 `@astrojs/cloudflare`，`astro.config.mjs` 加 `adapter: cloudflare()` | `pnpm build` 通过，产物结构变成 `dist/_worker.js` + `dist/` |
| 1.2 | `wrangler.jsonc` 加 `main`、`assets.not_found_handling`；**不要**加顶层 `cache.enabled` | `wrangler dev` 正常 |
| 1.3 | 加 `src/lib/db.ts`（建表 + 空实现），`wrangler d1 create` | D1 面板能看到库和表 |
| 1.4 | 把 `src/content/blog.ts` 的同步导出改成 async（**数据源暂不换**，仍读 `posts.json`） | 预渲染路由行为不变，构建产物与改造前一致 |
| 1.5 | 挑一个低风险路由做 SSR 试点（如 `/archive/[month]`），加 `export const prerender = false` | 该路由仍返回完整 HTML |
| 1.6 | **对比测试**：同一个 slug，预渲染版 vs SSR 版，diff 关键字段 | HTML 结构、JSON-LD、canonical 完全一致 |

> ⚠️ 1.4 是最耗时的一步：`src/content/blog.ts` 有 30+ 个导出，`sections/` 下 20+ 个组件都从它取数。**建议分批改**：先加 async 包装层保持接口不变，再逐个迁移。

### 阶段 2：内容入 D1/R2

| 步 | 动作 | 验收 |
|---|---|---|
| 2.1 | 写 `scripts/sync-to-d1.mjs`：读 `posts.json` → 写 D1 + R2 | 14 篇全部入库，`wrangler d1 execute` 能查到 |
| 2.2 | 重建分类/标签/归档计数表 | 计数与 `blog.ts` 算出的完全一致 |
| 2.3 | 建 FTS5 表，灌入 14 篇正文 | `SELECT * FROM posts_fts WHERE posts_fts MATCH '营销'` 有结果 |
| 2.4 | **建 FTS 触发器或同步脚本**，保证正文变更时索引同步 | 改一篇 → 索引同步更新 |
| 2.5 | 写 `/api/search` 端点走 FTS5 | 搜「汉字」命中 `/blog/9999`（沿用现有验证用例） |

### 阶段 3：切换渲染模式

| 步 | 动作 | 验收 |
|---|---|---|
| 3.1 | `/blog/[slug]` 改为「热点预渲染 + 其余 SSR」 | 冷门 slug 能正常渲染出完整 HTML |
| 3.2 | `/tag/*` 全部改 SSR | 标签页正常 |
| 3.3 | `/search-index.json` 换 Pagefind 或改走 `/api/search` | 搜索可用 |
| 3.4 | sitemap 改 SSR 端点 + 分片 | sitemap URL 数 == D1 文章数 |
| 3.5 | RSS 保持预渲染，验证新增文章后 1 小时内出现 | 手工改一篇验证 |

### 阶段 4：后台与运维

| 步 | 动作 | 验收 |
|---|---|---|
| 4.1 | 后台加 D1 直写能力（方案 A），或保留 GitHub 同步（方案 B） | 新文章能进库 |
| 4.2 | 加 Cloudflare 请求额度 / CPU 超限监控告警 | 撞限额前收到通知 |
| 4.3 | 评估是否升级 Workers Paid（$5/月） | 单库 10GB、CPU 5 分钟、请求 1000 万/月 |
| 4.4 | 建立 D1 备份（Time Travel 免费版保留 7 天） | 能回滚 |

---

## 八、风险与回滚

| 风险 | 概率 | 影响 | 缓解 |
|---|---|---|---|
| SSR 页面 CPU 超限 → 503 | **高** | Googlebot 拿到错误页，抓取频率下降 | Cache API 命中时跳过渲染，CPU ≈1ms；必要时升 Paid（30 秒/次） |
| 预渲染与 SSR 输出不一致 | 中 | 同模板两种内容，SEO 信号混乱 | §3.2 的对比测试，作为阶段 1 验收项 |
| `run_worker_first: true` 白烧额度 | 中 | 每天 10 万请求额度被图片/CSS 吃光 | 用数组模式；部署后查 Cloudflare 请求量曲线 |
| 顶层 `cache.enabled` 让静态资源计费 | 中 | 图片流量挤占额度池，超限返回 429 | **不开顶层 cache**；用 Cache API 手动缓存（§5.3） |
| D1 深分页/实时 COUNT 烧穿行读 | 中 | 免费版查询直接失败（2026-09 起） | keyset 分页 + 预计算计数表（§4.4） |
| sitemap 漏掉 SSR 长尾文章 | 中 | 长尾文章不被发现 | sitemap 改从 D1 查 |
| D1 写入超限额（10 万行/天） | 中 | 导入中断 | 分批 1000 行；跨天完成 |
| FTS5 中文召回差 | 中 | 搜索体验差 | 改 `trigram` 分词器 |
| 后台改造引入鉴权漏洞 | 低 | 内容被篡改 | 后台不迁 D1（保持方案 B）可完全规避 |
| Astro adapter 版本不兼容 | 低 | 构建失败 | 锁死版本，CI 里 `astro check` |

### 回滚方案

改造是**增量可回退**的：

1. **数据层**：D1/R2 是新增的，不动 `posts.json`（它始终是本地真相源）
2. **渲染层**：每个路由的 `prerender` 是独立开关，改回 `true` 即恢复预渲染
3. **配置层**：`wrangler.jsonc` 改动是纯增量
4. **发布**：Cloudflare Workers 有版本历史和回滚（`wrangler rollback`）

**最坏情况**：SSR 全线出问题 → 把所有路由改回 `prerender = true`，删掉 `main` 字段，退回纯静态部署，**数据一行都不用动**。

---

## 九、成本核算

### 免费额度够不够（10 万篇）

**先说结论：10 万篇在 Workers Paid（$5/月）下完全够用，且余量很大。免费版能不能撑，取决于日 PV，而不是文章数。**

#### 各项资源核算

| 资源 | 免费额度 | 10 万篇预估用量 | 免费版够不够 |
|---|---|---|---|
| **Workers 请求** | 10 万/天 | 静态资源**免费无限**（不开顶层 cache）；只有 SSR 长尾页计数 | ⚠️ 日 PV > 10 万必超 |
| **Workers CPU** | 10ms/次 | Cache API 命中 ≈ 1ms；未命中时 SSR 约 10–20ms | ⚠️ 必须靠 Cache API 兜底 |
| **Workers 静态文件** | 2 万/版本（付费 10 万） | 只预渲染热点 ~2000 篇 | ✅ 余量充足 |
| **D1 行读** | 500 万/天 | keyset 分页下约 20 行/请求 → 日 PV 1 万时约 20 万行 | ✅ 日 PV 10 万时约 200 万行，仍够 |
| **D1 行写** | 10 万/天 | 日常发布 ~50 行/天；批量导入分批 ≤1000 行/次 | ✅ |
| **D1 存储** | 500MB/库（付费 10GB） | ~190MB（不含正文） | ✅ 偏紧，付费版无压力 |
| **R2 存储** | 10 GB | 正文 + 纯文本 ~490MB | ✅ |
| **R2 读** | 1000 万/月 | 缓存未命中时约 30 万/月 | ✅ |
| **构建时间** | 20 分钟 | 只构建热点页，~30 秒 | ✅ |

#### 免费版能不能扛 10 万篇：取决于日 PV

关键认知：**静态资源（图片/CSS/JS）在不开顶层 Workers Cache 时是免费无限的**，只有 SSR 长尾页计入 10 万请求/天。而混合渲染把 2000 篇热点做成静态文件，这部分流量**完全不消耗额度**。

| 日 PV | SSR 占比（长尾页） | 计入额度的请求 | 免费版 | Workers Paid |
|---|---|---|---|---|
| 1 万 | 40% | 4000/天 | ✅ 余量 25 倍 | $5/月 |
| 5 万 | 40% | 2 万/天 | ✅ 余量 5 倍 | $5/月 |
| **10 万** | 40% | **4 万/天** | ⚠️ 余量 2.5 倍 | $5/月 |
| 20 万 | 40% | 8 万/天 | ❌ 逼近上限 | $5/月 |
| 30 万+ | 40% | 12 万/天 | ❌ **超限返回 429** | $5/月，超出 $0.30/百万 |

**10 万篇文章 + 日 PV 3 万以内 → 免费版可行；超过 3 万 PV → 上 $5/月。**

$5/月换来的东西：
- 请求额度 10 万/天 → **1000 万/月**（约 33 万/天）
- CPU 上限 10ms/次 → **30 秒/次**（300 倍余量，SSR 超时风险归零）
- D1 单库 500MB → **10GB**，读副本可用（p75 TTFB 降 41%）
- D1 行读 500 万/天 → **250 亿/月**

按日 PV 10 万算，Workers Paid 的实际账单：1000 万请求/月已包含，**实际成本就是 $5/月**。

#### 什么时候需要付钱

| 触发条件 | 建议 |
|---|---|
| 日 PV > 3 万 | Workers Paid（$5/月）——**这是 10 万篇规模下最现实的触发点** |
| D1 逼近 400MB | Workers Paid（单库 10GB） |
| SSR 仍频繁撞 10ms CPU | 升级后 CPU 上限 30 秒，直接解决 |
| 需要多环境（预览/生产分离） | Workers Paid |

---

## 十、给当前阶段的行动建议

**现在不用改架构。** 但有三件事值得现在做：

1. **今天**：查 Cloudflare 的 AI bot policies，确认 Search = Allow（5 分钟，零风险，防止收录归零）
2. **有闲时**：在 `docs/` 留这份文档，等文章到 1 万篇时按 §7 的阶段 1 逐步执行
3. **5000 篇时**：换 Pagefind 搜索（这一步不需要 D1，纯静态就能做）

**触发改造的判断标准**（满足任意一条就启动阶段 1）：

- `pnpm build` 耗时 > 2 分钟
- 文章数 > 8000
- Workers 静态文件数 > 15000（距 2 万上限只剩 5000 个余量）
- `src/data/posts.json` > 10MB（GitHub raw 写入变慢、后台编辑卡顿）

---

## 附录：相关平台限额速查（2026-12 核对）

| 项目 | 免费版 | 付费版（$5/月起） |
|---|---|---|
| Workers 静态文件 / 版本 | 20,000 | 100,000 |
| Workers 请求 | 100,000/天 | 1000 万/月 |
| Workers CPU / 请求 | 10 ms | 默认 30 秒，最大 5 分钟 |
| Workers 内存 / isolate | 128 MB | 128 MB |
| Workers 单次请求子请求数 | 50 | 1000 |
| D1 单库大小 | 500 MB | 10 GB |
| D1 账号总存储 | 5 GB | 1 TB |
| D1 行读 / 行写 | 500 万/天, 10 万/天 | 250 亿/月, 5000 万/月 |
| D1 库数量 | 10 | 100 万 |
| R2 存储 | 10 GB | $0.015/GB |
| R2 读（Class B）/ 写（Class A） | 1000 万/月, 100 万/月 | $0.36/百万, $4.50/百万 |
| R2 出口流量 | 免费 | 免费 |
| Pages 构建超时 | 20 分钟 | 20 分钟 |

> 链接：Workers 限额 https://developers.cloudflare.com/workers/about/limits
> D1 限额 https://developers.cloudflare.com/d1/platform/limits
> Workers 定价（含缓存计费脚注）https://developers.cloudflare.com/workers/platform/pricing/
> Workers 静态资源计费与限额 https://developers.cloudflare.com/workers/static-assets/billing-and-limitations
> Workers Cache 配置 https://developers.cloudflare.com/workers/cache/configuration/
> Workers Cache 官方博客 https://blog.cloudflare.com/zh-cn/workers-cache/
> D1 读副本实测数据 http://tanstackship.com/zh/blog/cloudflare-d1-read-replicas-seo-crawler-traffic-2026
> Astro 7 路由缓存 https://docs.astro.build/en/guides/caching/
> @astrojs/cloudflare https://docs.astro.build/en/guides/integrations-guide/cloudflare/

---

## 附录二：配套代码文件（本方案已实现）

本方案对应的**可执行代码已经写好并提交**，当前不启用（线上仍是纯静态，行为完全不变）。
到 8000 篇时按 `docs/10万篇配置指南.md` 逐步启用即可。

| 文件 | 作用 |
|---|---|
| `wrangler.10w.jsonc` | 10 万篇规模的 wrangler 配置模板（含三个坑的注释） |
| `migrations/0001_init.sql` | D1 建表脚本，含 keyset 分页所需索引 |
| `src/lib/db.ts` | D1/R2 数据访问层：keyset 游标分页、预计算计数、FTS5 搜索 |
| `src/middleware.ts` | Cache API 缓存中间件（不开顶层 Workers Cache） |
| `scripts/sync-to-d1.mjs` | posts.json → D1/R2 迁移脚本（slug 与站点完全一致） |
| `docs/10万篇配置指南.md` | 按序执行的操作手册，每步带验收标准 |

**已做的本地验证**（用 Python sqlite3 + EXPLAIN QUERY PLAN）：

- 建表脚本执行通过，6 个索引全部建立
- keyset 分页走索引 seek：`SEARCH posts USING INDEX idx_posts_cat_pub (category_slug=? AND (published_at,slug)<(?,?))`
- OFFSET 版本对比：游标条件无法用于 seek，会顺序推进 → 印证必须用 keyset
- 标签页查询消除 `USE TEMP B-TREE FOR ORDER BY`（新增 `post_tag_index` 排序索引表）
- 预计算计数表比实时 `COUNT(*)` 快 10 倍
- 迁移脚本生成的 slug 与站点 `resolveSlugs()` 完全一致（汉字 → han-zi）
