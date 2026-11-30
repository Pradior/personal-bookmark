/**
 * 高亮的数据操作（web 侧）
 *
 * 存的是「引文 + 前后文 + 偏移」三件套 —— 只存偏移不行（正文一变就全错），
 * 只存引文也不行（重复句子会标错位置）。定位算法在 @pb/core/highlight。
 */
import { desc, eq } from 'drizzle-orm';
import { getDb, highlight } from '@pb/db';

export type HighlightRow = {
  id: string;
  quote: string;
  prefix: string;
  suffix: string;
  offset: number;
  color: string;
  note: string | null;
  createdAt: string;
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
    quote: r.quote,
    prefix: r.prefix,
    suffix: r.suffix,
    offset: r.offset,
    color: r.color,
    note: r.note,
    createdAt: r.createdAt.toISOString(),
  }));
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
      note: input.note ?? null,
    })
    .returning();

  if (!row) throw new Error('保存高亮失败');

  return {
    id: row.id,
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
  const rows = await db.delete(highlight).where(eq(highlight.id, id)).returning({ id: highlight.id });
  return rows.length > 0;
}
