/**
 * iOS 原生壳（apps/ios）轻量桥接工具
 *
 * 在普通浏览器 / PWA 环境下所有调用均为安全 no-op，不影响任何桌面或网页体验。
 */

type NativeHandler = {
  postMessage: (body: Record<string, unknown>) => void;
};

type WebKitWindow = Window & {
  webkit?: {
    messageHandlers?: {
      pbNative?: NativeHandler;
    };
  };
};

export function isIosNativeApp(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as WebKitWindow;
  if (w.webkit?.messageHandlers?.pbNative) return true;
  return /PersonalBookmarkIOS\//i.test(window.navigator.userAgent ?? '');
}

export function triggerNativeHaptic(
  style: 'light' | 'medium' | 'success' | 'warning' | 'error' = 'light',
): void {
  if (typeof window === 'undefined') return;
  try {
    (window as WebKitWindow).webkit?.messageHandlers?.pbNative?.postMessage({
      type: 'haptic',
      style,
    });
  } catch {
    /* 忽略非原生环境异常 */
  }
}

export function openNativeAppSettings(): void {
  if (typeof window === 'undefined') return;
  try {
    (window as WebKitWindow).webkit?.messageHandlers?.pbNative?.postMessage({
      type: 'openSettings',
    });
  } catch {
    /* 忽略 */
  }
}
