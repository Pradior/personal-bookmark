'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { IconCheck } from './icons';
import { triggerNativeHaptic } from '@/lib/nativeBridge';
import { showToast } from '@/lib/toast';

type Status = 'inbox' | 'reading' | 'archived' | 'trashed';

type Props = {
  itemId: string;
  status: Status;
  onChanged?: (next: Status) => void;
};

/**
 * 标为已读（归档）/ 标为未读 快捷按钮
 */
export default function ItemReadButton({ itemId, status, onChanged }: Props) {
  const router = useRouter();
  const [cur, setCur] = useState<Status>(status);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setCur(status);
  }, [itemId, status]);

  if (cur === 'trashed') return null;

  const isRead = cur === 'archived';

  async function toggle() {
    if (busy) return;
    const next: Status = isRead ? 'inbox' : 'archived';
    setCur(next);
    triggerNativeHaptic('light');
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/items/${itemId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: next }),
      });
      if (!res.ok) {
        setCur(cur);
        return;
      }
      const prev = cur;
      onChanged?.(next);
      showToast({
        message: next === 'archived' ? '已标为已读' : '已重新标为未读',
        action: {
          label: '撤销',
          onClick: async () => {
            await fetch(`/api/v1/items/${itemId}`, {
              method: 'PATCH',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ status: prev === 'archived' ? 'archived' : 'inbox' }),
            });
            setCur(prev);
            onChanged?.(prev);
            router.refresh();
          },
        },
      });
      router.refresh();
    } catch {
      setCur(cur);
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      className={`tb-btn item-read-btn${isRead ? ' is-read' : ''}`}
      onClick={() => void toggle()}
      disabled={busy}
      title={isRead ? '已读（点此重新标为未读）' : '标为已读（移出未读，保留在全部）'}
      aria-label={isRead ? '标为未读' : '标为已读'}
      aria-pressed={isRead}
    >
      <IconCheck />
    </button>
  );
}
