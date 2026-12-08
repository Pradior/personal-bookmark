'use client';

import { useEffect, useState } from 'react';
import { IconCollapse, IconExpand } from './icons';

/**
 * 阅读页的全屏切换
 *
 * 用浏览器原生 Fullscreen API：不进全屏也没关系，失败就静默保持原样
 * （iOS Safari 的 iPhone 上不支持 element.requestFullscreen，只能靠 PWA 全屏）。
 */
export default function ReaderFullscreen() {
  const [on, setOn] = useState(false);

  useEffect(() => {
    const onChange = () => setOn(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    onChange();
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  async function toggle() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      // 不支持或被拒绝：什么都不做
    }
  }

  return (
    <button
      type="button"
      className={on ? 'reader-exit-btn' : 'tb-btn'}
      onClick={() => void toggle()}
      title={on ? '退出全屏（Esc）' : '浏览器全屏阅读'}
      aria-label={on ? '退出全屏' : '浏览器全屏阅读'}
      aria-pressed={on}
    >
      {on ? <IconCollapse width={16} height={16} /> : <IconExpand />}
      {on ? <span>退出全屏</span> : null}
    </button>
  );
}
