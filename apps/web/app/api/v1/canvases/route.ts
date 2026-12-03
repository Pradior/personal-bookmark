import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError, parseBody } from '@/lib/api';
import { createCanvas, listCanvases } from '@/lib/canvases';
import { isCanvasKind } from '@/lib/canvasRules';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');
    return NextResponse.json({ canvases: await listCanvases() });
  } catch (err) {
    return jsonError(err);
  }
}

const Body = z.object({
  kind: z.string().default('whiteboard'),
  name: z.string().max(120).optional(),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');
    if (!auth.scopes.includes('write')) throw new ApiError(403, 'FORBIDDEN', '该令牌无写入权限');

    const body = await parseBody(req, Body).catch(() => ({ kind: 'whiteboard', name: undefined }));
    if (!isCanvasKind(body.kind)) {
      throw new ApiError(400, 'BAD_REQUEST', `不支持的画布类型：${body.kind}`);
    }

    return NextResponse.json(await createCanvas(body.kind, body.name), { status: 201 });
  } catch (err) {
    return jsonError(err);
  }
}
