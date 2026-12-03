'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  LAYOUT_OPTIONS,
  SORT_OPTIONS,
  SOURCE_OPTIONS,
  buildViewHref,
  isCustomView,
  type ListLayout,
  type ListSort,
  type ListSource,
  type ViewOptions,
} from '@/lib/viewOptions';

/**
 * 列表视图设置（参考 Cubox 的「显示」面板）
 *
 * 三个下拉 + 布局二选一。改完直接跳 URL —— 让服务端按新参数重新查，
 * 而不是在前端重排：分页游标是按排序算的，前端重排会和"加载更多"打架。
 */
type Props = {
  basePath: string;
  view: ViewOptions;
};

export default function ViewOptionsBar({ basePath, view }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  function apply(patch: Partial<ViewOptions>) {
    router.push(buildViewHref(basePath, { ...view, ...patch }));
  }

  return (
    <div className="view-options" ref={boxRef}>
      <button
        type="button"
        className={`tb-btn${open ? ' is-on' : ''}`}
        onClick={() => setOpen((v) => !v)}
        title="排序 / 类别 / 布局"
        aria-label="显示设置"
        aria-expanded={open}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden>
          <path d="M4 6h16" />
          <path d="M7 12h10" />
          <path d="M10 18h4" />
        </svg>
        {isCustomView(view) ? <span className="view-dot" aria-hidden /> : null}
      </button>

      {open ? (
        <div className="view-panel" role="dialog" aria-label="显示设置">
          <label className="view-row">
            <span>排序</span>
            <select
              className="select"
              value={view.sort}
              onChange={(e) => apply({ sort: e.target.value as ListSort })}
            >
              {SORT_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>

          <label className="view-row">
            <span>类别</span>
            <select
              className="select"
              value={view.source}
              onChange={(e) => apply({ source: e.target.value as ListSource })}
            >
              {SOURCE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>

          <div className="view-divider" />

          <div className="view-row is-block">
            <span>布局</span>
            <div className="view-layouts">
              {LAYOUT_OPTIONS.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  className={`view-layout${view.layout === o.value ? ' is-active' : ''}`}
                  onClick={() => apply({ layout: o.value as ListLayout })}
                  aria-pressed={view.layout === o.value}
                >
                  <span className={`view-layout-icon is-${o.value}`} aria-hidden />
                  {o.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
