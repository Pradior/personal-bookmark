'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { showToast } from '@/lib/toast';

export type ItemActionState = {
  id: string;
  status: 'inbox' | 'reading' | 'archived' | 'trashed';
  /** 是否已收藏（星标） */
  starred: boolean;
  /** 速记没有来源链接，不能重新抓取 */
  hasUrl: boolean;
  collectionId: string | null;
};

type Collection = { id: string; name: string };

/**
 * 单条目的操作菜单（⋯）
 *
 * 交互取舍：
 * - 删除要**点两次**（第二次变成红色的「确认删除」），不用 confirm() 弹窗：
 *   原生弹窗在移动端很丑，而且会阻塞整个页面。
 * - 「移到集合」先展开列表而不是塞一个 select —— 菜单里放 select 很难看，
 *   而且要额外点一次才展开。
 * - 集合列表在第一次打开菜单时才拉，避免每张卡片都发一次请求。
 */
export default function ItemActions({
  item,
  variant = 'card',
  onDeleted,
  onPatched,
}: {
  item: ItemActionState;
  /** card = 列表里的 ⋯；reader = 阅读页顶栏 */
  variant?: 'card' | 'reader';
  /** 删除成功后回调；不给就自己 refresh / 跳转 */
  onDeleted?: () => void;
  /** 更新成功后的回调（用于右栏预览即时同步状态） */
  onPatched?: (patch: {
    status?: 'inbox' | 'reading' | 'archived' | 'trashed';
    starred?: boolean;
    collectionId?: string | null;
  }) => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [collections, setCollections] = useState<Collection[] | null>(null);
  const [showCollections, setShowCollections] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) {
      setConfirmDelete(false);
      setShowCollections(false);
      setError(null);
      return;
    }

    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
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

  const loadCollections = useCallback(async () => {
    if (collections) return;
    try {
      const res = await fetch('/api/v1/collections', { cache: 'no-store' });
      if (!res.ok) return;
      const body = (await res.json()) as { collections: Collection[] };
      setCollections(body.collections);
    } catch {
      setCollections([]);
    }
  }, [collections]);

  async function patch(body: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/items/${item.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as
          | { error?: { message?: string } }
          | null;
        setError(payload?.error?.message ?? `失败（HTTP ${res.status}）`);
        return;
      }
      const updated = (await res.json().catch(() => null)) as {
        status?: 'inbox' | 'reading' | 'archived' | 'trashed';
        starred?: boolean;
        collectionId?: string | null;
      } | null;
      setOpen(false);
      if (updated) onPatched?.(updated);
      if (body.starred !== undefined) {
        showToast({ message: body.starred ? '已加入收藏' : '已取消收藏' });
      } else if (body.status !== undefined) {
        const prevStatus = item.status === 'archived' ? 'archived' : 'inbox';
        showToast({
          message: body.status === 'archived' ? '已标为已读' : '已标为未读',
          action: {
            label: '撤销',
            onClick: async () => {
              await fetch(`/api/v1/items/${item.id}`, {
                method: 'PATCH',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ status: prevStatus }),
              });
              router.refresh();
            },
          },
        });
      } else if (body.collectionId !== undefined) {
        const targetCol = collections?.find((c) => c.id === body.collectionId);
        showToast({
          message: targetCol ? `已移入集合「${targetCol.name}」` : '已移出集合',
        });
      }
      router.refresh();
    } catch {
      setError('网络请求失败');
    } finally {
      setBusy(false);
    }
  }

  async function retry() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/items/${item.id}/retry`, { method: 'POST' });
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as
          | { error?: { message?: string } }
          | null;
        setError(payload?.error?.message ?? `重新抓取失败（HTTP ${res.status}）`);
        return;
      }
      setOpen(false);
      onPatched?.({ status: 'inbox' });
      router.refresh();
    } catch {
      setError('网络请求失败');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (busy) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }

    setBusy(true);
    setError(null);
    try {
      // 已经在回收站里的条目，删除 = 彻底删除（连图片一起清）
      const url =
        item.status === 'trashed'
          ? `/api/v1/items/${item.id}?purge=1`
          : `/api/v1/items/${item.id}`;
      const res = await fetch(url, { method: 'DELETE' });
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as
          | { error?: { message?: string } }
          | null;
        setError(payload?.error?.message ?? `删除失败（HTTP ${res.status}）`);
        return;
      }
      setOpen(false);
      if (item.status !== 'trashed') {
        const deletedId = item.id;
        showToast({
          message: '已移入回收站',
          action: {
            label: '撤销',
            onClick: async () => {
              await fetch('/api/v1/items/batch', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ action: 'restore', ids: [deletedId] }),
              });
              router.refresh();
            },
          },
        });
      } else {
        showToast({ message: '已彻底删除' });
      }
      if (onDeleted) {
        onDeleted();
      } else if (variant === 'reader') {
        router.push('/all');
      } else {
        router.refresh();
      }
    } catch {
      setError('网络请求失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`item-actions is-${variant}${open ? ' is-open' : ''}`} ref={rootRef}>
      <button
        type="button"
        className="btn btn-icon"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="更多操作"
        title="更多操作"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        ⋯
      </button>

      {open ? (
        <div
          className="actions-menu"
          role="menu"
          // 卡片整张是 <a>，菜单里的点击不能触发跳转
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          {item.status === 'trashed' ? (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => void patch({ status: 'inbox' })}
                disabled={busy}
              >
                恢复到未读
              </button>
              <div className="actions-sep" role="separator" />
              <button
                type="button"
                role="menuitem"
                className={confirmDelete ? 'is-danger' : undefined}
                onClick={() => void remove()}
                disabled={busy}
              >
                {confirmDelete ? '确认彻底删除（不可恢复）' : '彻底删除'}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => void patch({ starred: !item.starred })}
                disabled={busy}
              >
                {item.starred ? '★ 取消收藏' : '☆ 收藏'}
              </button>

              <div className="actions-sep" role="separator" />

              {item.status === 'archived' ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void patch({ status: 'inbox' })}
                  disabled={busy}
                >
                  标为未读
                </button>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void patch({ status: 'archived' })}
                  disabled={busy}
                >
                  标为已读
                </button>
              )}

              {item.hasUrl ? (
                <button type="button" role="menuitem" onClick={() => void retry()} disabled={busy}>
                  重新抓取
                </button>
              ) : (
                <button type="button" role="menuitem" disabled title="速记没有来源链接">
                  重新抓取
                </button>
              )}

              <div className="actions-sep" role="separator" />

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  void loadCollections();
                  setShowCollections((v) => !v);
                }}
                aria-expanded={showCollections}
              >
                移到集合 ▸
              </button>

              {showCollections ? (
                <div className="actions-sub">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void patch({ collectionId: null })}
                    disabled={busy || item.collectionId === null}
                  >
                    未归类
                  </button>
                  {(collections ?? []).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      role="menuitem"
                      onClick={() => void patch({ collectionId: c.id })}
                      disabled={busy || item.collectionId === c.id}
                    >
                      {c.name}
                    </button>
                  ))}
                  {collections && collections.length === 0 ? (
                    <span className="actions-empty">还没有集合，先去侧栏 ＋ 建一个</span>
                  ) : null}
                </div>
              ) : null}

              <div className="actions-sep" role="separator" />

              <button
                type="button"
                role="menuitem"
                className={confirmDelete ? 'is-danger' : undefined}
                onClick={() => void remove()}
                disabled={busy}
              >
                {confirmDelete ? '确认删除' : '删除'}
              </button>
            </>
          )}

          {error ? <div className="actions-error">{error}</div> : null}
        </div>
      ) : null}
    </div>
  );
}
