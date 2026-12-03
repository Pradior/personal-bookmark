import { desc, eq, sql } from 'drizzle-orm';
import { canvas, getDb } from '@pb/db';
import {
  isValidScene,
  safeCanvasName,
  sceneElementCount,
  seedScene,
  type CanvasKind,
  type Scene,
} from './canvasRules';

export type CanvasSummary = {
  id: string;
  name: string;
  kind: CanvasKind;
  elementCount: number;
  updatedAt: string;
};

export async function listCanvases(): Promise<CanvasSummary[]> {
  const db = getDb();
  const rows = await db
    .select({
      id: canvas.id,
      name: canvas.name,
      kind: canvas.kind,
      data: canvas.data,
      updatedAt: canvas.updatedAt,
    })
    .from(canvas)
    .orderBy(desc(canvas.updatedAt));

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    kind: r.kind as CanvasKind,
    elementCount: sceneElementCount(r.data),
    updatedAt: r.updatedAt.toISOString(),
  }));
}

export async function createCanvas(kind: CanvasKind, name?: string): Promise<CanvasSummary> {
  const db = getDb();
  const scene = seedScene(kind);
  const [row] = await db
    .insert(canvas)
    .values({
      name: safeCanvasName(name ?? `${kind} 画布`),
      kind,
      data: scene,
    })
    .returning();

  if (!row) throw new Error('创建画布失败');
  return {
    id: row.id,
    name: row.name,
    kind: row.kind as CanvasKind,
    elementCount: sceneElementCount(row.data),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getCanvas(
  id: string,
): Promise<{ canvas: CanvasSummary; scene: Scene } | null> {
  const db = getDb();
  const [row] = await db.select().from(canvas).where(eq(canvas.id, id)).limit(1);
  if (!row) return null;

  const scene = isValidScene(row.data) ? (row.data as Scene) : { elements: [], appState: {} };
  return {
    canvas: {
      id: row.id,
      name: row.name,
      kind: row.kind as CanvasKind,
      elementCount: sceneElementCount(row.data),
      updatedAt: row.updatedAt.toISOString(),
    },
    scene,
  };
}

/** 保存场景（自动保存调用，频率较高，只更新必要字段） */
export async function saveCanvasScene(id: string, scene: unknown): Promise<boolean> {
  if (!isValidScene(scene)) return false;
  const db = getDb();
  const rows = await db
    .update(canvas)
    .set({ data: scene, updatedAt: new Date() })
    .where(eq(canvas.id, id))
    .returning({ id: canvas.id });
  return rows.length > 0;
}

export async function renameCanvas(id: string, name: string): Promise<boolean> {
  const db = getDb();
  const rows = await db
    .update(canvas)
    .set({ name: safeCanvasName(name), updatedAt: new Date() })
    .where(eq(canvas.id, id))
    .returning({ id: canvas.id });
  return rows.length > 0;
}

export async function deleteCanvas(id: string): Promise<boolean> {
  const db = getDb();
  const rows = await db.delete(canvas).where(eq(canvas.id, id)).returning({ id: canvas.id });
  return rows.length > 0;
}

/** 各类画布的数量（列表页顶部的分类计数） */
export async function canvasCountsByKind(): Promise<Record<string, number>> {
  const db = getDb();
  const rows = await db
    .select({ kind: canvas.kind, n: sql<number>`count(*)::int` })
    .from(canvas)
    .groupBy(canvas.kind);
  const out: Record<string, number> = {};
  for (const row of rows) out[row.kind] = Number(row.n);
  return out;
}
