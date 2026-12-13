// Blog: posts, index copy and article page props.
import type { ComponentProps } from 'astro/types';
import { type Photo, covers, people, scenes, unsplash } from '../data/photos';
import type ArticleProse from '../sections/article-prose/ArticleProse.astro';
import type { Block } from '../sections/article-prose/content';
import type BlogFeatured from '../sections/blog-featured/BlogFeatured.astro';
import type BlogGrid from '../sections/blog-grid/BlogGrid.astro';
import type BlogSidebar from '../sections/blog-sidebar/BlogSidebar.astro';
import type PostHero from '../sections/post-hero/PostHero.astro';
import { pinyin } from 'pinyin-pro';
import postsData from '../data/posts.json';
import { uniqueHeadingIds } from '../utils/slug';

export interface PostAuthor {
  name: string;
  role: string;
  photo: Photo;
}

export interface BlogPost {
  slug: string;
  /** Title on cards. */
  title: string;
  /** The same title split into its two desktop lines for the article hero. */
  titleLines: string[];
  excerpt: string;
  /** Publish date as shown. */
  date: string;
  /** Publish date as an ISO 8601 string (timezone-independent). */
  publishedAt: string;
  cover: Photo;
  author: PostAuthor;
  /** Article body, in reading order. */
  blocks: Block[];
  /** Main category, shown on cards and used to group articles. */
  category: string;
  /** URL identifier of the category, e.g. "tutorial" -> /category/tutorial/. */
  categorySlug: string;
  /** Tags, shown on cards and collected into the tag list. */
  tags: string[];
  /** View count. Purely informational — it carries no SEO weight. */
  views: number;
  /** Comment count. Purely informational — it carries no SEO weight. */
  comments: number;
  /** Per-article settings written by the admin panel. */
  meta: PostMeta;
}

/** Sample author kept for other sections that import it. */
export const sampleAuthor: PostAuthor = { name: 'Ryan Mercer', role: 'Marketing Ops Lead', photo: people.glasses };

/** Shared intro paragraph (also opens the case studies). */
export const sampleIntro =
  'Marketing teams today juggle more channels, more data and more tools than ever before. With daily campaigns, shifting budgets and competing launches, a clear automation setup is what keeps the work moving without late nights. In this article, we look at why marketing automation matters and share practical steps for building flows that save time, cut busywork and help your whole team reach the targets it sets for itself each quarter.';

/** Shared pull quote (also used in the case studies). */
export const sampleQuote =
  'Teams that hand routine marketing tasks to automation get their time back for real thinking. The best campaigns start when people stop chasing spreadsheets and begin testing fresh ideas every week.';

/** Resolve a cover key (from covers or scenes) to a Photo. */
function resolveCover(key: string): Photo {
  return (covers as Record<string, Photo>)[key] ?? (scenes as Record<string, Photo>)[key] ?? covers.rocket;
}

/** Resolve an author photo key to a Photo. */
function resolvePhoto(key: string): Photo {
  return (people as Record<string, Photo>)[key] ?? people.glasses;
}

