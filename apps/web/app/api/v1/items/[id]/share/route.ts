import { randomBytes } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';
import { getDb, item } from '@pb/db';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 生成或获取单条书签的公开只读分享链接 */
export async function POST(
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
    const [row] = await db
      .select({ id: item.id, shareToken: item.shareToken })
      .from(item)
      .where(eq(item.id, id))
      .limit(1);
    if (!row) throw new ApiError(404, 'NOT_FOUND', '条目不存在');

    if (row.shareToken) {
      return NextResponse.json({
        shareToken: row.shareToken,
        path: `/share/${row.shareToken}`,
      });
    }

    const token = randomBytes(18).toString('base64url');
    await db
      .update(item)
      .set({ shareToken: token, sharedAt: new Date(), updatedAt: new Date() })
      .where(eq(item.id, id));

    return NextResponse.json(
      { shareToken: token, path: `/share/${token}` },
      { status: 201 },
    );
  } catch (err) {
    return jsonError(err);
  }
}

/** 撤销单条书签的公开分享链接 */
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
    const updated = await db
      .update(item)
      .set({ shareToken: null, sharedAt: null, updatedAt: new Date() })
      .where(eq(item.id, id))
      .returning({ id: item.id });

    if (!updated[0]) throw new ApiError(404, 'NOT_FOUND', '条目不存在');
    return NextResponse.json({ ok: true });
  } catch (err) {
    return jsonError(err);
  }
}
