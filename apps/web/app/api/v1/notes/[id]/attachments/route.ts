import { NextResponse, type NextRequest } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { asset, assetVariant, getDb } from '@pb/db';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError } from '@/lib/api';
import { deleteAssetFiles } from '@/lib/storage';
import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS_PER_NOTE,
  isAllowedAttachmentSize,
} from '@/lib/attachmentRules';
import { countNoteAttachments, listNoteAttachments, saveNoteAttachment } from '@/lib/noteAttachments';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');

    const { id } = await ctx.params;
    if (!UUID_RE.test(id)) throw new ApiError(400, 'BAD_REQUEST', 'id 不是合法 UUID');

    return NextResponse.json({ attachments: await listNoteAttachments(id) });
  } catch (err) {
    return jsonError(err);
  }
}

/**
 * 上传附件（multipart，字段名 `file`，支持多选）。
 *
 * 为什么同步处理：用户在编辑器里等结果，走队列只会更慢，
 * 而且失败时没地方就地提示（见 lib/noteAttachments.ts 文件头）。
 */
export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');
    if (!auth.scopes.includes('write')) throw new ApiError(403, 'FORBIDDEN', '该令牌无写入权限');

    const { id } = await ctx.params;
    if (!UUID_RE.test(id)) throw new ApiError(400, 'BAD_REQUEST', 'id 不是合法 UUID');

    const form = await req.formData().catch(() => null);
    if (!form) throw new ApiError(400, 'BAD_REQUEST', '需要 multipart/form-data');

    const files = form.getAll('file').filter((v): v is File => v instanceof File);
    if (files.length === 0) throw new ApiError(400, 'BAD_REQUEST', '没有收到文件');

    const existing = await countNoteAttachments(id);
    if (existing + files.length > MAX_ATTACHMENTS_PER_NOTE) {
      throw new ApiError(
        400,
        'BAD_REQUEST',
        `单条笔记最多 ${MAX_ATTACHMENTS_PER_NOTE} 个附件（已有 ${existing} 个）`,
      );
    }

    const saved = [];
    for (const file of files) {
      if (!isAllowedAttachmentSize(file.size)) {
        throw new ApiError(
          400,
          'BAD_REQUEST',
          `${file.name} 太大（上限 ${Math.round(MAX_ATTACHMENT_BYTES / 1024 / 1024)}MB）`,
        );
      }
      const buffer = Buffer.from(await file.arrayBuffer());
      saved.push(
        await saveNoteAttachment(id, {
          buffer,
          name: file.name,
          mime: file.type,
        }),
      );
    }

    return NextResponse.json({ saved }, { status: 201 });
  } catch (err) {
    return jsonError(err);
  }
}

/**
 * 删除一个附件。
 *
 * 数据库行靠外键级联，但**磁盘文件不会** —— 所以这里先查 storageKey
 * 再删文件，否则附件会变成永远不会被引用的孤儿，在 NAS 上慢慢吃空间。
 */
export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');
    if (!auth.scopes.includes('write')) throw new ApiError(403, 'FORBIDDEN', '该令牌无写入权限');

    const { id } = await ctx.params;
    if (!UUID_RE.test(id)) throw new ApiError(400, 'BAD_REQUEST', 'id 不是合法 UUID');

    const assetId = req.nextUrl.searchParams.get('assetId');
    if (!assetId || !UUID_RE.test(assetId)) {
      throw new ApiError(400, 'BAD_REQUEST', '缺少 assetId');
    }

    const db = getDb();
    const variants = await db
      .select({ storageKey: assetVariant.storageKey })
      .from(assetVariant)
      .innerJoin(asset, eq(assetVariant.assetId, asset.id))
      .where(and(eq(asset.id, assetId), eq(asset.noteId, id)));

    if (variants.length === 0) throw new ApiError(404, 'NOT_FOUND', '附件不存在');

    await db.delete(asset).where(and(eq(asset.id, assetId), eq(asset.noteId, id)));
    await deleteAssetFiles(variants.map((v) => v.storageKey));

    return NextResponse.json({ ok: true });
  } catch (err) {
    return jsonError(err);
  }
}
