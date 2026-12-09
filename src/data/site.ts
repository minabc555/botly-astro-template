// Site-wide settings: brand, navigation, footer and contact. Edit them here once;
// the header, footer and SEO head read this file.
import { categories } from '../content/blog';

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
  copyright: 'Copyright © 2026 Botly, Inc. Every right is reserved.',
  /** Legal links under the copyright line; add your terms and privacy pages here. */
  legal: [] as NavLink[],
  /** ICP备案号；国内备案的硬性要求，填了才会显示。 */
  icp: { number: '', href: 'https://beian.miit.gov.cn/' },
  /** 公安备案号与备案图标；填了才会显示。 */
  police: { number: '', href: '' },
  wordmark: 'Botly',
};

