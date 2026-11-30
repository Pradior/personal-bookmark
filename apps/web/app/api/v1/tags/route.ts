import { NextResponse, type NextRequest } from 'next/server';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError } from '@/lib/api';
import { listTags } from '@/lib/taxonomy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * 标签清单（给输入框做自动补全）
 *
 * 为什么单独开一个接口而不是在页面里注入：标签打动作业时在阅读页、双栏预览、
 * 搜索页都会用到，塞进每个页面的 props 会让本就繁多的 props 更乱，
 * 而且新打的标签不会立刻出现在别处的 props 里。这里按需拉，命中率更实。
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');

    const limit = Number(req.nextUrl.searchParams.get('limit') ?? 200);
    const tags = await listTags(Number.isFinite(limit) ? Math.min(limit, 500) : 200);

    return NextResponse.json({ tags });
  } catch (err) {
    return jsonError(err);
  }
}
