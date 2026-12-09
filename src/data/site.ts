// Site-wide settings: brand, navigation, footer and contact. Edit them here once;
// the header, footer and SEO head read this file.
export const site = {
  name: 'Botly',
  /** Short line used in the home page <title>; empty uses the name alone. */
  tagline: 'Marketing automation that runs itself',
  description:
    'Botly is a marketing automation platform: email campaigns, lead scoring, CRM sync and social scheduling in one calm workspace.',
  /** BCP 47 language tag for <html lang> and og:locale. */
  locale: 'en',
  /** <meta name="theme-color">; keep it equal to --color-bg in src/styles/theme.css. */
  themeColor: '#ffffff',
  /** Default social image (1200×630) in public/. null omits og:image. */
  ogImage: '/og-default.png' as string | null,
  /** Smooth (Lenis) scrolling on pointer devices. Off for reduced motion. */
  smoothScroll: true,
  email: 'hello@example.com',
} as const;

export interface NavLink {
  label: string;
  href: string;
}

/** Header: the "All Pages" menu (three columns), the plain links and the button. */
export const header = {
  homeHref: '/',
  menu: {
    label: 'All Pages',
    columns: [
      [
        { label: 'Homepage', href: '/' },
        { label: 'Pricing', href: '/pricing' },
        { label: 'Contact', href: '/#contact' },
      ],
      [
        { label: 'Case Studies', href: '/case-study' },
        { label: 'Case Study Details', href: '/case-study/brightpath-automated-workflows' },
      ],
      [
        { label: 'Blog', href: '/blog' },
        { label: 'Blog Details', href: '/blog/making-marketing-automation-work' },
      ],
    ] satisfies NavLink[][],
  },
  links: [
    { label: 'Core Features', href: '/#features' },
    { label: '你是谁', href: '/pricing' },
    { label: 'Contact', href: '/#contact' },
  ] satisfies NavLink[],
  cta: { label: 'Start Free Trial', href: '/#contact' } satisfies NavLink,
};

/** Footer: blurb, email, link columns, legal links and the large wordmark (the giant name; empty hides it). */
export const footer = {
  blurb: 'Run every campaign on autopilot from one calm, connected marketing workspace.',
  email: site.email,
  columns: [
    {
      title: 'Features',
      links: [
        { label: 'Lead Tracking', href: '/#features' },
        { label: 'Email Campaigns', href: '/#solutions' },
        { label: 'CRM Connections', href: '/#solutions' },
        { label: 'Social Media Planning', href: '/#workflows' },
      ],
    },
    {
      title: 'Navigation',
      links: [
        { label: 'Case Studies', href: '/case-study' },
        { label: 'Pricing', href: '/pricing' },
        { label: 'Blog', href: '/blog' },
        { label: 'Contact', href: '/#contact' },
      ],
    },
    {
      title: 'Follow Us',
      links: [
        { label: 'Facebook', href: 'https://www.facebook.com' },
        { label: 'Instagram', href: 'https://www.instagram.com' },
        { label: 'Threads', href: 'https://www.threads.net' },
        { label: 'Pinterest', href: 'https://www.pinterest.com' },
      ],
    },
  ],
  copyright: 'Copyright © 2026 Botly, Inc. Every right is reserved.',
  /** Legal links under the copyright line; add your terms and privacy pages here. */
  legal: [] as NavLink[],
  wordmark: 'Botly',
};