/**
 * Convert the display date ("09 Dec, 2026") to a Date.
 *
 * `new Date('09 Dec, 2026')` is parsed in the *build machine's* local timezone,
 * so the same article would land on a different day depending on where the
 * build ran (local machine vs Cloudflare's UTC builders). Parsing the parts by
 * hand and pinning noon UTC keeps the date identical everywhere, and noon
 * rather than midnight leaves a 12-hour margin on either side of the
 * date line.
 */
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export function postDate(post: { date: string }): Date {
  const match = post.date.match(/(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s*,?\s*(\d{4})/);
  if (!match) return new Date(post.date);
  const day = Number(match[1]);
  const month = MONTHS.indexOf(match[2].toLowerCase());
  const year = Number(match[3]);
  if (month < 0 || Number.isNaN(day) || Number.isNaN(year)) return new Date(post.date);
  return new Date(Date.UTC(year, month, day, 12, 0, 0));
}

/** The post's publish date as an ISO 8601 string, for feeds and sitemaps. */
export function postDateISO(post: { date: string }): string {
  return postDate(post).toISOString();
}

/**
 * Per-article settings written by the admin panel.
 *
 * Every field is optional: articles created before the panel existed simply
 * have no `meta` key, and the defaults below keep templates from having to
 * guard every access.
 */
export interface PostMeta {
  /** Title shown in the homepage slider; empty means the article is not featured. */
  slide?: string;
  /** '1' when the article should appear in the related-posts slot. */
  recommend?: string;
  /** Ad slot this article belongs to, e.g. "index_top". Empty means none. */
  adslot?: string;
  /** Thumbnail URL for list pages; falls back to the first image in the body. */
  listimg?: string;
  /** Card style variant, e.g. "am_style_2". */
  style?: string;
  /** '1' hides the related-posts block for this article. */
  hideRelated?: string;
  /** Free-form note for the author. */
  extra?: string;
  /** SEO overrides for this single article. */
  seoTitle?: string;
  seoDescription?: string;
  seoKeywords?: string;
}

/**
 * The shape of one article in src/data/posts.json.
 *
 * The file is written by the admin panel, so the newer fields (category,
 * tags, counters) may be missing on articles created before they existed.
 * Typing them as optional here keeps the defaults in `posts` meaningful
 * instead of a type error.
 */
interface RawPost {
  slug: string;
  title: string;
  titleLines: string[];
  excerpt: string;
  date: string;
  cover: string;
  author: { name: string; role: string; photo: string };
  status?: string;
  category?: string;
  categorySlug?: string;
  tags?: string[];
  views?: number;
  comments?: number;
  meta?: PostMeta;
  blocks: Block[];
}

/** Only public posts are published; drafts (status: 'draft') stay hidden. */
const rawPosts = (postsData.posts as unknown as RawPost[]).filter((p) => p.status !== 'draft');

/** The category of an article, falling back for the ones that have none. */
function categoryName(post: RawPost): string {
  return post.category ?? '未分类';
}

/**
 * The slug of every category name in use.
 *
 * It is the one the author pinned by hand ("zhishi"), or derived from the
 * name when they left it blank. All articles of one category share the same
 * address, so this is resolved once for the whole site rather than per
 * article.
 */
const categorySlugs = resolveSlugs(
  rawPosts.map((post) => ({ name: categoryName(post), explicit: post.categorySlug ?? '' })),
);

/** The slug of every tag name in use. */
const tagSlugs = resolveSlugs(
  rawPosts.flatMap((post) => (post.tags ?? []).map((name) => ({ name, explicit: '' }))),
);

/** All posts, newest first. The first one is the featured post on /blog. */
export const posts: BlogPost[] = rawPosts.map((p) => ({
  slug: p.slug,
  title: p.title,
  titleLines: p.titleLines,
  excerpt: p.excerpt,
  date: p.date,
  publishedAt: postDateISO(p),
  cover: resolveCover(p.cover),
  author: { name: p.author.name, role: p.author.role, photo: resolvePhoto(p.author.photo) },
  blocks: p.blocks as Block[],
  // 新字段全部可选：老文章没有这些值时给出默认值，不需要回头补数据。
  category: categoryName(p),
  categorySlug: categorySlugs.get(categoryName(p)) ?? 'uncategorized',
  tags: p.tags ?? [],
  views: p.views ?? 0,
  comments: p.comments ?? 0,
  // 单篇设置：后台写入 meta，老文章没有时给空对象，模板里可直接读 post.meta.xxx
  meta: p.meta ?? {},
}));

/** Cover URL for a post at the given size. */
export function postCover(post: BlogPost, width: number, height: number): string {
  return unsplash(post.cover.id, width, height);
}

// ---------- 分类与标签 ----------

/** A category shown on cards and used to group articles. */
export interface CategoryInfo {
  /** Display name, e.g. "技术教程". */
  name: string;
  /** URL identifier, e.g. "tutorial" -> /category/tutorial/. */
  slug: string;
  /** How many articles carry this category. */
  count: number;
}

/** A tag, collected from every article that carries it. */
export interface TagInfo {
  name: string;
  slug: string;
  count: number;
}

/**
 * A short, stable hash used to build a URL slug for names that contain no
 * ASCII characters and cannot be transliterated (an emoji-only tag, say).
 */
function hashSlug(name: string): string {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/**
 * Turn a category or tag name into a URL slug.
 *
 * Chinese names are transliterated to pinyin ("汉字" -> "han-zi"): a URL built
 * from hash characters tells a crawler nothing, while pinyin carries the
 * keyword and matches how the categories were already named by hand
 * ("知识问答" -> "zhishi"). Latin names keep their own letters ("PHP" ->
 * "php"), and anything that cannot be transliterated falls back to a short
 * hash so it still gets a stable address.
 */
export function termSlug(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '';
  const parts = pinyin(trimmed, {
    toneType: 'none',
    type: 'array',
    nonZh: 'consecutive',
    // "ü" becomes "v" so the slug stays pure ASCII.
    v: true,
  });
  const slug = parts
    .map((part) => part.toLowerCase().replace(/[^a-z0-9]+/g, '-'))
    .join('-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 't' + hashSlug(trimmed);
}

/**
 * Give every category and tag name its own URL slug.
 *
 * Two different Chinese names can transliterate to the same pinyin ("知识"
 * and "知十" both become "zhi-shi"). The first name keeps the plain slug and
 * the next one gets a numeric suffix, so no two terms ever share a page.
 *
 * @param entries The names in use, each with the slug the author pinned by
 *   hand (empty when they left it blank).
 */
function resolveSlugs(entries: { name: string; explicit: string }[]): Map<string, string> {
  const used = new Set<string>();
  const result = new Map<string, string>();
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

/**
 * Every category in use, most articles first.
 *
 * The slug of a category is the one pinned by hand in the article ("zhishi"),
 * or derived from the name when the author left it blank.
 */
export const categories: CategoryInfo[] = (() => {
  const map = new Map<string, CategoryInfo>();
  for (const post of posts) {
    const slug = post.categorySlug;
    const existing = map.get(slug);
    if (existing) existing.count += 1;
    else map.set(slug, { name: post.category, slug, count: 1 });
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
})();

/** Every tag in use, most used first. */
export const tags: TagInfo[] = (() => {
  const map = new Map<string, TagInfo>();
  for (const post of posts) {
    for (const tag of post.tags) {
      const slug = tagSlugs.get(tag) ?? termSlug(tag);
      const existing = map.get(slug);
      if (existing) existing.count += 1;
      else map.set(slug, { name: tag, slug, count: 1 });
    }
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
})();

/** The articles of one category, newest first. */
export function postsByCategory(slug: string): BlogPost[] {
  return posts.filter((post) => post.categorySlug === slug);
}

/** The articles carrying one tag, newest first. */
export function postsByTag(slug: string): BlogPost[] {
  return posts.filter((post) => post.tags.some((tag) => tagSlugs.get(tag) === slug));
}

/**
 * The address of one tag, by its name.
 *
 * Links to a tag have to go through this, not through termSlug() directly:
 * two different tag names can produce the same pinyin, and only this knows
 * which of them got the plain slug and which got the suffix.
 */
export function tagSlug(name: string): string {
  return tagSlugs.get(name) ?? termSlug(name);
}

/** Articles shown per page on a category or tag page. */
export const TERM_POSTS_PER_PAGE = 12;

// ---------- 按月归档 ----------

/** One month of the archive. */
export interface ArchiveMonth {
  /** URL identifier, e.g. "2026-12" -> /archive/2026-12/. */
  key: string;
  /** Label as shown, e.g. "2026 年 12 月". */
  label: string;
  /** How many articles were published that month. */
  count: number;
}

/** The "YYYY-MM" key of a post, taken from its publish date. */
export function monthKey(post: { date: string }): string {
  const date = postDate(post);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** "2026-12" -> "2026 年 12 月". */
function monthLabel(key: string): string {
  const [year, month] = key.split('-');
  return `${year} 年 ${Number(month)} 月`;
}

/** Every month that has articles, newest first. */
export const archiveMonths: ArchiveMonth[] = (() => {
  const map = new Map<string, number>();
  for (const post of posts) {
    const key = monthKey(post);
    map.set(key, (map.get(key) ?? 0) + 1);
  }
  return [...map.entries()]
    .map(([key, count]) => ({ key, label: monthLabel(key), count }))
    .sort((a, b) => b.key.localeCompare(a.key));
})();

/** The articles of one month, newest first. */
export function postsByMonth(key: string): BlogPost[] {
  return posts.filter((post) => monthKey(post) === key);
}

/**
 * Split a list of articles into pages.
 *
 * The blog list needs this for the same reason: rendering every article into
 * one page produced a multi-megabyte HTML file that browsers could not open.
 */
export function paginate<T>(items: T[], perPage: number): T[][] {
  const pages: T[][] = [];
  for (let i = 0; i < items.length; i += perPage) {
    pages.push(items.slice(i, i + perPage));
  }
  return pages;
}
// Excerpts sized to wrap to two lines on desktop and phone.

// /blog page copy: the heading with the featured post and the recent posts grid.

const [featured, ...recent] = posts;

/**
 * Articles shown per page in the blog list.
 */
export const POSTS_PER_PAGE = 12;

/**
 * The post featured at the top of /blog (the newest one).
 *
 * The public repository ships an empty article list as a placeholder — the
 * real articles live in a private repository and are pulled in at build time.
 * Without this guard a placeholder build would fail on `featured.slug`.
 */
export const featuredPost = featured;

/**
 * The article grid is paginated. Rendering every article into one page made
 * /blog grow with the archive — a few thousand articles produced a multi-
 * megabyte HTML file that browsers could not open.
 */
export const paginatedPosts = (() => {
  const pages: (typeof posts)[] = [];
  for (let i = 0; i < recent.length; i += POSTS_PER_PAGE) {
    pages.push(recent.slice(i, i + POSTS_PER_PAGE));
  }
  return pages;
})();

/** Total number of list pages (at least one, even when there are no articles). */
export const totalPostPages = Math.max(1, paginatedPosts.length);

/** One grid card for a post. */
function gridPost(post: BlogPost) {
  return {
    href: `/blog/${post.slug}`,
    date: post.date,
    title: post.title,
    excerpt: post.excerpt,
    image: postCover(post, 1104, 680),
    imageAlt: post.cover.alt,
    category: post.category,
    categoryHref: `/category/${post.categorySlug}/`,
    tags: post.tags,
    authorName: post.author.name,
    authorPhoto: unsplash(post.author.photo.id, 64, 64),
    views: post.views,
    comments: post.comments,
  };
}

/** The same card props, for a list of posts on any page. */
export function gridPosts(list: BlogPost[]) {
  return list.map(gridPost);
}

/** The articles in the carousel on the home page: the five newest ones. */
export const homeCarousel = gridPosts(posts.slice(0, 5));

/** The articles listed on the home page: the newest twelve. */
export const homePosts = gridPosts(posts.slice(0, 12));

/** How many articles the whole site holds. */
export const totalPosts = posts.length;

/**
 * Props for the featured block on /blog.
 *
 * The public repository ships an empty article list as a placeholder — the
 * real articles live in a private repository and are pulled in at build time.
 * Without this fallback a placeholder build would fail on `featured.slug`.
 */
export const blogFeatured = {
  badge: 'Insights',
  title: 'News & Notes',
  post: featured
    ? {
        href: `/blog/${featured.slug}`,
        date: featured.date,
        title: featured.title,
        excerpt: featured.excerpt,
        image: postCover(featured, 1364, 746),
        imageAlt: featured.cover.alt,
      }
    : {
        href: '/blog',
        date: '',
        title: 'No articles yet',
        excerpt: 'Add articles to src/data/posts.json to feature one here.',
        image: '',
        imageAlt: '',
      },
} satisfies ComponentProps<typeof BlogFeatured>;

/** Props for the article grid on /blog (page 1). */
export const blogGrid = {
  title: 'Recent Posts',
  posts: (paginatedPosts[0] ?? []).map(gridPost),
} satisfies ComponentProps<typeof BlogGrid>;

/** Props for the article grid on /blog/page/N. */
export function blogGridPage(page: number) {
  return {
    title: 'Recent Posts',
    posts: (paginatedPosts[page - 1] ?? []).map(gridPost),
  } satisfies ComponentProps<typeof BlogGrid>;
}

/** Props for the sidebar shown next to every article list. */
export const blogSidebar = {
  recent: gridPosts(posts.slice(0, 8)),
  categories,
  tags,
  archives: archiveMonths,
} satisfies ComponentProps<typeof BlogSidebar>;

// /blog/<slug> page copy, built from a post in blog-posts.ts.

/** Props for the article hero of one post. */
export function postHero(post: BlogPost) {
  return {
    dateLabel: 'Publish Date',
    date: post.date,
    title: post.titleLines,
    author: {
      name: post.author.name,
      role: post.author.role,
      photo: unsplash(post.author.photo.id, 128, 128),
      photoAlt: post.author.photo.alt,
    },
    image: postCover(post, 2032, 1000),
    imageAlt: post.cover.alt,
  } satisfies ComponentProps<typeof PostHero>;
}

/** Props for the article body of one post. */
export function postBody(post: BlogPost) {
  return { blocks: post.blocks, headingSize: 'sm' } satisfies ComponentProps<typeof ArticleProse>;
}

/**
 * The headings of one article, for the table of contents.
 *
 * The ids are generated with the same helper the article body uses, so the
 * links in the table of contents always point at an existing anchor.
 */
export function postToc(post: BlogPost): { id: string; text: string }[] {
  const headings = post.blocks.filter((block) => block.type === 'heading');
  const ids = uniqueHeadingIds(headings.map((block) => block.text));
  return headings.map((block, index) => ({ id: ids[index], text: block.text }));
}

/**
 * Articles related to the given one: the same category first, then articles
 * that share a tag. Used for the "相关推荐" block under an article.
 */
export function relatedPosts(post: BlogPost, limit = 4): BlogPost[] {
  const sameCategory = posts.filter(
    (other) => other.slug !== post.slug && other.categorySlug === post.categorySlug,
  );
  const sharedTag = posts.filter(
    (other) =>
      other.slug !== post.slug &&
      other.categorySlug !== post.categorySlug &&
      other.tags.some((tag) => post.tags.includes(tag)),
  );
  return [...sameCategory, ...sharedTag].slice(0, limit);
}
