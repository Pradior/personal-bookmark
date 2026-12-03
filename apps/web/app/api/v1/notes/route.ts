import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError, parseBody, parseQuery } from '@/lib/api';
import { createNote, listNotes } from '@/lib/notebooks';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * 笔记列表 / 新建
 *
 * 这个路由原来是"速记"（multipart 收文字+图片）。速记功能已移除，
 * 这里改成笔记本的笔记接口 —— 同一个 URL 语义更直观：/api/v1/notes 就是笔记。
 */

const ListQuery = z.object({
  scope: z.enum(['all', 'pinned', 'archived', 'notebook']).default('all'),
  notebookId: z.string().uuid().optional(),
  q: z.string().max(120).optional(),
  tag: z.string().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');

    const q = parseQuery(req, ListQuery);
    const notes = await listNotes({
      scope: q.scope,
      notebookId: q.notebookId ?? null,
      search: q.q,
      tag: q.tag,
      limit: q.limit,
    });

    return NextResponse.json({ notes });
  } catch (err) {
    return jsonError(err);
  }
}

const CreateBody = z.object({
  notebookId: z.string().uuid().nullable().optional(),
  title: z.string().max(300).optional(),
  contentMd: z.string().max(500_000).optional(),
  tags: z.array(z.string().max(24)).max(30).optional(),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');
    if (!auth.scopes.includes('write')) throw new ApiError(403, 'FORBIDDEN', '该令牌无写入权限');

    const body = await parseBody(req, CreateBody);
    const created = await createNote({
      notebookId: body.notebookId ?? null,
      title: body.title,
      contentMd: body.contentMd,
      tags: body.tags,
    });

    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    return jsonError(err);
  }
}
