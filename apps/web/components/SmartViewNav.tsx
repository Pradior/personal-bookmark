'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { IconSearch, IconTrash } from './icons';
import { buildSmartViewHref, type SmartFilter } from '@/lib/smartViews';
import { showToast } from '@/lib/toast';

export type NavSmartView = {
  id: string;
  name: string;
  filter: SmartFilter;
};

export default function SmartViewNav({ views }: { views: NavSmartView[] }) {
  const router = useRouter();
  const [deleting, setDeleting] = useState<string | null>(null);

  if (views.length === 0) return null;

  async function remove(id: string, name: string) {
    setDeleting(id);
    try {
      const res = await fetch(`/api/v1/smart-views/${id}`, { method: 'DELETE' });
      if (res.ok) {
        showToast({ message: `已删除智能集合「${name}」` });
        router.refresh();
      }
    } finally {
      setDeleting(null);
    }
  }

  return (
    <div className="nav-section">
      <div className="nav-label">
        <span>智能集合</span>
      </div>
      {views.map((v) => (
        <div key={v.id} className="nav-col-row">
          <Link href={buildSmartViewHref(v.filter)} className="nav-item">
            <IconSearch className="glyph" width={14} height={14} />
            <span className="label">{v.name}</span>
          </Link>
          <button
            type="button"
            className="nav-col-del"
            disabled={deleting === v.id}
            title={`删除智能集合「${v.name}」`}
            aria-label={`删除智能集合 ${v.name}`}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void remove(v.id, v.name);
            }}
          >
            <IconTrash width={13} height={13} />
          </button>
        </div>
      ))}
    </div>
  );
}
