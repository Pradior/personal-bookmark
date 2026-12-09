import { gunzipSync } from 'node:zlib';
import { NextResponse, type NextRequest } from 'next/server';
import { desc, eq } from 'drizzle-orm';
import { getDb, item, snapshot } from '@pb/db';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 查看 / 下载网页原始快照（SingleFile 级离线留档）
 *
 * 严格加 CSP sandbox 头，确保归档页面中的任何第三方脚本都不会在我们的域名下执行。
 */
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');

    const { id } = await ctx.params;
    if (!UUID_RE.test(id)) throw new ApiError(400, 'BAD_REQUEST', 'id 不是合法 UUID');

    const db = getDb();
    const [snap] = await db
      .select()
      .from(snapshot)
      .where(eq(snapshot.itemId, id))
      .orderBy(desc(snapshot.fetchedAt))
      .limit(1);

    if (!snap) throw new ApiError(404, 'NOT_FOUND', '该条目还没有原始快照');

    const [row] = await db
      .select({ title: item.title })
      .from(item)
      .where(eq(item.id, id))
      .limit(1);

    const html = gunzipSync(Buffer.from(snap.rawGz, 'base64')).toString('utf8');
    const download = req.nextUrl.searchParams.get('download') === '1';
    const safeName = (row?.title || 'snapshot').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);

    const headers: Record<string, string> = {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': "sandbox; default-src 'none'; img-src https: http: data:; style-src 'unsafe-inline' https: http:;",
      'x-content-type-options': 'nosniff',
      'cache-control': 'private, max-age=3600',
    };
    if (download) {
      headers['content-disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(safeName)}.html`;
    }

    return new NextResponse(html, { status: 200, headers });
  } catch (err) {
    return jsonError(err);
  }
}
