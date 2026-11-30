import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError, parseBody } from '@/lib/api';
import { createHighlight, listHighlights } from '@/lib/highlights';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CreateBody = z.object({
  /** 选中的原文；上限给足，但别让整篇文章被塞进来 */
  quote: z.string().min(1).max(2000),
  /** 前后文指纹各 200 字足够（定位只用末尾/开头 24 字） */
  prefix: z.string().max(200).optional(),
  suffix: z.string().max(200).optional(),
  offset: z.number().int().min(0).optional(),
  color: z.enum(['yellow', 'green', 'blue', 'pink']).optional(),
  note: z.string().max(1000).nullable().optional(),
});

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');

    const { id } = await ctx.params;
    if (!UUID_RE.test(id)) throw new ApiError(400, 'BAD_REQUEST', 'id 不是合法 UUID');

    return NextResponse.json({ highlights: await listHighlights(id) });
  } catch (err) {
    return jsonError(err);
  }
}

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

    const body = await parseBody(req, CreateBody);
    const quote = body.quote.trim();
    if (quote.length < 1) throw new ApiError(400, 'BAD_REQUEST', '高亮内容不能为空');

    const row = await createHighlight(id, {
      quote,
      prefix: body.prefix,
      suffix: body.suffix,
      offset: body.offset,
      color: body.color,
      note: body.note,
    });

    return NextResponse.json(row, { status: 201 });
  } catch (err) {
    return jsonError(err);
  }
}
