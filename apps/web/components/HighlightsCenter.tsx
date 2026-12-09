'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { GlobalHighlightRow } from '@/lib/highlights';

const COLORS = [
  { id: 'all', label: '全部', hex: '' },
  { id: 'yellow', label: '黄色', hex: '#eab308' },
  { id: 'green', label: '绿色', hex: '#16a34a' },
  { id: 'blue', label: '蓝色', hex: '#2563eb' },
  { id: 'pink', label: '粉色', hex: '#db2777' },
] as const;

export default function HighlightsCenter({
  initial,
  initialColor,
  initialQuery,
}: {
  initial: GlobalHighlightRow[];
  initialColor: string;
  initialQuery: string;
}) {
  const router = useRouter();
  const [rows, setRows] = useState(initial);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  async function saveNote(id: string) {
    setBusy(id);
    try {
      const res = await fetch(`/api/v1/highlights/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ note: draft }),
      });
      if (res.ok) {
        const updated = (await res.json()) as { note: string | null };
        setRows((prev) => prev.map((r) => (r.id === id ? { ...r, note: updated.note } : r)));
        setEditingId(null);
      }
    } finally {
      setBusy(null);
    }
  }

  async function remove(id: string) {
    setBusy(id);
    try {
      const res = await fetch(`/api/v1/highlights/${id}`, { method: 'DELETE' });
      if (res.ok) setRows((prev) => prev.filter((r) => r.id !== id));
    } finally {
      setBusy(null);
    }
  }

  async function toNote(itemId: string) {
    setBusy(itemId);
    try {
      const res = await fetch(`/api/v1/items/${itemId}/to-note`, { method: 'POST' });
      if (res.ok) {
        const data = (await res.json()) as { url: string };
        router.push(data.url);
      }
    } finally {
      setBusy(null);
    }
  }

  function buildHref(color: string) {
    const p = new URLSearchParams();
    if (color !== 'all') p.set('color', color);
    if (initialQuery) p.set('q', initialQuery);
    const s = p.toString();
    return s ? `/highlights?${s}` : '/highlights';
  }

  return (
    <div className="highlights-center">
      <div className="source-chips" style={{ paddingLeft: 0, paddingRight: 0 }}>
        {COLORS.map((c) => (
          <Link
            key={c.id}
            href={buildHref(c.id)}
            className={`source-chip${initialColor === c.id ? ' is-on' : ''}`}
          >
            {c.hex ? (
              <span
                style={{
                  display: 'inline-block',
                  width: 8,
                  height: 8,
                  borderRadius: '999px',
                  background: c.hex,
                  marginRight: 6,
                }}
              />
            ) : null}
            {c.label}
          </Link>
        ))}
      </div>

      {rows.length === 0 ? (
        <div className="empty-state" style={{ paddingTop: 48 }}>
          <p style={{ fontWeight: 600 }}>还没有标注记录</p>
          <p className="subtle">打开任意文章，在正文中划选文字即可添加 4 色高亮和批注。</p>
        </div>
      ) : (
        <div className="hl-cards">
          {rows.map((row) => {
            const hex = COLORS.find((c) => c.id === row.color)?.hex || '#eab308';
            const editing = editingId === row.id;
            return (
              <article key={row.id} className="hl-card">
                <blockquote className="hl-card-quote" style={{ borderLeftColor: hex }}>
                  {row.quote}
                </blockquote>

                {editing ? (
                  <div className="hl-note-edit">
                    <input
                      type="text"
                      className="input"
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      placeholder="输入批注…"
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void saveNote(row.id);
                        if (e.key === 'Escape') setEditingId(null);
                      }}
                      autoFocus
                    />
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => void saveNote(row.id)}
                      disabled={busy === row.id}
                    >
                      保存
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setEditingId(null)}
                    >
                      取消
                    </button>
                  </div>
                ) : row.note ? (
                  <p className="hl-card-note">{row.note}</p>
                ) : null}

                <div className="hl-card-foot">
                  <Link href={`/item/${row.itemId}`} className="hl-card-source">
                    {row.itemTitle || '无标题文章'}
                    {row.itemSiteName ? ` · ${row.itemSiteName}` : ''}
                  </Link>
                  <div className="hl-card-actions">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        setEditingId(row.id);
                        setDraft(row.note ?? '');
                      }}
                    >
                      {row.note ? '改批注' : '+ 批注'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => void toNote(row.itemId)}
                      disabled={busy === row.itemId}
                    >
                      转存笔记
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => void remove(row.id)}
                      disabled={busy === row.id}
                    >
                      删除
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
