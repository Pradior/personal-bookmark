import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { buildLocalEmbedding } from '@pb/core/embedding';
import { countMdWords, mdExcerpt, mdToHtml, mdToText } from '@pb/core/markdown';
import { getDb, item } from '@pb/db';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError, parseBody } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Body = z.object({
  title: z.string().trim().max(240).optional(),
  content: z.string().trim().min(1, '请输入内容').max(100_000),
  collectionId: z.string().uuid().nullable().optional(),
});

/**
 * 快速文本 / 剪贴板速记卡片（对标 Karakeep Text Note）
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');
    if (!auth.scopes.includes('write')) throw new ApiError(403, 'FORBIDDEN', '该令牌无写入权限');

    const body = await parseBody(req, Body);
    const md = body.content;
    const firstLine = md.split(/\r?\n/).find((l) => l.trim().length > 0)?.replace(/^#+\s*/, '').trim() ?? '';
    const title = body.title?.trim() || firstLine.slice(0, 80) || '文本速记';
    const contentHtml = mdToHtml(md);
    const contentText = mdToText(md);
    const excerpt = mdExcerpt(md, 180);
    const wordCount = countMdWords(md);
    const embedding = buildLocalEmbedding({ title, excerpt, text: contentText });

    const db = getDb();
    const [created] = await db
      .insert(item)
      .values({
        type: 'note',
        source: 'manual',
        status: 'inbox',
        title,
        excerpt,
        contentHtml,
        contentText,
        wordCount,
        embedding,
        collectionId: body.collectionId ?? null,
        fetchState: 'done',
        fetchedAt: new Date(),
      })
      .returning({ id: item.id });

    if (!created) throw new Error('保存速记失败');

    return NextResponse.json(
      { ok: true, itemId: created.id, url: `/item/${created.id}` },
      { status: 201 },
    );
  } catch (err) {
    return jsonError(err);
  }
}
