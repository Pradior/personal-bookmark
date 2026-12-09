import { NextResponse, type NextRequest } from 'next/server';
import { desc, ne } from 'drizzle-orm';
import { getDb, item } from '@pb/db';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type DupItem = {
  id: string;
  title: string | null;
  url: string | null;
  siteName: string | null;
  wordCount: number;
  savedAt: string;
};

type DupGroup = {
  reason: 'same_title' | 'same_url';
  key: string;
  items: DupItem[];
};

function normTitle(t: string): string {
  return t
    .toLowerCase()
    .replace(/[\s\-_|·—:：\[\]【】()（）]+/g, '')
    .trim();
}

/** 重复条目扫描（排除回收站） */
export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');

    const db = getDb();
    const rows = await db
      .select({
        id: item.id,
        title: item.title,
        url: item.url,
        canonicalUrl: item.canonicalUrl,
        siteName: item.siteName,
        wordCount: item.wordCount,
        savedAt: item.savedAt,
      })
      .from(item)
      .where(ne(item.status, 'trashed'))
      .orderBy(desc(item.savedAt))
      .limit(1000);

    const byTitle = new Map<string, DupItem[]>();
    for (const r of rows) {
      if (!r.title || r.title.trim().length < 6) continue;
      const key = normTitle(r.title);
      if (key.length < 6) continue;
      const arr = byTitle.get(key) ?? [];
      arr.push({
        id: r.id,
        title: r.title,
        url: r.url,
        siteName: r.siteName,
        wordCount: r.wordCount,
        savedAt: r.savedAt.toISOString(),
      });
      byTitle.set(key, arr);
    }

    const groups: DupGroup[] = [];
    for (const [key, list] of byTitle.entries()) {
      if (list.length >= 2) {
        groups.push({
          reason: 'same_title',
          key: list[0]?.title ?? key,
          items: list,
        });
      }
    }

    return NextResponse.json({
      scanned: rows.length,
      groupCount: groups.length,
      groups: groups.slice(0, 50),
    });
  } catch (err) {
    return jsonError(err);
  }
}
