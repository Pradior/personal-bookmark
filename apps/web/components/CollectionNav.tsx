'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import CollectionCreate from './CollectionCreate';
import NavItem from './NavItem';
import { IconFolder } from './icons';

export type NavCollection = {
  id: string;
  name: string;
  parentId: string | null;
  count: number;
};

function Count({ n }: { n: number }) {
  return <span className={`count${n === 0 ? ' is-zero' : ''}`}>{n}</span>;
}

/**
 * 侧边栏的集合列表（可拖拽排序）
 *
 * 只允许**同一层级**内拖动排序：跨层级拖动（把集合拖进另一个集合里）
 * 会改变 parentId，语义完全不同，需要单独的确认交互 —— 顺手做很容易误操作。
 *
 * 拖拽用原生 HTML5 draggable，不引第三方库：这里只需要"上下挪一位"，
 * 引库带来的体积和依赖不值得。
 */
export default function CollectionNav({ collections }: { collections: NavCollection[] }) {
  const router = useRouter();
  const [roots, setRoots] = useState(() => collections.filter((c) => c.parentId === null));
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const childrenOf = (id: string) => collections.filter((c) => c.parentId === id);

  async function persist(next: NavCollection[]) {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/collections/order', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ids: next.map((c) => c.id) }),
      });
      if (!res.ok) {
        setError('排序没能保存');
        // 失败就退回服务端的顺序，别让界面和库里不一致
        setRoots(collections.filter((c) => c.parentId === null));
        return;
      }
      router.refresh();
    } catch {
      setError('网络异常，排序没保存');
      setRoots(collections.filter((c) => c.parentId === null));
    } finally {
      setSaving(false);
    }
  }

  function onDrop(targetId: string) {
    const sourceId = dragging;
    setDragging(null);
    setOver(null);
    if (!sourceId || sourceId === targetId) return;

    const from = roots.findIndex((c) => c.id === sourceId);
    const to = roots.findIndex((c) => c.id === targetId);
    if (from < 0 || to < 0) return;

    const next = roots.slice();
    const [moved] = next.splice(from, 1);
    if (!moved) return;
    next.splice(to, 0, moved);
    setRoots(next); // 先动界面，再落库：拖完立刻看到结果
    void persist(next);
  }

  return (
    <div className="nav-section">
      <div className="nav-label">
        <span>集合</span>
        <CollectionCreate />
      </div>
      {saving ? (
        <p className="subtle" style={{ fontSize: 11, margin: '0 0 4px' }}>
          保存排序中…
        </p>
      ) : null}

      {roots.length === 0 ? (
        <p className="nav-empty">还没有集合</p>
      ) : (
        roots.map((root) => (
          <div key={root.id} className="nav-collection">
            <div
              className={`nav-drag${over === root.id ? ' is-over' : ''}`}
              draggable
              onDragStart={(e) => {
                setDragging(root.id);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (over !== root.id) setOver(root.id);
              }}
              onDragLeave={() => {
                if (over === root.id) setOver(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                onDrop(root.id);
              }}
              onDragEnd={() => {
                setDragging(null);
                setOver(null);
              }}
              title="拖动可以调整顺序"
            >
              <NavItem href={`/collection/${root.id}`}>
                <IconFolder className="glyph" />
                <span className="label">{root.name}</span>
                <Count n={root.count} />
              </NavItem>
            </div>

            {childrenOf(root.id).map((child) => (
              <Link
                key={child.id}
                href={`/collection/${child.id}`}
                className="nav-item"
                style={{ paddingLeft: 30 }}
              >
                <span className="label">{child.name}</span>
                <Count n={child.count} />
              </Link>
            ))}
          </div>
        ))
      )}

      {error ? (
        <p className="form-error" role="alert" style={{ fontSize: 11.5, margin: '4px 0 0' }}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
