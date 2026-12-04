import { and, eq } from 'drizzle-orm';
import { asset, assetVariant, getDb } from '@pb/db';
import { ApiError } from './api';
import { authenticate } from './session';
import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { readAsset, resolveAssetPath, statAsset } from './storage';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(id: string): boolean {
  return UUID_RE.test(id);
}

/** 读取某个变体并返回可缓存的响应（支持 If-None-Match） */
export async function respondWithVariant(
  assetId: string,
  variant: 'display' | 'thumb',
  req: Request,
): Promise<Response> {
  /**
   * 图片也要鉴权。
   *
   * middleware 现在对 /api/* 一律放行（只有路由自己知道用哪种凭证），
   * 所以这里必须自己验 —— 否则知道 assetId 的任何人都能拉图。
   * 阅读器里的 <img> 是同源请求，会带上会话 Cookie，不影响显示。
   */
  const auth = await authenticate(req);
  if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');

  if (!isUuid(assetId)) {
    throw new ApiError(400, 'BAD_REQUEST', 'assetId 不是合法 UUID');
  }

  const db = getDb();
  const rows = await db
    .select({ storageKey: assetVariant.storageKey, mime: assetVariant.mime })
    .from(assetVariant)
    .where(and(eq(assetVariant.assetId, assetId), eq(assetVariant.variant, variant)))
    .limit(1);

  const row = rows[0];
  if (!row) {
    throw new ApiError(404, 'NOT_FOUND', `该资源没有 ${variant} 变体`);
  }

  try {
    const stat = await statAsset(row.storageKey);

    const inm = req.headers.get('if-none-match');
    if (inm && inm === stat.etag) {
      return new Response(null, { status: 304, headers: { etag: stat.etag } });
    }

    const baseHeaders: Record<string, string> = {
      'content-type': row.mime,
      etag: stat.etag,
      // 视频支持拖动进度条的前提：告诉浏览器可以按区间取
      'accept-ranges': 'bytes',
      // 内容寻址 + 文件名带 assetId，可以永久缓存
      'cache-control': 'public, max-age=31536000, immutable',
    };

    /**
     * Range 请求：只回请求的区间。
     *
     * 这是 <video> 能拖动、能边下边播的前提 —— 之前整文件读进内存返回 200，
     * 浏览器拿不到 Content-Range 就只能从头下完才允许 seek。
     */
    const range = parseRange(req.headers.get('range'), stat.size);
    if (range) {
      const { start, end } = range;
      const stream = createReadStream(resolveAssetPath(row.storageKey), { start, end });
      return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, {
        status: 206,
        headers: {
          ...baseHeaders,
          'content-length': String(end - start + 1),
          'content-range': `bytes ${start}-${end}/${stat.size}`,
        },
      });
    }

    // 没有 Range：小文件（图片）直接读；大文件（视频）流式，不占内存
    if (stat.size <= 2 * 1024 * 1024) {
      const file = await readAsset(row.storageKey);
      return new Response(new Uint8Array(file.body), {
        status: 200,
        headers: { ...baseHeaders, 'content-length': String(stat.size) },
      });
    }

    const stream = createReadStream(resolveAssetPath(row.storageKey));
    return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, {
      status: 200,
      headers: { ...baseHeaders, 'content-length': String(stat.size) },
    });
  } catch (err) {
    console.error('[assets] 读文件失败', err);
    throw new ApiError(404, 'NOT_FOUND', '资源文件不存在（可能尚未转码完成）');
  }
}

/**
 * 解析 Range 头。
 *
 * 只支持单区间 `bytes=a-b` / `bytes=a-` / `bytes=-n`（浏览器预加载和拖动
 * 只会发这几种）；多区间（`bytes=0-1,5-6`）直接忽略，退回整文件 ——
 * 视频播放器不会发这种，实现它没有收益。
 */
export function parseRange(
  header: string | null,
  size: number,
): { start: number; end: number } | null {
  if (!header || size <= 0) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null;

  const [, rawStart, rawEnd] = m;
  let start: number;
  let end: number;

  if (rawStart === '' && rawEnd === '') return null;

  if (rawStart === '') {
    // 后缀区间：最后 n 字节
    const suffix = Number(rawEnd);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd === '' ? size - 1 : Number(rawEnd);
  }

  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  if (start < 0 || start >= size) return null;
  if (end < start) return null;
  end = Math.min(end, size - 1);

  return { start, end };
}

export { asset };
