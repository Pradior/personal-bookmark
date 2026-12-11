'use client';

import { useEffect, useState } from 'react';
import { isIosNativeApp, openNativeAppSettings } from '@/lib/nativeBridge';

/**
 * 仅在 iOS 原生壳（apps/ios）内显示的客户端设置入口，
 * 方便用户随时切换 NAS 服务器地址或更新系统分享扩展（Share Extension）的 PAT 令牌。
 */
export default function IosNativeSettingsCard() {
  const [inApp, setInApp] = useState(false);

  useEffect(() => {
    setInApp(isIosNativeApp());
  }, []);

  if (!inApp) return null;

  return (
    <section className="panel">
      <h2 className="panel-title">iOS 客户端设置</h2>
      <p className="panel-desc">
        修改当前连接的 NAS 服务器地址，或更新系统分享扩展（Share Extension）使用的访问令牌（PAT）。
      </p>
      <button
        type="button"
        className="btn btn-primary"
        onClick={() => openNativeAppSettings()}
      >
        打开 iOS 客户端配置
      </button>
    </section>
  );
}
