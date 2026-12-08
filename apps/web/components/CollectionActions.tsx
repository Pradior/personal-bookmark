'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { IconTrash } from './icons';

type Props = {
  id: string;
  name: string;
};

/**
 * 集合页顶栏操作：重命名 / 删除集合
 * 删除只移除集合本身，条目保留（数据库外键 ON DELETE SET NULL）。
 */
export default function CollectionActions({ id, name }: Props) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function rename() {
    const trimmed = draft.trim();
    if (!trimmed || trimmed === name || busy) {
      setEditing(false);
      setDraft(name);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/collections/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: trimmed }),
      });
      if (!res.ok) {
        setError('重命名失败');
        return;
      }
      setEditing(false);
      router.refresh();
    } catch {
      setError('网络请求失败');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (busy) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/collections/${id}`, { method: 'DELETE' });
      if (!res.ok) {
        setError('删除失败');
        return;
      }
      router.push('/inbox');
      router.refresh();
    } catch {
      setError('网络请求失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="collection-head-actions">
      {editing ? (
        <form
          className="collection-rename-form"
          onSubmit={(e) => {
            e.preventDefault();
            void rename();
          }}
        >
          <input
            className="input collection-rename-input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={120}
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setEditing(false);
                setDraft(name);
              }
            }}
          />
          <button type="submit" className="btn btn-sm btn-primary" disabled={busy}>
            保存
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setEditing(false);
              setDraft(name);
            }}
          >
            取消
          </button>
        </form>
      ) : (
        <>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setConfirmDelete(false);
              setEditing(true);
            }}
            disabled={busy}
          >
            重命名
          </button>
          <button
            type="button"
            className={`btn btn-sm${confirmDelete ? ' is-danger-btn' : ''}`}
            onClick={() => void remove()}
            onBlur={() => setConfirmDelete(false)}
            disabled={busy}
            title="删除该集合（不会删除里面的条目）"
          >
            <IconTrash width={14} height={14} />
            <span>{confirmDelete ? '确认删除集合' : '删除集合'}</span>
          </button>
        </>
      )}
      {error ? (
        <span className="form-error" style={{ fontSize: 12 }}>
          {error}
        </span>
      ) : null}
    </div>
  );
}
