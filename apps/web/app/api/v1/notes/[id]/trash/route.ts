import { NextResponse, type NextRequest } from 'next/server';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError } from '@/lib/api';
import { deleteNote, purgeNote, restoreNote } from '@/lib/notebooks';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 删除 / 恢复 / 彻底删除
 *
 * DELETE           → 进回收站（可恢复）
 * DELETE ?purge=1  → 真删（只在回收站页面用）
 * POST             → 从回收站恢复
 */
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

    const purge = new URL(req.url).searchParams.get('purge') === '1';
    const ok = purge ? await purgeNote(id) : await deleteNote(id);
    if (!ok) throw new ApiError(404, 'NOT_FOUND', '笔记不存在（或已在回收站）');

    return NextResponse.json({ ok: true, purged: purge });
  } catch (err) {
    return jsonError(err);
  }
}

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

    const ok = await restoreNote(id);
    if (!ok) throw new ApiError(404, 'NOT_FOUND', '笔记不存在');

    return NextResponse.json({ ok: true });
  } catch (err) {
    return jsonError(err);
  }
}
