'use client';

import { useEffect, useState } from 'react';
import { IconPen } from './icons';

type Props = {
  itemId: string;
};

/**
 * 独立阅读页顶栏的「编辑正文」按钮（桌面与移动端均可用）。
 * 通过自定义事件与 ReaderBody 协同，无需把整个 Server Component 改成客户端组件。
 */
export default function ReaderEditButton({ itemId }: Props) {
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    const onState = (e: Event) => {
      const detail = (e as CustomEvent<{ itemId: string; editing: boolean }>).detail;
      if (detail?.itemId === itemId) {
        setEditing(Boolean(detail.editing));
      }
    };
    window.addEventListener('pb:edit-content-state', onState);
    return () => window.removeEventListener('pb:edit-content-state', onState);
  }, [itemId]);

  return (
    <button
      type="button"
      className={`tb-btn item-edit-btn${editing ? ' is-active' : ''}`}
      onClick={() =>
        window.dispatchEvent(
          new CustomEvent('pb:edit-content', { detail: { itemId, toggle: true } }),
        )
      }
      title={editing ? '退出正文编辑' : '编辑正文内容'}
      aria-label={editing ? '退出正文编辑' : '编辑正文内容'}
      aria-pressed={editing}
    >
      <IconPen />
    </button>
  );
}
