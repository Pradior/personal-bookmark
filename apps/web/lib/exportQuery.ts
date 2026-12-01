/**
 * 导出用的数据收集
 *
 * 和列表查询分开：导出要 `contentHtml`（列表故意不查，太重），
 * 还要高亮、标签、图片 storageKey。塞进 listItems 会让列表查询变慢。
 */
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { asset, assetVariant, collection, getDb, highlight, item } from '@pb/db';
import { tagsOf } from './taxonomy';
import type { ExportItem } from './exportZip';

/** 正文里的图片地址形如 /api/v1/assets/<uuid>，从中提取 assetId */
const ASSET_RE = /\/api\/v1\/assets\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi;

export type ExportScope = {
  /** all = 除回收站以外全部 */
  scope: 'all' | 'collection' | 'tag' | 'archived' | 'inbox' | 'item';
  collectionId?: string;
  tagName?: string;
  itemId?: string;
};

export async function collectExportItems(scope: ExportScope): Promise<ExportItem[]> {
  const db = getDb();

  const where = [];
  if (scope.scope === 'item' && scope.itemId) {
    where.push(eq(item.id, scope.itemId));
  } else {
    if (scope.scope === 'collection' && scope.collectionId) {
      where.push(eq(item.collectionId, scope.collectionId));
    }
    if (scope.scope === 'archived') where.push(eq(item.status, 'archived'));
    else if (scope.scope === 'inbox') where.push(eq(item.status, 'inbox'));
    else if (scope.scope === 'all') where.push(sql`${item.status} <> 'trashed'`);
    if (scope.scope === 'tag' && scope.tagName) {
      where.push(
        sql`exists (
          select 1 from item_tag it
          join tag t on t.id = it.tag_id
          where it.item_id = ${item.id} and t.name = ${scope.tagName}
        )`,
      );
    }
  }

  const rows = await db
    .select({
      id: item.id,
      title: item.title,
      url: item.url,
      author: item.author,
      siteName: item.siteName,
      source: item.source,
      type: item.type,
      status: item.status,
      excerpt: item.excerpt,
      contentHtml: item.contentHtml,
      contentText: item.contentText,
      wordCount: item.wordCount,
      savedAt: item.savedAt,
      publishedAt: item.publishedAt,
      collectionId: item.collectionId,
    })
    .from(item)
    .where(where.length > 0 ? and(...where) : undefined)
    // 导出按时间正序：便于按年月归档
    .orderBy(item.savedAt);

  if (rows.length === 0) return [];

  const ids = rows.map((r) => r.id);

  // 标签 / 集合名 / 高亮：三次批量查询，避免 N+1
  const [tagMap, collections, highlights] = await Promise.all([
    tagsOf(ids).catch(() => new Map<string, string[]>()),
    db
      .select({ id: collection.id, name: collection.name })
      .from(collection)
      .catch(() => [] as { id: string; name: string }[]),
    db
      .select({
        itemId: highlight.itemId,
        quote: highlight.quote,
        note: highlight.note,
      })
      .from(highlight)
      .where(inArray(highlight.itemId, ids))
      .orderBy(desc(highlight.createdAt))
      .catch(() => [] as { itemId: string; quote: string; note: string | null }[]),
  ]);

  const collectionName = new Map(collections.map((c) => [c.id, c.name]));
  const hlByItem = new Map<string, { quote: string; note: string | null }[]>();
  for (const h of highlights) {
    const list = hlByItem.get(h.itemId) ?? [];
    list.push({ quote: h.quote, note: h.note });
    hlByItem.set(h.itemId, list);
  }

  // 正文里出现过的 assetId → storageKey（display 档）
  const assetIds = new Set<string>();
  for (const row of rows) {
    if (!row.contentHtml) continue;
    for (const match of row.contentHtml.matchAll(ASSET_RE)) {
      if (match[1]) assetIds.add(match[1].toLowerCase());
    }
  }

  const variants =
    assetIds.size > 0
      ? await db
          .select({
            assetId: assetVariant.assetId,
            storageKey: assetVariant.storageKey,
            variant: assetVariant.variant,
          })
          .from(assetVariant)
          .where(inArray(assetVariant.assetId, [...assetIds]))
          .catch(() => [] as { assetId: string; storageKey: string; variant: string }[])
      : [];

  // 优先 display，没有就退到 thumb（总比缺图好）
  const keyByAsset = new Map<string, string>();
  for (const v of variants) {
    if (v.variant === 'display') keyByAsset.set(v.assetId, v.storageKey);
    else if (!keyByAsset.has(v.assetId)) keyByAsset.set(v.assetId, v.storageKey);
  }

  // asset 表本身也查一遍：有些旧数据可能没有变体行
  const missing = [...assetIds].filter((id) => !keyByAsset.has(id));
  if (missing.length > 0) {
    const rowsA = await db
      .select({ id: asset.id })
      .from(asset)
      .where(inArray(asset.id, missing))
      .catch(() => [] as { id: string }[]);
    void rowsA;
  }

  return rows.map((row) => {
    const images: { storageKey: string; name: string }[] = [];
    if (row.contentHtml) {
      const seen = new Set<string>();
      for (const match of row.contentHtml.matchAll(ASSET_RE)) {
        const assetId = match[1]?.toLowerCase();
        if (!assetId || seen.has(assetId)) continue;
        seen.add(assetId);
        const storageKey = keyByAsset.get(assetId);
        if (!storageKey) continue;
        const ext = storageKey.split('.').pop() ?? 'webp';
        images.push({ storageKey, name: `${assetId}.${ext}` });
      }
    }

    return {
      id: row.id,
      title: row.title,
      url: row.url,
      author: row.author,
      siteName: row.siteName,
      source: row.source,
      type: row.type,
      status: row.status,
      excerpt: row.excerpt,
      contentHtml: row.contentHtml,
      contentText: row.contentText,
      wordCount: row.wordCount,
      savedAt: row.savedAt,
      publishedAt: row.publishedAt,
      collectionName: row.collectionId ? (collectionName.get(row.collectionId) ?? null) : null,
      tags: tagMap.get(row.id) ?? [],
      highlights: hlByItem.get(row.id) ?? [],
      images,
    };
  });
}
