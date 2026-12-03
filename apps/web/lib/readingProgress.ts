/**
 * 阅读进度的纯计算
 *
 * 抽出来的理由：滚动位置 → 比例 → 恢复位置 这三步全是边界条件，
 * 而且错了不会报错（只是"恢复到的位置差一点"或"进度永远是 100%"）。
 *
 * 统一约定：**内容不足一屏 = 已读完（1）**。
 * 否则短文章永远是 0%，列表里既看不到进度、恢复时也总是回顶部。
 */

/** 滚动位置 → 比例（0~1） */
export function ratioFromScroll(top: number, viewport: number, full: number): number {
  const scrollable = full - viewport;
  if (scrollable <= 0) return 1;
  return clamp01(top / scrollable);
}

/** 比例 → 滚动位置（px） */
export function scrollTopFor(ratio: number, viewport: number, full: number): number {
  const scrollable = Math.max(0, full - viewport);
  return Math.round(clamp01(ratio) * scrollable);
}

/**
 * 位置是否已经到位。
 * 允许 4px 误差：浏览器对小数像素取整、缩放比例不同都会差一点，
 * 严格要求相等会让"恢复"永远判定失败、一直重试。
 */
export function isRestored(actual: number, target: number): boolean {
  return Math.abs(actual - target) <= 4;
}

/** 列表卡片上要不要显示"读到 N%" */
export function shouldShowProgressBadge(ratio: number): boolean {
  return ratio > 0.02 && ratio < 0.98;
}

/** 值不值得发一次请求（变化太小就省掉） */
export function isWorthSaving(next: number, lastSaved: number, minDelta = 0.02): boolean {
  return Math.abs(clamp01(next) - clamp01(lastSaved)) >= minDelta;
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}
