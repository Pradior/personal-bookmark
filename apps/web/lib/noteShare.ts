/**
 * 笔记的公开分享
 *
 * 安全要点（这个功能会把私人内容暴露到公网，必须小心）：
 *   1. token 用 18 字节随机（base62 → 约 24 字符），不可枚举
 *   2. 关闭分享时**直接删行**，而不是只把 enabled 置 false ——
 *      少一个"忘了检查 enabled"就泄露的入口
 *   3. 公开页只渲染 mdToHtml 的产物（它先转义再套语法），不注入原始 HTML
 *   4. 公开页带 noindex，避免被搜索引擎收录
 */
import { randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { getDb, note, noteShare } from '@pb/db';

const ALPHABET = '23456789abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ';

/** 生成短链 token：去掉易混字符（0/O、1/l/I） */
export function generateShareToken(bytes = 18): string {
  const buf = randomBytes(bytes);
  let out = '';
  for (const byte of buf) out += ALPHABET[byte % ALPHABET.length];
  return out;
}

export function isShareToken(value: string): boolean {
  if (value.length < 16 || value.length > 32) return false;
  for (const ch of value) if (!ALPHABET.includes(ch)) return false;
  return true;
}

export type ShareState = { enabled: boolean; token: string | null };

export async function getShareState(noteId: string): Promise<ShareState> {
  const db = getDb();
  const [row] = await db
    .select({ token: noteShare.token })
    .from(noteShare)
    .where(and(eq(noteShare.noteId, noteId), eq(noteShare.enabled, true)))
    .limit(1);

  return { enabled: Boolean(row), token: row?.token ?? null };
}

/** 打开分享（已有就复用同一个 token，避免旧链接失效） */
export async function enableShare(noteId: string): Promise<ShareState> {
  const db = getDb();

  const [existing] = await db
    .select({ token: noteShare.token, enabled: noteShare.enabled })
    .from(noteShare)
    .where(eq(noteShare.noteId, noteId))
    .limit(1);

  if (existing) {
    if (!existing.enabled) {
      await db.update(noteShare).set({ enabled: true }).where(eq(noteShare.noteId, noteId));
    }
    return { enabled: true, token: existing.token };
  }

  const token = generateShareToken();
  await db.insert(noteShare).values({ noteId, token });
  return { enabled: true, token };
}

/** 关闭分享：删掉整行（旧链接立刻失效） */
export async function disableShare(noteId: string): Promise<void> {
  const db = getDb();
  await db.delete(noteShare).where(eq(noteShare.noteId, noteId));
}

export type SharedNote = {
  title: string;
  contentHtml: string;
  updatedAt: string;
};

/** 公开页取数：token → 笔记（不带任何私有字段） */
export async function getSharedNote(token: string): Promise<SharedNote | null> {
  if (!isShareToken(token)) return null;

  const db = getDb();
  const [row] = await db
    .select({
      title: note.title,
      contentMd: note.contentMd,
      updatedAt: note.updatedAt,
    })
    .from(noteShare)
    .innerJoin(note, eq(noteShare.noteId, note.id))
    .where(and(eq(noteShare.token, token), eq(noteShare.enabled, true)))
    .limit(1);

  if (!row) return null;

  // 分享页只暴露渲染结果，不暴露 Markdown 源与附件清单
  const { mdToHtml } = await import('@pb/core/markdown');
  return {
    title: row.title || '（无标题）',
    contentHtml: mdToHtml(row.contentMd),
    updatedAt: row.updatedAt.toISOString(),
  };
}
