'use client';

import { useEffect, useState } from 'react';
import {
  ACCENTS,
  ACCENT_STORAGE_KEY,
  DEFAULT_ACCENT,
  isAccentId,
  type AccentId,
} from '@/lib/accent';

/**
 * 强调色选择器
 *
 * 和 ThemeSwitch 一样是"立即生效 + 存本地"：
 * 这不是服务端偏好，换台设备应该各自一套（手机上可能想要更跳的颜色）。
 *
 * 为什么用 data-accent 属性而不是内联 style 注入 CSS 变量：
 * 主题（浅/深/护眼）切换时要换一套 accent 值，属性 + CSS 才能自动跟着变；
 * 内联变量会锁死某一个主题下的取值。
 */
export default function AccentPicker() {
  const [current, setCurrent] = useState<AccentId>(DEFAULT_ACCENT);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const stored = localStorage.getItem(ACCENT_STORAGE_KEY);
    const initial = isAccentId(stored) ? stored : DEFAULT_ACCENT;
    setCurrent(initial);
    setMounted(true);
    // 首屏由 layout 里的内联脚本设置；这里兜一次"脚本被禁用"的情况
    document.documentElement.dataset.accent = initial;
  }, []);

  function apply(id: AccentId) {
    setCurrent(id);
    try {
      localStorage.setItem(ACCENT_STORAGE_KEY, id);
    } catch {
      /* 隐私模式下写不进去，不影响本次生效 */
    }
    document.documentElement.dataset.accent = id;
  }

  return (
    <div className="accent-picker" role="radiogroup" aria-label="强调色">
      {ACCENTS.map((accent) => {
        const active = mounted && current === accent.id;
        return (
          <button
            key={accent.id}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={accent.name}
            title={`${accent.name} · ${accent.hint}`}
            className={`accent-swatch${active ? ' is-active' : ''}`}
            onClick={() => apply(accent.id)}
          >
            <span className="accent-dot" style={{ background: accent.hex }} />
            <span className="accent-name">{accent.name}</span>
          </button>
        );
      })}
    </div>
  );
}
