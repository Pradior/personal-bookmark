import { NextResponse, type NextRequest } from 'next/server';
import { desc, eq } from 'drizzle-orm';
import type { ItemDetail } from '@pb/contract';
import { buildLocalEmbedding } from '@pb/core/embedding';
import { estimateReadMinutes, extractHtmlOutline, type HtmlHeading } from '@pb/core/htmlOutline';
import { countWords, htmlToText, sanitizeContent } from '@pb/core';
import { getDb, item, snapshot } from '@pb/db';
import { listHighlights, type HighlightRow } from '@/lib/highlights';
import { listCollections, tagsOf } from '@/lib/taxonomy';
import { getItemVideo } from '@/lib/video';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError } from '@/lib/api';
import { purgeItems, trashItems } from '@/lib/bulk';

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

    const db = getDb();
    const rows = await db.select().from(item).where(eq(item.id, id)).limit(1);
    const row = rows[0];
    if (!row) throw new ApiError(404, 'NOT_FOUND', '条目不存在');

    const [video, snapRows, highlights, tagMap, collections] = await Promise.all([
      getItemVideo(row.id).catch(() => null),
      db
        .select({ id: snapshot.id })
        .from(snapshot)
        .where(eq(snapshot.itemId, row.id))
        .orderBy(desc(snapshot.fetchedAt))
        .limit(1)
        .catch(() => []),
      listHighlights(row.id).catch(() => []),
      tagsOf([row.id]).catch(() => new Map<string, string[]>()),
      listCollections().catch(() => []),
    ]);

    const outlined = row.contentHtml
      ? extractHtmlOutline(row.contentHtml)
      : { html: null, headings: [] as HtmlHeading[] };
    const meta = (row.meta ?? {}) as Record<string, unknown>;
    const pdfAssetId = typeof meta.pdfAssetId === 'string' ? meta.pdfAssetId : null;

    const body: ItemDetail & {
      videoAssetId?: string | null;
      pdfAssetId?: string | null;
      aiSummary?: string | null;
      aiKeyPoints?: string[];
      shareToken?: string | null;
      hasSnapshot?: boolean;
      headings?: HtmlHeading[];
      readMinutes?: number;
      highlights?: HighlightRow[];
      collections?: { id: string; name: string; parentId: string | null; count: number }[];
    } = {
      id: row.id,
      type: row.type,
      source: row.source,
      status: row.status,
      starred: row.starred,
      url: row.url,
      title: row.title,
      author: row.author,
      siteName: row.siteName,
      excerpt: row.excerpt,
      savedAt: row.savedAt.toISOString(),
      publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
      readAt: row.readAt ? row.readAt.toISOString() : null,
      wordCount: row.wordCount,
      readProgress: row.readProgress,
      collectionId: row.collectionId,
      coverAssetId: row.coverAssetId,
      tags: tagMap.get(row.id) ?? [],
      fetchState: row.fetchState,
      fetchError: row.fetchError,
      contentHtml: outlined.html,
      contentText: row.contentText,
      adapterId: row.adapterId,
      videoAssetId: video?.assetId ?? null,
      pdfAssetId,
      aiSummary: row.aiSummary ?? null,
      aiKeyPoints: row.aiKeyPoints ?? [],
      shareToken: row.shareToken ?? null,
      hasSnapshot: snapRows.length > 0,
      headings: outlined.headings,
      readMinutes: estimateReadMinutes(row.wordCount),
      highlights,
      collections,
    };

    return NextResponse.json(body);
  } catch (err) {
    return jsonError(err);
  }
}

