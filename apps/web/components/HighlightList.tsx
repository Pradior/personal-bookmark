'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { HighlightAnchor } from '@pb/core/highlight';

type HighlightColor = 'yellow' | 'green' | 'blue' | 'pink';

export type RichHighlight = HighlightAnchor & {
  color?: string;
  note?: string | null;
  createdAt?: string;
};

const COLORS: { id: HighlightColor; label: string; hex: string }[] = [
  { id: 'yellow', label: '黄', hex: '#eab308' },
  { id: 'green', label: '绿', hex: '#16a34a' },
  { id: 'blue', label: '蓝', hex: '#2563eb' },
  { id: 'pink', label: '粉', hex: '#db2777' },
];

type Props = {
  itemId?: string;
  initial: RichHighlight[];
};

/**
 * 文末的高亮与批注清单：支持改色、行内编辑批注、定位正文、以及一键转存到笔记本。
 */
export default function HighlightList({ itemId, initial }: Props) {
  const router = useRouter();
  const [rows, setRows] = useState<RichHighlight[]>(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    setRows(initial);
  }, [initial]);

  useEffect(() => {
    const onCreated = (e: Event) => {
      const row = (e as CustomEvent<RichHighlight>).detail;
      if (!row?.id) return;
      setRows((prev) => (prev.some((r) => r.id === row.id) ? prev : [row, ...prev]));
    };
    const onUpdated = (e: Event) => {
      const row = (e as CustomEvent<RichHighlight>).detail;
      if (!row?.id) return;
      setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, ...row } : r)));
    };
    const onRemoved = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      setRows((prev) => prev.filter((r) => r.id !== id));
    };
    window.addEventListener('pb:hl-created', onCreated);
    window.addEventListener('pb:hl-updated', onUpdated);
    window.addEventListener('pb:hl-removed', onRemoved);
    return () => {
      window.removeEventListener('pb:hl-created', onCreated);
      window.removeEventListener('pb:hl-updated', onUpdated);
      window.removeEventListener('pb:hl-removed', onRemoved);
    };
  }, []);

  async function remove(id: string) {
    if (busy) return;
    setBusy(id);
    try {
      const res = await fetch(`/api/v1/highlights/${id}`, { method: 'DELETE' });
      if (res.ok) {
        setRows((prev) => prev.filter((r) => r.id !== id));
        window.dispatchEvent(new CustomEvent('pb:hl-removed', { detail: id }));
      }
    } finally {
      setBusy(null);
    }
  }

  async function patch(id: string, body: { color?: HighlightColor; note?: string | null }) {
    if (busy) return;
    setBusy(id);
    try {
      const res = await fetch(`/api/v1/highlights/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        const updated = (await res.json()) as RichHighlight;
        setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...updated } : r)));
        window.dispatchEvent(new CustomEvent('pb:hl-updated', { detail: updated }));
        if (body.note !== undefined) setEditingId(null);
      }
    } finally {
      setBusy(null);
    }
  }

  async function exportToNote() {
    if (!itemId || exporting) return;
    setExporting(true);
    try {
      const res = await fetch(`/api/v1/items/${itemId}/to-note`, { method: 'POST' });
      if (res.ok) {
        const data = (await res.json()) as { url: string };
        router.push(data.url);
      }
    } finally {
      setExporting(false);
    }
  }

  if (rows.length === 0) return null;

  return (
    <section className="hl-list" aria-label="高亮与批注">
      <div className="hl-list-head">
        <h2 className="hl-list-title">
          高亮与批注 <span className="subtle">{rows.length}</span>
        </h2>
        {itemId ? (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void exportToNote()}
            disabled={exporting}
          >
            {exporting ? '生成笔记中…' : '转存为读书笔记 →'}
          </button>
        ) : null}
      </div>

      <ul>
        {rows.map((row) => {
          const color = (row.color ?? 'yellow') as HighlightColor;
          const borderHex = COLORS.find((c) => c.id === color)?.hex ?? '#eab308';
          const isEditing = editingId === row.id;

          return (
            <li key={row.id} className="hl-list-item">
              <div className="hl-list-main">
                <button
                  type="button"
                  className="hl-list-quote"
                  style={{ borderLeftColor: borderHex }}
                  title="定位到正文"
                  onClick={() =>
                    window.dispatchEvent(new CustomEvent('pb:hl-scroll', { detail: row.id }))
                  }
                >
                  {row.quote}
                </button>

                {isEditing ? (
                  <div className="hl-note-edit">
                    <input
                      type="text"
                      className="input"
                      placeholder="写下你的思考批注…"
                      value={noteDraft}
                      onChange={(e) => setNoteDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void patch(row.id, { note: noteDraft });
                        if (e.key === 'Escape') setEditingId(null);
                      }}
                      autoFocus
                    />
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => void patch(row.id, { note: noteDraft })}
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
                  <p
                    className="hl-list-note"
                    onClick={() => {
                      setEditingId(row.id);
                      setNoteDraft(row.note ?? '');
                    }}
                    title="点击编辑批注"
                  >
                    {row.note}
                  </p>
                ) : null}

                <div className="hl-list-tools">
                  <div className="hl-dots-inline">
                    {COLORS.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        className={`hl-dot-sm${color === c.id ? ' is-on' : ''}`}
                        style={{ background: c.hex }}
                        title={`${c.label}色`}
                        aria-label={`改为${c.label}色`}
                        onClick={() => void patch(row.id, { color: c.id })}
                        disabled={busy === row.id}
                      />
                    ))}
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      setEditingId(row.id);
                      setNoteDraft(row.note ?? '');
                    }}
                  >
                    {row.note ? '改批注' : '+ 批注'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => void remove(row.id)}
                    disabled={busy === row.id}
                    aria-label="删除这条高亮"
                  >
                    删除
                  </button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="subtle" style={{ fontSize: 12, marginTop: 8 }}>
        在正文里划选文字可选 4 色高亮并写批注；点击「转存为读书笔记」可把摘要与全部标注沉淀进笔记本。
      </p>
    </section>
  );
}
