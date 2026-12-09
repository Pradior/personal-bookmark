/**
 * 文章 HTML 标题大纲提取与阅读时长估算（供阅读页与右侧预览区 TOC 使用）
 */
import { slugify, uniqueSlug } from './slug';

export type HtmlHeading = {
  level: number;
  text: string;
  id: string;
};

function stripTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 扫描正文 HTML 中的 h1~h4，为其注入稳定的 id 并返回大纲数组。
 * 纯正则替换：仅匹配已经过 sanitizeContent 清洗后的标准标题标签。
 */
export function extractHtmlOutline(html: string): {
  html: string;
  headings: HtmlHeading[];
} {
  if (!html) return { html: '', headings: [] };

  const used = new Set<string>();
  const headings: HtmlHeading[] = [];

  const out = html.replace(
    /<h([1-4])(\s[^>]*)?>([\s\S]*?)<\/h\1>/gi,
    (full, lvlStr: string, attrs: string | undefined, inner: string) => {
      const text = stripTags(inner);
      if (!text || text.length > 140) return full;

      const level = Number(lvlStr);
      const existingId = attrs?.match(/\bid\s*=\s*["']([^"']+)["']/i)?.[1];
      const id = existingId
        ? uniqueSlug(existingId, used)
        : uniqueSlug(`h-${slugify(text) || 'sec'}`, used);

      headings.push({ level, text, id });

      const cleanAttrs = (attrs ?? '').replace(/\s+\bid\s*=\s*["'][^"']*["']/gi, '');
      return `<h${level}${cleanAttrs} id="${id}">${inner}</h${level}>`;
    },
  );

  return { html: out, headings };
}

/** 按中文 380 字/分钟估算阅读时长，至少 1 分钟（字数为 0 返回 0） */
export function estimateReadMinutes(wordCount: number): number {
  if (!Number.isFinite(wordCount) || wordCount <= 0) return 0;
  return Math.max(1, Math.round(wordCount / 380));
}
