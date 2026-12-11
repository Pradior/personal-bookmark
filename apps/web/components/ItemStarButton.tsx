'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { IconStar } from './icons';
import { triggerNativeHaptic } from '@/lib/nativeBridge';
import { showToast } from '@/lib/toast';

type Props = {
  itemId: string;
  starred: boolean;
  onChanged?: (next: boolean) => void;
};

/**
 * 收藏 / 取消收藏快捷按钮（用于右栏预览与独立阅读页顶栏）
 */
export default function ItemStarButton({ itemId, starred, onChanged }: Props) {
  const router = useRouter();
  const [on, setOn] = useState(starred);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setOn(starred);
  }, [itemId, starred]);

  async function toggle() {
    if (busy) return;
    const next = !on;
    setOn(next);
    triggerNativeHaptic(next ? 'success' : 'light');
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/items/${itemId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ starred: next }),
      });
      if (!res.ok) {
        setOn(!next);
        return;
      }
      onChanged?.(next);
      showToast({
        tone: next ? 'success' : 'default',
        message: next ? '已加入收藏' : '已取消收藏',
      });
      router.refresh();
    } catch {
      setOn(!next);
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      className={`tb-btn item-star-btn${on ? ' is-starred' : ''}`}
      onClick={() => void toggle()}
      disabled={busy}
      title={on ? '取消收藏' : '收藏'}
      aria-label={on ? '取消收藏' : '收藏'}
      aria-pressed={on}
    >
      <IconStar filled={on} />
    </button>
  );
}
