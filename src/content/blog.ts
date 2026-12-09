// Blog: posts, index copy and article page props.
import type { ComponentProps } from 'astro/types';
import { type Photo, covers, people, scenes, unsplash } from '../data/photos';
import type ArticleProse from '../sections/article-prose/ArticleProse.astro';
import type { Block } from '../sections/article-prose/content';
import type BlogFeatured from '../sections/blog-featured/BlogFeatured.astro';
import type BlogGrid from '../sections/blog-grid/BlogGrid.astro';
import type PostHero from '../sections/post-hero/PostHero.astro';

// Blog posts: the cards on /blog and the article pages at /blog/<slug>.
// Every post shares one sample body (as on the original design); replace
// `blocks` per post with real articles. Photos come from src/data/photos.ts.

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
  cover: Photo;
  author: PostAuthor;
  /** Article body, in reading order. */
  blocks: Block[];
}

/** Sample author for every post. */
const author: PostAuthor = { name: 'Ryan Mercer', role: 'Marketing Ops Lead', photo: people.glasses };

/** Shared intro paragraph (also opens the case studies). */
export const sampleIntro =
  'Marketing teams today juggle more channels, more data and more tools than ever before. With daily campaigns, shifting budgets and competing launches, a clear automation setup is what keeps the work moving without late nights. In this article, we look at why marketing automation matters and share practical steps for building flows that save time, cut busywork and help your whole team reach the targets it sets for itself each quarter.';

/** Shared pull quote (also used in the case studies). */
export const sampleQuote =
  'Teams that hand routine marketing tasks to automation get their time back for real thinking. The best campaigns start when people stop chasing spreadsheets and begin testing fresh ideas every week.';

/** Sample article body shared by every post. */
const body: Block[] = [
  { type: 'paragraph', text: sampleIntro },
  { type: 'heading', text: 'Why Automation Matters for Your Team:' },
  {
    type: 'paragraph',
    text: 'A thoughtful automation setup is the backbone of a calm, productive marketing team that ships on time. Here are a few reasons it pays off:',
  },
  {
    type: 'list',
    items: [
      'Saves Hours Every Week: Automated flows take care of repeat tasks like follow-ups, tagging and reporting, so your team can spend its hours on strategy, creative work and the campaigns that move revenue the most each month. This is where the biggest gains appear first.',
      'Lowers Pressure: Manual sends and last-minute checks often lead to mistakes, rushed weekends and tired teams. By letting triggers handle the timing, you reduce errors and keep a steadier, healthier pace across every launch you run.',
      'Improves Consistency: Automation closes the small gaps between tools, keeps every contact on the right track and makes sure no lead is forgotten. The result is cleaner data, fewer surprises and campaigns you can rely on.',
      'Hits Every Deadline: Launch dates matter to sales, partners and customers alike, and scheduled workflows make sure each message goes out exactly when it should. This builds trust across your company and makes marketing the team that everyone in the business can count on to deliver.',
      'Supports Clear Goals: Automation lets you link every flow to a target, from sign-ups to renewals. By tying campaigns to measurable outcomes and reviewing them each week, you make steady progress toward the growth numbers your business has planned for the year ahead.',
    ],
  },
  { type: 'quote', text: sampleQuote },
  { type: 'heading', text: 'Practical Steps to Get Automation Right:' },
  {
    type: 'list',
    items: [
      'Start With Clear Goals: Decide what each flow should achieve, how you will measure it and when you expect results, so every automation stays tied to a target.',
      'Map Your Customer Journey: List the key moments from first visit to renewal and choose where a timely message helps most. Begin with the moments that bring the most value to customers, then expand step by step.',
      'Build Simple Flows First: Launch short sequences with one trigger and two or three steps, such as a welcome series. Simple flows are easier to test, explain to your team and improve steadily over the following months.',
      'Keep Your Data Clean: Merge duplicate contacts, remove old addresses and check that fields sync with your CRM. Clean data keeps segments accurate and stops your messages from reaching the wrong people at the wrong time.',
      'Test and Measure Often: Try new subject lines, send times and offers in small batches. Regular tests show what your audience responds to and help you lift your results a little more with every single send.',
      'Review and Refine: Check your flow reports every month and look for the steps where people drop off. Be ready to change timing, content or audience as your product, your market and your customers keep growing.',
    ],
  },
];

/** Builds a post with the shared author and body. */
function post(slug: string, titleLines: string[], excerpt: string, date: string, cover: Photo): BlogPost {
  return { slug, title: titleLines.join(' '), titleLines, excerpt, date, cover, author, blocks: body };
}

