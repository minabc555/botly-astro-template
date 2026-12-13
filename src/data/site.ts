// Site-wide settings: brand, navigation, footer and contact. Edit them here once;
// the header, footer and SEO head read this file.
import { categories } from '../content/blog';
import siteSettings from './site-settings.json';

/**
 * Settings the admin panel can change at runtime.
 *
 * They live in their own JSON file (src/data/site-settings.json) so the panel
 * can rewrite them without touching this module. The groups mirror the
 * San_NewMedia theme's own settings pages (基本 / SEO / 首页 / 文章 / 广告 /
 * 幻灯片 / 精品推荐), so migrating between the two is a field-by-field job.
 */
export const editableSettings = {
  basic: {
    logo: siteSettings.basic?.logo ?? '/zblog/img/logo.png',
    nightLogo: siteSettings.basic?.nightLogo ?? '/zblog/img/nightlogo.png',
    tLogin: siteSettings.basic?.tLogin ?? '',
    tManage: siteSettings.basic?.tManage ?? '',
    color: siteSettings.basic?.color ?? '#216de8',
    fixedNav: siteSettings.basic?.fixedNav ?? '',
    lazy: siteSettings.basic?.lazy ?? '',
    ajaxLoad: siteSettings.basic?.ajaxLoad ?? '',
    thumbsNo: siteSettings.basic?.thumbsNo ?? '',
    tongji: siteSettings.basic?.tongji ?? '',
    beian: siteSettings.basic?.beian ?? '',
  },
  seo: {
    enabled: siteSettings.seo?.enabled ?? '1',
    separator: siteSettings.seo?.separator ?? ' - ',
    titleHome: siteSettings.seo?.titleHome ?? '%name% - %subname%',
    titleCat: siteSettings.seo?.titleCat ?? '%catname% - %name%',
    titleArticle: siteSettings.seo?.titleArticle ?? '%articletitle% - %catname% - %name%',
    titlePage: siteSettings.seo?.titlePage ?? '%articletitle% - %name%',
    titleTag: siteSettings.seo?.titleTag ?? '%tagname% - %name%',
    titleOther: siteSettings.seo?.titleOther ?? '%title% - %name%',
    homepageTitle: siteSettings.seo?.homepageTitle ?? '',
    homepageKeywords: siteSettings.seo?.homepageKeywords ?? '',
    homepageDescription: siteSettings.seo?.homepageDescription ?? '',
  },
  home: {
    slide: siteSettings.home?.slide ?? '1',
    slideRecommend: siteSettings.home?.slideRecommend ?? '',
    noticeTitle: siteSettings.home?.noticeTitle ?? '',
    noticeText: siteSettings.home?.noticeText ?? '',
    links: siteSettings.home?.links ?? '1',
  },
  post: {
    author: siteSettings.post?.author ?? '1',
    authorImg: siteSettings.post?.authorImg ?? '',
    authorAvatar: siteSettings.post?.authorAvatar ?? '',
    authorOn: siteSettings.post?.authorOn ?? '',
    categoryOn: siteSettings.post?.categoryOn ?? '',
    timeOn: siteSettings.post?.timeOn ?? '',
    viewNumsOn: siteSettings.post?.viewNumsOn ?? '',
    editBtn: siteSettings.post?.editBtn ?? '',
    prevNext: siteSettings.post?.prevNext ?? '1',
    copyright: siteSettings.post?.copyright ?? '1',
    copyrightText: siteSettings.post?.copyrightText ?? '',
    related: siteSettings.post?.related ?? '1',
  },
  ad: {
    listTopOn: siteSettings.ad?.listTopOn ?? '',
    listTopCode: siteSettings.ad?.listTopCode ?? '',
    listBottomOn: siteSettings.ad?.listBottomOn ?? '',
    listBottomCode: siteSettings.ad?.listBottomCode ?? '',
    articleTopOn: siteSettings.ad?.articleTopOn ?? '',
    articleTopCode: siteSettings.ad?.articleTopCode ?? '',
    articleBottomOn: siteSettings.ad?.articleBottomOn ?? '',
    articleBottomCode: siteSettings.ad?.articleBottomCode ?? '',
  },
  slides: siteSettings.slides ?? [],
  featured: {
    enabled: siteSettings.featured?.enabled ?? '',
    count: siteSettings.featured?.count ?? '4',
  },
  /** Copyright line printed in the footer. */
  footerCopyright: siteSettings.footerCopyright ?? 'Copyright © 2026 Botly',
};

/** Convenience shortcuts for the values used in more than one place. */
export const siteColor = editableSettings.basic.color;
export const siteNotice = editableSettings.home.noticeText;
export const sitePostCopyright = editableSettings.post.copyrightText;
export const siteSeparator = editableSettings.seo.separator;

