import { relativeTime } from './time';

/**
 * 版本历史的节流与清理规则（纯函数，可测）
 *
 * 为什么单独抽出来：这两条规则错了不会报错 ——
 *   - 节流太松：每按一次删除键存一版，历史里几百条几乎一样的版本
 *   - 节流太紧：真正想回退的那一版没存上
 *   - 清理写错：把自己的历史删光
 */

export type Snapshot = {
  /** 上一次快照的时间；null = 还没存过 */
  lastAt: Date | null;
  /** 上一次快照存下的正文 */
  lastContent: string | null;
};

/** 两次快照的最小间隔 */
export const MIN_INTERVAL_MS = 2 * 60 * 1000;
/** 改动字数达到这个量就直接存，不等间隔 */
export const BIG_CHANGE_CHARS = 300;
/** 每篇最多保留多少版 */
export const MAX_REVISIONS = 50;

/**
 * 要不要为这次改动存一版快照。
 *
 * 存的是"保存前的旧内容"，所以对第一个参数的理解是：
 * 上一次快照存了什么、以及现在这份内容和它差多少。
 */
export function shouldSnapshot(
  previous: Snapshot,
  nextContent: string,
  now: Date = new Date(),
  options: { force?: boolean } = {},
): boolean {
  // 正文没变，不需要历史
  if (previous.lastContent !== null && previous.lastContent === nextContent) return false;

  // 强制（比如恢复版本前拍一版）
  if (options.force) return true;

  // 第一次：存
  if (previous.lastAt === null || previous.lastContent === null) return true;

  // 改动够大：直接存
  if (Math.abs(nextContent.length - previous.lastContent.length) >= BIG_CHANGE_CHARS) return true;

  // 隔得够久：存
  return now.getTime() - previous.lastAt.getTime() >= MIN_INTERVAL_MS;
}

/**
 * 需要删掉的快照 id（超出 MAX_REVISIONS 的最旧的那些）。
 *
 * 入参按**新到旧**或**旧到新**都能处理 —— 内部先按时间排序，
 * 调用方不需要记顺序。
 */
export function revisionsToPrune(
  revisions: { id: string; createdAt: Date }[],
  keep: number = MAX_REVISIONS,
): string[] {
  if (keep <= 0) return revisions.map((r) => r.id);
  if (revisions.length <= keep) return [];

  const sorted = [...revisions].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return sorted.slice(keep).map((r) => r.id);
}

/** 历史列表里显示的时间描述 */
export function describeRevision(createdAt: Date, now: Date = new Date()): string {
  const diff = now.getTime() - createdAt.getTime();
  const min = Math.round(diff / 60_000);
  if (min < 1) return '刚刚';
  if (min < 60) return `${min} 分钟前`;
  const hour = Math.round(min / 60);
  if (hour < 24) return `${hour} 小时前`;
  const day = Math.round(hour / 24);
  if (day < 30) return `${day} 天前`;
  const d = createdAt;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
