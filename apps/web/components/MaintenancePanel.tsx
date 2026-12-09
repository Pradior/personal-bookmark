'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

type DupGroup = {
  reason: string;
  key: string;
  items: {
    id: string;
    title: string | null;
    url: string | null;
    siteName: string | null;
    wordCount: number;
    savedAt: string;
  }[];
};

type LinkCheckRow = {
  id: string;
  title: string | null;
  url: string;
  siteName: string | null;
  state: 'ok' | 'dead' | 'blocked' | 'timeout';
  statusCode: number | null;
  detail: string;
};

/**
 * 链接体检与重复清理中心（对标 Raindrop.io Broken Links & Duplicates）
 */
export default function MaintenancePanel() {
  const router = useRouter();
  const [dupLoading, setDupLoading] = useState(false);
  const [dupGroups, setDupGroups] = useState<DupGroup[] | null>(null);
  const [dupScanned, setDupScanned] = useState(0);

  const [linkLoading, setLinkLoading] = useState(false);
  const [linkResults, setLinkResults] = useState<LinkCheckRow[] | null>(null);
  const [linkSummary, setLinkSummary] = useState<{
    checked: number;
    deadCount: number;
    timeoutCount: number;
    blockedCount: number;
  } | null>(null);

  const [trashedIds, setTrashedIds] = useState<Set<string>>(new Set());

  async function scanDuplicates() {
    setDupLoading(true);
    try {
      const res = await fetch('/api/v1/maintenance/duplicates');
      if (res.ok) {
        const data = (await res.json()) as { scanned: number; groups: DupGroup[] };
        setDupScanned(data.scanned);
        setDupGroups(data.groups);
      }
    } finally {
      setDupLoading(false);
    }
  }

  async function checkLinks() {
    setLinkLoading(true);
    try {
      const res = await fetch('/api/v1/maintenance/check-links', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ limit: 25 }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          checked: number;
          deadCount: number;
          timeoutCount: number;
          blockedCount: number;
          results: LinkCheckRow[];
        };
        setLinkSummary({
          checked: data.checked,
          deadCount: data.deadCount,
          timeoutCount: data.timeoutCount,
          blockedCount: data.blockedCount,
        });
        setLinkResults(data.results);
      }
    } finally {
      setLinkLoading(false);
    }
  }

  async function trashItem(id: string) {
    const res = await fetch(`/api/v1/items/${id}`, { method: 'DELETE' });
    if (res.ok) {
      setTrashedIds((prev) => new Set(prev).add(id));
      router.refresh();
    }
  }

  const badLinks = (linkResults ?? []).filter((r) => r.state !== 'ok' && !trashedIds.has(r.id));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div>
            <strong>重复条目扫描</strong>
            <p className="subtle" style={{ margin: '4px 0 0' }}>
              查找标题高度重复的摘取条目，保留完整的一篇，把多余副本移入回收站。
            </p>
          </div>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void scanDuplicates()} disabled={dupLoading}>
            {dupLoading ? '扫描中…' : '扫描重复'}
          </button>
        </div>

        {dupGroups !== null ? (
          dupGroups.length === 0 ? (
            <p className="subtle" style={{ marginTop: 10 }}>
              已扫描 {dupScanned} 条，未发现明显重复条目。
            </p>
          ) : (
            <div className="maint-groups">
              {dupGroups.map((g, gi) => (
                <div key={gi} className="maint-group">
                  <div className="maint-group-head">
                    <strong>{g.key}</strong>
                    <span className="subtle">{g.items.length} 条重复</span>
                  </div>
                  {g.items.map((it) => {
                    const gone = trashedIds.has(it.id);
                    return (
                      <div key={it.id} className="maint-row">
                        <Link href={`/item/${it.id}`} className="maint-link">
                          {it.siteName || '网页'} · {it.wordCount} 字 ·{' '}
                          {new Date(it.savedAt).toLocaleDateString('zh-CN')}
                        </Link>
                        {gone ? (
                          <span className="subtle">已移入回收站</span>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            style={{ color: 'var(--danger)' }}
                            onClick={() => void trashItem(it.id)}
                          >
                            移入回收站
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          )
        ) : null}
      </div>

      <div style={{ borderTop: '1px dashed var(--border)', paddingTop: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div>
            <strong>原文死链体检</strong>
            <p className="subtle" style={{ margin: '4px 0 0' }}>
              并发探测最近 25 条原文地址是否仍可访问；失效页面可随时靠本机正文与原始快照留存。
            </p>
          </div>
          <button type="button" className="btn btn-sm" onClick={() => void checkLinks()} disabled={linkLoading}>
            {linkLoading ? '检测中（约 5~10 秒）…' : '开始死链检测'}
          </button>
        </div>

        {linkSummary ? (
          <p className="subtle" style={{ marginTop: 10 }}>
            已检测 {linkSummary.checked} 条：失效 {linkSummary.deadCount} · 超时 {linkSummary.timeoutCount} · 受防爬限制 {linkSummary.blockedCount}
          </p>
        ) : null}

        {linkResults !== null ? (
          badLinks.length === 0 ? (
            <p style={{ color: 'var(--success)', marginTop: 8, fontSize: 13 }}>
              所检链接全部正常可访问。
            </p>
          ) : (
            <div className="maint-groups">
              {badLinks.map((r) => (
                <div key={r.id} className="maint-row">
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <Link href={`/item/${r.id}`} className="maint-link">
                      {r.title || r.url}
                    </Link>
                    <div className="subtle" style={{ fontSize: 12 }}>
                      <span
                        style={{
                          color:
                            r.state === 'dead'
                              ? 'var(--danger)'
                              : r.state === 'timeout'
                                ? 'var(--warn)'
                                : 'var(--info)',
                        }}
                      >
                        {r.detail}
                      </span>{' '}
                      · {r.siteName || r.url}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ color: 'var(--danger)' }}
                    onClick={() => void trashItem(r.id)}
                  >
                    移入回收站
                  </button>
                </div>
              ))}
            </div>
          )
        ) : null}
      </div>
    </div>
  );
}
