'use client';

import { useRouter } from 'next/navigation';
import { IconChevronLeft } from './icons';

/**
 * 阅读页返回按钮（iOS PWA 没有浏览器后退栏，必须有显式返回入口）
 */
export default function ReaderBackButton() {
  const router = useRouter();

  function goBack() {
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    }
    if (typeof window !== 'undefined' && window.history.length > 1) {
      try {
        const ref = document.referrer ? new URL(document.referrer) : null;
        const fromList =
          ref && ref.origin === window.location.origin && !ref.pathname.startsWith('/item/');
        if (fromList) {
          router.back();
          return;
        }
      } catch {
        /* 忽略 */
      }
    }
    router.push('/inbox');
  }

  return (
    <button
      type="button"
      className="tb-btn reader-back-btn"
      onClick={goBack}
      title="返回列表"
      aria-label="返回列表"
    >
      <IconChevronLeft width={18} height={18} strokeWidth={2.2} />
      <span className="reader-back-label">返回列表</span>
    </button>
  );
}
