import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { env } from '@/lib/env';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError, parseBody } from '@/lib/api';
import { buildExportZip, fileStream } from '@/lib/exportZip';
import { collectExportItems, type ExportScope } from '@/lib/exportQuery';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * 导出成 zip（Markdown + 图片 + JSON 快照）
 *
 * 为什么同时提供 GET 和 POST：
 *   - GET：设置页那个「导出」是个普通链接，点了就直接下载，
 *     不用先 fetch 再造 blob（几百 MB 的包在浏览器里造 blob 很容易崩）
 *   - POST：脚本和第三方客户端用，参数走 JSON 更清楚
 *
 * 注意：导出是**重活**（读全表 + 打包图片），所以加了并发限制的注释说明 ——
 * 个人实例一次只会有一个人点，不值得为此引入锁。
 */

const ScopeBody = z.object({
  scope: z.enum(['all', 'collection', 'tag', 'archived', 'inbox', 'item']).default('all'),
  collectionId: z.string().uuid().optional(),
  tagName: z.string().max(120).optional(),
  itemId: z.string().uuid().optional(),
});

function scopeFromQuery(url: URL): ExportScope {
  const raw = url.searchParams.get('scope') ?? 'all';
  const scope = (['all', 'collection', 'tag', 'archived', 'inbox', 'item'] as const).includes(
    raw as never,
  )
    ? (raw as ExportScope['scope'])
    : 'all';

  return {
    scope,
    collectionId: url.searchParams.get('collectionId') ?? undefined,
    tagName: url.searchParams.get('tagName') ?? undefined,
    itemId: url.searchParams.get('itemId') ?? undefined,
  };
}

async function respondWithExport(scope: ExportScope): Promise<Response> {
  if (scope.scope === 'collection' && !scope.collectionId) {
    throw new ApiError(400, 'BAD_REQUEST', 'scope=collection 需要 collectionId');
  }
  if (scope.scope === 'tag' && !scope.tagName) {
    throw new ApiError(400, 'BAD_REQUEST', 'scope=tag 需要 tagName');
  }
  if (scope.scope === 'item' && !scope.itemId) {
    throw new ApiError(400, 'BAD_REQUEST', 'scope=item 需要 itemId');
  }

  const items = await collectExportItems(scope);
  if (items.length === 0) {
    throw new ApiError(404, 'NOT_FOUND', '这个范围里没有可导出的内容');
  }

  const stamp = new Date().toISOString().slice(0, 10);
  const result = await buildExportZip(items, {
    name: `${env.appShort}-export-${stamp}`,
    assetsDir: env.assetsDir,
  });

  console.log(
    `[export] ${scope.scope} → ${items.length} 条 / ${result.assetCount} 张图 / ` +
      `${(result.bytes / 1024 / 1024).toFixed(1)} MB`,
  );

  // 文件名含中文时用 RFC 5987 编码，Safari/Chrome 都能正确保存
  const filename = `${env.appShort}-export-${stamp}.zip`;
  const asciiFallback = filename.replace(/[^\x20-\x7e]/g, '_');

  return new NextResponse(fileStream(result.path), {
    status: 200,
    headers: {
      'content-type': 'application/zip',
      'content-disposition': `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'content-length': String(result.bytes),
      'cache-control': 'no-store',
    },
  });
}

/** GET：设置页直接下载 */
export async function GET(req: NextRequest): Promise<Response> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');

    return await respondWithExport(scopeFromQuery(req.nextUrl));
  } catch (err) {
    return jsonError(err);
  }
}

/** POST：脚本/第三方客户端 */
export async function POST(req: NextRequest): Promise<Response> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');

    const body = await parseBody(req, ScopeBody);
    return await respondWithExport(body as ExportScope);
  } catch (err) {
    return jsonError(err);
  }
}
