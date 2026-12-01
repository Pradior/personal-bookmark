'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import ThemeSwitch from './ThemeSwitch';

/**
 * 移动端导航抽屉
 *
 * 为什么必须加：`.sidebar` 在 <1024px 是 display:none，而之前**没有任何替代入口** ——
 * 手机上装成 PWA 之后，收件箱/待读/集合/标签/设置全都点不到，只能改地址栏。
 *
 * 为什么把侧边栏当 children 传进来：Sidebar 是服务端组件（要查计数），
 * 客户端组件不能直接 import 它；由 layout 渲染好再作为 children 传入，
 * 服务端渲染的内容就能出现在客户端抽屉里。
 */
export default function MobileNav({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  // 跳转后自动关闭：否则点了「收件箱」抽屉还盖在新页面上
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  // 抽屉打开时锁住背后滚动，关闭时恢复
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  // Esc 关闭（接键盘/鼠标的窄窗口）
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <>
      <button
        type="button"
        className="nav-toggle"
        aria-label="打开导航"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <span />
        <span />
        <span />
      </button>

      {open ? (
        <div className="nav-drawer" role="dialog" aria-modal="true" aria-label="导航">
          <div className="nav-drawer-backdrop" onClick={() => setOpen(false)} />
          <div className="nav-drawer-panel">
            <div className="nav-drawer-head">
              <span className="nav-drawer-title">导航</span>
              <button
                type="button"
                className="nav-drawer-close"
                aria-label="关闭导航"
                onClick={() => setOpen(false)}
              >
                ×
              </button>
            </div>

            {/* 侧边栏本体：桌面端隐藏，这里靠 CSS 强制显示 */}
            <div className="nav-drawer-body">{children}</div>

            {/* 主题切换挪进抽屉：4 个标签放在顶栏太占位置 */}
            <div className="nav-drawer-foot">
              <span className="nav-drawer-foot-label">主题</span>
              <ThemeSwitch />
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
