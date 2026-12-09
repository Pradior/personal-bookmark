'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { buildSmartViewHref, type SmartFilter } from '@/lib/smartViews';
import { showToast } from '@/lib/toast';

type Props = {
  filter: SmartFilter;
  collections: { id: string; name: string }[];
  tags: string[];
};

const SOURCES = [
  { value: 'all', label: '全部来源' },
  { value: 'wechat', label: '公众号' },
  { value: 'xhs', label: '小红书' },
  { value: 'douyin', label: '抖音' },
  { value: 'web', label: '网页' },
  { value: 'manual', label: '速记/文件' },
];

const STATUSES = [
  { value: 'all', label: '全部状态' },
  { value: 'todo', label: '仅未读' },
  { value: 'starred', label: '仅已收藏' },
  { value: 'read', label: '仅已读' },
];

const DAYS = [
  { value: 'all', label: '不限时间' },
  { value: '7', label: '近 7 天' },
  { value: '30', label: '近 30 天' },
  { value: '90', label: '近 90 天' },
];

export default function SearchFiltersBar({ filter, collections, tags }: Props) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [nameOpen, setNameOpen] = useState(false);
  const [viewName, setViewName] = useState('');

  const hasFilter = Boolean(
    filter.q ||
      (filter.source && filter.source !== 'all') ||
      (filter.status && filter.status !== 'all') ||
      filter.collection ||
      filter.tag ||
      (filter.days && filter.days !== 'all'),
  );

  function go(patch: Partial<SmartFilter>) {
    router.push(buildSmartViewHref({ ...filter, ...patch }));
  }

  async function saveSmartView(e: React.FormEvent) {
    e.preventDefault();
    const name = viewName.trim();
    if (!name || saving) return;
    setSaving(true);
    try {
      const res = await fetch('/api/v1/smart-views', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name, filter }),
      });
      if (!res.ok) {
        showToast({ tone: 'danger', message: '保存智能集合失败' });
        return;
      }
      setNameOpen(false);
      setViewName('');
      showToast({ tone: 'success', message: `已创建智能集合「${name}」` });
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="search-filters-wrap">
      <div className="search-filters-row">
        <select
          className="sort-select"
          value={filter.source ?? 'all'}
          onChange={(e) => go({ source: e.target.value })}
          aria-label="按来源筛选"
        >
          {SOURCES.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>

        <select
          className="sort-select"
          value={filter.status ?? 'all'}
          onChange={(e) => go({ status: e.target.value as SmartFilter['status'] })}
          aria-label="按阅读与收藏状态筛选"
        >
          {STATUSES.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>

        <select
          className="sort-select"
          value={filter.days ?? 'all'}
          onChange={(e) => go({ days: e.target.value })}
          aria-label="按时间范围筛选"
        >
          {DAYS.map((d) => (
            <option key={d.value} value={d.value}>
              {d.label}
            </option>
          ))}
        </select>

        {collections.length > 0 ? (
          <select
            className="sort-select"
            value={filter.collection ?? ''}
            onChange={(e) => go({ collection: e.target.value || undefined })}
            aria-label="按集合筛选"
          >
            <option value="">全部集合</option>
            {collections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        ) : null}

        {tags.length > 0 ? (
          <select
            className="sort-select"
            value={filter.tag ?? ''}
            onChange={(e) => go({ tag: e.target.value || undefined })}
            aria-label="按标签筛选"
          >
            <option value="">全部标签</option>
            {tags.map((t) => (
              <option key={t} value={t}>
                #{t}
              </option>
            ))}
          </select>
        ) : null}

        {hasFilter ? (
          <>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setNameOpen((v) => !v)}
            >
              + 存为智能集合
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => router.push('/search')}
            >
              清空筛选
            </button>
          </>
        ) : null}
      </div>

      {nameOpen ? (
        <form className="smart-save-form" onSubmit={(e) => void saveSmartView(e)}>
          <input
            type="text"
            className="input"
            placeholder="给智能集合起个名字，例如「近 7 天未读公众号」"
            value={viewName}
            onChange={(e) => setViewName(e.target.value)}
            autoFocus
            required
          />
          <button type="submit" className="btn btn-primary btn-sm" disabled={saving || !viewName.trim()}>
            {saving ? '保存中…' : '保存'}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setNameOpen(false)}>
            取消
          </button>
        </form>
      ) : null}
    </div>
  );
}
