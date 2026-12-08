'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  clamp01,
  isRestored,
  isWorthSaving,
  ratioFromScroll,
  scrollTopFor,
} from './readingProgress';

/**
 * 阅读进度：跨设备同步
 *
 * 存的是**比例**（0~1）而不是滚动像素：正文高度会随字号、窗口宽度、
 * 图片是否加载而变化，存 scrollTop 换台设备就完全对不上。
 *
 * 三个容易踩的点，都在这里处理掉：
 *
 * 1. **恢复要等正文撑开**。iframe 的高度是内容加载后才算出来的，
 *    一上来就 scrollTo 会因为 scrollHeight 还很小而落在错误位置。
 *    所以恢复是"重试若干次直到位置生效"，不是一次性调用。
 * 2. **恢复期间不能上报**。否则刚打开页面就把 0 写回去，进度会被清掉。
 * 3. **离开页面时要补一次**。滚动节流 2 秒，用户可能滚动后立刻关掉，
 *    用 keepalive 的 fetch 在 pagehide 时补发。
 */
export type ReadingProgressOptions = {
  itemId: string;
  /** 服务端读到的进度 */
  initialProgress: number;
  /** 正文是否已经加载完（iframe onLoad 之后） */
  ready: boolean;
  /** 滚动容器；返回 null 表示滚的是 window */
  getScroller: () => HTMLElement | null;
  /** 内容不足一屏时，停留几秒自动计为已读（视频条目应传 false，等播完再记） */
  autoFinishShort?: boolean;
  /** 服务端因阅读进度自动切换了条目状态（如 inbox → reading → archived）时回调 */
  onStatusChange?: (nextStatus: 'inbox' | 'reading' | 'archived' | 'trashed') => void;
};

export type ReadingProgressState = {
  progress: number;
  /** 手动触发一次上报（比如点归档前） */
  flush: () => void;
};

const SAVE_INTERVAL_MS = 2000;
/** 变化小于这个值就不发请求，省得滚动时狂写库 */
const MIN_DELTA = 0.02;
/** 恢复时最多重试几次（每次 200ms） */
const RESTORE_ATTEMPTS = 12;

export function useReadingProgress({
  itemId,
  initialProgress,
  ready,
  getScroller,
  autoFinishShort = true,
  onStatusChange,
}: ReadingProgressOptions): ReadingProgressState {
  const [progress, setProgress] = useState(clamp01(initialProgress));

  const lastSaved = useRef(clamp01(initialProgress));
  const lastStatus = useRef<string | null>(null);
  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;
  const restored = useRef(false);
  const restoring = useRef(false);
  const pending = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** 读当前比例 */
  const measure = useCallback((): number => {
    const scroller = getScroller();
    const full = scroller ? scroller.scrollHeight : document.documentElement.scrollHeight;
    const viewport = scroller ? scroller.clientHeight : window.innerHeight;
    const top = scroller ? scroller.scrollTop : window.scrollY;
    return ratioFromScroll(top, viewport, full);
  }, [getScroller]);

  /** 真正发请求 */
  const save = useCallback(
    (value: number) => {
      if (!itemId) return;
      lastSaved.current = value;
      void fetch(`/api/v1/items/${itemId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ readProgress: Number(value.toFixed(4)) }),
        // keepalive：页面正在卸载时也能把请求发出去
        keepalive: true,
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((body: { status?: 'inbox' | 'reading' | 'archived' | 'trashed' } | null) => {
          if (body?.status && body.status !== lastStatus.current) {
            lastStatus.current = body.status;
            onStatusChangeRef.current?.(body.status);
          }
        })
        .catch(() => {
          // 失败不重试、不提示：下次滚动会再发。进度丢一点无所谓
        });
    },
    [itemId],
  );

  const flush = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const value = pending.current ?? measure();
    pending.current = null;
    if (isWorthSaving(value, lastSaved.current, MIN_DELTA)) save(value);
  }, [measure, save]);

  // 换条目：重置状态
  useEffect(() => {
    setProgress(clamp01(initialProgress));
    lastSaved.current = clamp01(initialProgress);
    lastStatus.current = null;
    restored.current = false;
    restoring.current = false;
    pending.current = null;
  }, [itemId, initialProgress]);

  // 短文（内容不足一屏、不会触发 scroll 事件）：停留 2.5 秒后记为已读完
  useEffect(() => {
    if (!ready || !itemId || !autoFinishShort || lastSaved.current >= 0.9) return;
    const check = setTimeout(() => {
      if (restoring.current) return;
      const value = measure();
      if (value >= 0.95 && lastSaved.current < 0.9) {
        setProgress(1);
        save(1);
      }
    }, 2500);
    return () => clearTimeout(check);
  }, [autoFinishShort, itemId, measure, ready, save]);

  // 恢复上次位置：正文准备就绪后重试，直到 position 真的生效
  useEffect(() => {
    if (!ready || restored.current) return;
    const target = clamp01(initialProgress);
    if (target <= 0.02) {
      restored.current = true;
      return;
    }

    let attempts = 0;
    restoring.current = true;

    const tryRestore = () => {
      attempts += 1;
      const scroller = getScroller();
      const full = scroller ? scroller.scrollHeight : document.documentElement.scrollHeight;
      const viewport = scroller ? scroller.clientHeight : window.innerHeight;
      const scrollable = full - viewport;

      if (scrollable > 0) {
        const top = scrollTopFor(target, viewport, full);
        if (scroller) scroller.scrollTop = top;
        else window.scrollTo(0, top);

        const actual = scroller ? scroller.scrollTop : window.scrollY;
        if (isRestored(actual, top)) {
          restored.current = true;
          restoring.current = false;
          return;
        }
      }

      if (attempts >= RESTORE_ATTEMPTS) {
        restored.current = true;
        restoring.current = false;
        return;
      }
      setTimeout(tryRestore, 200);
    };

    // 首帧先等一个 tick，让 iframe 的高度先落下来
    const first = setTimeout(tryRestore, 60);
    return () => {
      clearTimeout(first);
      restoring.current = false;
    };
  }, [ready, initialProgress, getScroller]);

  // 滚动：更新进度条 + 节流上报
  useEffect(() => {
    const onScroll = () => {
      const value = measure();
      setProgress(value);

      // 恢复期间不上报，否则会把 0 写回去
      if (restoring.current || !ready) return;
      pending.current = value;

      if (timer.current) return;
      timer.current = setTimeout(() => {
        timer.current = null;
        const queued = pending.current;
        pending.current = null;
        if (queued !== null && isWorthSaving(queued, lastSaved.current, MIN_DELTA)) save(queued);
      }, SAVE_INTERVAL_MS);
    };

    const scroller = getScroller();
    const target: EventTarget = scroller ?? window;
    target.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);

    return () => {
      target.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [getScroller, measure, ready, save]);

  // 离开页面：补一次（含切到后台）
  useEffect(() => {
    const onHide = () => {
      if (restoring.current) return;
      flush();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') onHide();
    };

    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onVisibility);
      // 卸载（切到别的条目）也要把最后的进度留住
      onHide();
    };
  }, [flush]);

  return { progress, flush };
}
