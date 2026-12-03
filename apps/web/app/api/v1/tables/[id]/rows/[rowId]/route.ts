import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError, parseBody } from '@/lib/api';
import { deleteRow, updateRow } from '@/lib/tables';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const Body = z.object({ data: z.record(z.string(), z.unknown()) });

/** 改一行（局部合并） */
export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string; rowId: string }> },
): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');
    if (!auth.scopes.includes('write')) throw new ApiError(403, 'FORBIDDEN', '该令牌无写入权限');

    const { id, rowId } = await ctx.params;
    if (!UUID_RE.test(id) || !UUID_RE.test(rowId)) {
      throw new ApiError(400, 'BAD_REQUEST', 'id 不是合法 UUID');
    }

    const body = await parseBody(req, Body);
    const row = await updateRow(id, rowId, body.data);
    if (!row) throw new ApiError(404, 'NOT_FOUND', '行不存在');

    return NextResponse.json(row);
  } catch (err) {
    return jsonError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ id: string; rowId: string }> },
): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');
    if (!auth.scopes.includes('write')) throw new ApiError(403, 'FORBIDDEN', '该令牌无写入权限');

    const { id, rowId } = await ctx.params;
    if (!UUID_RE.test(id) || !UUID_RE.test(rowId)) {
      throw new ApiError(400, 'BAD_REQUEST', 'id 不是合法 UUID');
    }

    const ok = await deleteRow(id, rowId);
    if (!ok) throw new ApiError(404, 'NOT_FOUND', '行不存在');

    return NextResponse.json({ ok: true });
  } catch (err) {
    return jsonError(err);
  }
}
