/**
 * pgvector 语义检索与相似文章推荐（零额外依赖，自动懒补齐历史条目向量）
 */
import { and, desc, eq, isNull, ne, sql } from 'drizzle-orm';
import type { ItemSummary } from '@pb/contract';
import { buildLocalEmbedding, vectorToSqlLiteral } from '@pb/core/embedding';
import { getDb, item } from '@pb/db';
import { tagsOf } from './taxonomy';

/** 懒补齐尚未生成向量的历史条目，每次最多处理 40 条，不拖慢请求 */
export async function ensureEmbeddings(limit = 40): Promise<number> {
  const db = getDb();
  const missing = await db
    .select({
      id: item.id,
      title: item.title,
      excerpt: item.excerpt,
      contentText: item.contentText,
    })
    .from(item)
    .where(and(isNull(item.embedding), ne(item.status, 'trashed')))
    .orderBy(desc(item.savedAt))
    .limit(limit);

  if (missing.length === 0) return 0;

  let updated = 0;
  for (const row of missing) {
    const vec = buildLocalEmbedding({
      title: row.title,
      excerpt: row.excerpt,
      text: row.contentText,
    });
    if (!vec) continue;
    await db.update(item).set({ embedding: vec }).where(eq(item.id, row.id));
    updated += 1;
  }
  return updated;
}

export type SimilarItem = {
  id: string;
  title: string | null;
  siteName: string | null;
  source: string;
  savedAt: string;
  similarity: number;
};

export async function findSimilarItems(itemId: string, limit = 5): Promise<SimilarItem[]> {
  const db = getDb();
  const [target] = await db
    .select({
      id: item.id,
      title: item.title,
      excerpt: item.excerpt,
      contentText: item.contentText,
      embedding: item.embedding,
    })
    .from(item)
    .where(eq(item.id, itemId))
    .limit(1);

  if (!target) return [];

  let vec = target.embedding;
  if (!vec) {
    vec = buildLocalEmbedding({
      title: target.title,
      excerpt: target.excerpt,
      text: target.contentText,
    });
    if (vec) {
      await db.update(item).set({ embedding: vec }).where(eq(item.id, itemId));
    }
  }
  if (!vec) return [];

  // 顺手补齐一小批历史条目，让老内容也能被推荐到
  await ensureEmbeddings(30).catch(() => 0);

  const literal = vectorToSqlLiteral(vec);
  const distExpr = sql<number>`(${item.embedding} <=> ${literal}::vector)`;

  const rows = await db
    .select({
      id: item.id,
      title: item.title,
      siteName: item.siteName,
      source: item.source,
      savedAt: item.savedAt,
      distance: distExpr,
    })
    .from(item)
    .where(
      and(
        ne(item.id, itemId),
        ne(item.status, 'trashed'),
        sql`${item.embedding} IS NOT NULL`,
      ),
    )
    .orderBy(distExpr)
    .limit(limit);

  return rows
    .map((r) => ({
      id: r.id,
      title: r.title,
      siteName: r.siteName,
      source: r.source,
      savedAt: r.savedAt.toISOString(),
      similarity: Math.max(0, Math.min(1, Math.round((1 - Number(r.distance)) * 100) / 100)),
    }))
    .filter((r) => r.similarity >= 0.08);
}

/** 语义搜索：返回最相关的 ItemSummary 列表（按余弦相似度排序） */
export async function semanticSearchItems(
  query: string,
  limit = 24,
): Promise<ItemSummary[]> {
  const vec = buildLocalEmbedding({ title: query, text: query });
  if (!vec) return [];

  const db = getDb();
  await ensureEmbeddings(40).catch(() => 0);

  const literal = vectorToSqlLiteral(vec);
  const distExpr = sql<number>`(${item.embedding} <=> ${literal}::vector)`;

  const rows = await db
    .select({
      id: item.id,
      type: item.type,
      source: item.source,
      status: item.status,
      starred: item.starred,
      title: item.title,
      author: item.author,
      siteName: item.siteName,
      excerpt: item.excerpt,
      url: item.url,
      coverAssetId: item.coverAssetId,
      collectionId: item.collectionId,
      wordCount: item.wordCount,
      readProgress: item.readProgress,
      fetchState: item.fetchState,
      fetchError: item.fetchError,
      publishedAt: item.publishedAt,
      readAt: item.readAt,
      savedAt: item.savedAt,
      distance: distExpr,
    })
    .from(item)
    .where(and(ne(item.status, 'trashed'), sql`${item.embedding} IS NOT NULL`))
    .orderBy(distExpr)
    .limit(limit);

  const filtered = rows.filter((r) => 1 - Number(r.distance) >= 0.12);
  if (filtered.length === 0) return [];

  const tagMap = await tagsOf(filtered.map((r) => r.id));

  return filtered.map((r) => ({
    id: r.id,
    type: r.type,
    source: r.source,
    status: r.status,
    starred: r.starred,
    title: r.title,
    author: r.author,
    siteName: r.siteName,
    excerpt: r.excerpt,
    url: r.url,
    coverAssetId: r.coverAssetId,
    collectionId: r.collectionId,
    wordCount: r.wordCount,
    readProgress: r.readProgress,
    fetchState: r.fetchState,
    fetchError: r.fetchError,
    publishedAt: r.publishedAt?.toISOString() ?? null,
    readAt: r.readAt?.toISOString() ?? null,
    savedAt: r.savedAt.toISOString(),
    tags: tagMap.get(r.id) ?? [],
  }));
}
