/**
 * 笔记本与笔记的数据操作
 *
 * 设计要点（与 EdgeEver 的对应关系见 docs/notebook.md）：
 *   - 笔记本是**无限层级目录树**（parentId 自引用）
 *   - 笔记正文只存 Markdown（content_md 是唯一真相），HTML 是缓存
 *   - 删除笔记本时**不删笔记**：笔记上移到父级（或未分类），
 *     子笔记本也上移 —— 用户点删除的本意是"去掉这个分类"，不是"清空内容"
 */
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import { countMdWords, extractInlineTags, mdExcerpt, mdToHtml, mdToText } from '@pb/core';
import { getDb, note, notebook, noteRevision } from '@pb/db';
import {
  MAX_REVISIONS,
  revisionsToPrune,
  shouldSnapshot,
  type Snapshot,
} from './noteRevisions';

export type NotebookRow = {
  id: string;
  parentId: string | null;
  name: string;
  emoji: string | null;
  sort: number;
  noteCount: number;
};

export type NoteSummary = {
  id: string;
  notebookId: string | null;
  title: string;
  excerpt: string | null;
  tags: string[];
  pinned: boolean;
  archived: boolean;
  wordCount: number;
  updatedAt: string;
  /** 有值 = 在回收站里 */
  trashedAt: string | null;
};

export type NoteDetail = NoteSummary & {
  contentMd: string;
  createdAt: string;
};

/* ── 笔记本 ─────────────────────────────────────────── */

export async function listNotebooks(): Promise<NotebookRow[]> {
  const db = getDb();

  const [rows, counts] = await Promise.all([
    db
      .select({
        id: notebook.id,
        parentId: notebook.parentId,
        name: notebook.name,
        emoji: notebook.emoji,
        sort: notebook.sort,
      })
      .from(notebook)
      .orderBy(asc(notebook.sort), asc(notebook.name)),
    db
      .select({ notebookId: note.notebookId, n: sql<number>`count(*)::int` })
      .from(note)
      .where(
        and(
          eq(note.archived, false),
          sql`${note.trashedAt} is null`,
          sql`${note.notebookId} is not null`,
        ),
      )
      .groupBy(note.notebookId),
  ]);

  const countMap = new Map(counts.map((c) => [c.notebookId, Number(c.n)]));
  return rows.map((r) => ({ ...r, noteCount: countMap.get(r.id) ?? 0 }));
}

export async function createNotebook(name: string, parentId: string | null = null) {
  const db = getDb();
  const trimmed = name.trim().slice(0, 120);
  if (!trimmed) throw new Error('笔记本名不能为空');

  const [row] = await db
    .insert(notebook)
    .values({ name: trimmed, parentId })
    .returning();
  return row;
}

/** 改名 / 改图标 / 换父级 / 排序 */
export async function updateNotebook(
  id: string,
  patch: { name?: string; emoji?: string | null; parentId?: string | null; sort?: number },
) {
  const db = getDb();
  const values: Record<string, unknown> = { updatedAt: new Date() };

  if (typeof patch.name === 'string' && patch.name.trim().length > 0) {
    values.name = patch.name.trim().slice(0, 120);
  }
  if (patch.emoji !== undefined) values.emoji = patch.emoji;
  if (patch.sort !== undefined) values.sort = patch.sort;
  if (patch.parentId !== undefined) {
    // 不能把自己设成自己的父级，也不能挂到自己的子孙下面（会成环）
    if (patch.parentId === id) throw new Error('不能把笔记本挂到自己下面');
    if (patch.parentId) {
      const all = await db.select({ id: notebook.id, parentId: notebook.parentId }).from(notebook);
      if (isDescendant(all, patch.parentId, id)) {
        throw new Error('不能把笔记本挂到自己的子笔记本下面');
      }
    }
    values.parentId = patch.parentId;
  }

  const [row] = await db.update(notebook).set(values).where(eq(notebook.id, id)).returning();
  return row ?? null;
}

/**
 * 删除笔记本：**不删笔记**。
 * 笔记上移到父级；直接子笔记本也上移。
 */
export async function deleteNotebook(id: string): Promise<boolean> {
  const db = getDb();

  const [target] = await db
    .select({ id: notebook.id, parentId: notebook.parentId })
    .from(notebook)
    .where(eq(notebook.id, id))
    .limit(1);
  if (!target) return false;

  const parentId = target.parentId;
  await db.update(note).set({ notebookId: parentId }).where(eq(note.notebookId, id));
  await db.update(notebook).set({ parentId }).where(eq(notebook.parentId, id));
  await db.delete(notebook).where(eq(notebook.id, id));
  return true;
}

