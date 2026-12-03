import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError, parseBody } from '@/lib/api';
import { bulkNotes } from '@/lib/notebooks';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Body = z.object({
  ids: z.array(z.string().uuid()).min(1).max(500),
  action: z.enum(['move', 'archive', 'unarchive', 'delete', 'pin', 'unpin']),
  notebookId: z.string().uuid().nullable().optional(),
});

/** 笔记批量操作（列表多选） */
export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');
    if (!auth.scopes.includes('write')) throw new ApiError(403, 'FORBIDDEN', '该令牌无写入权限');

    const body = await parseBody(req, Body);
    const affected = await bulkNotes(body.ids, body.action, body.notebookId ?? null);

    return NextResponse.json({ ok: true, affected });
  } catch (err) {
    return jsonError(err);
  }
}