/** All posts, newest first. The first one is the featured post on /blog. */
export const posts: BlogPost[] = [
  post(
    'making-marketing-automation-work',
    ['Making Marketing Automation Work', 'for You'],
    'Set up campaigns that run on their own, with flows built around your audience.',
    '19 Dec, 2023',
    covers.robotTablet,
  ),
  post(
    'email-flows-that-convert',
    ['Building Email Flows That', 'Convert Better'],
    'Design welcome, nurture and win-back emails that always go out right on time.',
    '20 Jan, 2024',
    covers.desk,
  ),
  post(
    'ai-agents-and-lead-scoring',
    ['How AI Agents Are Changing', 'Lead Scoring'],
    'See how trained models rank new leads so your sales team calls the right people.',
    '20 Jan, 2024',
    covers.robot,
  ),
  post(
    'crm-sync-for-teams',
    ['A Practical Guide to CRM Sync', 'for Teams'],
    'Keep contacts, deals and notes in step between Botly and your other sales tools.',
    '20 Jan, 2024',
    scenes.meeting,
  ),
  post(
    'stress-free-social-scheduling',
    ['Scheduling Social Posts Without', 'the Stress'],
    'Plan a month of posts in one sitting and let the queue publish them on schedule.',
    '20 Jan, 2024',
    covers.phoneNeon,
  ),
  post(
    'automation-habits-of-fast-startups',
    ['Five Automation Habits of', 'Fast Startups'],
    'Small daily routines that save growing teams hours of manual work every week.',
    '20 Jan, 2024',
    scenes.pairCoding,
  ),
  post(
    'smarter-audience-segments',
    ['Segmenting Your Audience the', 'Smart Way'],
    'Sort contacts by what they do and send every segment the message it needs.',
    '20 Jan, 2024',
    covers.figures,
  ),
  post(
    'personal-mobile-campaigns',
    ['Mobile Campaigns That Feel', 'Personal Again'],
    'Use timing, location and past clicks to make each push message relevant again.',
    '20 Jan, 2024',
    covers.phoneGradient,
  ),
  post(
    'data-driven-growth-workflows',
    ['Scaling Growth With Data-Driven', 'Workflows'],
    'Connect your reports to triggers so every campaign improves while it is running.',
    '20 Jan, 2024',
    covers.rocket,
  ),
    {
    slug: 'my-first-post',
    title: '我的第一篇文章 标题后半段222222222222222222222222222222222222222222222222222',
    titleLines: ['我的第一篇文章', '标题后半段'],
    excerpt: '一句话摘要，显示在文章卡片上。',
    date: '09 Dec, 2026',
    cover: covers.rocket,
    author: { name: '小李', role: '作者', photo: people.glasses },
    blocks: [
      { type: 'paragraph', text: '这里是正文第一段。' },
      { type: 'heading', text: '小标题' },
      { type: 'paragraph', text: '小标题下面的正文。' },
      { type: 'list', items: ['列表项一', '列表项二'] },
      { type: 'quote', text: '这里是一句加粗引用的话。' },
    ],
  },
  {
    slug: 'my-second-post',
    title: '第二篇文章 标题后半段',
    titleLines: ['第二篇文章', '标题后半段'],
    excerpt: '第二篇的摘要，一句话说清这篇讲什么。',
    date: '09 Dec, 2026',
    cover: covers.robot,
    author: { name: '小李', role: '作者', photo: people.glasses },
    blocks: [
      { type: 'paragraph', text: '开头第一段，先把读者带进来。' },
      { type: 'heading', text: '第一个小标题' },
      { type: 'paragraph', text: '小标题下面的正文内容。' },
      { type: 'paragraph', text: '可以继续写第二段正文。' },
      { type: 'heading', text: '第二个小标题' },
      { type: 'list', items: ['要点一', '要点二', '要点三'] },
      { type: 'quote', text: '这里放一句想强调的重点。' },
    ],
  },

];

/** Cover URL for a post at the given size. */
export function postCover(post: BlogPost, width: number, height: number): string {
  return unsplash(post.cover.id, width, height);
}
// Excerpts sized to wrap to two lines on desktop and phone.

// /blog page copy: the heading with the featured post and the recent posts grid.

const [featured, ...recent] = posts;

export const blogFeatured = {
  badge: 'Insights',
  title: 'News & Notes',
  post: {
    href: `/blog/${featured.slug}`,
    date: featured.date,
    title: featured.title,
    excerpt: featured.excerpt,
    image: postCover(featured, 1364, 746),
    imageAlt: featured.cover.alt,
  },
} satisfies ComponentProps<typeof BlogFeatured>;

export const blogGrid = {
  title: 'Recent Posts',
  posts: recent.map((post) => ({
    href: `/blog/${post.slug}`,
    date: post.date,
    title: post.title,
    excerpt: post.excerpt,
    image: postCover(post, 1104, 680),
    imageAlt: post.cover.alt,
  })),
} satisfies ComponentProps<typeof BlogGrid>;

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