/** 允许改：状态（未读/待读/归档）、收藏（星标）、标题、所属集合、阅读进度 */
export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');
    if (!auth.scopes.includes('write')) throw new ApiError(403, 'FORBIDDEN', '该令牌无写入权限');

    const { id } = await ctx.params;
    if (!UUID_RE.test(id)) throw new ApiError(400, 'BAD_REQUEST', 'id 不是合法 UUID');

    const raw = (await req.json().catch(() => ({}))) as {
      status?: string;
      starred?: boolean;
      title?: string;
      author?: string | null;
      siteName?: string | null;
      excerpt?: string | null;
      contentHtml?: string;
      /** null = 移出集合 */
      collectionId?: string | null;
      /** 阅读进度 0~1，客户端滚动时定期上报 */
      readProgress?: number;
    };

    const db = getDb();
    const patch: Record<string, unknown> = { updatedAt: new Date() };
    const explicitStatus =
      raw.status === 'inbox' || raw.status === 'reading' || raw.status === 'archived'
        ? raw.status
        : null;

    if (explicitStatus) {
      patch.status = explicitStatus;
      patch.readAt = explicitStatus === 'archived' ? new Date() : null;
      if (explicitStatus === 'inbox' && raw.readProgress === undefined) {
        patch.readProgress = 0;
      }
      if (explicitStatus === 'archived' && raw.readProgress === undefined) {
        patch.readProgress = 1;
      }
    }
    if (typeof raw.starred === 'boolean') {
      patch.starred = raw.starred;
    }
    if (typeof raw.title === 'string' && raw.title.trim().length > 0) {
      patch.title = raw.title.trim().slice(0, 500);
    }
    if (raw.author === null) {
      patch.author = null;
    } else if (typeof raw.author === 'string') {
      patch.author = raw.author.trim().slice(0, 160) || null;
    }
    if (raw.siteName === null) {
      patch.siteName = null;
    } else if (typeof raw.siteName === 'string') {
      patch.siteName = raw.siteName.trim().slice(0, 160) || null;
    }
    if (raw.excerpt === null) {
      patch.excerpt = null;
    } else if (typeof raw.excerpt === 'string') {
      patch.excerpt = raw.excerpt.trim().slice(0, 1000) || null;
    }
    let outlinedAfterEdit: { html: string; headings: HtmlHeading[] } | null = null;
    if (typeof raw.contentHtml === 'string') {
      const existing = await db
        .select({
          title: item.title,
          excerpt: item.excerpt,
          fetchState: item.fetchState,
        })
        .from(item)
        .where(eq(item.id, id))
        .limit(1);
      const cur = existing[0];
      if (!cur) throw new ApiError(404, 'NOT_FOUND', '条目不存在');

      // 去掉阅读器临时注入的高亮 mark 外壳与编辑态临时属性，防止污染入库正文
      const strippedHtml = raw.contentHtml
        .replace(/<mark\b[^>]*\bdata-hl=["'][^"']*["'][^>]*>([\s\S]*?)<\/mark>/gi, '$1')
        .replace(/\s+(?:contenteditable|data-pb-bound|data-pb-selected|spellcheck)=["'][^"']*["']/gi, '');
      const cleanedHtml = sanitizeContent(strippedHtml, {});
      const text = htmlToText(cleanedHtml);
      patch.contentHtml = cleanedHtml;
      patch.contentText = text;
      patch.wordCount = countWords(text);
      if (text.length > 0 && cur.fetchState === 'failed') {
        patch.fetchState = 'done';
        patch.fetchError = null;
      }
      const vec = buildLocalEmbedding({
        title: typeof patch.title === 'string' ? patch.title : (cur.title ?? undefined),
        excerpt: typeof patch.excerpt === 'string' ? patch.excerpt : (cur.excerpt ?? undefined),
        text,
      });
      if (vec) patch.embedding = vec;
      outlinedAfterEdit = extractHtmlOutline(cleanedHtml);
    }
    // 显式区分"没传"和"传了 null"：后者表示移出集合
    if (raw.collectionId === null) {
      patch.collectionId = null;
    } else if (typeof raw.collectionId === 'string' && UUID_RE.test(raw.collectionId)) {
      patch.collectionId = raw.collectionId;
    }

    /**
     * 阅读进度：clamp 到 0~1。
     * 仅当条目已抓取完成（fetchState = 'done'）且确实读到末尾（>= 0.92）时，
     * 自动标为已读（内部 status='archived'，即移出「未读」、保留在「全部」）。
     * 抓取中/失败的条目绝不会因为阅读进度被误判为已读。
     */
    if (typeof raw.readProgress === 'number' && Number.isFinite(raw.readProgress)) {
      const progress = Math.min(1, Math.max(0, raw.readProgress));
      patch.readProgress = progress;

      if (!explicitStatus && progress >= 0.92) {
        const current = await db
          .select({ status: item.status, fetchState: item.fetchState })
          .from(item)
          .where(eq(item.id, id))
          .limit(1);
        const cur = current[0];
        if (
          cur &&
          cur.fetchState === 'done' &&
          (cur.status === 'inbox' || cur.status === 'reading')
        ) {
          patch.status = 'archived';
          patch.readAt = new Date();
        }
      }
    }

    const updated = await db
      .update(item)
      .set(patch)
      .where(eq(item.id, id))
      .returning({
        id: item.id,
        status: item.status,
        starred: item.starred,
        title: item.title,
        author: item.author,
        siteName: item.siteName,
        excerpt: item.excerpt,
        collectionId: item.collectionId,
        readProgress: item.readProgress,
        wordCount: item.wordCount,
        fetchState: item.fetchState,
        fetchError: item.fetchError,
      });

    if (!updated[0]) throw new ApiError(404, 'NOT_FOUND', '条目不存在');

    return NextResponse.json({
      ...updated[0],
      ...(outlinedAfterEdit
        ? {
            contentHtml: outlinedAfterEdit.html,
            headings: outlinedAfterEdit.headings,
            readMinutes: estimateReadMinutes(updated[0].wordCount),
          }
        : {}),
    });
  } catch (err) {
    return jsonError(err);
  }
}

/**
 * 删除条目
 *
 * 默认是**软删除**（进回收站）：用户按错一次不该丢内容。
 * 加 `?purge=1` 才真正删除行与磁盘文件 —— 仅供回收站页面使用。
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

    const purge = new URL(req.url).searchParams.get('purge') === '1';
    const result = purge ? await purgeItems([id]) : await trashItems([id]);
    if (result.affected === 0) throw new ApiError(404, 'NOT_FOUND', '条目不存在');

    return NextResponse.json(result);
  } catch (err) {
    return jsonError(err);
  }
}
