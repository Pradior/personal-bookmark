import { NextResponse, type NextRequest } from 'next/server';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError } from '@/lib/api';
import { listAllHighlights } from '@/lib/highlights';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');

    const sp = req.nextUrl.searchParams;
    const color = sp.get('color') ?? undefined;
    const q = sp.get('q') ?? undefined;
    const rows = await listAllHighlights({ color, q, limit: 200 });

    return NextResponse.json({ highlights: rows });
  } catch (err) {
    return jsonError(err);
  }
}
