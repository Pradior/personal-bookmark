/**
 * 笔记附件：落库 + 落盘
 *
 * 图片走和抓取同一条管线（两档变体），其它文件原样存。
 *
 * 为什么在 web 里同步做而不进队列：用户点上传就在等结果，
 * 走 worker 反而多一层延迟，而且失败时没办法在编辑器里就地提示。
 *
 * 为什么这里有一份与 core/imageVariants.ts 平行的渲染实现：
 * core 主入口不能引 sharp（web 会把它编进构建产物，构建期就报
 * "Could not load the sharp module"），所以 web 侧单独实现一份，
 * 参数与 MIME 映射都从 @pb/core 取，避免两边漂移。
 *
 * 实测补充（2026-12 试过一次合并）：改成 `import { renderVariants } from '@pb/core/image'`
 * 后 `next build` 会报一堆 `Can't resolve '@img/sharp-libvips-dev/include'` /
 * `@img/sharp-wasm32/versions` —— core 的 node_modules 里 sharp 的可选依赖
 * 被 webpack 当成运行时依赖去解析了。所以**这份平行实现是必须的**，
 * 不要再试图合并；要改渲染逻辑就两边一起改（MIME 规则都在 @pb/core）。
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { and, desc, eq } from 'drizzle-orm';
import { asset, assetVariant, getDb } from '@pb/db';
import { DEFAULT_RENDER, extForMime, normalizeMime } from '@pb/core';
import { env } from './env';
import {
  MAX_ATTACHMENTS_PER_NOTE,
  attachmentMarkdown,
  extOf,
  kindForMime,
  safeFileName,
  type AttachmentKind,
} from './attachmentRules';

export type Attachment = {
  assetId: string;
  name: string;
  mime: string;
  bytes: number;
  width: number | null;
  height: number | null;
  kind: AttachmentKind;
  createdAt: string;
};

type Variants = {
  sourceMime: string;
  animated: boolean;
  sourceWidth?: number;
  sourceHeight?: number;
  display: { buf: Buffer; mime: string; width?: number; height?: number };
  thumb: { buf: Buffer; mime: string; width?: number; height?: number };
};

async function renderVariants(input: Buffer): Promise<Variants> {
  const meta = await sharp(input, { animated: true }).metadata();
  const sourceMime = normalizeMime(meta.format);
  const animated = (meta.pages ?? 1) > 1;
  const isSvg = sourceMime === 'image/svg+xml';

  let display: Variants['display'];
  if (animated || isSvg) {
    // 动图转码会丢帧，SVG 不该被栅格化 —— 都原样保存
    display = { buf: input, mime: sourceMime, width: meta.width, height: meta.height };
  } else {
    const out = await sharp(input)
      .rotate()
      .resize({
        width: DEFAULT_RENDER.maxEdge,
        height: DEFAULT_RENDER.maxEdge,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: DEFAULT_RENDER.quality })
      .toBuffer({ resolveWithObject: true });
    display = { buf: out.data, mime: 'image/webp', width: out.info.width, height: out.info.height };
  }

  const thumbOut = await sharp(input, { animated: false })
    .rotate()
    .resize({ width: 400, height: 400, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 75 })
    .toBuffer({ resolveWithObject: true });

  return {
    sourceMime,
    animated,
    sourceWidth: meta.width,
    sourceHeight: meta.height,
    display,
    thumb: {
      buf: thumbOut.data,
      mime: 'image/webp',
      width: thumbOut.info.width,
      height: thumbOut.info.height,
    },
  };
}

export type SaveResult = {
  attachment: Attachment;
  /** 直接插进正文的 Markdown */
  markdown: string;
  /** 同一篇里已存在同内容文件（去重命中） */
  duplicate: boolean;
};

/**
 * 存一个附件到笔记。
 *
 * 磁盘命名用 assetId（不用文件名）：
 * 同名文件不会互相覆盖，也避免了路径穿越与中文编码问题。
 */
