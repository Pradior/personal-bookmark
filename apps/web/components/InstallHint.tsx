'use client';

import { useEffect, useState } from 'react';
import { isIosNativeApp } from '@/lib/nativeBridge';

/**
 * PWA 安装引导
 *
 * 出现的条件（三个都要满足）：
 *   1. 不是以独立窗口运行（display-mode: standalone —— 装过就不会再提示）
 *   2. 用户没点过「不再提示」
 *   3. 窄屏（手机上；桌面上 Chrome 的地址栏图标已经很明显）
 *
 * 为什么用 localStorage 而不是服务端偏好：这是"这台设备装没装"的状态，
 * 换个设备本来就该再提示一次。
 */
const DISMISS_KEY = 'pb-install-hint-dismissed';

export default function InstallHint() {
  const [show, setShow] = useState(false);

  useEffect(() => {
    try {
      if (isIosNativeApp()) return;
      if (localStorage.getItem(DISMISS_KEY) === '1') return;
      // 已经装过（独立窗口打开）就别再劝
      const standalone =
        window.matchMedia('(display-mode: standalone)').matches ||
        // iOS Safari 的老写法
        (window.navigator as unknown as { standalone?: boolean }).standalone === true;
      if (standalone) return;
      // 桌面端不提示：Chrome/Edge 地址栏自带安装图标，Safari 菜单里也有
      if (window.innerWidth >= 1024) return;
      setShow(true);
    } catch {
      /* 隐私模式下 localStorage 会抛错，静默不提示 */
    }
  }, []);

  function dismiss() {
    setShow(false);
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      /* 忽略 */
    }
  }

  if (!show) return null;

  return (
    <div className="install-hint" role="note">
      <div className="install-hint-body">
        <strong>装到主屏幕，用起来像 App</strong>
        <p>
          iPhone：点底部分享 <span className="mono">⎋</span> → 「添加到主屏幕」。
          <br />
          装好后是全屏、无地址栏，还能离线打开已抓好的正文。
        </p>
      </div>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={dismiss}
        aria-label="不再提示"
      >
        知道了
      </button>
    </div>
  );
}
