import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { NextResponse, type NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';
import { buildLocalEmbedding } from '@pb/core/embedding';
import { asset, assetVariant, getDb, item } from '@pb/db';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError } from '@/lib/api';
import { env } from '@/lib/env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_PDF_BYTES = 50 * 1024 * 1024;

const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
]);

function extOfMime(mime: string): string {
  switch (mime) {
    case 'image/jpeg':
      return 'jpg';
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    case 'image/gif':
      return 'gif';
    case 'image/avif':
      return 'avif';
    case 'application/pdf':
      return 'pdf';
    default:
      return 'bin';
  }
}

/** 从 PDF 原始字节里粗提取可见 ASCII/UTF 标题与文本片段，用于搜索兜底 */
function extractPdfFallbackText(buf: Buffer, fallbackName: string): string {
  const sample = buf.subarray(0, Math.min(buf.length, 512 * 1024)).toString('latin1');
  const matches = sample.match(/\(([\x20-\x7e]{4,120})\)/g) ?? [];
  const words = matches
    .slice(0, 120)
    .map((m) => m.slice(1, -1).replace(/\\([()\\])/g, '$1'))
    .filter((s) => /[a-zA-Z0-9]{2,}/.test(s));
  return `${fallbackName}\n${words.join(' ')}`.slice(0, 4000);
}

/**
 * 上传图片或 PDF 作为收藏条目（对标 Karakeep Image / PDF Asset 收藏）
 *
 *   POST /api/v1/items/upload?title=xxx&note=yyy
 *   content-type: image/* | application/pdf
 *   x-pb-filename: ...
 *   body: <原始文件字节>
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');
    if (!auth.scopes.includes('write')) throw new ApiError(403, 'FORBIDDEN', '该令牌无写入权限');

    const mime = (req.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    const isPdf = mime === 'application/pdf';
    const isImg = ALLOWED_IMAGE_MIMES.has(mime);

    if (!isPdf && !isImg) {
      throw new ApiError(400, 'BAD_REQUEST', '仅支持上传图片（JPG/PNG/WebP/GIF）或 PDF 文件');
    }

    const maxBytes = isPdf ? MAX_PDF_BYTES : MAX_IMAGE_BYTES;
    const declared = Number(req.headers.get('content-length') ?? 0);
    if (declared > maxBytes) {
      throw new ApiError(
        413,
        'BAD_REQUEST',
        `文件过大（${isPdf ? 'PDF 上限 50MB' : '图片上限 25MB'}）`,
      );
    }

    const buf = Buffer.from(await req.arrayBuffer());
    if (buf.length === 0) throw new ApiError(400, 'BAD_REQUEST', '文件内容为空');
    if (buf.length > maxBytes) {
      throw new ApiError(413, 'BAD_REQUEST', '文件超过大小上限');
    }

    const rawName = decodeURIComponent(req.headers.get('x-pb-filename') ?? '').trim();
    const fileName = rawName || (isPdf ? 'document.pdf' : `image.${extOfMime(mime)}`);
    const title =
      (req.nextUrl.searchParams.get('title') ?? '').trim() ||
      fileName.replace(/\.[^.]+$/, '') ||
      (isPdf ? 'PDF 文档' : '收藏图片');
    const noteText = (req.nextUrl.searchParams.get('note') ?? '').trim();

    const sha256 = createHash('sha256').update(buf).digest('hex');
    const ext = extOfMime(mime);
    const storageKey = `${sha256.slice(0, 2)}/${sha256}-display.${ext}`;
    const absPath = join(env.assetsDir, storageKey);
    await mkdir(dirname(absPath), { recursive: true });
    await writeFile(absPath, buf);

    const db = getDb();
    const contentText = isPdf
      ? `${noteText ? `${noteText}\n` : ''}${extractPdfFallbackText(buf, title)}`
      : `${title}${noteText ? `\n${noteText}` : ''}`;
    const embedding = buildLocalEmbedding({ title, excerpt: noteText || fileName, text: contentText });

    const [createdItem] = await db
      .insert(item)
      .values({
        type: isPdf ? 'article' : 'image',
        source: 'manual',
        status: 'inbox',
        title,
        siteName: isPdf ? 'PDF 文档' : '本地图片',
        excerpt: noteText || `${fileName}（${(buf.length / 1024 / 1024).toFixed(2)} MB）`,
        contentText,
        wordCount: contentText.length,
        embedding,
        fetchState: 'done',
        fetchedAt: new Date(),
      })
      .returning({ id: item.id });

    if (!createdItem) throw new Error('创建条目失败');

    const [createdAsset] = await db
      .insert(asset)
      .values({
        itemId: createdItem.id,
        kind: isPdf ? 'pdf' : 'image',
        fileName: fileName.slice(0, 200),
        sha256,
        sourceMime: mime,
        sourceBytes: buf.length,
        mime,
        bytes: buf.length,
        animated: mime === 'image/gif',
      })
      .returning({ id: asset.id });

    if (!createdAsset) throw new Error('保存资源记录失败');

    await db.insert(assetVariant).values({
      assetId: createdAsset.id,
      variant: 'display',
      storageKey,
      mime,
      bytes: buf.length,
    });

    if (isImg) {
      // 图片同步写入 thumb 变体，让列表卡片封面立即可见
      await db.insert(assetVariant).values({
        assetId: createdAsset.id,
        variant: 'thumb',
        storageKey,
        mime,
        bytes: buf.length,
      });
    }

    const contentHtml = isImg
      ? `<figure><img src="/api/v1/assets/${createdAsset.id}" alt="${title.replace(/"/g, '&quot;')}" />${noteText ? `<figcaption>${noteText.replace(/</g, '&lt;')}</figcaption>` : ''}</figure>`
      : noteText
        ? `<p>${noteText.replace(/</g, '&lt;')}</p>`
        : null;

    await db
      .update(item)
      .set({
        coverAssetId: isImg ? createdAsset.id : null,
        contentHtml,
        meta: isPdf
          ? { pdfAssetId: createdAsset.id, fileName, fileBytes: buf.length }
          : { imageAssetId: createdAsset.id, fileName, fileBytes: buf.length },
      })
      .where(eq(item.id, createdItem.id));

    return NextResponse.json(
      {
        ok: true,
        itemId: createdItem.id,
        assetId: createdAsset.id,
        kind: isPdf ? 'pdf' : 'image',
        url: `/item/${createdItem.id}`,
      },
      { status: 201 },
    );
  } catch (err) {
    return jsonError(err);
  }
}
