import { NextResponse, type NextRequest } from 'next/server';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, rssFeed } from '@pb/db';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError, parseBody } from '@/lib/api';
import { fetchAndParseFeed, syncOneFeed } from '@/lib/rss';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const CreateBody = z.object({
  url: z.string().trim().url('请输入合法的订阅地址'),
  title: z.string().trim().max(200).optional(),
  collectionId: z.string().uuid().nullable().optional(),
  syncNow: z.boolean().optional(),
});

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');

    const db = getDb();
    const rows = await db.select().from(rssFeed).orderBy(desc(rssFeed.createdAt));
    return NextResponse.json({
      feeds: rows.map((r) => ({
        id: r.id,
        url: r.url,
        title: r.title,
        siteUrl: r.siteUrl,
        collectionId: r.collectionId,
        enabled: r.enabled,
        lastFetchedAt: r.lastFetchedAt?.toISOString() ?? null,
        lastError: r.lastError,
        itemCount: r.itemCount,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    return jsonError(err);
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');
    if (!auth.scopes.includes('write')) throw new ApiError(403, 'FORBIDDEN', '该令牌无写入权限');

    const body = await parseBody(req, CreateBody);
    const db = getDb();

    const existing = await db
      .select({ id: rssFeed.id })
      .from(rssFeed)
      .where(eq(rssFeed.url, body.url))
      .limit(1);
    if (existing[0]) {
      throw new ApiError(409, 'BAD_REQUEST', '这个 RSS 订阅源已经添加过了');
    }

    const parsed = await fetchAndParseFeed(body.url);
    const [created] = await db
      .insert(rssFeed)
      .values({
        url: body.url,
        title: body.title?.trim() || parsed.title,
        siteUrl: parsed.siteUrl,
        collectionId: body.collectionId ?? null,
        enabled: true,
      })
      .returning();

    if (!created) throw new Error('保存订阅源失败');

    let syncResult = null;
    if (body.syncNow !== false) {
      syncResult = await syncOneFeed(created.id, 10);
    }

    return NextResponse.json(
      {
        feed: {
          id: created.id,
          url: created.url,
          title: created.title,
          siteUrl: created.siteUrl,
          collectionId: created.collectionId,
          enabled: created.enabled,
          itemCount: syncResult?.added ?? 0,
        },
        sync: syncResult,
      },
      { status: 201 },
    );
  } catch (err) {
    if (err instanceof Error && /订阅源|RSS|URL|内网|协议/.test(err.message)) {
      return NextResponse.json(
        { error: { code: 'BAD_REQUEST', message: err.message } },
        { status: 400 },
      );
    }
    return jsonError(err);
  }
}
