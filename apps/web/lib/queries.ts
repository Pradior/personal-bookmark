import { cache } from 'react';
import { asc, desc, eq, sql } from 'drizzle-orm';
import { collection, getDb, highlight, item, note, notebook, smartView, tag } from '@pb/db';
import type { SmartFilter } from './smartViews';

export type SidebarCounts = {
  inbox: number;
  starred: number;
  reading: number;
  all: number;
  archived: number;
  trashed: number;
  highlights: number;
};

export type CollectionNode = {
  id: string;
  name: string;
  parentId: string | null;
  count: number;
};

export type NotebookNavItem = {
  id: string;
  name: string;
  parentId: string | null;
  count: number;
  emoji: string | null;
};

export type SmartViewNode = {
  id: string;
  name: string;
  filter: SmartFilter;
};

export type SidebarData = {
  counts: SidebarCounts;
  collections: CollectionNode[];
  smartViews: SmartViewNode[];
  tags: string[];
  /** 笔记本树（全局侧栏第二个分组用） */
  notebooks: NotebookNavItem[];
  /** 未归入任何笔记本的笔记数 */
  looseNotes: number;
};

const EMPTY: SidebarData = {
  counts: { inbox: 0, starred: 0, reading: 0, all: 0, archived: 0, trashed: 0, highlights: 0 },
  collections: [],
  smartViews: [],
  tags: [],
  notebooks: [],
  looseNotes: 0,
};

/**
 * 侧栏数据：计数 + 集合树 + 标签。
 * 数据库不可用时返回 null，由 UI 显示降级提示（首启排障友好）。
 */
export async function loadSidebarData(): Promise<SidebarData | null> {
  try {
    const db = getDb();

    const statusRows = await db
      .select({
        status: item.status,
        n: sql<number>`count(*)::int`,
      })
      .from(item)
      .groupBy(item.status);

    const counts: SidebarCounts = {
      inbox: 0,
      starred: 0,
      reading: 0,
      all: 0,
      archived: 0,
      trashed: 0,
      highlights: 0,
    };
    let unread = 0;
    for (const row of statusRows) {
      const n = Number(row.n);
      if (row.status === 'inbox' || row.status === 'reading') {
        unread += n;
      } else {
        counts[row.status] = n;
      }
      // 「全部」不把回收站算进去
      if (row.status !== 'trashed') counts.all += n;
    }
    // 「未读」= 新抓取 + 尚未读完的条目
    counts.inbox = unread;
    counts.reading = unread;

    const [starredRow] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(item)
      .where(sql`${item.starred} = true AND ${item.status} <> 'trashed'`);
    counts.starred = Number(starredRow?.n ?? 0);

    const [hlRow] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(highlight)
      .innerJoin(item, eq(highlight.itemId, item.id))
      .where(sql`${item.status} <> 'trashed'`);
    counts.highlights = Number(hlRow?.n ?? 0);

    const collections = await db
      .select({
        id: collection.id,
        name: collection.name,
        parentId: collection.parentId,
        sort: collection.sort,
      })
      .from(collection)
      .orderBy(collection.sort, collection.name);

    const perCollection = await db
      .select({
        collectionId: item.collectionId,
        n: sql<number>`count(*)::int`,
      })
      .from(item)
      .groupBy(item.collectionId);

    const countMap = new Map<string, number>();
    for (const row of perCollection) {
      if (row.collectionId) countMap.set(row.collectionId, Number(row.n));
    }

    const notebookRows = await db
      .select({
        id: notebook.id,
        name: notebook.name,
        parentId: notebook.parentId,
        emoji: notebook.emoji,
        sort: notebook.sort,
      })
      .from(notebook)
      .orderBy(notebook.sort, notebook.name);

    const notesPerNotebook = await db
      .select({ notebookId: note.notebookId, n: sql<number>`count(*)::int` })
      .from(note)
      .where(eq(note.archived, false))
      .groupBy(note.notebookId);

    const notebookCount = new Map<string, number>();
    let looseNotes = 0;
    for (const row of notesPerNotebook) {
      const n = Number(row.n);
      if (row.notebookId) notebookCount.set(row.notebookId, n);
      else looseNotes += n;
    }

    const tags2 = await db
      .select({ name: tag.name })
      .from(tag)
      .orderBy(tag.name)
      .limit(24);

    const smartRows = await db
      .select({
        id: smartView.id,
        name: smartView.name,
        filter: smartView.filter,
      })
      .from(smartView)
      .orderBy(asc(smartView.sort), desc(smartView.createdAt))
      .limit(12)
      .catch(() => []);

    return {
      counts,
      collections: collections.map((c) => ({
        id: c.id,
        name: c.name,
        parentId: c.parentId,
        count: countMap.get(c.id) ?? 0,
      })),
      smartViews: smartRows.map((s) => ({
        id: s.id,
        name: s.name,
        filter: (s.filter ?? {}) as SmartFilter,
      })),
      tags: tags2.map((t) => t.name),
      notebooks: notebookRows.map((n) => ({
        id: n.id,
        name: n.name,
        parentId: n.parentId,
        emoji: n.emoji,
        count: notebookCount.get(n.id) ?? 0,
      })),
      looseNotes,
    };
  } catch (err) {
    console.error('[pb] 侧栏数据加载失败（数据库可能未就绪）', err);
    return null;
  }
}


/**
 * React cache：同一请求内 layout 与 page 各调一次时只查一次库。
 */
export const getSidebarData = cache(loadSidebarData);

export { EMPTY as EMPTY_SIDEBAR };
