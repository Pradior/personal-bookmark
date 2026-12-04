import { NextResponse, type NextRequest } from 'next/server';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError } from '@/lib/api';
import {
  MAX_VIDEO_BYTES,
  MAX_VIDEO_TOTAL_BYTES,
  createVideoItem,
  saveUploadedVideo,
  videoUsageBytes,
} from '@/lib/video';
import { env } from '@/lib/env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * 手动上传视频
 *
 * 用**原始请求体**而不是 multipart：Next 的 formData 会把整个文件缓冲进
 * 内存，500MB 的视频能直接把容器打爆。这里直接读流写盘。
 *
 *   POST /api/v1/items/video?title=xxx&url=https://...
 *   content-type: video/mp4
 *   body: <文件字节>
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');
    if (!auth.scopes.includes('write')) throw new ApiError(403, 'FORBIDDEN', '该令牌无写入权限');

    if (!req.body) throw new ApiError(400, 'BAD_REQUEST', '请求体为空');

    const declared = Number(req.headers.get('content-length') ?? 0);
    if (declared > MAX_VIDEO_BYTES) {
      throw new ApiError(
        413,
        'BAD_REQUEST',
        `视频太大（上限 ${Math.round(MAX_VIDEO_BYTES / 1024 / 1024)}MB）`,
      );
    }

    const title =
      (req.nextUrl.searchParams.get('title') ?? '').trim() ||
      (req.headers.get('x-pb-filename') ?? '').replace(/\.[^.]+$/, '') ||
      '本地视频';
    const sourceUrl = req.nextUrl.searchParams.get('url')?.trim() || null;

    if (sourceUrl && !/^https?:\/\//i.test(sourceUrl)) {
      throw new ApiError(400, 'BAD_REQUEST', 'url 必须是 http(s)');
    }

    const itemId = await createVideoItem({ title, sourceUrl });

    const mime = (req.headers.get('content-type') ?? 'video/mp4').split(';')[0]?.trim();
    const filename = req.headers.get('x-pb-filename') ?? 'upload.mp4';

    const saved = await saveUploadedVideo(itemId, req.body, {
      mime: mime || 'video/mp4',
      filename,
    });

    console.log(
      `[video] 手动上传 ${Math.round(saved.bytes / 1024 / 1024)}MB ` +
        `${saved.mime} → item=${itemId}（assets=${env.assetsDir}）`,
    );

    return NextResponse.json(
      {
        ok: true,
        itemId,
        assetId: saved.assetId,
        bytes: saved.bytes,
        mime: saved.mime,
        url: `/item/${itemId}`,
      },
      { status: 201 },
    );
  } catch (err) {
    return jsonError(err);
  }
}

/** 视频占用与配额（设置页显示用） */
export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');

    const used = await videoUsageBytes();
    return NextResponse.json({
      usedBytes: used,
      quotaBytes: MAX_VIDEO_TOTAL_BYTES,
      percent:
        MAX_VIDEO_TOTAL_BYTES > 0
          ? Math.min(100, Math.round((used / MAX_VIDEO_TOTAL_BYTES) * 100))
          : 0,
    });
  } catch (err) {
    return jsonError(err);
  }
}
