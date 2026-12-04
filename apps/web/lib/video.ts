/**
 * 视频：取条目的视频资源 + 手动上传
 *
 * 视频文件走和图片同一套 asset/assetVariant：
 *   kind='video'，variant='display'（只存一档，不转码）
 */
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { and, eq, sql } from 'drizzle-orm';
import { asset, assetVariant, getDb, item } from '@pb/db';
import { env } from './env';

/** 视频单条上限：500MB（超过就拒绝，别把 NAS 塞满） */
export const MAX_VIDEO_BYTES = Number(env.maxVideoBytes ?? 500 * 1024 * 1024);

/** 视频总量上限 */
export const MAX_VIDEO_TOTAL_BYTES = Number(env.maxVideoTotalBytes ?? 20 * 1024 * 1024 * 1024);

/** 当前已占用的视频总字节数 */
export async function videoUsageBytes(): Promise<number> {
  const db = getDb();
  const rows = await db
    .select({ total: sql<number>`coalesce(sum(${asset.bytes}), 0)::bigint` })
    .from(asset)
    .where(eq(asset.kind, 'video'));
  return Number(rows[0]?.total ?? 0);
}

export type VideoAsset = {
  assetId: string;
  mime: string;
  bytes: number;
};

/** 取某条目的视频（没有就 null） */
export async function getItemVideo(itemId: string): Promise<VideoAsset | null> {
  const db = getDb();
  const rows = await db
    .select({ id: asset.id, mime: asset.mime, bytes: asset.bytes })
    .from(asset)
    .innerJoin(
      assetVariant,
      and(eq(assetVariant.assetId, asset.id), eq(assetVariant.variant, 'display')),
    )
    .where(and(eq(asset.itemId, itemId), eq(asset.kind, 'video')))
    .limit(1);

  const row = rows[0];
  return row ? { assetId: row.id, mime: row.mime, bytes: row.bytes } : null;
}

function extOf(mime: string, filename: string): string {
  const m = mime.toLowerCase();
  if (m.includes('mp4')) return 'mp4';
  if (m.includes('webm')) return 'webm';
  if (m.includes('quicktime')) return 'mov';
  const fromName = /\.(mp4|webm|mov|m4v)$/i.exec(filename)?.[1];
  return (fromName ?? 'mp4').toLowerCase();
}

/**
 * 手动上传一个视频（流式写盘，不进内存）。
 *
 * 为什么不用 formData：Next 的 formData 会把整个文件缓冲进内存，
 * 500MB 的视频能直接把容器打爆。这里直接读请求体流。
 */
export async function saveUploadedVideo(
  itemId: string,
  body: ReadableStream<Uint8Array>,
  options: { mime: string; filename: string },
): Promise<VideoAsset> {
  const db = getDb();

  if (MAX_VIDEO_TOTAL_BYTES > 0) {
    const used = await videoUsageBytes();
    if (used >= MAX_VIDEO_TOTAL_BYTES) {
      throw new Error('视频配额已满（清理回收站后自动释放）');
    }
  }

  const assetId = randomUUID();
  const bucket = assetId.slice(0, 2);
  const dir = join(env.assetsDir, bucket);
  await mkdir(dir, { recursive: true });

  const partPath = join(dir, `${assetId}.part`);
  const mime = options.mime || 'video/mp4';
  const hash = createHash('sha256');
  let written = 0;

  const probe = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      written += chunk.length;
      if (written > MAX_VIDEO_BYTES) {
        cb(new Error('视频超过大小上限'));
        return;
      }
      hash.update(chunk);
      cb(null, chunk);
    },
  });

  try {
    await pipeline(
      Readable.fromWeb(body as never),
      probe,
      createWriteStream(partPath),
    );

    const ext = extOf(mime, options.filename);
    const storageKey = `${bucket}/${assetId}.${ext}`;
    await rename(partPath, join(env.assetsDir, storageKey));
    const info = await stat(join(env.assetsDir, storageKey));

    await db.insert(asset).values({
      id: assetId,
      itemId,
      kind: 'video',
      sha256: hash.digest('hex'),
      sourceMime: mime,
      sourceBytes: info.size,
      mime,
      bytes: info.size,
      animated: false,
      originUrl: null,
      sourceAvailable: false,
      sourceStatus: 'gone',
    });

    await db.insert(assetVariant).values([
      { assetId, variant: 'display', storageKey, mime, bytes: info.size },
    ]);

    return { assetId, mime, bytes: info.size };
  } catch (err) {
    await unlink(partPath).catch(() => undefined);
    throw err;
  }
}

/** 手动上传：建条目（type=video，直接 done，不进抓取队列） */
export async function createVideoItem(options: {
  title: string;
  sourceUrl: string | null;
}): Promise<string> {
  const db = getDb();
  const [row] = await db
    .insert(item)
    .values({
      type: 'video',
      source: 'manual',
      status: 'inbox',
      url: options.sourceUrl,
      canonicalUrl: options.sourceUrl,
      title: options.title.slice(0, 300),
      fetchState: 'done',
      fetchedAt: new Date(),
      meta: { client: 'upload' },
    })
    .returning({ id: item.id });

  if (!row) throw new Error('创建条目失败');
  return row.id;
}
