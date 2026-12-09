'use client';

import Count from './Count';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import CollectionCreate from './CollectionCreate';
import NavItem from './NavItem';
import { IconFolder, IconTrash } from './icons';
import { showToast } from '@/lib/toast';

export type NavCollection = {
  id: string;
  name: string;
  parentId: string | null;
  count: number;
};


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
  const pathname = usePathname();
  const [roots, setRoots] = useState(() => collections.filter((c) => c.parentId === null));
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [itemDropOver, setItemDropOver] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // 服务端刷新（新建/重命名/删除集合）后同步本地根列表
  useEffect(() => {
    setRoots(collections.filter((c) => c.parentId === null));
  }, [collections]);

  const childrenOf = (id: string) => collections.filter((c) => c.parentId === id);

  async function removeCollection(id: string) {
    if (deletingId) return;
    if (confirmId !== id) {
      setConfirmId(id);
      return;
    }
    setDeletingId(id);
    setError(null);
    try {
      const res = await fetch(`/api/v1/collections/${id}`, { method: 'DELETE' });
      if (!res.ok) {
        setError('删除集合失败');
        return;
      }
      setConfirmId(null);
      if (pathname === `/collection/${id}`) {
        router.push('/all');
      }
      router.refresh();
    } catch {
      setError('网络异常，删除失败');
    } finally {
      setDeletingId(null);
    }
  }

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

  async function assignItemToCollection(itemId: string, colId: string, colName: string) {
    try {
      const res = await fetch(`/api/v1/items/${itemId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ collectionId: colId }),
      });
      if (!res.ok) {
        showToast({ tone: 'danger', message: '归类到集合失败' });
        return;
      }
      showToast({
        tone: 'success',
        message: `已移入集合「${colName}」`,
        action: {
          label: '撤销',
          onClick: async () => {
            await fetch(`/api/v1/items/${itemId}`, {
              method: 'PATCH',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ collectionId: null }),
            });
            router.refresh();
          },
        },
      });
      router.refresh();
    } catch {
      showToast({ tone: 'danger', message: '网络异常，归类失败' });
    }
  }

  function onDrop(targetId: string, targetName: string, e: React.DragEvent) {
    const droppedItemId = e.dataTransfer.getData('application/x-pb-item-id');
    setItemDropOver(null);
    if (droppedItemId) {
      setDragging(null);
      setOver(null);
      void assignItemToCollection(droppedItemId, targetId, targetName);
      return;
    }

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
              className={`nav-drag${over === root.id ? ' is-over' : ''}${itemDropOver === root.id ? ' is-drop-target' : ''}`}
              draggable
              onDragStart={(e) => {
                setDragging(root.id);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (e.dataTransfer.types.includes('application/x-pb-item-id')) {
                  if (itemDropOver !== root.id) setItemDropOver(root.id);
                } else if (over !== root.id) {
                  setOver(root.id);
                }
              }}
              onDragLeave={() => {
                if (over === root.id) setOver(null);
                if (itemDropOver === root.id) setItemDropOver(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                onDrop(root.id, root.name, e);
              }}
              onDragEnd={() => {
                setDragging(null);
                setOver(null);
                setItemDropOver(null);
              }}
              title="拖动可调整顺序；把文章卡片拖到这里即可归类"
            >
              <div className="nav-col-row">
                <NavItem href={`/collection/${root.id}`}>
                  <IconFolder className="glyph" />
                  <span className="label">{root.name}</span>
                  <Count n={root.count} />
                </NavItem>
                <button
                  type="button"
                  className={`nav-col-del${confirmId === root.id ? ' is-confirm' : ''}`}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    void removeCollection(root.id);
                  }}
                  onBlur={() => {
                    if (confirmId === root.id) setConfirmId(null);
                  }}
                  disabled={deletingId === root.id}
                  title={confirmId === root.id ? '再次点击确认删除集合（条目保留）' : `删除集合「${root.name}」`}
                  aria-label={confirmId === root.id ? `确认删除 ${root.name}` : `删除集合 ${root.name}`}
                >
                  {confirmId === root.id ? '确认' : <IconTrash width={13} height={13} />}
                </button>
              </div>
            </div>

            {childrenOf(root.id).map((child) => (
              <div
                key={child.id}
                className={`nav-col-row is-child${itemDropOver === child.id ? ' is-drop-target' : ''}`}
                onDragOver={(e) => {
                  if (!e.dataTransfer.types.includes('application/x-pb-item-id')) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (itemDropOver !== child.id) setItemDropOver(child.id);
                }}
                onDragLeave={() => {
                  if (itemDropOver === child.id) setItemDropOver(null);
                }}
                onDrop={(e) => {
                  const droppedItemId = e.dataTransfer.getData('application/x-pb-item-id');
                  setItemDropOver(null);
                  if (!droppedItemId) return;
                  e.preventDefault();
                  void assignItemToCollection(droppedItemId, child.id, child.name);
                }}
              >
                <Link
                  href={`/collection/${child.id}`}
                  className="nav-item"
                  style={{ paddingLeft: 30 }}
                >
                  <span className="label">{child.name}</span>
                  <Count n={child.count} />
                </Link>
                <button
                  type="button"
                  className={`nav-col-del${confirmId === child.id ? ' is-confirm' : ''}`}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    void removeCollection(child.id);
                  }}
                  onBlur={() => {
                    if (confirmId === child.id) setConfirmId(null);
                  }}
                  disabled={deletingId === child.id}
                  title={confirmId === child.id ? '再次点击确认删除集合（条目保留）' : `删除集合「${child.name}」`}
                  aria-label={confirmId === child.id ? `确认删除 ${child.name}` : `删除集合 ${child.name}`}
                >
                  {confirmId === child.id ? '确认' : <IconTrash width={13} height={13} />}
                </button>
              </div>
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
