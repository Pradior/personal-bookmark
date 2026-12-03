import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError, parseBody } from '@/lib/api';
import { resolveBaseUrl } from '@/lib/baseUrl';
import { disableShare, enableShare, getShareState } from '@/lib/noteShare';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 查当前分享状态 */
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');

    const { id } = await ctx.params;
    if (!UUID_RE.test(id)) throw new ApiError(400, 'BAD_REQUEST', 'id 不是合法 UUID');

    const state = await getShareState(id);
    const base = await resolveBaseUrl();

    return NextResponse.json({
      ...state,
      url: state.token ? `${base.baseUrl}/s/${state.token}` : null,
    });
  } catch (err) {
    return jsonError(err);
  }
}

const Body = z.object({ enabled: z.boolean() });

/** 开启/关闭公开链接 */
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
    const base = await resolveBaseUrl();

    if (!body.enabled) {
      await disableShare(id);
      return NextResponse.json({ enabled: false, token: null, url: null });
    }

    const state = await enableShare(id);
    return NextResponse.json({
      ...state,
      url: state.token ? `${base.baseUrl}/s/${state.token}` : null,
    });
  } catch (err) {
    return jsonError(err);
  }
}
