import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError, parseBody } from '@/lib/api';
import { deleteCanvas, getCanvas, renameCanvas, saveCanvasScene } from '@/lib/canvases';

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

    const found = await getCanvas(id);
    if (!found) throw new ApiError(404, 'NOT_FOUND', '画布不存在');
    return NextResponse.json(found);
  } catch (err) {
    return jsonError(err);
  }
}

const PatchBody = z.object({
  name: z.string().max(120).optional(),
  /**
   * 场景。用 unknown 接：Excalidraw 的序列化结构很宽，
   * 只用 zod 卡住"是个对象"没有意义，真正的校验在 canvasRules.isValidScene。
   */
  scene: z.unknown().optional(),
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
      const ok = await renameCanvas(id, body.name);
      if (!ok) throw new ApiError(404, 'NOT_FOUND', '画布不存在');
    }

    if (body.scene !== undefined) {
      const ok = await saveCanvasScene(id, body.scene);
      if (!ok) throw new ApiError(400, 'BAD_REQUEST', '场景数据不合法');
    }

    const found = await getCanvas(id);
    if (!found) throw new ApiError(404, 'NOT_FOUND', '画布不存在');
    return NextResponse.json(found.canvas);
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

    const ok = await deleteCanvas(id);
    if (!ok) throw new ApiError(404, 'NOT_FOUND', '画布不存在');
    return NextResponse.json({ ok: true });
  } catch (err) {
    return jsonError(err);
  }
}
