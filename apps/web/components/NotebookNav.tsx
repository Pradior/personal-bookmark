'use client';

import { useEffect, useState } from 'react';
import NavItem from './NavItem';
import type { NotebookNavItem } from '@/lib/queries';

/**
 * 侧栏里的笔记本树（可折叠）
 *
 * 为什么单独抽成客户端组件：折叠是纯前端交互状态，
 * 没必要为了它把整个 Sidebar 变成客户端组件（那样所有导航数据都要走 props 序列化）。
 *
 * 折叠状态存 localStorage：用户收起某个大本后，刷新/切页不该又自动展开。
 */
const STORAGE_KEY = 'pb-nb-collapsed';

function Count({ n }: { n: number }) {
  return <span className={`count${n === 0 ? ' is-zero' : ''}`}>{n}</span>;
}

type Props = {
  notebooks: NotebookNavItem[];
  looseNotes: number;
};

export default function NotebookNav({ notebooks, looseNotes }: Props) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [ready, setReady] = useState(false);

  // 首次挂载后再读 localStorage，避免服务端/客户端首帧不一致
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) setCollapsed(JSON.parse(raw) as Record<string, boolean>);
    } catch {
      /* 隐私模式忽略 */
    }
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(collapsed));
    } catch {
      /* 忽略 */
    }
  }, [collapsed, ready]);

  const roots = notebooks.filter((nb) => nb.parentId === null);
  const childrenOf = (id: string) => notebooks.filter((nb) => nb.parentId === id);

  if (notebooks.length === 0 && looseNotes === 0) {
    return <p className="nav-hint">还没有笔记本</p>;
  }

  return (
    <div className="nav-notebooks">
      {roots.map((nb) => {
        const children = childrenOf(nb.id);
        const isCollapsed = collapsed[nb.id] === true;
        return (
          <div key={nb.id}>
            <div className="nb-row">
              {children.length > 0 ? (
                <button
                  type="button"
                  className="nb-toggle"
                  onClick={() =>
                    setCollapsed((prev) => ({ ...prev, [nb.id]: !prev[nb.id] }))
                  }
                  aria-expanded={!isCollapsed}
                  aria-label={isCollapsed ? `展开 ${nb.name}` : `收起 ${nb.name}`}
                  title={isCollapsed ? '展开' : '收起'}
                >
                  {isCollapsed ? '▸' : '▾'}
                </button>
              ) : (
                <span className="nb-toggle is-empty" aria-hidden />
              )}
              <NavItem href={`/notes?nb=${nb.id}`}>
                <span className="nb-emoji">{nb.emoji ?? '📓'}</span>
                <span className="label">{nb.name}</span>
                <Count n={nb.count} />
              </NavItem>
            </div>

            {!isCollapsed
              ? children.map((child) => (
                  <NavItem key={child.id} href={`/notes?nb=${child.id}`}>
                    <span className="nb-emoji is-child">{child.emoji ?? '📄'}</span>
                    <span className="label">{child.name}</span>
                    <Count n={child.count} />
                  </NavItem>
                ))
              : null}
          </div>
        );
      })}

      {looseNotes > 0 ? (
        <NavItem href="/notes?nb=none">
          <span className="nb-emoji">🗂</span>
          <span className="label">未分类</span>
          <Count n={looseNotes} />
        </NavItem>
      ) : null}
    </div>
  );
}
