/**
 * 列表视图选项（排序 / 类别 / 布局）
 *
 * 参考 Cubox 的「显示」面板：一个按钮，里面几个下拉 + 布局选择。
 * 抽成纯函数是为了能测 —— URL 参数是最容易被写错又不会报错的地方
 * （比如 sort 拼错就静默回默认，用户以为排序没生效）。
 */
import type { ItemSummary } from '@pb/contract';

export type ListSort = 'new' | 'old';
export type ListLayout = 'grid' | 'masonry' | 'list';
export type ListSource = 'all' | 'wechat' | 'xhs' | 'douyin' | 'web' | 'manual';

export const SORT_OPTIONS: { value: ListSort; label: string }[] = [
  { value: 'new', label: '创建日期从新到旧' },
  { value: 'old', label: '创建日期从旧到新' },
];

export const SOURCE_OPTIONS: { value: ListSource; label: string }[] = [
  { value: 'all', label: '不限' },
  { value: 'wechat', label: '公众号' },
  { value: 'xhs', label: '小红书' },
  { value: 'douyin', label: '抖音' },
  { value: 'web', label: '网页' },
  { value: 'manual', label: '手动' },
];

export const LAYOUT_OPTIONS: { value: ListLayout; label: string }[] = [
  { value: 'grid', label: '多列宫格' },
  { value: 'masonry', label: '瀑布流' },
  { value: 'list', label: '单列列表' },
];

export type ViewOptions = { sort: ListSort; source: ListSource; layout: ListLayout };

export const DEFAULT_VIEW: ViewOptions = { sort: 'new', source: 'all', layout: 'grid' };

/** 从 URL 参数解析（非法值一律回默认，不抛错） */
export function parseViewOptions(params: {
  sort?: string;
  source?: string;
  layout?: string;
}): ViewOptions {
  return {
    sort: SORT_OPTIONS.some((o) => o.value === params.sort)
      ? (params.sort as ListSort)
      : DEFAULT_VIEW.sort,
    source: SOURCE_OPTIONS.some((o) => o.value === params.source)
      ? (params.source as ListSource)
      : DEFAULT_VIEW.source,
    layout: LAYOUT_OPTIONS.some((o) => o.value === params.layout)
      ? (params.layout as ListLayout)
      : DEFAULT_VIEW.layout,
  };
}

/**
 * 构造带视图参数的 URL。
 *
 * 默认值不进 URL：这样 `/inbox` 永远是干净地址，
 * 只有用户真的改过排序/类别/布局才会出现查询串。
 */
export function buildViewHref(basePath: string, next: ViewOptions): string {
  const params = new URLSearchParams();
  if (next.sort !== DEFAULT_VIEW.sort) params.set('sort', next.sort);
  if (next.source !== DEFAULT_VIEW.source) params.set('source', next.source);
  if (next.layout !== DEFAULT_VIEW.layout) params.set('layout', next.layout);
  const query = params.toString();
  return query ? `${basePath}?${query}` : basePath;
}

/** 视图参数是否偏离默认（用于在按钮上显示一个小圆点） */
export function isCustomView(options: ViewOptions): boolean {
  return (
    options.sort !== DEFAULT_VIEW.sort ||
    options.source !== DEFAULT_VIEW.source ||
    options.layout !== DEFAULT_VIEW.layout
  );
}

/** 排序：交给服务端做，这里只给 SQL 方向 */
export function sortDirection(sort: ListSort): 'desc' | 'asc' {
  return sort === 'old' ? 'asc' : 'desc';
}

/** 列表里出现过的来源（用于「类别」下拉只显示真的有内容的选项） */
export function sourcesInList(items: Pick<ItemSummary, 'source'>[]): Set<string> {
  return new Set(items.map((i) => i.source));
}
