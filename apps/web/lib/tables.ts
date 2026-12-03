/**
 * 多维表格的数据操作
 *
 * 只做"读表 + 改行 + 改字段定义"，不做保存视图 / 关联 / 汇总 ——
 * 那些是下一层的东西，先把"能录入、能排序筛选、能导出"做扎实。
 */
import { and, asc, eq, sql } from 'drizzle-orm';
import { getDb, noteTable, noteTableRow } from '@pb/db';
import {
  defaultFields,
  isValidFields,
  normalizeRowData,
  type FieldDef,
  type RowData,
} from './tableRules';

export type TableSummary = {
  id: string;
  name: string;
  fields: FieldDef[];
  rowCount: number;
  updatedAt: string;
};

export type TableRow = {
  id: string;
  data: RowData;
  sort: number;
  createdAt: string;
  updatedAt: string;
};

export async function listTables(): Promise<TableSummary[]> {
  const db = getDb();
  const [tables, counts] = await Promise.all([
    db
      .select({
        id: noteTable.id,
        name: noteTable.name,
        fields: noteTable.fields,
        updatedAt: noteTable.updatedAt,
      })
      .from(noteTable)
      .orderBy(sql`${noteTable.updatedAt} desc`),
    db
      .select({ tableId: noteTableRow.tableId, n: sql<number>`count(*)::int` })
      .from(noteTableRow)
      .groupBy(noteTableRow.tableId),
  ]);

  const countMap = new Map(counts.map((c) => [c.tableId, Number(c.n)]));
  return tables.map((t) => ({
    id: t.id,
    name: t.name,
    fields: (t.fields as FieldDef[]) ?? [],
    rowCount: countMap.get(t.id) ?? 0,
    updatedAt: t.updatedAt.toISOString(),
  }));
}

export async function createTable(name?: string): Promise<TableSummary> {
  const db = getDb();
  const [row] = await db
    .insert(noteTable)
    .values({
      name: (name ?? '未命名表格').trim().slice(0, 120) || '未命名表格',
      fields: defaultFields(),
    })
    .returning();

  if (!row) throw new Error('创建表格失败');
  return {
    id: row.id,
    name: row.name,
    fields: (row.fields as FieldDef[]) ?? [],
    rowCount: 0,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getTable(id: string): Promise<{ table: TableSummary; rows: TableRow[] } | null> {
  const db = getDb();
  const [table] = await db.select().from(noteTable).where(eq(noteTable.id, id)).limit(1);
  if (!table) return null;

  const rows = await db
    .select()
    .from(noteTableRow)
    .where(eq(noteTableRow.tableId, id))
    .orderBy(asc(noteTableRow.sort), asc(noteTableRow.createdAt));

  return {
    table: {
      id: table.id,
      name: table.name,
      fields: (table.fields as FieldDef[]) ?? [],
      rowCount: rows.length,
      updatedAt: table.updatedAt.toISOString(),
    },
    rows: rows.map((r) => ({
      id: r.id,
      data: (r.data as RowData) ?? {},
      sort: r.sort,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    })),
  };
}

export async function renameTable(id: string, name: string): Promise<boolean> {
  const db = getDb();
  const trimmed = name.trim().slice(0, 120);
  if (!trimmed) return false;
  const rows = await db
    .update(noteTable)
    .set({ name: trimmed, updatedAt: new Date() })
    .where(eq(noteTable.id, id))
    .returning({ id: noteTable.id });
  return rows.length > 0;
}

/**
 * 改字段定义（增删改列）。
 *
 * 删列不清理行里的旧值：万一用户是误删又恢复，值还在。
 * 界面上按字段定义渲染，多出来的键不会显示，也不会影响排序筛选。
 */
export async function updateFields(id: string, fields: FieldDef[]): Promise<boolean> {
  if (!isValidFields(fields)) return false;
  const db = getDb();
  const rows = await db
    .update(noteTable)
    .set({ fields, updatedAt: new Date() })
    .where(eq(noteTable.id, id))
    .returning({ id: noteTable.id });
  return rows.length > 0;
}

export async function deleteTable(id: string): Promise<boolean> {
  const db = getDb();
  const rows = await db.delete(noteTable).where(eq(noteTable.id, id)).returning({ id: noteTable.id });
  return rows.length > 0;
}

/** 新增一行（放在最后） */
export async function addRow(tableId: string, data: Record<string, unknown> = {}): Promise<TableRow | null> {
  const db = getDb();
  const [table] = await db.select({ fields: noteTable.fields }).from(noteTable).where(eq(noteTable.id, tableId)).limit(1);
  if (!table) return null;

  const fields = (table.fields as FieldDef[]) ?? [];
  const [last] = await db
    .select({ maxSort: sql<number>`coalesce(max(${noteTableRow.sort}), -1)::int` })
    .from(noteTableRow)
    .where(eq(noteTableRow.tableId, tableId));

  const [row] = await db
    .insert(noteTableRow)
    .values({
      tableId,
      data: normalizeRowData(fields, data),
      sort: Number(last?.maxSort ?? -1) + 1,
    })
    .returning();

  if (!row) return null;
  return {
    id: row.id,
    data: (row.data as RowData) ?? {},
    sort: row.sort,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** 改一行的若干单元格（只合并传进来的字段） */
export async function updateRow(
  tableId: string,
  rowId: string,
  patch: Record<string, unknown>,
): Promise<TableRow | null> {
  const db = getDb();
  const [table] = await db.select({ fields: noteTable.fields }).from(noteTable).where(eq(noteTable.id, tableId)).limit(1);
  if (!table) return null;

  const [current] = await db
    .select()
    .from(noteTableRow)
    .where(and(eq(noteTableRow.id, rowId), eq(noteTableRow.tableId, tableId)))
    .limit(1);
  if (!current) return null;

  const fields = (table.fields as FieldDef[]) ?? [];
  const merged = normalizeRowData(fields, { ...(current.data as RowData), ...patch });

  const [row] = await db
    .update(noteTableRow)
    .set({ data: merged, updatedAt: new Date() })
    .where(eq(noteTableRow.id, rowId))
    .returning();

  if (!row) return null;
  return {
    id: row.id,
    data: (row.data as RowData) ?? {},
    sort: row.sort,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function deleteRow(tableId: string, rowId: string): Promise<boolean> {
  const db = getDb();
  const rows = await db
    .delete(noteTableRow)
    .where(and(eq(noteTableRow.id, rowId), eq(noteTableRow.tableId, tableId)))
    .returning({ id: noteTableRow.id });
  return rows.length > 0;
}
