/**
 * 智能集合（Smart Views）的筛选条件与 URL 双向编解码
 */

export type SmartFilter = {
  q?: string;
  source?: string;
  status?: 'all' | 'todo' | 'starred' | 'read';
  collection?: string;
  tag?: string;
  days?: string;
  mode?: 'hybrid' | 'semantic';
};

export function buildSmartViewHref(filter: SmartFilter): string {
  const p = new URLSearchParams();
  if (filter.q?.trim()) p.set('q', filter.q.trim());
  if (filter.source && filter.source !== 'all') p.set('source', filter.source);
  if (filter.status && filter.status !== 'all') p.set('status', filter.status);
  if (filter.collection) p.set('collection', filter.collection);
  if (filter.tag) p.set('tag', filter.tag);
  if (filter.days && filter.days !== 'all') p.set('days', filter.days);
  if (filter.mode === 'semantic') p.set('mode', 'semantic');
  const s = p.toString();
  return s ? `/search?${s}` : '/search';
}
