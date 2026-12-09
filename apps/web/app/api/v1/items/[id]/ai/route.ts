import { NextResponse, type NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, item } from '@pb/db';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError, parseBody } from '@/lib/api';
import { askArticle, readItemAiConfig, summarizeArticle } from '@/lib/llmItem';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const Body = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('summarize'),
    force: z.boolean().optional(),
  }),
  z.object({
    action: z.literal('ask'),
    question: z.string().trim().min(1, '请输入问题').max(1000),
    history: z
      .array(
        z.object({
          role: z.enum(['user', 'assistant']),
          content: z.string().max(2000),
        }),
      )
      .max(10)
      .optional(),
  }),
]);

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

    const body = await parseBody(req, Body);
    const db = getDb();
    const [row] = await db.select().from(item).where(eq(item.id, id)).limit(1);
    if (!row) throw new ApiError(404, 'NOT_FOUND', '条目不存在');

    if (body.action === 'summarize' && !body.force && row.aiSummary) {
      return NextResponse.json({
        summary: row.aiSummary,
        keyPoints: row.aiKeyPoints ?? [],
        cached: true,
        updatedAt: row.aiUpdatedAt?.toISOString() ?? null,
      });
    }

    const config = readItemAiConfig();
    if (!config) {
      throw new ApiError(
        503,
        'SERVICE_DISABLED',
        'AI 功能未配置：请在 .env 中设置 DEEPSEEK_API_KEY（或 OPENAI_API_KEY）后重启 pb-web',
      );
    }

    const text = (row.contentText ?? row.excerpt ?? '').trim();
    if (text.length < 20) {
      throw new ApiError(400, 'BAD_REQUEST', '正文内容过短，无法进行 AI 分析');
    }

    if (body.action === 'summarize') {
      const res = await summarizeArticle(
        {
          title: row.title,
          author: row.author,
          siteName: row.siteName,
          text,
        },
        config,
      );
      const now = new Date();
      await db
        .update(item)
        .set({
          aiSummary: res.summary,
          aiKeyPoints: res.keyPoints,
          aiUpdatedAt: now,
          updatedAt: now,
        })
        .where(eq(item.id, id));

      return NextResponse.json({
        summary: res.summary,
        keyPoints: res.keyPoints,
        model: res.model,
        cached: false,
        updatedAt: now.toISOString(),
      });
    }

    const ans = await askArticle(
      {
        title: row.title,
        text,
        question: body.question,
        history: body.history,
      },
      config,
    );
    return NextResponse.json(ans);
  } catch (err) {
    if (err instanceof Error && /模型返回|空摘要|空内容|aborted/i.test(err.message)) {
      return NextResponse.json(
        { error: { code: 'UPSTREAM_FAILED', message: err.message } },
        { status: 502 },
      );
    }
    return jsonError(err);
  }
}
