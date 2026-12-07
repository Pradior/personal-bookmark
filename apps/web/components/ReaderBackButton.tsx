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
      router.back();
    } else {
      router.push('/inbox');
    }
  }

  return (
    <button
      type="button"
      className="tb-btn reader-back-btn"
      onClick={goBack}
      title="返回列表"
      aria-label="返回"
    >
      <IconChevronLeft width={20} height={20} strokeWidth={2.1} />
    </button>
  );
}
