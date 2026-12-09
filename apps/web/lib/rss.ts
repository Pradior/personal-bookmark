/**
 * RSS 2.0 / Atom 1.0 订阅抓取与解析（零外部 XML 依赖 + SSRF 防护）
 */
import { eq } from 'drizzle-orm';
import { getDb, rssFeed } from '@pb/db';
import { saveLinkCapture } from './captureSave';

export type ParsedFeedEntry = {
  url: string;
  title?: string;
};

export type ParsedFeed = {
  title: string;
  siteUrl: string | null;
  entries: ParsedFeedEntry[];
};

const PRIVATE_HOST_RE =
  /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.|::1|\[::1\]|172\.(1[6-9]|2\d|3[0-1])\.|fc|fd|fe80)/i;

export function assertPublicHttpUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error('URL 格式不合法');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error('仅支持 http / https 协议');
  }
  if (PRIVATE_HOST_RE.test(u.hostname)) {
    throw new Error('出于安全限制，不允许访问内网或本机地址');
  }
  return u;
}

function unwrapCdata(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/<[^>]+>/g, '')
    .trim();
}

function firstTag(block: string, tag: string): string {
  const m = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(block);
  return m?.[1] ? unwrapCdata(m[1]) : '';
}

export function parseFeedXml(xml: string, feedUrl: string): ParsedFeed {
  const isAtom = /<feed\b/i.test(xml) && /<entry\b/i.test(xml);
  const entries: ParsedFeedEntry[] = [];
  const seen = new Set<string>();

  if (isAtom) {
    const head = xml.split(/<entry\b/i)[0] ?? '';
    const title = firstTag(head, 'title') || new URL(feedUrl).hostname;
    const altLink =
      /<link\b[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/i.exec(head)?.[1] ??
      /<link\b[^>]*href=["']([^"']+)["']/i.exec(head)?.[1] ??
      null;

    const entryRe = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
    let m: RegExpExecArray | null;
    while ((m = entryRe.exec(xml)) !== null) {
      const blk = m[1] ?? '';
      const href =
        /<link\b[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/i.exec(blk)?.[1] ??
        /<link\b[^>]*href=["']([^"']+)["']/i.exec(blk)?.[1] ??
        '';
      const url = href.trim();
      if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
      seen.add(url);
      entries.push({ url, title: firstTag(blk, 'title') || undefined });
    }
    return { title: title.slice(0, 200), siteUrl: altLink, entries };
  }

  // RSS 2.0 / RDF
  const head = xml.split(/<item\b/i)[0] ?? '';
  const title = firstTag(head, 'title') || new URL(feedUrl).hostname;
  const siteUrl = firstTag(head, 'link') || null;

  const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRe.exec(xml)) !== null) {
    const blk = m[1] ?? '';
    const rawLink = firstTag(blk, 'link') || firstTag(blk, 'guid');
    const url = rawLink.trim();
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
    seen.add(url);
    entries.push({ url, title: firstTag(blk, 'title') || undefined });
  }

  return { title: title.slice(0, 200), siteUrl, entries };
}

export async function fetchAndParseFeed(url: string): Promise<ParsedFeed> {
  const parsedUrl = assertPublicHttpUrl(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(parsedUrl.toString(), {
      headers: {
        'user-agent': 'PersonalBookmark-RSS/1.0 (+https://github.com/Pradior/personal-bookmark)',
        accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5',
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`订阅源返回 HTTP ${res.status}`);
    const xml = await res.text();
    if (!/<(rss|feed|rdf:RDF)\b/i.test(xml)) {
      throw new Error('返回内容不是有效的 RSS 或 Atom XML');
    }
    return parseFeedXml(xml, parsedUrl.toString());
  } finally {
    clearTimeout(timer);
  }
}

export async function syncOneFeed(
  feedId: string,
  maxPerSync = 15,
): Promise<{ added: number; duplicates: number; error: string | null }> {
  const db = getDb();
  const [feed] = await db.select().from(rssFeed).where(eq(rssFeed.id, feedId)).limit(1);
  if (!feed) return { added: 0, duplicates: 0, error: '订阅源不存在' };

  try {
    const parsed = await fetchAndParseFeed(feed.url);
    const slice = parsed.entries.slice(0, maxPerSync);
    let added = 0;
    let duplicates = 0;

    for (const entry of slice) {
      try {
        const res = await saveLinkCapture({
          raw: entry.url,
          client: 'rss',
          collectionId: feed.collectionId,
          hint: entry.title ? { title: entry.title } : undefined,
        });
        if (res.duplicate) {
          duplicates += 1;
        } else {
          added += 1;
        }
      } catch {
        // 单条失败不阻塞整个订阅源
      }
    }

    const now = new Date();
    await db
      .update(rssFeed)
      .set({
        title: feed.title || parsed.title,
        siteUrl: parsed.siteUrl ?? feed.siteUrl,
        lastFetchedAt: now,
        lastError: null,
        itemCount: feed.itemCount + added,
        updatedAt: now,
      })
      .where(eq(rssFeed.id, feedId));

    return { added, duplicates, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await db
      .update(rssFeed)
      .set({
        lastFetchedAt: new Date(),
        lastError: message.slice(0, 300),
        updatedAt: new Date(),
      })
      .where(eq(rssFeed.id, feedId));
    return { added: 0, duplicates: 0, error: message };
  }
}
