import { NextResponse, type NextRequest } from 'next/server';
import { and, desc, isNotNull, ne } from 'drizzle-orm';
import { getDb, item } from '@pb/db';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError } from '@/lib/api';
import { assertPublicHttpUrl } from '@/lib/rss';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type CheckResult = {
  id: string;
  title: string | null;
  url: string;
  siteName: string | null;
  state: 'ok' | 'dead' | 'blocked' | 'timeout';
  statusCode: number | null;
  detail: string;
};

async function probeUrl(url: string): Promise<{
  state: CheckResult['state'];
  statusCode: number | null;
  detail: string;
}> {
  try {
    assertPublicHttpUrl(url);
  } catch (err) {
    return {
      state: 'blocked',
      statusCode: null,
      detail: err instanceof Error ? err.message : '跳过非公网地址',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  try {
    let res = await fetch(url, {
      method: 'HEAD',
      redirect: 'follow',
      headers: {
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
      signal: controller.signal,
    });
    if (res.status === 405 || res.status === 403) {
      res = await fetch(url, {
        method: 'GET',
        redirect: 'follow',
        headers: {
          'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          range: 'bytes=0-1024',
        },
        signal: controller.signal,
      });
    }
    if (res.status >= 200 && res.status < 400) {
      return { state: 'ok', statusCode: res.status, detail: `正常 (${res.status})` };
    }
    if (res.status === 404 || res.status === 410) {
      return { state: 'dead', statusCode: res.status, detail: `页面已失效 (${res.status})` };
    }
    if (res.status === 401 || res.status === 403 || res.status === 429) {
      return { state: 'blocked', statusCode: res.status, detail: `受防爬/登录限制 (${res.status})` };
    }
    return { state: 'dead', statusCode: res.status, detail: `HTTP ${res.status}` };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/abort/i.test(msg)) {
      return { state: 'timeout', statusCode: null, detail: '连接超时' };
    }
    return { state: 'dead', statusCode: null, detail: '无法连接或域名失效' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 死链批量体检（每次检查最近 25 条带原文链接的非回收站条目，并发 5）
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');

    const raw = await req.text().catch(() => '');
    const body = raw.trim() ? (JSON.parse(raw) as { limit?: number }) : {};
    const limit = Math.min(40, Math.max(5, Number(body.limit) || 25));

    const db = getDb();
    const rows = await db
      .select({
        id: item.id,
        title: item.title,
        url: item.url,
        siteName: item.siteName,
      })
      .from(item)
      .where(and(ne(item.status, 'trashed'), isNotNull(item.url)))
      .orderBy(desc(item.savedAt))
      .limit(limit);

    const results: CheckResult[] = [];
    const concurrency = 5;
    let cursor = 0;

    async function worker() {
      while (cursor < rows.length) {
        const idx = cursor;
        cursor += 1;
        const row = rows[idx];
        if (!row?.url) continue;
        const probe = await probeUrl(row.url);
        results.push({
          id: row.id,
          title: row.title,
          url: row.url,
          siteName: row.siteName,
          ...probe,
        });
      }
    }

    await Promise.all(Array.from({ length: concurrency }, () => worker()));

    const deadCount = results.filter((r) => r.state === 'dead').length;
    const timeoutCount = results.filter((r) => r.state === 'timeout').length;
    const blockedCount = results.filter((r) => r.state === 'blocked').length;

    return NextResponse.json({
      checked: results.length,
      deadCount,
      timeoutCount,
      blockedCount,
      results,
    });
  } catch (err) {
    return jsonError(err);
  }
}
