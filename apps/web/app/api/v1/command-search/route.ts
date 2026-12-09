import { NextResponse, type NextRequest } from 'next/server';
import { and, asc, desc, ilike, ne, or } from 'drizzle-orm';
import { collection, getDb, item, note, smartView, tag } from '@pb/db';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Cmd/Ctrl+K 命令面板实时联想接口：一次查询文章、笔记、集合、标签与智能集合。
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');

    const q = (req.nextUrl.searchParams.get('q') ?? '').trim().slice(0, 120);
    const db = getDb();

    if (!q) {
      const [cols, views] = await Promise.all([
        db
          .select({ id: collection.id, name: collection.name })
          .from(collection)
          .orderBy(asc(collection.sort), asc(collection.name))
          .limit(12),
        db
          .select({ id: smartView.id, name: smartView.name, filter: smartView.filter })
          .from(smartView)
          .orderBy(asc(smartView.sort), desc(smartView.createdAt))
          .limit(8),
      ]);
      return NextResponse.json({
        items: [],
        notes: [],
        collections: cols,
        tags: [],
        smartViews: views,
      });
    }

    const like = `%${q}%`;
    const [items, notes, cols, tags, views] = await Promise.all([
      db
        .select({
          id: item.id,
          title: item.title,
          siteName: item.siteName,
          source: item.source,
        })
        .from(item)
        .where(
          and(
            ne(item.status, 'trashed'),
            or(ilike(item.title, like), ilike(item.excerpt, like), ilike(item.siteName, like)),
          ),
        )
        .orderBy(desc(item.savedAt))
        .limit(7),
      db
        .select({ id: note.id, title: note.title })
        .from(note)
        .where(or(ilike(note.title, like), ilike(note.excerpt, like)))
        .orderBy(desc(note.updatedAt))
        .limit(5),
      db
        .select({ id: collection.id, name: collection.name })
        .from(collection)
        .where(ilike(collection.name, like))
        .limit(6),
      db
        .select({ name: tag.name })
        .from(tag)
        .where(ilike(tag.name, like))
        .limit(6),
      db
        .select({ id: smartView.id, name: smartView.name, filter: smartView.filter })
        .from(smartView)
        .where(ilike(smartView.name, like))
        .limit(5),
    ]);

    return NextResponse.json({
      items,
      notes,
      collections: cols,
      tags: tags.map((t) => t.name),
      smartViews: views,
    });
  } catch (err) {
    return jsonError(err);
  }
}
