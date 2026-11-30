import { NextResponse, type NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { collection, getDb } from '@pb/db';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError, parseBody } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const OrderBody = z.object({
  /** 按新顺序排列的集合 id；只允许拖同一层级，所以一次最多 200 个 */
  ids: z.array(z.string().uuid()).min(1).max(200),
});

/**
 * 保存集合排序（拖拽后调用）
 *
 * 只写 sort 字段，不动 parentId —— 拖拽解决的是"谁在上谁在下"，
 * 改变层级是另一件事（拖进别的集合里），需要单独的交互和确认。
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');
    if (!auth.scopes.includes('write')) throw new ApiError(403, 'FORBIDDEN', '该令牌无写入权限');

    const { ids } = await parseBody(req, OrderBody);
    const db = getDb();

    // 逐条更新：集合数量很少，没必要为了"一次 SQL"写出更难读的 case when
    for (let i = 0; i < ids.length; i += 1) {
      await db
        .update(collection)
        .set({ sort: i })
        .where(eq(collection.id, ids[i] as string));
    }

    return NextResponse.json({ ok: true, count: ids.length });
  } catch (err) {
    return jsonError(err);
  }
}
