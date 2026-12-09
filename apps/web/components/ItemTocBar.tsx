'use client';

import { useState } from 'react';
import type { HtmlHeading } from '@pb/core/htmlOutline';

type Props = {
  headings: HtmlHeading[];
  readMinutes: number;
};

/**
 * 文章阅读时长 + 可折叠悬浮目录大纲（TOC）
 */
export default function ItemTocBar({ headings, readMinutes }: Props) {
  const [open, setOpen] = useState(false);

  if (headings.length === 0 && readMinutes <= 0) return null;

  return (
    <div className="item-toc-wrap">
      <div className="item-toc-bar">
        {readMinutes > 0 ? (
          <span className="subtle item-toc-time">预计阅读约 {readMinutes} 分钟</span>
        ) : null}
        {headings.length > 0 ? (
          <button
            type="button"
            className={`btn btn-ghost btn-sm item-toc-toggle${open ? ' is-on' : ''}`}
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
          >
            目录大纲（{headings.length}）{open ? ' ▴' : ' ▾'}
          </button>
        ) : null}
      </div>

      {open && headings.length > 0 ? (
        <nav className="item-toc-list" aria-label="文章目录">
          {headings.map((h) => (
            <button
              key={h.id}
              type="button"
              className={`item-toc-item level-${h.level}`}
              onClick={() => {
                window.dispatchEvent(new CustomEvent('pb:toc-scroll', { detail: h.id }));
                setOpen(false);
              }}
            >
              {h.text}
            </button>
          ))}
        </nav>
      ) : null}
    </div>
  );
}
