'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import CommandPalette from './CommandPalette';
import ToastHost from './ToastHost';
import { parseLinks } from './AddLinkDialog';
import { showToast } from '@/lib/toast';

/**
 * 全局交互宿主：
 *   1. Cmd/Ctrl + K 全局命令面板
 *   2. 统一 Liquid Glass Toast（带 Undo 撤销）
 *   3. 全局 Ctrl/Cmd + V 粘贴 URL 即保存（非输入框焦点下自动识别链接并入队）
 */
export default function GlobalUxHost() {
  const router = useRouter();
  const busyRef = useRef(false);

  useEffect(() => {
    const onPaste = async (e: ClipboardEvent) => {
      if (busyRef.current) return;
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (target?.isContentEditable) return;
      // 如果当前有弹窗打开，不抢粘贴事件
      if (document.querySelector('[role="dialog"]')) return;

      const text = e.clipboardData?.getData('text/plain') ?? '';
      const urls = parseLinks(text).slice(0, 5);
      if (urls.length === 0) return;

      e.preventDefault();
      busyRef.current = true;
      showToast({
        message: urls.length === 1 ? '正在保存剪贴板链接…' : `正在保存 ${urls.length} 条链接…`,
        durationMs: 4000,
      });

      let ok = 0;
      let dup = 0;
      let fail = 0;
      let lastId: string | null = null;

      try {
        for (const url of urls) {
          const res = await fetch('/api/v1/capture', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ url }),
          });
          const data = (await res.json().catch(() => null)) as { itemId?: string } | null;
          if (res.status === 409) {
            dup += 1;
          } else if (res.ok) {
            ok += 1;
            if (data?.itemId) lastId = data.itemId;
          } else {
            fail += 1;
          }
        }

        router.refresh();

        if (ok > 0) {
          showToast({
            tone: 'success',
            message:
              ok === 1
                ? '已保存剪贴板链接到未读'
                : `已保存 ${ok} 条链接到未读${dup > 0 ? `（${dup} 条已存在）` : ''}`,
            action: lastId
              ? {
                  label: '立即查看',
                  onClick: () => router.push(`/item/${lastId}`),
                }
              : undefined,
          });
        } else if (dup > 0) {
          showToast({ message: '这条链接已经收藏过了' });
        } else if (fail > 0) {
          showToast({ tone: 'danger', message: '粘贴保存失败，请稍后重试' });
        }
      } catch {
        showToast({ tone: 'danger', message: '网络异常，保存失败' });
      } finally {
        busyRef.current = false;
      }
    };

    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [router]);

  return (
    <>
      <CommandPalette />
      <ToastHost />
    </>
  );
}
