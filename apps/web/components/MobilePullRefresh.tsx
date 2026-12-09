'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { showToast } from '@/lib/toast';

/**
 * iOS PWA 下拉刷新（Pull-to-Refresh）
 *
 * 仅在窄屏/触屏（<= 1023px）且页面滚动位置在顶部（scrollY <= 2）时触发，
 * 避免抢占正常滚动。拉动超过 68px 松手即刷新服务端数据。
 */
export default function MobilePullRefresh() {
  const router = useRouter();
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const startYRef = useRef<number | null>(null);
  const activeRef = useRef(false);

  useEffect(() => {
    const isNarrow = () => window.matchMedia('(max-width: 1023px)').matches;
    const atTop = () => {
      const pane = document.querySelector<HTMLElement>('.list-pane');
      const paneTop = pane ? pane.scrollTop : 0;
      return window.scrollY <= 2 && paneTop <= 2;
    };

    const onStart = (e: TouchEvent) => {
      if (!isNarrow() || refreshing || !atTop()) {
        startYRef.current = null;
        return;
      }
      if (document.querySelector('[role="dialog"], .nav-drawer')) return;
      startYRef.current = e.touches[0]?.clientY ?? null;
      activeRef.current = false;
    };

    const onMove = (e: TouchEvent) => {
      if (startYRef.current === null || refreshing) return;
      const y = e.touches[0]?.clientY ?? startYRef.current;
      const dy = y - startYRef.current;
      if (dy <= 6) {
        if (activeRef.current) setPull(0);
        return;
      }
      if (!atTop()) {
        startYRef.current = null;
        setPull(0);
        return;
      }
      activeRef.current = true;
      // 阻尼手感，最多拉到 88px
      const damped = Math.min(88, Math.round(dy * 0.48));
      setPull(damped);
    };

    const onEnd = () => {
      if (startYRef.current === null) return;
      startYRef.current = null;
      if (pull >= 62 && !refreshing) {
        setRefreshing(true);
        setPull(54);
        router.refresh();
        setTimeout(() => {
          setRefreshing(false);
          setPull(0);
          showToast({ message: '列表已刷新', durationMs: 1400 });
        }, 650);
      } else {
        setPull(0);
      }
    };

    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchmove', onMove, { passive: true });
    window.addEventListener('touchend', onEnd, { passive: true });
    window.addEventListener('touchcancel', onEnd, { passive: true });
    return () => {
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', onEnd);
    };
  }, [pull, refreshing, router]);

  if (pull <= 4 && !refreshing) return null;

  return (
    <div
      className="ptr-indicator"
      style={{ transform: `translate(-50%, ${Math.min(pull, 68)}px)` }}
      aria-live="polite"
    >
      <span className="ptr-pill">
        {refreshing ? '刷新中…' : pull >= 62 ? '松开立即刷新' : '↓ 下拉刷新'}
      </span>
    </div>
  );
}
