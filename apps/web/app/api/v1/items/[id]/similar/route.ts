import { NextResponse, type NextRequest } from 'next/server';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError } from '@/lib/api';
import { findSimilarItems } from '@/lib/semantic';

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

    const items = await findSimilarItems(id, 5);
    return NextResponse.json({ items });
  } catch (err) {
    return jsonError(err);
  }
}
