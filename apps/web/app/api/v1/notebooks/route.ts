import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError, parseBody } from '@/lib/api';
import { createNotebook, listNotebooks, updateNotebook, deleteNotebook } from '@/lib/notebooks';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const CreateBody = z.object({
  name: z.string().min(1).max(120),
  parentId: z.string().uuid().nullable().optional(),
});

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');

    return NextResponse.json({ notebooks: await listNotebooks() });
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
    const created = await createNotebook(body.name, body.parentId ?? null);
    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    return jsonError(err);
  }
}

const PatchBody = z.object({
  name: z.string().max(120).optional(),
  emoji: z.string().max(8).nullable().optional(),
  parentId: z.string().uuid().nullable().optional(),
  sort: z.number().int().optional(),
});

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');
    if (!auth.scopes.includes('write')) throw new ApiError(403, 'FORBIDDEN', '该令牌无写入权限');

    const id = req.nextUrl.searchParams.get('id');
    if (!id) throw new ApiError(400, 'BAD_REQUEST', '缺少 id');

    const body = await parseBody(req, PatchBody);
    const updated = await updateNotebook(id, body);
    if (!updated) throw new ApiError(404, 'NOT_FOUND', '笔记本不存在');

    return NextResponse.json(updated);
  } catch (err) {
    return jsonError(err);
  }
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');
    if (!auth.scopes.includes('write')) throw new ApiError(403, 'FORBIDDEN', '该令牌无写入权限');

    const id = req.nextUrl.searchParams.get('id');
    if (!id) throw new ApiError(400, 'BAD_REQUEST', '缺少 id');

    const ok = await deleteNotebook(id);
    if (!ok) throw new ApiError(404, 'NOT_FOUND', '笔记本不存在');

    return NextResponse.json({ ok: true });
  } catch (err) {
    return jsonError(err);
  }
}
