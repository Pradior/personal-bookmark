'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { showToast } from '@/lib/toast';
import { useWorkspace } from './WorkspaceContext';

/**
 * 列表键盘流（适配 /all、/inbox、/starred 等所有列表页）
 *
 *   J / ↓    下一条
 *   K / ↑    上一条
 *   Enter    打开独立阅读页
 *   Space    右栏预览向下翻屏
 *   S        收藏 / 取消收藏
 *   E / M    切换已读 / 未读（仅在「未读」页会立即移出列表）
 *   O        新窗口打开原文
 *   R        重新抓取
 *   D D      移入回收站（连按两次确认，支持撤销）
 *   G G      回到第一条
 *   [        收起 / 展开侧边栏
 *   ⌘K       全局命令面板
 *   ?        快捷键帮助
 */
export default function InboxKeyboard({
  itemCount,
  mode = 'browse',
}: {
  itemCount: number;
  mode?: 'inbox' | 'all' | 'browse';
}) {
  const router = useRouter();
  const workspace = useWorkspace();
  const [index, setIndex] = useState(-1);
  const [helpOpen, setHelpOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const lastKeyRef = useRef<{ key: string; at: number }>({ key: '', at: 0 });

  const cards = useCallback(
    () => Array.from(document.querySelectorAll<HTMLElement>('[data-item-id]')),
    [],
  );

  const focusAt = useCallback(
    (next: number) => {
      const list = cards();
      if (list.length === 0) return;
      const clamped = Math.max(0, Math.min(list.length - 1, next));
      for (const el of list) el.classList.remove('is-focused');
      const el = list[clamped];
      if (!el) return;
      el.classList.add('is-focused');
      el.scrollIntoView({ block: 'nearest' });
      setIndex(clamped);
      const id = el.dataset.itemId;
      if (workspace?.wide && id) workspace.select(id);
    },
    [cards, workspace],
  );

  useEffect(() => {
    if (index < 0) return;
    const list = cards();
    for (const el of list) el.classList.remove('is-focused');
    list[Math.min(index, list.length - 1)]?.classList.add('is-focused');
  }, [cards, index, itemCount]);

  const toggleRead = useCallback(async () => {
    const list = cards();
    const el = list[index];
    const id = el?.dataset.itemId;
    if (!id || busy) return;

    const wasRead = el.dataset.itemStatus === 'archived';
    const nextStatus = wasRead ? 'inbox' : 'archived';
    const prevStatus = wasRead ? 'archived' : 'inbox';

    setBusy(true);
    try {
      const res = await fetch(`/api/v1/items/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      if (res.ok) {
        el.dataset.itemStatus = nextStatus;
        if (mode === 'inbox' && nextStatus === 'archived') {
          el.remove();
          const remain = cards();
          focusAt(Math.min(index, remain.length - 1));
        }
        showToast({
          message: nextStatus === 'archived' ? '已标为已读' : '已标为未读',
          action: {
            label: '撤销',
            onClick: async () => {
              await fetch(`/api/v1/items/${id}`, {
                method: 'PATCH',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ status: prevStatus }),
              });
              router.refresh();
            },
          },
        });
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }, [busy, cards, focusAt, index, mode, router]);

  const toggleStar = useCallback(async () => {
    const list = cards();
    const el = list[index];
    const id = el?.dataset.itemId;
    if (!id || busy) return;

    const next = el.dataset.itemStarred !== '1';
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/items/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ starred: next }),
      });
      if (res.ok) {
        el.dataset.itemStarred = next ? '1' : '0';
        showToast({ tone: next ? 'success' : 'default', message: next ? '已加入收藏' : '已取消收藏' });
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }, [busy, cards, index, router]);

  const retry = useCallback(async () => {
    const list = cards();
    const id = list[index]?.dataset.itemId;
    if (!id || busy) return;

    setBusy(true);
    try {
      const res = await fetch(`/api/v1/items/${id}/retry`, { method: 'POST' });
      if (res.ok) {
        showToast({ message: '已加入重新抓取队列' });
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }, [busy, cards, index, router]);

  const remove = useCallback(async () => {
    const list = cards();
    const el = list[index];
    const id = el?.dataset.itemId;
    if (!id || busy) return;

    const now = Date.now();
    const prev = lastKeyRef.current;
    if (!(prev.key === 'd' && now - prev.at < 1000)) {
      lastKeyRef.current = { key: 'd', at: now };
      showToast({ message: '再按一次 D 移入回收站', durationMs: 1200 });
      return;
    }
    lastKeyRef.current = { key: '', at: 0 };

    setBusy(true);
    try {
      const res = await fetch(`/api/v1/items/${id}`, { method: 'DELETE' });
      if (res.ok) {
        el.remove();
        const remain = cards();
        focusAt(Math.min(index, remain.length - 1));
        showToast({
          message: '已移入回收站',
          action: {
            label: '撤销',
            onClick: async () => {
              await fetch('/api/v1/items/batch', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ action: 'restore', ids: [id] }),
              });
              router.refresh();
            },
          },
        });
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }, [busy, cards, focusAt, index, router]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (target?.isContentEditable) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.querySelector('[role="dialog"]') && e.key !== 'Escape' && e.key !== '?') return;

      const key = e.key;
      const lower = key.toLowerCase();

      if (key === '?') {
        e.preventDefault();
        setHelpOpen((v) => !v);
        return;
      }
      if (key === 'Escape') {
        setHelpOpen(false);
        return;
      }
      if (helpOpen) return;

      if (lower === 'j' || key === 'ArrowDown') {
        e.preventDefault();
        focusAt(index + 1);
        return;
      }
      if (lower === 'k' || key === 'ArrowUp') {
        e.preventDefault();
        focusAt(index - 1);
        return;
      }

      if (key === ' ' && workspace?.wide) {
        const scroller = document.querySelector<HTMLElement>('.pane-reader-body');
        if (scroller) {
          e.preventDefault();
          scroller.scrollBy({ top: Math.round(scroller.clientHeight * 0.72), behavior: 'smooth' });
          return;
        }
      }

      const list = cards();
      const current = list[index];

      if (key === 'Enter' && current) {
        e.preventDefault();
        router.push(`/item/${current.dataset.itemId}`);
        return;
      }
      if (lower === 'o' && current) {
        e.preventDefault();
        const url = current.dataset.itemUrl;
        if (url) window.open(url, '_blank', 'noopener,noreferrer');
        return;
      }
      if ((lower === 'e' || lower === 'm') && current) {
        e.preventDefault();
        void toggleRead();
        return;
      }
      if (lower === 's' && current) {
        e.preventDefault();
        void toggleStar();
        return;
      }
      if (lower === 'r' && current) {
        e.preventDefault();
        void retry();
        return;
      }
      if (lower === 'd' && current) {
        e.preventDefault();
        void remove();
        return;
      }
      if (lower === 'g') {
        const now = Date.now();
        const prev = lastKeyRef.current;
        if (prev.key === 'g' && now - prev.at < 600) {
          e.preventDefault();
          focusAt(0);
          lastKeyRef.current = { key: '', at: 0 };
        } else {
          lastKeyRef.current = { key: 'g', at: now };
        }
      }
    };

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cards, focusAt, helpOpen, index, remove, retry, router, toggleRead, toggleStar, workspace]);

  return (
    <>
      {helpOpen ? (
        <div className="kbd-help" role="dialog" aria-modal="true" aria-label="快捷键">
          <div className="kbd-help-panel">
            <div className="kbd-help-head">
              <strong>快捷键</strong>
              <button className="btn btn-ghost" type="button" onClick={() => setHelpOpen(false)}>
                关闭
              </button>
            </div>
            <dl>
              {[
                ['⌘ / Ctrl + K', '打开全局命令面板'],
                ['⌘ / Ctrl + V', '剪贴板粘贴链接立即保存'],
                ['N', '新增链接 / 速记 / 文件'],
                ['[', '收起 / 展开左侧导航栏'],
                ['J / K', '下一条 / 上一条'],
                ['Space', '右栏预览向下翻屏'],
                ['Enter', '进入独立阅读页'],
                ['S', '收藏 / 取消收藏'],
                ['E / M', '标为已读 / 未读'],
                ['O', '新窗口打开原文'],
                ['R', '重新抓取'],
                ['D D', '移入回收站（支持撤销）'],
                ['G G', '回到第一条'],
                ['?', '显示 / 隐藏本帮助'],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt>
                    <kbd>{k}</kbd>
                  </dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      ) : null}
    </>
  );
}