export async function saveNoteAttachment(
  noteId: string,
  upload: { buffer: Buffer; name: string; mime: string },
): Promise<SaveResult> {
  const db = getDb();
  const sha256 = createHash('sha256').update(upload.buffer).digest('hex');
  const name = safeFileName(upload.name, 'attachment');

  // 同一篇里贴同一张图/同一个文件 → 复用，不重复占空间
  const [existing] = await db
    .select({
      id: asset.id,
      mime: asset.mime,
      bytes: asset.bytes,
      width: asset.width,
      height: asset.height,
      fileName: asset.fileName,
      kind: asset.kind,
      createdAt: asset.createdAt,
    })
    .from(asset)
    .where(and(eq(asset.noteId, noteId), eq(asset.sha256, sha256)))
    .limit(1);

  if (existing) {
    return {
      attachment: {
        assetId: existing.id,
        name: existing.fileName ?? name,
        mime: existing.mime,
        bytes: existing.bytes,
        width: existing.width,
        height: existing.height,
        kind: (existing.kind as AttachmentKind) ?? 'file',
        createdAt: existing.createdAt.toISOString(),
      },
      markdown: attachmentMarkdown({
        assetId: existing.id,
        name: existing.fileName ?? name,
        mime: existing.mime,
      }),
      duplicate: true,
    };
  }

  const kind = kindForMime(upload.mime, name);
  const assetId = randomUUID();
  const bucket = sha256.slice(0, 2);
  const dir = join(env.assetsDir, bucket);
  await mkdir(dir, { recursive: true });

  if (kind === 'image') {
    const variants = await renderVariants(upload.buffer);
    const displayKey = `${bucket}/${assetId}-display.${extForMime(variants.display.mime)}`;
    const thumbKey = `${bucket}/${assetId}-thumb.webp`;

    await writeFile(join(env.assetsDir, displayKey), variants.display.buf);
    await writeFile(join(env.assetsDir, thumbKey), variants.thumb.buf);

    await db.insert(asset).values({
      id: assetId,
      itemId: null,
      noteId,
      kind: 'image',
      fileName: name,
      sha256,
      sourceMime: variants.sourceMime,
      sourceWidth: variants.sourceWidth,
      sourceHeight: variants.sourceHeight,
      sourceBytes: upload.buffer.byteLength,
      mime: variants.display.mime,
      width: variants.display.width,
      height: variants.display.height,
      bytes: variants.display.buf.byteLength,
      animated: variants.animated,
      // 本地上传，没有来源地址
      originUrl: null,
      sourceAvailable: true,
      sourceStatus: 'unknown',
    });

    await db.insert(assetVariant).values([
      {
        assetId,
        variant: 'display',
        storageKey: displayKey,
        mime: variants.display.mime,
        bytes: variants.display.buf.byteLength,
        width: variants.display.width,
        height: variants.display.height,
      },
      {
        assetId,
        variant: 'thumb',
        storageKey: thumbKey,
        mime: 'image/webp',
        bytes: variants.thumb.buf.byteLength,
        width: variants.thumb.width,
        height: variants.thumb.height,
      },
    ]);

    const attachment: Attachment = {
      assetId,
      name,
      mime: variants.display.mime,
      bytes: variants.display.buf.byteLength,
      width: variants.display.width ?? null,
      height: variants.display.height ?? null,
      kind: 'image',
      createdAt: new Date().toISOString(),
    };

    return {
      attachment,
      markdown: attachmentMarkdown({ assetId, name, mime: variants.display.mime }),
      duplicate: false,
    };
  }

  // 非图片：原样落盘，只有 display 一档
  const ext = extOf(name) || extForMime(upload.mime) || 'bin';
  const key = `${bucket}/${assetId}-file.${ext}`;
  await writeFile(join(env.assetsDir, key), upload.buffer);

  const mime = upload.mime || 'application/octet-stream';
  await db.insert(asset).values({
    id: assetId,
    itemId: null,
    noteId,
    kind: kind === 'pdf' || kind === 'video' || kind === 'audio' ? kind : 'file',
    fileName: name,
    sha256,
    sourceMime: mime,
    sourceBytes: upload.buffer.byteLength,
    mime,
    bytes: upload.buffer.byteLength,
    animated: false,
    originUrl: null,
    sourceAvailable: false,
    sourceStatus: 'gone',
  });

  await db.insert(assetVariant).values([
    {
      assetId,
      variant: 'display',
      storageKey: key,
      mime,
      bytes: upload.buffer.byteLength,
    },
  ]);

  const attachment: Attachment = {
    assetId,
    name,
    mime,
    bytes: upload.buffer.byteLength,
    width: null,
    height: null,
    kind,
    createdAt: new Date().toISOString(),
  };

  return {
    attachment,
    markdown: attachmentMarkdown({ assetId, name, mime }),
    duplicate: false,
  };
}

export async function listNoteAttachments(noteId: string): Promise<Attachment[]> {
  const db = getDb();
  const rows = await db
    .select({
      id: asset.id,
      fileName: asset.fileName,
      mime: asset.mime,
      bytes: asset.bytes,
      width: asset.width,
      height: asset.height,
      kind: asset.kind,
      createdAt: asset.createdAt,
    })
    .from(asset)
    .where(eq(asset.noteId, noteId))
    .orderBy(desc(asset.createdAt))
    .limit(MAX_ATTACHMENTS_PER_NOTE);

  return rows.map((r) => ({
    assetId: r.id,
    name: r.fileName ?? '附件',
    mime: r.mime,
    bytes: r.bytes,
    width: r.width,
    height: r.height,
    kind: (r.kind as AttachmentKind) ?? 'file',
    createdAt: r.createdAt.toISOString(),
  }));
}

/** 附件数是否已达上限 */
export async function countNoteAttachments(noteId: string): Promise<number> {
  const rows = await listNoteAttachments(noteId);
  return rows.length;
}
