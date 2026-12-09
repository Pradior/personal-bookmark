import { NextResponse, type NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, rssFeed } from '@pb/db';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError, parseBody } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PatchBody = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  enabled: z.boolean().optional(),
  collectionId: z.string().uuid().nullable().optional(),
});

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');
    if (!auth.scopes.includes('write')) throw new ApiError(403, 'FORBIDDEN', '该令牌无写入权限');

    const { id } = await ctx.params;
    if (!UUID_RE.test(id)) throw new ApiError(400, 'BAD_REQUEST', 'id 不是合法 UUID');

    const body = await parseBody(req, PatchBody);
    const db = getDb();
    const set: Partial<typeof rssFeed.$inferInsert> = { updatedAt: new Date() };
    if (body.title !== undefined) set.title = body.title;
    if (body.enabled !== undefined) set.enabled = body.enabled;
    if (body.collectionId !== undefined) set.collectionId = body.collectionId;

    const [updated] = await db
      .update(rssFeed)
      .set(set)
      .where(eq(rssFeed.id, id))
      .returning();

    if (!updated) throw new ApiError(404, 'NOT_FOUND', '订阅源不存在');
    return NextResponse.json({ ok: true, feed: updated });
  } catch (err) {
    return jsonError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');
    if (!auth.scopes.includes('write')) throw new ApiError(403, 'FORBIDDEN', '该令牌无写入权限');

    const { id } = await ctx.params;
    if (!UUID_RE.test(id)) throw new ApiError(400, 'BAD_REQUEST', 'id 不是合法 UUID');

    const db = getDb();
    const rows = await db
      .delete(rssFeed)
      .where(eq(rssFeed.id, id))
      .returning({ id: rssFeed.id });
    if (rows.length === 0) throw new ApiError(404, 'NOT_FOUND', '订阅源不存在');
    return NextResponse.json({ ok: true });
  } catch (err) {
    return jsonError(err);
  }
}
