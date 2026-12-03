import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError, parseBody } from '@/lib/api';
import { deleteTable, getTable, renameTable, updateFields } from '@/lib/tables';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');

    const { id } = await ctx.params;
    if (!UUID_RE.test(id)) throw new ApiError(400, 'BAD_REQUEST', 'id 不是合法 UUID');

    const data = await getTable(id);
    if (!data) throw new ApiError(404, 'NOT_FOUND', '表格不存在');
    return NextResponse.json(data);
  } catch (err) {
    return jsonError(err);
  }
}

const PatchBody = z.object({
  name: z.string().max(120).optional(),
  fields: z.array(z.unknown()).max(50).optional(),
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

    if (body.name !== undefined) {
      const ok = await renameTable(id, body.name);
      if (!ok) throw new ApiError(400, 'BAD_REQUEST', '表格名不能为空');
    }

    if (body.fields !== undefined) {
      // 具体的字段合法性在 lib 里校验（isValidFields），这里只做形状检查
      const ok = await updateFields(id, body.fields as never);
      if (!ok) throw new ApiError(400, 'BAD_REQUEST', '字段定义不合法');
    }

    const data = await getTable(id);
    if (!data) throw new ApiError(404, 'NOT_FOUND', '表格不存在');
    return NextResponse.json(data.table);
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

    const ok = await deleteTable(id);
    if (!ok) throw new ApiError(404, 'NOT_FOUND', '表格不存在');
    return NextResponse.json({ ok: true });
  } catch (err) {
    return jsonError(err);
  }
}
