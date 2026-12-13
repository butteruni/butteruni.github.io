import type { CollectionEntry } from 'astro:content';

export type PostEntry = CollectionEntry<'posts'>;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Generates a canonical route slug (without leading/trailing slashes) for a post.
 * Preserves explicit Hexo `permalink` values so existing links stay unbroken.
 */
export function getPostSlug(post: PostEntry): string {
  if (post.data.permalink) {
    return post.data.permalink.replace(/^\/+|\/+$/g, '');
  }
  const d = post.data.date;
  const year = d.getFullYear();
  const month = pad2(d.getMonth() + 1);
  const day = pad2(d.getDate());
  const cleanId = post.id.replace(/\.(md|mdx)$/i, '');
  return `${year}/${month}/${day}/${cleanId}`;
}

export function getPostUrl(post: PostEntry): string {
  return `/${getPostSlug(post)}/`;
}

export function formatDate(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function getPostExcerpt(post: PostEntry, maxLen = 150): string {
  if (post.data.description) return post.data.description;
  const body = post.body || '';
  const beforeMore = body.includes('<!-- more -->') ? body.split('<!-- more -->')[0] : body;
  const cleaned = beforeMore
    .replace(/<link[^>]*>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/\$\$[\s\S]*?\$\$/g, '')
    .replace(/\$[^$\n]+\$/g, '')
    .replace(/^>+\s*/gm, '')
    .replace(/^#+\s+/gm, '')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen).trim()}…`;
}

export function sortPostsByDate(posts: PostEntry[]): PostEntry[] {
  return [...posts].sort((a, b) => b.data.date.getTime() - a.data.date.getTime());
}
