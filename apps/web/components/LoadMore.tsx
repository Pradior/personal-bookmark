'use client';

import { useState } from 'react';
import type { ItemSummary, Page } from '@pb/contract';
import ItemCard from './ItemCard';

type Props = {
  /** 第一页返回的游标；null 表示没有更多 */
  initialCursor: string | null;
  /** 与首屏一致的筛选条件，翻页时原样带上 */
  filters: {
    status?: string;
    collection?: string;
    tag?: string;
    source?: string;
    q?: string;
    /** 排序要透传，否则"加载更多"会按默认倒序去取，接不上 */
    sort?: string;
  };
  /** 搜索词，用于命中高亮 */
  query?: string | null;
};

/**
 * "加载更多"
 *
 * 用游标而不是页码：按保存时间倒序时，翻页期间新存条目会让 offset 分页
 * 重复或漏条目（keyset 分页没这个问题）。
 *
 * 为什么单独拉数据而不是让页面重渲染：Next 的 server component 重渲染
 * 会丢掉滚动位置和右栏预览状态。这里是纯客户端追加。
 *
 * 取舍：追加进来的卡片不进 ItemList 的多选集合（那套状态在 ItemList 里）。
 * 要批量操作时先刷新页面即可 —— 为"第 51 条以后"维护第二套多选状态不值得。
 */
export default function LoadMore({ initialCursor, filters, query }: Props) {
  const [cursor, setCursor] = useState(initialCursor);
  const [rows, setRows] = useState<ItemSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    if (!cursor || loading) return;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(filters)) {
        if (v) params.set(k, v);
      }
      params.set('cursor', cursor);
      params.set('limit', '50');

      const res = await fetch(`/api/v1/items?${params.toString()}`);
      if (!res.ok) {
        setError(`加载失败（HTTP ${res.status}）`);
        return;
      }

      const page = (await res.json()) as Page<ItemSummary>;
      // 去重：极端情况下（同一毫秒写入）游标可能带回已显示过的条目
      setRows((prev) => {
        const seen = new Set(prev.map((r) => r.id));
        return [...prev, ...page.items.filter((r) => !seen.has(r.id))];
      });
      setCursor(page.nextCursor);
    } catch {
      setError('网络异常，加载失败');
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      {rows.length > 0 ? (
        <div className="cards">
          {rows.map((item) => (
            <ItemCard key={item.id} item={item} query={query} />
          ))}
        </div>
      ) : null}

      {cursor ? (
        <div className="load-more">
          <button className="btn" type="button" onClick={() => void load()} disabled={loading}>
            {loading ? '加载中…' : error ? '重试' : '加载更多'}
          </button>
          {error ? (
            <span className="subtle" style={{ fontSize: 12 }}>
              {error}
            </span>
          ) : null}
        </div>
      ) : rows.length > 0 ? (
        <p className="subtle load-more-end">
          没有更多了 · 共 {rows.length} 条以上
        </p>
      ) : null}
    </>
  );
}
