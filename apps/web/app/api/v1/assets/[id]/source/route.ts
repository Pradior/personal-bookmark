import { jsonError } from '@/lib/assetResponse';
import { authenticate } from '@/lib/session';
import { proxySource } from '@/lib/sourceProxy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 「预览原图」：按需回源，流式返回，不落盘 */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    // middleware 对 /api/* 放行，所以这里自己验权限（回源是会打到原站的）
    const auth = await authenticate(req);
    if (!auth) return jsonError(401, 'UNAUTHORIZED', '未登录');

    const { id } = await ctx.params;
    return await proxySource(id);
  } catch (err) {
    console.error('[assets] source 失败', err);
    return jsonError(500, 'INTERNAL', '获取原图失败');
  }
}
