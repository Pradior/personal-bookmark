'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

/** 新建表格：直接给默认四列，不让用户先想结构 */
export default function NewTableButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function create() {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch('/api/v1/tables', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: '未命名表格' }),
      });
      if (!res.ok) return;
      const table = (await res.json()) as { id: string };
      router.push(`/tables/${table.id}`);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void create()}>
      {busy ? '创建中…' : '+ 新建表格'}
    </button>
  );
}
