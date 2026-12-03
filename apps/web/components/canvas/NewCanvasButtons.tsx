'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

type Kind = { kind: string; label: string; icon: string };

/** 新建画布：每种类型一个按钮，建完直接进编辑器 */
export default function NewCanvasButtons({ kinds }: { kinds: Kind[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);

  async function create(kind: string) {
    if (busy) return;
    setBusy(kind);
    try {
      const res = await fetch('/api/v1/canvases', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind }),
      });
      if (!res.ok) return;
      const created = (await res.json()) as { id: string };
      router.push(`/canvas/${created.id}`);
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="canvas-new-buttons">
      {kinds.map((k) => (
        <button
          key={k.kind}
          type="button"
          className="btn btn-sm"
          disabled={busy !== null}
          onClick={() => void create(k.kind)}
          title={`新建${k.label}`}
        >
          <span aria-hidden>{k.icon}</span> {k.label}
        </button>
      ))}
    </div>
  );
}
