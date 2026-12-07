/**
 * 视频落盘（worker 侧）
 *
 * 与图片的区别：视频不做转码（先不做 ffmpeg），**流式写盘**不占内存。
 * 只存一档：variant='display'，mime 用响应头的真实类型。
 */
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { and, eq, sql } from 'drizzle-orm';
import { asset, assetVariant, type Database } from '@pb/db';
import { DESKTOP_UA } from '@pb/core';

const MIN_VIDEO_BYTES = 4096;

/** 拒绝明显不是视频的响应（比如风控 HTML 页、错误 JSON、m3u8 文本、或误判的图片） */
function isPlausibleVideoMime(mime: string): boolean {
  const m = mime.toLowerCase();
  if (m.startsWith('video/')) return true;
  if (m === 'application/octet-stream' || m === 'binary/octet-stream') return true;
  return false;
}

/** 当前已占用的视频总字节数 */
export async function videoUsageBytes(db: Database): Promise<number> {
  const rows = await db
    .select({ total: sql<number>`coalesce(sum(${asset.bytes}), 0)::bigint` })
    .from(asset)
    .where(eq(asset.kind, 'video'));
  return Number(rows[0]?.total ?? 0);
}

export type IngestVideoOptions = {
  url: string;
  referer?: string;
  userAgent?: string;
  cookie?: string;
  itemId: string;
  assetsDir: string;
  /** 单条上限（字节）；超过直接放弃，避免把 NAS 塞满 */
  maxBytes: number;
  /** 视频总量上限（字节）；0 = 不限 */
  quotaBytes?: number;
};


export type IngestedVideo = {
  assetId: string;
  bytes: number;
  mime: string;
};

/** 从 content-type / url 推扩展名 */
export function videoExt(mime: string, url: string): string {
  const m = mime.toLowerCase();
  if (m.includes('mp4')) return 'mp4';
  if (m.includes('webm')) return 'webm';
  if (m.includes('quicktime')) return 'mov';
  if (m.includes('mpeg')) return 'mpg';

  const pathname = (() => {
    try {
      return new URL(url).pathname;
    } catch {
      return '';
    }
  })();
  const fromUrl = /\.(mp4|webm|mov|m4v|mpg)$/i.exec(pathname)?.[1];
  return (fromUrl ?? 'mp4').toLowerCase();
}

/**
 * 下载视频到 assets 并写库。
 *
 * 失败返回 null：单条视频失败不该让整条采集任务失败（条目仍保留封面与链接）。
 */
export async function ingestVideo(
  db: Database,
  options: IngestVideoOptions,
): Promise<IngestedVideo | { quotaExceeded: true } | null> {
  const { url, referer, userAgent, cookie, itemId, assetsDir, maxBytes, quotaBytes } = options;

  if (quotaBytes && quotaBytes > 0) {
    const used = await videoUsageBytes(db);
    if (used >= quotaBytes) {
      console.warn(
        `[video] 配额已满（${Math.round(used / 1024 / 1024 / 1024)}GB / ` +
          `${Math.round(quotaBytes / 1024 / 1024 / 1024)}GB），跳过下载`,
      );
      return { quotaExceeded: true } as const;
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10 * 60_000);

  const assetId = randomUUID();
  const bucket = assetId.slice(0, 2);
  const dir = join(assetsDir, bucket);
  await mkdir(dir, { recursive: true });

  // 先写 .part，成功后改名：避免中断留下"看起来完整"的半截文件
  const partPath = join(dir, `${assetId}.part`);

  try {
    const res = await fetch(url, {
      headers: {
        ...(referer ? { referer } : {}),
        'user-agent': userAgent || DESKTOP_UA,
        ...(cookie ? { cookie } : {}),
      },
      signal: controller.signal,
      redirect: 'follow',
    });

    if (!res.ok || !res.body) {
      console.warn(`[video] 下载失败 HTTP ${res.status}: ${url.slice(0, 120)}`);
      return null;
    }

    const rawMime = (res.headers.get('content-type') ?? '').split(';')[0]?.trim() || '';
    if (rawMime && !isPlausibleVideoMime(rawMime)) {
      console.warn(`[video] 响应不是视频（content-type=${rawMime}），跳过: ${url.slice(0, 120)}`);
      return null;
    }
    const mime = rawMime && rawMime.startsWith('video/') ? rawMime : 'video/mp4';
    const declared = Number(res.headers.get('content-length') ?? 0);
    if (declared > 0 && declared > maxBytes) {
      console.warn(`[video] 超过上限（${Math.round(declared / 1024 / 1024)}MB），跳过`);
      return null;
    }

    const hash = createHash('sha256');
    let written = 0;

    const sink = createWriteStream(partPath);
    const source = Readable.fromWeb(res.body as never);

    // 边下边算哈希 + 计数；超限立刻掐断
    const probe = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        written += chunk.length;
        if (written > maxBytes) {
          cb(new Error('视频超过大小上限'));
          return;
        }
        hash.update(chunk);
        cb(null, chunk);
      },
    });

    await pipeline(source, probe, sink);

    if (written < MIN_VIDEO_BYTES) {
      console.warn(`[video] 文件过小（${written}B），疑似无效流，跳过: ${url.slice(0, 100)}`);
      await unlink(partPath).catch(() => undefined);
      return null;
    }

    const ext = videoExt(mime, url);
    const storageKey = `${bucket}/${assetId}.${ext}`;
    await rename(partPath, join(assetsDir, storageKey));

    const sha256 = hash.digest('hex');
    const info = await stat(join(assetsDir, storageKey));

    await db.insert(asset).values({
      id: assetId,
      itemId,
      kind: 'video',
      sha256,
      sourceMime: mime,
      sourceBytes: info.size,
      mime,
      bytes: info.size,
      animated: false,
      originUrl: url.slice(0, 2000),
      originReferer: referer ?? null,
      originUserAgent: userAgent ?? null,
      sourceAvailable: true,
      sourceStatus: 'ok',
    });

    await db.insert(assetVariant).values([
      {
        assetId,
        variant: 'display',
        storageKey,
        mime,
        bytes: info.size,
      },
    ]);

    return { assetId, bytes: info.size, mime };
  } catch (err) {
    console.warn(
      `[video] 落盘失败: ${err instanceof Error ? err.message : String(err)} ${url.slice(0, 100)}`,
    );
    await unlink(partPath).catch(() => undefined);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** 同一条目已有的视频（避免重复下载） */
export async function existingVideo(db: Database, itemId: string): Promise<string | null> {
  const rows = await db
    .select({ id: asset.id })
    .from(asset)
    .where(and(eq(asset.itemId, itemId), eq(asset.kind, 'video')))
    .limit(1);
  return rows[0]?.id ?? null;
}
