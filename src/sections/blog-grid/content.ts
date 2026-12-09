/** One post card in the grid. */
export interface GridPost {
  /** Link to the article. */
  href: string;
  /** Publish date as shown, e.g. "20 Jan, 2024". */
  date: string;
  title: string;
  excerpt: string;
  /** Cover photo URL; without it the card shows a neutral tinted slot. */
  image?: string;
  imageAlt?: string;
  /** Main category, shown as a label above the title. */
  category?: string;
  /** Link to the category page. */
  categoryHref?: string;
  /** Tags, listed under the excerpt. */
  tags?: string[];
  /** Author name, shown in the meta row. */
  authorName?: string;
  /** Author avatar URL for the meta row. */
  authorPhoto?: string;
  /** View count for the meta row. */
  views?: number;
  /** Comment count for the meta row. */
  comments?: number;
}

/** Sample posts used when no `posts` are passed. */
export const samplePosts: GridPost[] = [
  {
    href: '#',
    date: '20 Jan, 2024',
    title: 'Writing Welcome Emails People Open',
    excerpt: 'Three short rules for a first email that sets the tone for everything after it.',
  },
  {
    href: '#',
    date: '20 Jan, 2024',
    title: 'Reading Your Campaign Reports Faster',
    excerpt: 'The five numbers worth checking every Monday, and the ones you can skip.',
  },
];
