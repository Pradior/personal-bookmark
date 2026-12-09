/**
 * 高亮与批注的数据操作（web 侧）
 *
 * 支持：多色高亮（yellow / green / blue / pink）+ 批注文字 + 全局标注中心查询。
 */
import { and, desc, eq, ilike, ne, or, sql, type SQL } from 'drizzle-orm';
import { getDb, highlight, item } from '@pb/db';

export type HighlightColor = 'yellow' | 'green' | 'blue' | 'pink';

export type HighlightRow = {
  id: string;
  itemId?: string;
  quote: string;
  prefix: string;
  suffix: string;
  offset: number;
  color: string;
  note: string | null;
  createdAt: string;
};

export type GlobalHighlightRow = HighlightRow & {
  itemId: string;
  itemTitle: string | null;
  itemSiteName: string | null;
  itemSource: string;
};

export async function listHighlights(itemId: string): Promise<HighlightRow[]> {
  const db = getDb();
  const rows = await db
    .select()
    .from(highlight)
    .where(eq(highlight.itemId, itemId))
    .orderBy(desc(highlight.createdAt));

  return rows.map((r) => ({
    id: r.id,
    itemId: r.itemId,
    quote: r.quote,
    prefix: r.prefix,
    suffix: r.suffix,
    offset: r.offset,
    color: r.color,
    note: r.note,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function listAllHighlights(opts?: {
  color?: string;
  q?: string;
  limit?: number;
}): Promise<GlobalHighlightRow[]> {
  const db = getDb();
  const conds: SQL[] = [ne(item.status, 'trashed')];

  if (opts?.color && ['yellow', 'green', 'blue', 'pink'].includes(opts.color)) {
    conds.push(eq(highlight.color, opts.color));
  }
  const kw = opts?.q?.trim();
  if (kw) {
    const like = `%${kw}%`;
    const match = or(
      ilike(highlight.quote, like),
      ilike(highlight.note, like),
      ilike(item.title, like),
    );
    if (match) conds.push(match);
  }

  const rows = await db
    .select({
      id: highlight.id,
      itemId: highlight.itemId,
      quote: highlight.quote,
      prefix: highlight.prefix,
      suffix: highlight.suffix,
      offset: highlight.offset,
      color: highlight.color,
      note: highlight.note,
      createdAt: highlight.createdAt,
      itemTitle: item.title,
      itemSiteName: item.siteName,
      itemSource: item.source,
    })
    .from(highlight)
    .innerJoin(item, eq(highlight.itemId, item.id))
    .where(and(...conds))
    .orderBy(desc(highlight.createdAt))
    .limit(opts?.limit ?? 150);

  return rows.map((r) => ({
    id: r.id,
    itemId: r.itemId,
    quote: r.quote,
    prefix: r.prefix,
    suffix: r.suffix,
    offset: r.offset,
    color: r.color,
    note: r.note,
    createdAt: r.createdAt.toISOString(),
    itemTitle: r.itemTitle,
    itemSiteName: r.itemSiteName,
    itemSource: r.itemSource,
  }));
}

export async function countHighlights(): Promise<number> {
  const db = getDb();
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(highlight)
    .innerJoin(item, eq(highlight.itemId, item.id))
    .where(ne(item.status, 'trashed'));
  return row?.count ?? 0;
}

export type CreateHighlightInput = {
  quote: string;
  prefix?: string;
  suffix?: string;
  offset?: number;
  color?: string;
  note?: string | null;
};

export async function createHighlight(
  itemId: string,
  input: CreateHighlightInput,
): Promise<HighlightRow> {
  const db = getDb();
  const [row] = await db
    .insert(highlight)
    .values({
      itemId,
      quote: input.quote,
      prefix: input.prefix ?? '',
      suffix: input.suffix ?? '',
      offset: input.offset ?? 0,
      color: input.color ?? 'yellow',
      note: input.note?.trim() || null,
    })
    .returning();

  if (!row) throw new Error('保存高亮失败');

  return {
    id: row.id,
    itemId: row.itemId,
    quote: row.quote,
    prefix: row.prefix,
    suffix: row.suffix,
    offset: row.offset,
    color: row.color,
    note: row.note,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function updateHighlight(
  id: string,
  patch: { color?: HighlightColor; note?: string | null },
): Promise<HighlightRow | null> {
  const db = getDb();
  const set: Partial<typeof highlight.$inferInsert> = {};
  if (patch.color !== undefined) set.color = patch.color;
  if (patch.note !== undefined) set.note = patch.note?.trim() || null;

  if (Object.keys(set).length === 0) return null;

  const [row] = await db
    .update(highlight)
    .set(set)
    .where(eq(highlight.id, id))
    .returning();

  if (!row) return null;

  return {
    id: row.id,
    itemId: row.itemId,
    quote: row.quote,
    prefix: row.prefix,
    suffix: row.suffix,
    offset: row.offset,
    color: row.color,
    note: row.note,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function deleteHighlight(id: string): Promise<boolean> {
  const db = getDb();
  const rows = await db
    .delete(highlight)
    .where(eq(highlight.id, id))
    .returning({ id: highlight.id });
  return rows.length > 0;
}
