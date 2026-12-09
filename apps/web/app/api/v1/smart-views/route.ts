import { NextResponse, type NextRequest } from 'next/server';
import { asc, desc } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, smartView } from '@pb/db';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError, parseBody } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const CreateBody = z.object({
  name: z.string().trim().min(1, '请输入智能集合名称').max(120),
  filter: z.record(z.unknown()),
});

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');

    const db = getDb();
    const rows = await db
      .select()
      .from(smartView)
      .orderBy(asc(smartView.sort), desc(smartView.createdAt));
    return NextResponse.json({ views: rows });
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
    const db = getDb();
    const [created] = await db
      .insert(smartView)
      .values({ name: body.name, filter: body.filter })
      .returning();

    if (!created) throw new Error('保存智能集合失败');
    return NextResponse.json({ view: created }, { status: 201 });
  } catch (err) {
    return jsonError(err);
  }
}
