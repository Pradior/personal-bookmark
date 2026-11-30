'use client';

import { useState } from 'react';
import type { HighlightAnchor } from '@pb/core/highlight';

type Props = {
  itemId: string;
  initial: (HighlightAnchor & { createdAt?: string })[];
};

/**
 * 文末的高亮清单
 *
 * 存在的理由不只是"方便看"：正文里的 mark 定位失败时会静默消失
 * （正文被改过、来源页变了），这份清单是唯一还留着原文的地方。
 *
 * 点击某条 → 让阅读器滚到对应的 mark 并闪一下。用自定义事件而不是 props，
 * 是因为 ReaderFrame 在另一个子树里，为这一个交互传回调不值得。
 */
export default function HighlightList({ itemId, initial }: Props) {
  const [rows, setRows] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);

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

  if (rows.length === 0) return null;

  return (
    <section className="hl-list" aria-label="高亮">
      <h2 className="hl-list-title">
        高亮 <span className="subtle">{rows.length}</span>
      </h2>
      <ul>
        {rows.map((row) => (
          <li key={row.id} className="hl-list-item">
            <button
              type="button"
              className="hl-list-quote"
              title="定位到正文"
              onClick={() =>
                window.dispatchEvent(new CustomEvent('pb:hl-scroll', { detail: row.id }))
              }
            >
              {row.quote}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm hl-list-del"
              onClick={() => void remove(row.id)}
              disabled={busy === row.id}
              aria-label="删除这条高亮"
            >
              删除
            </button>
          </li>
        ))}
      </ul>
      <p className="subtle" style={{ fontSize: 11.5, marginTop: 6 }}>
        在正文里划选文字可以添加高亮；点击已有高亮可以删除。
      </p>
    </section>
  );
}
