'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

type FeedRow = {
  id: string;
  url: string;
  title: string;
  siteUrl: string | null;
  collectionId: string | null;
  enabled: boolean;
  lastFetchedAt: string | null;
  lastError: string | null;
  itemCount: number;
};

type Col = { id: string; name: string };

export default function FeedManager({ collections }: { collections: Col[] }) {
  const router = useRouter();
  const [feeds, setFeeds] = useState<FeedRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [url, setUrl] = useState('');
  const [collectionId, setCollectionId] = useState('');
  const [adding, setAdding] = useState(false);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch('/api/v1/feeds');
      if (res.ok) {
        const data = (await res.json()) as { feeds: FeedRow[] };
        setFeeds(data.feeds ?? []);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function addFeed(e: React.FormEvent) {
    e.preventDefault();
    if (!url.trim() || adding) return;
    setAdding(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch('/api/v1/feeds', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          url: url.trim(),
          collectionId: collectionId || null,
          syncNow: true,
        }),
      });
      const data = (await res.json().catch(() => null)) as
        | { feed?: FeedRow; sync?: { added?: number }; error?: { message?: string } }
        | null;
      if (!res.ok) {
        setErr(data?.error?.message ?? `添加失败（HTTP ${res.status}）`);
        return;
      }
      setUrl('');
      setMsg(`已订阅「${data?.feed?.title ?? ''}」，首次同步新增 ${data?.sync?.added ?? 0} 篇到未读`);
      await load();
      router.refresh();
    } catch {
      setErr('网络异常');
    } finally {
      setAdding(false);
    }
  }

  async function sync(id?: string) {
    setSyncingId(id ?? 'all');
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch('/api/v1/feeds/sync', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(id ? { id } : {}),
      });
      const data = (await res.json().catch(() => null)) as
        | { added?: number; duplicates?: number; error?: string | null }
        | null;
      if (res.ok) {
        setMsg(
          data?.error
            ? `同步出错：${data.error}`
            : `同步完成：新增 ${data?.added ?? 0} 篇（去重跳过 ${data?.duplicates ?? 0} 篇）`,
        );
        await load();
        router.refresh();
      }
    } finally {
      setSyncingId(null);
    }
  }

  async function toggleEnabled(feed: FeedRow) {
    await fetch(`/api/v1/feeds/${feed.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ enabled: !feed.enabled }),
    });
    await load();
  }

  async function removeFeed(id: string) {
    await fetch(`/api/v1/feeds/${id}`, { method: 'DELETE' });
    setFeeds((prev) => prev.filter((f) => f.id !== id));
  }

  return (
    <div className="feed-manager">
      <form className="feed-add-form" onSubmit={(e) => void addFeed(e)}>
        <input
          type="url"
          className="input"
          placeholder="粘贴 RSS / Atom 地址，例如 https://example.com/feed.xml"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          required
        />
        <select
          className="input"
          style={{ maxWidth: 160 }}
          value={collectionId}
          onChange={(e) => setCollectionId(e.target.value)}
          aria-label="自动归入集合"
        >
          <option value="">不指定集合</option>
          {collections.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <button type="submit" className="btn btn-primary" disabled={adding || !url.trim()}>
          {adding ? '订阅中…' : '添加订阅'}
        </button>
      </form>

      <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '12px 0' }}>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => void sync()}
          disabled={syncingId !== null || feeds.length === 0}
        >
          {syncingId === 'all' ? '全部同步中…' : '立即同步全部订阅'}
        </button>
        {msg ? <span style={{ color: 'var(--success)', fontSize: 12 }}>{msg}</span> : null}
        {err ? <span className="form-error">{err}</span> : null}
      </div>

      {loading ? (
        <p className="subtle">加载订阅源…</p>
      ) : feeds.length === 0 ? (
        <p className="subtle">还没有 RSS / Atom 订阅源。添加后可一键同步最新文章进入「未读」。</p>
      ) : (
        <div className="feed-list">
          {feeds.map((f) => (
            <div key={f.id} className="feed-row">
              <div className="feed-row-main">
                <div className="feed-row-title">
                  <strong>{f.title}</strong>
                  {!f.enabled ? <span className="subtle">（已暂停）</span> : null}
                </div>
                <div className="subtle feed-row-meta">
                  <span>{f.url}</span>
                  <span>· 已收录 {f.itemCount} 篇</span>
                  {f.lastFetchedAt ? (
                    <span>· 最近同步 {new Date(f.lastFetchedAt).toLocaleString('zh-CN')}</span>
                  ) : null}
                </div>
                {f.lastError ? <p className="form-error" style={{ marginTop: 4 }}>{f.lastError}</p> : null}
              </div>
              <div className="feed-row-actions">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => void sync(f.id)}
                  disabled={syncingId !== null}
                >
                  {syncingId === f.id ? '同步中…' : '同步'}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => void toggleEnabled(f)}
                >
                  {f.enabled ? '暂停' : '启用'}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ color: 'var(--danger)' }}
                  onClick={() => void removeFeed(f.id)}
                >
                  退订
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
