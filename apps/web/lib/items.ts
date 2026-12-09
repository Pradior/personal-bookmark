import { and, asc, desc, eq, sql , inArray } from 'drizzle-orm';
import type { ItemSummary } from '@pb/contract';
import { getDb, item, asset } from '@pb/db';
import { neighborFilter, searchFilter, tagExistsFilter } from './sqlFragments';
import { tagsOf } from './taxonomy';

export type ListOptions = {
  /** todo = 未读 + 阅读中（待读列表） */
  status?: 'inbox' | 'reading' | 'todo' | 'archived' | 'trashed' | 'all';
  /** true = 只看已收藏（星标）条目 */
  starred?: boolean;
  limit?: number;
  /** 只看某个集合下的条目 */
  collectionId?: string;
  /** 只看带某个标签的条目 */
  tagName?: string;
  /** 只看某个来源 */
  source?: 'wechat' | 'xhs' | 'douyin' | 'web' | 'manual';
  /** 关键词：标题/正文/摘要，配合 FTS 与 trigram */
  search?: string;
  /** keyset 分页游标；第一页不传 */
  cursor?: string;
  /** 按保存时间排序：new = 从新到旧（默认），old = 从旧到新 */
  sort?: 'new' | 'old';
  /** 时间范围过滤：仅看最近 N 天内保存的条目 */
  sinceDays?: number;
};

export type ItemsPage = {
  items: ItemSummary[];
  nextCursor: string | null;
};

/** 游标编解码与 API 路由保持一致（日期|id 的 base64url） */
export function encodeCursor(when: Date, id: string): string {
  return Buffer.from(`${when.toISOString()}|${id}`, 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): { when: Date; id: string } | null {
  try {
    const raw = Buffer.from(cursor, 'base64url').toString('utf8');
    const idx = raw.lastIndexOf('|');
    if (idx <= 0) return null;
    const when = new Date(raw.slice(0, idx));
    const id = raw.slice(idx + 1);
    if (Number.isNaN(when.getTime()) || !id) return null;
    return { when, id };
  } catch {
    return null;
  }
}

/**
 * 服务端列表查询（页面用）。
 * 数据库不可用时返回 null，页面据此显示降级提示而不是白屏。
 *
 * 默认**不含回收站**：除非明确要 status='trashed'，否则 trashed 永远被排除。
 * 这条规则放在这里统一兜住，避免每个页面都要记得加。
 */
export async function listItems(options: ListOptions = {}): Promise<ItemSummary[] | null> {
  const page = await listItemsPage(options);
  return page ? page.items : null;
}

/**
 * 带分页的列表查询。
 *
 * 用 keyset（游标）而不是 offset：按 savedAt 排序时，offset 分页在
 * "翻页期间又存了新条目"的情况下会重复或漏掉条目。
 * 游标是 (savedAt, id) 元组 —— 只比时间会在同一秒存两条时卡住。
 */
export async function listItemsPage(options: ListOptions = {}): Promise<ItemsPage | null> {
  try {
    const db = getDb();
    const limit = options.limit ?? 50;
    const status = options.status ?? 'all';

    const where = [];
    if (status === 'all') {
      where.push(sql`${item.status} <> 'trashed'`);
    } else if (status === 'todo') {
      where.push(inArray(item.status, ['inbox', 'reading']));
    } else {
      where.push(eq(item.status, status));
    }
    if (options.starred) where.push(eq(item.starred, true));
    if (options.collectionId) where.push(eq(item.collectionId, options.collectionId));
    if (options.source) where.push(eq(item.source, options.source));
    if (options.tagName) {
      where.push(tagExistsFilter(options.tagName));
    }
    if (options.search?.trim()) {
      where.push(searchFilter(options.search));
    }
    if (options.sinceDays && Number.isFinite(options.sinceDays) && options.sinceDays > 0) {
      const since = new Date(Date.now() - options.sinceDays * 86_400_000);
      where.push(sql`${item.savedAt} >= ${since.toISOString()}::timestamptz`);
    }

    // 方向必须与 orderBy 一致，否则翻页会跳条目
    const ascending = options.sort === 'old';
    const cmp = ascending ? '>' : '<';

    if (options.cursor) {
      const decoded = decodeCursor(options.cursor);
      if (!decoded) return { items: [], nextCursor: null };
      where.push(
        sql`(${item.savedAt}, ${item.id}) ${sql.raw(cmp)} (${decoded.when}::timestamptz, ${decoded.id}::uuid)`,
      );
    }

    // 多取一条用来判断还有没有下一页
    const rows = await db
      .select()
      .from(item)
      .where(where.length > 0 ? and(...where) : undefined)
      .orderBy(
        ascending ? asc(item.savedAt) : desc(item.savedAt),
        ascending ? asc(item.id) : desc(item.id),
      )
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];

    // 标签一次查完再按条目分组，避免 N+1
    const tagMap = await tagsOf(page.map((r) => r.id)).catch(() => new Map<string, string[]>());

    // 视频条目：批量取资源 id（一次查询，避免每条都查）
    const videoIds = page.filter((r) => r.type === 'video').map((r) => r.id);
    const videoMap = new Map<string, string>();
    if (videoIds.length > 0) {
      const rows2 = await db
        .select({ itemId: asset.itemId, id: asset.id })
        .from(asset)
        .where(and(inArray(asset.itemId, videoIds), eq(asset.kind, 'video')))
        .catch(() => []);
      for (const v of rows2) if (v.itemId) videoMap.set(v.itemId, v.id);
    }

    return {
      items: page.map((r) => ({
        id: r.id,
        type: r.type,
        source: r.source,
        status: r.status,
        starred: r.starred,
        url: r.url,
        title: r.title,
        author: r.author,
        siteName: r.siteName,
        excerpt: r.excerpt,
        savedAt: r.savedAt.toISOString(),
        publishedAt: r.publishedAt ? r.publishedAt.toISOString() : null,
        readAt: r.readAt ? r.readAt.toISOString() : null,
        wordCount: r.wordCount,
        readProgress: r.readProgress,
        collectionId: r.collectionId,
        coverAssetId: r.coverAssetId,
        videoAssetId: videoMap.get(r.id) ?? null,
        tags: tagMap.get(r.id) ?? [],
        fetchState: r.fetchState,
        fetchError: r.fetchError,
      })),
      nextCursor: hasMore && last ? encodeCursor(last.savedAt, last.id) : null,
    };
  } catch (err) {
    console.error('[pb] 列表加载失败', err);
    return null;
  }
}

