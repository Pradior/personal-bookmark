import { NextResponse, type NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, item } from '@pb/db';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError } from '@/lib/api';
import { listHighlights } from '@/lib/highlights';
import { createNote } from '@/lib/notebooks';
import { tagsOf } from '@/lib/taxonomy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const Body = z
  .object({
    notebookId: z.string().uuid().nullable().optional(),
    includeExcerpt: z.boolean().optional(),
  })
  .optional();

const COLOR_DOT: Record<string, string> = {
  yellow: '🟡',
  green: '🟢',
  blue: '🔵',
  pink: '🩷',
};

/**
 * 一键将「网络摘取（含 AI 摘要 + 高亮批注）」转存为笔记本里的读书笔记，
 * 打通 摘取 → 标注 → 笔记本 知识沉淀闭环。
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

    const rawBody = await req.text().catch(() => '');
    const body = rawBody.trim()
      ? Body.parse(JSON.parse(rawBody))
      : undefined;

    const db = getDb();
    const [row] = await db.select().from(item).where(eq(item.id, id)).limit(1);
    if (!row) throw new ApiError(404, 'NOT_FOUND', '条目不存在');

    const [highlights, tagMap] = await Promise.all([
      listHighlights(id),
      tagsOf([id]),
    ]);
    const itemTags = tagMap.get(id) ?? [];

    const lines: string[] = [];
    const metaParts: string[] = [];
    if (row.author) metaParts.push(`作者：${row.author}`);
    if (row.siteName) metaParts.push(`来源：${row.siteName}`);
    if (row.url) metaParts.push(`[原文链接](${row.url})`);
    metaParts.push(`[查看原摘取](/item/${row.id})`);
    lines.push(`> ${metaParts.join(' · ')}`);
    lines.push('');

    if (row.aiSummary) {
      lines.push('## AI 摘要');
      lines.push('');
      lines.push(row.aiSummary);
      lines.push('');
    }

    if (row.aiKeyPoints && row.aiKeyPoints.length > 0) {
      lines.push('## 核心要点');
      lines.push('');
      for (const kp of row.aiKeyPoints) {
        lines.push(`- ${kp}`);
      }
      lines.push('');
    }

    if (highlights.length > 0) {
      lines.push(`## 高亮与批注（${highlights.length}）`);
      lines.push('');
      for (const hl of highlights) {
        const dot = COLOR_DOT[hl.color] ?? '🟡';
        lines.push(`> ${dot} ${hl.quote}`);
        if (hl.note) {
          lines.push(`>`);
          lines.push(`> **批注**：${hl.note}`);
        }
        lines.push('');
      }
    }

    if (body?.includeExcerpt !== false && row.excerpt && !row.aiSummary) {
      lines.push('## 内容摘录');
      lines.push('');
      lines.push(row.excerpt);
      lines.push('');
    }

    lines.push('## 我的思考');
    lines.push('');
    lines.push('- ');

    const noteTitle = `${row.title?.trim() || '未命名摘取'} · 读书笔记`;
    const created = await createNote({
      notebookId: body?.notebookId ?? null,
      title: noteTitle,
      contentMd: lines.join('\n'),
      tags: itemTags,
    });

    return NextResponse.json(
      {
        noteId: created.id,
        title: created.title,
        url: `/notes?note=${created.id}`,
      },
      { status: 201 },
    );
  } catch (err) {
    return jsonError(err);
  }
}
