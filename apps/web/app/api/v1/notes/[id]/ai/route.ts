import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError, parseBody } from '@/lib/api';
import { AI_ACTIONS, applyAiResult, findAiAction } from '@/lib/aiWriting';
import { readWriteConfig, runWritingTask } from '@/lib/llmWrite';
import { getNote } from '@/lib/notebooks';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const Body = z.object({
  action: z.string().min(1),
  /** 选中的文字；不传 = 处理全文 */
  selection: z.string().max(50_000).optional(),
  /** true 时只返回结果，不拼进正文 */
  previewOnly: z.boolean().optional(),
});

/**
 * AI 写作
 *
 * 只返回"结果 + 拼好的新正文"，**不直接写库**：
 * 由客户端确认后再走 PATCH（那样才会触发版本历史快照，
 * 用户也能在应用前看到预览、随时放弃）。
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

    const body = await parseBody(req, Body);
    const spec = findAiAction(body.action);
    if (!spec) {
      throw new ApiError(
        400,
        'BAD_REQUEST',
        `不支持的动作：${body.action}（可用：${AI_ACTIONS.map((a) => a.id).join(', ')}）`,
      );
    }

    const config = readWriteConfig();
    if (!config) {
      throw new ApiError(
        503,
        'SERVICE_DISABLED',
        'AI 写作未开启：在 .env 里设置 LLM_WRITE=true 与 DEEPSEEK_API_KEY，然后重启 pb-web',
      );
    }

    const note = await getNote(id);
    if (!note) throw new ApiError(404, 'NOT_FOUND', '笔记不存在');

    const selection = body.selection?.trim() || null;
    const target = selection ?? note.contentMd;
    if (target.trim().length === 0) {
      throw new ApiError(400, 'BAD_REQUEST', '内容为空，没什么可处理的');
    }

    const { result, model } = await runWritingTask(
      { action: spec.id, title: note.title, text: target },
      config,
    );

    const nextContent = applyAiResult({
      content: note.contentMd,
      action: spec.id,
      result,
      selection,
    });

    return NextResponse.json({
      action: spec.id,
      model,
      result,
      /** 客户端拿这个直接 setContent，再走正常保存（触发版本快照） */
      nextContent,
      changed: nextContent !== note.contentMd,
    });
  } catch (err) {
    // 模型超时/报错都收敛成 502，前端统一提示
    if (err instanceof Error && /模型返回|空内容|aborted/i.test(err.message)) {
      return NextResponse.json(
        { error: { code: 'UPSTREAM_FAILED', message: err.message } },
        { status: 502 },
      );
    }
    return jsonError(err);
  }
}
