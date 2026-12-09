/**
 * Slug helpers shared by the article body and the table of contents.
 *
 * The headings in this site are usually Chinese, so the slug cannot fall back
 * to a Latin transliteration. Instead the original characters are kept: they
 * are valid in a URL fragment and in an HTML `id`, they survive a copy-paste
 * of the link, and they still read as the heading itself in the address bar.
 */

/**
 * Turn a heading into an anchor id.
 *
 * Spaces become hyphens, punctuation is dropped and the result is lowercased.
 * Chinese characters and other letters are left untouched.
 *
 * `slugify('3. 快速上手')` -> `'3-快速上手'`
 */
export function slugify(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}-]/gu, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Give every heading in a list a unique id.
 *
 * Two articles can use the same heading ("总结" is common), and the same
 * article can repeat one — so a counter keeps the ids unique inside a page.
 * The first occurrence keeps the plain slug; later ones get a `-2`, `-3` …
 * suffix.
 */
export function uniqueHeadingIds(texts: string[]): string[] {
  const seen = new Map<string, number>();
  return texts.map((text) => {
    const base = slugify(text) || 'section';
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}-${count + 1}`;
  });
}
