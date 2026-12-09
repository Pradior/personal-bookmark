/**
 * 批量书签导入解析器：
 *   1. Netscape Bookmark HTML（Chrome / Edge / Safari / Firefox 导出的标准书签文件）
 *   2. JSON（兼容 Karakeep / Cubox / Pocket / 本应用导出的 JSON）
 *   3. 纯文本 URL 列表（每行一个 http/https 链接）
 */

export type ParsedBookmark = {
  url: string;
  title?: string;
  folder?: string;
  tags?: string[];
};

function decodeHtmlText(raw: string): string {
  return raw
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .trim();
}

export function parseNetscapeHtml(html: string): ParsedBookmark[] {
  const out: ParsedBookmark[] = [];
  const folderStack: string[] = [];
  let pendingFolder: string | null = null;

  // 按顺序扫描 <H3>（文件夹名）、<DL> / </DL>（层级）、<A HREF=...>（链接）
  const tokenRe = /<h3[^>]*>([\s\S]*?)<\/h3>|<dl\b[^>]*>|<\/dl>|<a\s+([^>]*)>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;

  while ((m = tokenRe.exec(html)) !== null) {
    const tag = m[0].toLowerCase();
    if (tag.startsWith('<h3')) {
      const name = decodeHtmlText((m[1] ?? '').replace(/<[^>]+>/g, ''));
      if (name && !/^(书签栏|bookmarks bar|favorites bar|书签菜单|other bookmarks)$/i.test(name)) {
        pendingFolder = name.slice(0, 80);
      } else {
        pendingFolder = null;
      }
      continue;
    }
    if (tag.startsWith('<dl')) {
      folderStack.push(pendingFolder ?? '');
      pendingFolder = null;
      continue;
    }
    if (tag.startsWith('</dl')) {
      folderStack.pop();
      continue;
    }
    if (tag.startsWith('<a')) {
      const attrs = m[2] ?? '';
      const hrefMatch = /\bhref\s*=\s*["']([^"']+)["']/i.exec(attrs);
      const url = hrefMatch?.[1]?.trim();
      if (!url || !/^https?:\/\//i.test(url)) continue;

      const title = decodeHtmlText((m[3] ?? '').replace(/<[^>]+>/g, '')).slice(0, 240);
      const tagsMatch = /\btags\s*=\s*["']([^"']+)["']/i.exec(attrs);
      const tags = tagsMatch?.[1]
        ? tagsMatch[1]
            .split(/[,，]/)
            .map((t) => t.trim())
            .filter(Boolean)
        : undefined;

      const activeFolder = [...folderStack].reverse().find((f) => f.length > 0);
      out.push({
        url,
        title: title || undefined,
        folder: activeFolder,
        tags,
      });
    }
  }

  return out;
}

export function parseImportJson(raw: string): ParsedBookmark[] {
  const parsed = JSON.parse(raw) as unknown;
  const list: unknown[] = Array.isArray(parsed)
    ? parsed
    : typeof parsed === 'object' && parsed !== null
      ? ((parsed as Record<string, unknown>).bookmarks as unknown[]) ??
        ((parsed as Record<string, unknown>).items as unknown[]) ??
        ((parsed as Record<string, unknown>).links as unknown[]) ??
        []
      : [];

  if (!Array.isArray(list)) return [];

  const out: ParsedBookmark[] = [];
  for (const entry of list) {
    if (typeof entry === 'string' && /^https?:\/\//i.test(entry.trim())) {
      out.push({ url: entry.trim() });
      continue;
    }
    if (typeof entry !== 'object' || entry === null) continue;
    const obj = entry as Record<string, unknown>;
    const content =
      typeof obj.content === 'object' && obj.content !== null
        ? (obj.content as Record<string, unknown>)
        : null;
    const rawUrl =
      (typeof obj.url === 'string' && obj.url) ||
      (typeof obj.href === 'string' && obj.href) ||
      (typeof obj.link === 'string' && obj.link) ||
      (typeof content?.url === 'string' && content.url) ||
      '';
    const url = rawUrl.trim();
    if (!/^https?:\/\//i.test(url)) continue;

    const title =
      (typeof obj.title === 'string' && obj.title.trim()) ||
      (typeof content?.title === 'string' && content.title.trim()) ||
      undefined;
    const folder =
      (typeof obj.folder === 'string' && obj.folder.trim()) ||
      (typeof obj.collection === 'string' && obj.collection.trim()) ||
      undefined;
    const tags = Array.isArray(obj.tags)
      ? obj.tags
          .map((t) =>
            typeof t === 'string'
              ? t.trim()
              : typeof t === 'object' && t !== null && typeof (t as { name?: unknown }).name === 'string'
                ? ((t as { name: string }).name).trim()
                : '',
          )
          .filter(Boolean)
      : undefined;

    out.push({ url, title, folder, tags });
  }
  return out;
}

export function parsePlainUrls(raw: string): ParsedBookmark[] {
  const seen = new Set<string>();
  const out: ParsedBookmark[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!/^https?:\/\//i.test(trimmed)) continue;
    if (seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push({ url: trimmed });
  }
  return out;
}

export function parseImportPayload(content: string, filename = ''): ParsedBookmark[] {
  const trimmed = content.trim();
  if (!trimmed) return [];

  if (
    filename.toLowerCase().endsWith('.json') ||
    trimmed.startsWith('{') ||
    trimmed.startsWith('[')
  ) {
    try {
      return parseImportJson(trimmed);
    } catch {
      // fall through
    }
  }

  if (
    filename.toLowerCase().endsWith('.html') ||
    filename.toLowerCase().endsWith('.htm') ||
    /<a\s+[^>]*href=/i.test(trimmed)
  ) {
    return parseNetscapeHtml(trimmed);
  }

  return parsePlainUrls(trimmed);
}
