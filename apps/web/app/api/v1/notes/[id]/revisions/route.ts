import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError, parseBody } from '@/lib/api';
import { listRevisions, restoreRevision } from '@/lib/notebooks';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 某个笔记的版本历史（新到旧，最多 50 条） */
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');

    const { id } = await ctx.params;
    if (!UUID_RE.test(id)) throw new ApiError(400, 'BAD_REQUEST', 'id 不是合法 UUID');

    return NextResponse.json({ revisions: await listRevisions(id) });
  } catch (err) {
    return jsonError(err);
  }
}

const RestoreBody = z.object({
  action: z.literal('restore'),
  revisionId: z.string().uuid(),
});

/**
 * 恢复到某一版。
 *
 * 用 POST + 明确 action 而不是 PATCH 字段：恢复是"动作"，语义上不该
 * 混在"改标题/改正文"的字段更新里。
 */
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

    const body = await parseBody(req, RestoreBody);
    const restored = await restoreRevision(id, body.revisionId);
    if (!restored) throw new ApiError(404, 'NOT_FOUND', '版本不存在');

    return NextResponse.json(restored);
  } catch (err) {
    return jsonError(err);
  }
}