/** 判断 maybeChild 是否是 ancestorId 的子孙（防环） */
function isDescendant(
  all: { id: string; parentId: string | null }[],
  maybeChild: string,
  ancestorId: string,
): boolean {
  const byId = new Map(all.map((n) => [n.id, n.parentId]));
  let cursor: string | null = maybeChild;
  const seen = new Set<string>();

  while (cursor) {
    if (cursor === ancestorId) return true;
    if (seen.has(cursor)) return false;
    seen.add(cursor);
    cursor = byId.get(cursor) ?? null;
  }
  return false;
}

/* ── 笔记 ───────────────────────────────────────────── */

export type ListNotesOptions = {
  /** 显式传 null = 查"未分类"；不传 = 不限笔记本 */
  notebookId?: string | null;
  /** 'all' = 不分笔记本 */
  scope?: 'all' | 'pinned' | 'archived' | 'notebook' | 'trashed';
  search?: string;
  tag?: string | null;
  limit?: number;
};

export async function listNotes(options: ListNotesOptions = {}): Promise<NoteSummary[]> {
  const db = getDb();
  const where = [];

  if (options.scope === 'trashed') {
    // 回收站里的是另一套过滤：不看 archived，只看 trashedAt
    where.push(sql`${note.trashedAt} is not null`);
  } else {
    // 正常视图一律排除回收站
    where.push(sql`${note.trashedAt} is null`);
    if (options.scope === 'archived') where.push(eq(note.archived, true));
    else where.push(eq(note.archived, false));
  }

  if (options.scope === 'pinned') where.push(eq(note.pinned, true));

  if (options.scope === 'notebook') {
    if (options.notebookId === null) where.push(isNull(note.notebookId));
    else if (options.notebookId) where.push(eq(note.notebookId, options.notebookId));
  }

  if (options.tag) {
    where.push(sql`${note.tags} @> ARRAY[${options.tag}]::text[]`);
  }

  if (options.search?.trim()) {
    const term = options.search.trim().slice(0, 100);
    const pattern = `%${term.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
    // 标题或正文命中即可。中文没有分词，ILIKE 子串比 tsvector 更可靠；
    // 索引走 gin_trgm（003_note_indexes.sql）
    where.push(or(ilike(note.title, pattern), ilike(note.contentMd, pattern)));
  }

  const rows = await db
    .select({
      id: note.id,
      notebookId: note.notebookId,
      title: note.title,
      excerpt: note.excerpt,
      tags: note.tags,
      pinned: note.pinned,
      archived: note.archived,
      wordCount: note.wordCount,
      updatedAt: note.updatedAt,
      trashedAt: note.trashedAt,
    })
    .from(note)
    .where(where.length > 0 ? and(...where) : undefined)
    // 置顶优先，然后按更新时间倒序
    .orderBy(desc(note.pinned), desc(note.updatedAt))
    .limit(options.limit ?? 200);

  return rows.map((r) => ({
    ...r,
    updatedAt: r.updatedAt.toISOString(),
    trashedAt: r.trashedAt ? r.trashedAt.toISOString() : null,
  }));
}

export async function getNote(id: string): Promise<NoteDetail | null> {
  const db = getDb();
  const [row] = await db.select().from(note).where(eq(note.id, id)).limit(1);
  if (!row) return null;

  return {
    id: row.id,
    notebookId: row.notebookId,
    title: row.title,
    contentMd: row.contentMd,
    excerpt: row.excerpt,
    tags: row.tags,
    pinned: row.pinned,
    archived: row.archived,
    wordCount: row.wordCount,
    updatedAt: row.updatedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    trashedAt: row.trashedAt ? row.trashedAt.toISOString() : null,
  };
}

/** 从 Markdown 推出派生字段，避免调用方每次手算 */
function derive(md: string) {
  const text = mdToText(md);
  return {
    contentHtml: mdToHtml(md),
    excerpt: mdExcerpt(md),
    wordCount: countMdWords(md),
    inlineTags: extractInlineTags(md),
    isEmpty: text.trim().length === 0,
  };
}

export async function createNote(input: {
  notebookId?: string | null;
  title?: string;
  contentMd?: string;
  tags?: string[];
}): Promise<NoteDetail> {
  const db = getDb();
  const md = input.contentMd ?? '';
  const d = derive(md);

  const tags = dedupeTags([...(input.tags ?? []), ...d.inlineTags]);

  const [row] = await db
    .insert(note)
    .values({
      notebookId: input.notebookId ?? null,
      title: (input.title ?? '').slice(0, 300),
      contentMd: md,
      contentHtml: d.contentHtml,
      excerpt: d.excerpt,
      tags,
      wordCount: d.wordCount,
    })
    .returning();

  if (!row) throw new Error('创建笔记失败');
  return (await getNote(row.id))!;
}

export async function updateNote(
  id: string,
  patch: {
    title?: string;
    contentMd?: string;
    tags?: string[];
    pinned?: boolean;
    archived?: boolean;
    notebookId?: string | null;
  },
): Promise<NoteDetail | null> {
  const db = getDb();
  const values: Record<string, unknown> = { updatedAt: new Date() };

  if (typeof patch.title === 'string') values.title = patch.title.slice(0, 300);
  if (typeof patch.contentMd === 'string') {
    // 快照要保存"改之前的版本"，所以先按当前库里的内容拍一版
    await maybeSnapshot(id, patch.contentMd);
    const d = derive(patch.contentMd);
    values.contentMd = patch.contentMd;
    values.contentHtml = d.contentHtml;
    values.excerpt = d.excerpt;
    values.wordCount = d.wordCount;
    // 正文里的行内标签并入标签列表
    if (d.inlineTags.length > 0) {
      const [current] = await db.select({ tags: note.tags }).from(note).where(eq(note.id, id));
      values.tags = dedupeTags([...(patch.tags ?? current?.tags ?? []), ...d.inlineTags]);
    }
  }
  if (patch.tags) values.tags = dedupeTags(patch.tags);
  if (typeof patch.pinned === 'boolean') values.pinned = patch.pinned;
  if (typeof patch.archived === 'boolean') values.archived = patch.archived;
  if (patch.notebookId !== undefined) values.notebookId = patch.notebookId;

  const [row] = await db.update(note).set(values).where(eq(note.id, id)).returning({ id: note.id });
  if (!row) return null;
  return getNote(id);
}

/** 删除 = 进回收站（可恢复） */
export async function deleteNote(id: string): Promise<boolean> {
  const db = getDb();
  const rows = await db
    .update(note)
    .set({ trashedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(note.id, id), sql`${note.trashedAt} is null`))
    .returning({ id: note.id });
  return rows.length > 0;
}

/** 从回收站恢复 */
export async function restoreNote(id: string): Promise<boolean> {
  const db = getDb();
  const rows = await db
    .update(note)
    .set({ trashedAt: null, updatedAt: new Date() })
    .where(eq(note.id, id))
    .returning({ id: note.id });
  return rows.length > 0;
}

/** 彻底删除（真删行；附件靠外键级联清库，磁盘文件另行清理） */
export async function purgeNote(id: string): Promise<boolean> {
  const db = getDb();
  const rows = await db.delete(note).where(eq(note.id, id)).returning({ id: note.id });
  return rows.length > 0;
}

/** 批量移动 / 归档 / 删除（列表多选） */
export async function bulkNotes(
  ids: string[],
  action: 'move' | 'archive' | 'unarchive' | 'delete' | 'pin' | 'unpin',
  notebookId?: string | null,
): Promise<number> {
  if (ids.length === 0) return 0;
  const db = getDb();

  if (action === 'delete') {
    const rows = await db.delete(note).where(inArray(note.id, ids)).returning({ id: note.id });
    return rows.length;
  }

  const values: Record<string, unknown> = { updatedAt: new Date() };
  if (action === 'move') values.notebookId = notebookId ?? null;
  if (action === 'archive') values.archived = true;
  if (action === 'unarchive') values.archived = false;
  if (action === 'pin') values.pinned = true;
  if (action === 'unpin') values.pinned = false;

  const rows = await db
    .update(note)
    .set(values)
    .where(inArray(note.id, ids))
    .returning({ id: note.id });
  return rows.length;
}

/** 默认笔记本（没有笔记本时，新笔记落到这里） */
export async function getOrCreateDefaultNotebook(): Promise<string> {
  const db = getDb();
  const [existing] = await db
    .select({ id: notebook.id })
    .from(notebook)
    .where(eq(notebook.name, '收集箱'))
    .limit(1);
  if (existing) return existing.id;

  const [created] = await db
    .insert(notebook)
    .values({ name: '收集箱', emoji: '📥', sort: -1 })
    .returning({ id: notebook.id });
  return created!.id;
}

function dedupeTags(tags: string[]): string[] {
  const out: string[] = [];
  for (const raw of tags) {
    const tag = raw.trim().replace(/^#/, '').slice(0, 24);
    if (!tag) continue;
    if (!out.includes(tag)) out.push(tag);
    if (out.length >= 30) break;
  }
  return out;
}

/* ── 版本历史 ───────────────────────────────────────── */

export type RevisionRow = {
  id: string;
  title: string;
  contentMd: string;
  wordCount: number;
  createdAt: string;
};

/**
 * 按节流规则给当前内容拍一版快照。
 *
 * 注意语义：调用时机是"即将写入新内容"，所以快照存的是**库里的旧内容**，
 * 而不是传进来的新内容。这样历史列表 = 我写过的每一版。
 */
async function maybeSnapshot(noteId: string, nextContent: string): Promise<void> {
  const db = getDb();

  const [current] = await db
    .select({
      title: note.title,
      contentMd: note.contentMd,
      wordCount: note.wordCount,
    })
    .from(note)
    .where(eq(note.id, noteId))
    .limit(1);
  if (!current) return;

  const [last] = await db
    .select({ createdAt: noteRevision.createdAt, contentMd: noteRevision.contentMd })
    .from(noteRevision)
    .where(eq(noteRevision.noteId, noteId))
    .orderBy(desc(noteRevision.createdAt))
    .limit(1);

  const previous: Snapshot = {
    lastAt: last?.createdAt ?? null,
    lastContent: last?.contentMd ?? null,
  };

  // 库里还是空的，没东西可存
  if (current.contentMd.trim().length === 0) return;
  if (!shouldSnapshot(previous, nextContent)) return;

  await db.insert(noteRevision).values({
    noteId,
    title: current.title,
    contentMd: current.contentMd,
    wordCount: current.wordCount,
  });

  // 超出上限就删最旧的
  const all = await db
    .select({ id: noteRevision.id, createdAt: noteRevision.createdAt })
    .from(noteRevision)
    .where(eq(noteRevision.noteId, noteId));

  const doomed = revisionsToPrune(all, MAX_REVISIONS);
  if (doomed.length > 0) {
    await db.delete(noteRevision).where(inArray(noteRevision.id, doomed));
  }
}

export async function listRevisions(noteId: string, limit = MAX_REVISIONS): Promise<RevisionRow[]> {
  const db = getDb();
  const rows = await db
    .select({
      id: noteRevision.id,
      title: noteRevision.title,
      contentMd: noteRevision.contentMd,
      wordCount: noteRevision.wordCount,
      createdAt: noteRevision.createdAt,
    })
    .from(noteRevision)
    .where(eq(noteRevision.noteId, noteId))
    .orderBy(desc(noteRevision.createdAt))
    .limit(limit);

  return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
}

/**
 * 恢复到某一版。
 *
 * 恢复前先把**当前**内容拍一版 —— 恢复错了还能再回来。
 * 这一步是强制的，不看节流规则。
 */
export async function restoreRevision(
  noteId: string,
  revisionId: string,
): Promise<NoteDetail | null> {
  const db = getDb();

  const [rev] = await db
    .select()
    .from(noteRevision)
    .where(and(eq(noteRevision.id, revisionId), eq(noteRevision.noteId, noteId)))
    .limit(1);
  if (!rev) return null;

  const [current] = await db
    .select({ title: note.title, contentMd: note.contentMd, wordCount: note.wordCount })
    .from(note)
    .where(eq(note.id, noteId))
    .limit(1);
  if (!current) return null;

  // 恢复前先保底
  if (current.contentMd.trim().length > 0) {
    await db.insert(noteRevision).values({
      noteId,
      title: current.title,
      contentMd: current.contentMd,
      wordCount: current.wordCount,
    });
  }

  const d = derive(rev.contentMd);
  await db
    .update(note)
    .set({
      title: rev.title,
      contentMd: rev.contentMd,
      contentHtml: d.contentHtml,
      excerpt: d.excerpt,
      wordCount: d.wordCount,
      updatedAt: new Date(),
    })
    .where(eq(note.id, noteId));

  return getNote(noteId);
}
