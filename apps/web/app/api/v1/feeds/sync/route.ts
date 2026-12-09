import { NextResponse, type NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';
import { getDb, rssFeed } from '@pb/db';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError } from '@/lib/api';
import { syncOneFeed } from '@/lib/rss';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');
    if (!auth.scopes.includes('write')) throw new ApiError(403, 'FORBIDDEN', '该令牌无写入权限');

    const raw = await req.text().catch(() => '');
    const body = raw.trim() ? (JSON.parse(raw) as { id?: string }) : {};

    if (body.id) {
      if (!UUID_RE.test(body.id)) throw new ApiError(400, 'BAD_REQUEST', 'id 不是合法 UUID');
      const result = await syncOneFeed(body.id, 15);
      return NextResponse.json({ synced: 1, ...result });
    }

    const db = getDb();
    const enabledFeeds = await db
      .select({ id: rssFeed.id })
      .from(rssFeed)
      .where(eq(rssFeed.enabled, true));

    let added = 0;
    let duplicates = 0;
    let failed = 0;

    for (const f of enabledFeeds) {
      const r = await syncOneFeed(f.id, 10);
      added += r.added;
      duplicates += r.duplicates;
      if (r.error) failed += 1;
    }

    return NextResponse.json({
      synced: enabledFeeds.length,
      added,
      duplicates,
      failed,
    });
  } catch (err) {
    return jsonError(err);
  }
}