export async function getItem(id: string) {
  const db = getDb();
  const rows = await db.select().from(item).where(eq(item.id, id)).limit(1);
  return rows[0] ?? null;
}

/**
 * 同一条目在列表里的前后邻居（用于阅读页的 J/K 翻页）。
 *
 * 列表顺序是 `savedAt DESC, id DESC`，所以：
 *   prev = 列表里更靠上（更新）的那条
 *   next = 列表里更靠下（更旧）的那条
 * 用 (savedAt, id) 元组比较而不是只比时间 —— 同一秒存两条时不会卡住不动。
 */
export async function getNeighbors(id: string): Promise<{
  prevId: string | null;
  nextId: string | null;
  prevTitle: string | null;
  nextTitle: string | null;
}> {
  const db = getDb();

  const current = await db
    .select({ savedAt: item.savedAt, id: item.id })
    .from(item)
    .where(eq(item.id, id))
    .limit(1);
  const me = current[0];
  if (!me) return { prevId: null, nextId: null, prevTitle: null, nextTitle: null };

  const [newer, older] = await Promise.all([
    db
      .select({ id: item.id, title: item.title })
      .from(item)
      .where(neighborFilter(me.savedAt, me.id, 'newer'))
      .orderBy(asc(item.savedAt), asc(item.id))
      .limit(1),
    db
      .select({ id: item.id, title: item.title })
      .from(item)
      .where(neighborFilter(me.savedAt, me.id, 'older'))
      .orderBy(desc(item.savedAt), desc(item.id))
      .limit(1),
  ]);

  return {
    prevId: newer[0]?.id ?? null,
    nextId: older[0]?.id ?? null,
    prevTitle: newer[0]?.title ?? null,
    nextTitle: older[0]?.title ?? null,
  };
}

/** 有在处理的条目时，列表页需要定时刷新 */
export function hasProcessing(list: ItemSummary[]): boolean {
  return list.some(
    (i) => i.fetchState === 'queued' || i.fetchState === 'fetching' || i.fetchState === 'assets',
  );
}