/**
 * Build a page title from a template, the way the San_NewMedia theme does.
 *
 * The template uses placeholders: %name% (site name), %subname% (tagline),
 * %catname% (category), %articletitle% (article title), %tagname% (tag),
 * %title% (anything else). The separator between parts comes from the SEO
 * settings, so changing it there changes every page title at once.
 */
export function buildTitle(template: string, vars: Record<string, string> = {}): string {
  const sep = siteSeparator;
  const values: Record<string, string> = {
    name: site.name,
    subname: site.tagline,
    ...vars,
  };
  return template
    .split(sep)
    .map((part) => part.replace(/%(\w+)%/g, (m, key) => (key in values ? values[key] : m)).trim())
    .filter(Boolean)
    .join(sep);
}

/** Title rules per page kind, read from the SEO settings. */
export const titleRules = {
  home: editableSettings.seo.titleHome,
  category: editableSettings.seo.titleCat,
  article: editableSettings.seo.titleArticle,
  page: editableSettings.seo.titlePage,
  tag: editableSettings.seo.titleTag,
  other: editableSettings.seo.titleOther,
};

export const site = {
  name: 'Botly',
  /** Short line used in the home page <title>; empty uses the name alone. */
  tagline: '技术教程 · 行业观察 · 可复用方案',
  description:
    '一个把实战经验写清楚的内容站：技术教程、行业观察与可复用的方案，按分类、标签和月份归档。',
  /** BCP 47 language tag for <html lang> and og:locale. */
  locale: 'zh-CN',
  /** <meta name="theme-color">; keep it equal to --color-bg in src/styles/theme.css. */
  themeColor: '#ffffff',
  /** Default social image (1200×630) in public/. null omits og:image. */
  ogImage: '/og-default.png' as string | null,
  /** Smooth (Lenis) scrolling on pointer devices. Off for reduced motion. */
  smoothScroll: true,
  email: 'hello@example.com',
  /**
   * 统计脚本（一整段 HTML，默认空）。
   *
   * 自托管的 Umami 之类最省心：访问数据留在自己的服务器上，不经过第三方。
   * 填入的内容会被原样注入到 <head>，所以只写自己信任的脚本。
   */
  analytics: '' as string,
} as const;

export interface NavLink {
  label: string;
  href: string;
}

/** Header: the "All Pages" menu (three columns), the plain links and the button. */
export const header = {
  homeHref: '/',
  menu: {
    label: '全部页面',
    columns: [
      [
        { label: '首页', href: '/' },
        { label: '全部文章', href: '/blog' },
        { label: '归档', href: '/archive/' },
      ],
      // The categories come from the articles themselves, so a new category in
      // the admin panel shows up in the navigation without a second edit.
      ...[0, 1, 2].map((group) =>
        categories.slice(group * 3, group * 3 + 3).map((category) => ({
          label: category.name,
          href: `/category/${category.slug}`,
        })),
      ),
      [
        { label: '产品介绍', href: '/product' },
        { label: '案例', href: '/case-study' },
        { label: '定价', href: '/pricing' },
      ],
    ] satisfies NavLink[][],
  },
  links: [
    { label: '归档', href: '/archive/' },
    { label: '分类', href: '/#categories' },
    { label: '产品', href: '/product' },
  ] satisfies NavLink[],
  cta: { label: '联系我们', href: '/product#contact' } satisfies NavLink,
};

/** Footer: blurb, email, link columns, legal links and the large wordmark (the giant name; empty hides it). */
export const footer = {
  blurb: '一个把实战经验写清楚的内容站：技术教程、行业观察与可复用的方案。',
  email: site.email,
  columns: [
    {
      title: '内容',
      links: [
        { label: '全部文章', href: '/blog' },
        { label: '按月归档', href: '/archive/' },
        { label: '产品介绍', href: '/product' },
      ],
    },
    {
      title: '分类',
      links: categories.slice(0, 5).map((category) => ({
        label: category.name,
        href: `/category/${category.slug}`,
      })),
    },
    {
      title: '关于',
      links: [
        { label: '案例', href: '/case-study' },
        { label: '定价', href: '/pricing' },
        { label: '联系我们', href: '/product#contact' },
      ],
    },
  ],
  copyright: editableSettings.footerCopyright,
  /** Legal links under the copyright line; add your terms and privacy pages here. */
  legal: [] as NavLink[],
  /** ICP备案号；国内备案的硬性要求，填了才会显示。 */
  icp: { number: '', href: 'https://beian.miit.gov.cn/' },
  /** 公安备案号与备案图标；填了才会显示。 */
  police: { number: '', href: '' },
  wordmark: 'Botly',
};

