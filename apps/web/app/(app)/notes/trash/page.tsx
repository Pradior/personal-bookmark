import Link from 'next/link';
import { listNotes } from '@/lib/notebooks';
import NoteTrashList from '@/components/notes/NoteTrashList';

export const dynamic = 'force-dynamic';

/** 笔记回收站：删掉的笔记在这里，可恢复或彻底删除 */
export default async function NotesTrashPage() {
  const notes = await listNotes({ scope: 'trashed', limit: 300 }).catch(() => []);

  return (
    <div className="trash-page">
      <div className="trash-head">
        <h1>笔记回收站</h1>
        <Link className="btn btn-sm" href="/notes">
          返回笔记
        </Link>
      </div>

      {notes.length === 0 ? (
        <p className="trash-empty">
          回收站是空的。
          <br />
          <span className="subtle">删掉的笔记会先来这里，可以恢复。</span>
        </p>
      ) : (
        <NoteTrashList
          notes={notes.map((n) => ({
            id: n.id,
            title: n.title,
            excerpt: n.excerpt,
            updatedAt: n.updatedAt,
            trashedAt: n.trashedAt,
          }))}
        />
      )}
    </div>
  );
}
