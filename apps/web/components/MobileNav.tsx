'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import AddLinkDialog from './AddLinkDialog';
import ThemeSwitch from './ThemeSwitch';
import {
  IconBookOpen,
  IconInbox,
  IconLayers,
  IconPen,
  IconSearch,
  IconSettings,
} from './icons';

/**
 * 移动端 / iOS PWA 液态玻璃导航骨架（参考 Karakeep + iOS 26 Liquid Glass）
 *
 * 桌面端（>= 1024px）全部隐藏，完全不影响桌面三栏布局。
 * 窄屏（< 1024px）提供三组悬浮玻璃控件：
 *   1. 左上角圆形玻璃按钮：展开完整导航抽屉（集合 / 标签 / 归档 / 回收站 / 画布 / 表格 / 主题）
 *   2. 右上角玻璃胶囊：快速新增（+）与设置（⚙）
 *   3. 底部悬浮玻璃 Tab 胶囊（未读 / 收藏 / 待读 / 笔记）+ 独立圆形搜索键（🔍）
 */
const TABS = [
  {
    href: '/inbox',
    label: '未读',
    icon: IconInbox,
    match: (p: string) => p === '/' || p === '/inbox',
  },
  {
    href: '/all',
    label: '收藏',
    icon: IconLayers,
    match: (p: string) =>
      p === '/all' ||
      p === '/archived' ||
      p === '/trash' ||
      p.startsWith('/collection/') ||
      p.startsWith('/tag/'),
  },
  {
    href: '/reading',
    label: '待读',
    icon: IconBookOpen,
    match: (p: string) => p === '/reading',
  },
  {
    href: '/notes',
    label: '笔记',
    icon: IconPen,
    match: (p: string) =>
      p.startsWith('/notes') || p.startsWith('/canvas') || p.startsWith('/tables'),
  },
] as const;

export default function MobileNav({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname() || '/inbox';

  // 跳转后自动关闭抽屉
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  // 抽屉打开时锁住背后滚动
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  // Esc 关闭
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const onSearch = pathname === '/search';
  const onSettings = pathname.startsWith('/settings');

  return (
    <>
      {/* 左上角：悬浮玻璃导航抽屉按钮 */}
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

      {/* 右上角：悬浮液态玻璃胶囊（+ 新增 | ⚙ 设置） */}
      <div className="mobile-top-actions" role="group" aria-label="快捷操作">
        <AddLinkDialog variant="glass" shortcut={false} />
        <span className="mobile-top-divider" aria-hidden />
        <Link
          href="/settings"
          className={`mobile-top-btn${onSettings ? ' is-active' : ''}`}
          aria-label="设置"
          aria-current={onSettings ? 'page' : undefined}
        >
          <IconSettings width={18} height={18} strokeWidth={1.9} />
        </Link>
      </div>

      {/* 底部：iOS 26 悬浮液态玻璃 Tab 胶囊 + 独立圆形搜索键 */}
      <nav className="mobile-tabbar" aria-label="底部导航">
        <div className="mobile-tabbar-pill">
          {TABS.map((tab) => {
            const active = tab.match(pathname);
            const Icon = tab.icon;
            return (
              <Link
                key={tab.href}
                href={tab.href}
                className={`mobile-tab${active ? ' is-active' : ''}`}
                aria-current={active ? 'page' : undefined}
              >
                <Icon width={20} height={20} strokeWidth={active ? 2.1 : 1.75} />
                <span>{tab.label}</span>
              </Link>
            );
          })}
        </div>

        <Link
          href="/search"
          className={`mobile-tabbar-search${onSearch ? ' is-active' : ''}`}
          aria-label="搜索"
          aria-current={onSearch ? 'page' : undefined}
        >
          <IconSearch width={21} height={21} strokeWidth={onSearch ? 2.2 : 1.85} />
        </Link>
      </nav>

      {/* 完整导航抽屉（含集合 / 标签 / 画布 / 表格 / 归档 / 回收站 / 主题切换） */}
      {open ? (
        <div className="nav-drawer" role="dialog" aria-modal="true" aria-label="导航">
          <div className="nav-drawer-backdrop" onClick={() => setOpen(false)} />
          <div className="nav-drawer-panel">
            <div className="nav-drawer-head">
              <span className="nav-drawer-title">全部导航</span>
              <button
                type="button"
                className="nav-drawer-close"
                aria-label="关闭导航"
                onClick={() => setOpen(false)}
              >
                ×
              </button>
            </div>

            <div className="nav-drawer-body">{children}</div>

            <div className="nav-drawer-foot">
              <span className="nav-drawer-foot-label">外观</span>
              <ThemeSwitch />
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
