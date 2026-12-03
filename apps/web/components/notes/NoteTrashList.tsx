'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { relativeTime } from '@/lib/time';

type Row = {
  id: string;
  title: string;
  excerpt: string | null;
  updatedAt: string;
  trashedAt: string | null;
};

/** 回收站列表：恢复 / 彻底删除 */
export default function NoteTrashList({ notes }: { notes: Row[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);

  async function act(id: string, purge: boolean) {
    if (busy) return;
    if (purge && !confirm('彻底删除？这条笔记和它的附件都会消失，不可恢复。')) return;

    setBusy(id);
    try {
      const res = await fetch(`/api/v1/notes/${id}/trash${purge ? '?purge=1' : ''}`, {
        method: purge ? 'DELETE' : 'POST',
      });
      if (res.ok) router.refresh();
    } finally {
      setBusy(null);
    }
  }

  return (
    <ul className="trash-list">
      {notes.map((note) => (
        <li key={note.id} className="trash-row">
          <div className="trash-main">
            <div className="trash-title">{note.title.trim() || '（无标题）'}</div>
            <div className="trash-excerpt">{note.excerpt || '空笔记'}</div>
            <div className="trash-meta">
              {note.trashedAt ? `删除于 ${relativeTime(note.trashedAt)}` : ''}
            </div>
          </div>
          <div className="trash-actions">
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy !== null}
              onClick={() => void act(note.id, false)}
            >
              恢复
            </button>
            <button
              type="button"
              className="btn btn-sm btn-danger"
              disabled={busy !== null}
              onClick={() => void act(note.id, true)}
            >
              彻底删除
            </button>
          </div>
        </li>
      ))}
    </ul>
  );
}

