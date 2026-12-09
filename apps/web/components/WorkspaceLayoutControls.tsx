'use client';

import { useCallback, useEffect, useState } from 'react';
import { IconSidebar } from './icons';

const LS_SIDEBAR_W = 'pb-sidebar-w';
const LS_LIST_W = 'pb-list-w';
const LS_COLLAPSED = 'pb-sidebar-collapsed';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(v)));
}

/**
 * 桌面三栏自适应控制器：
 *   - 记忆并恢复 --sidebar-w / --list-w / 侧栏折叠状态
 *   - 提供顶栏「收起/展开侧栏」按钮与快捷键 `[`
 *   - 提供双分隔线拖拽调整三栏宽度（双击恢复默认）
 */
export function SidebarCollapseButton() {
  const [collapsed, setCollapsed] = useState(false);

  const apply = useCallback((next: boolean) => {
    setCollapsed(next);
    if (typeof document !== 'undefined') {
      if (next) {
        document.documentElement.dataset.sidebar = 'collapsed';
      } else {
        delete document.documentElement.dataset.sidebar;
      }
    }
    try {
      localStorage.setItem(LS_COLLAPSED, next ? '1' : '0');
    } catch {
      /* ignore */
    }
  }, []);

  // 首帧恢复三栏宽度与侧栏折叠状态
  useEffect(() => {
    try {
      const sw = Number(localStorage.getItem(LS_SIDEBAR_W));
      if (Number.isFinite(sw) && sw >= 190 && sw <= 340) {
        document.documentElement.style.setProperty('--sidebar-w', `${sw}px`);
      }
      const lw = Number(localStorage.getItem(LS_LIST_W));
      if (Number.isFinite(lw) && lw >= 320 && lw <= 640) {
        document.documentElement.style.setProperty('--list-w', `${lw}px`);
      }
      if (localStorage.getItem(LS_COLLAPSED) === '1') {
        document.documentElement.dataset.sidebar = 'collapsed';
        setCollapsed(true);
      }
    } catch {
      /* ignore */
    }
  }, []);

  // 快捷键 `[` 切换侧栏展开/收起
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (target?.isContentEditable) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '[') {
        e.preventDefault();
        apply(!collapsed);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [apply, collapsed]);

  return (
    <button
      type="button"
      className={`tb-btn sidebar-collapse-btn${collapsed ? ' is-collapsed' : ''}`}
      onClick={() => apply(!collapsed)}
      title={collapsed ? '展开左侧导航（快捷键 [）' : '收起左侧导航进入专注浏览（快捷键 [）'}
      aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
      aria-pressed={collapsed}
    >
      <IconSidebar width={16} height={16} />
    </button>
  );
}

export function PaneResizeHandle({
  target,
  side,
}: {
  target: 'sidebar' | 'list';
  side: 'left' | 'right';
}) {
  const [dragging, setDragging] = useState(false);

  function startDrag(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const root = document.documentElement;
    const cssVar = target === 'sidebar' ? '--sidebar-w' : '--list-w';
    const min = target === 'sidebar' ? 190 : 320;
    const max = target === 'sidebar' ? 340 : 640;
    const fallback = target === 'sidebar' ? 240 : 436;
    const current = parseFloat(getComputedStyle(root).getPropertyValue(cssVar)) || fallback;

    setDragging(true);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMove = (ev: PointerEvent) => {
      const next = clamp(current + (ev.clientX - startX), min, max);
      root.style.setProperty(cssVar, `${next}px`);
    };

    const onUp = () => {
      setDragging(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      const finalVal = parseFloat(root.style.getPropertyValue(cssVar));
      if (Number.isFinite(finalVal)) {
        try {
          localStorage.setItem(target === 'sidebar' ? LS_SIDEBAR_W : LS_LIST_W, String(finalVal));
        } catch {
          /* ignore */
        }
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  function resetWidth() {
    const cssVar = target === 'sidebar' ? '--sidebar-w' : '--list-w';
    document.documentElement.style.removeProperty(cssVar);
    try {
      localStorage.removeItem(target === 'sidebar' ? LS_SIDEBAR_W : LS_LIST_W);
    } catch {
      /* ignore */
    }
  }

  return (
    <div
      className={`pane-resizer is-${side}${dragging ? ' is-dragging' : ''}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={target === 'sidebar' ? '拖动调整侧边栏宽度' : '拖动调整列表栏宽度'}
      title="拖动调整宽度，双击恢复默认"
      onPointerDown={startDrag}
      onDoubleClick={resetWidth}
    />
  );
}
