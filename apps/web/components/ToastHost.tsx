'use client';

import { useEffect, useRef, useState } from 'react';
import { TOAST_EVENT, type ToastPayload } from '@/lib/toast';

type ActiveToast = Required<Pick<ToastPayload, 'id' | 'message' | 'tone' | 'durationMs'>> & {
  action?: ToastPayload['action'];
};

export default function ToastHost() {
  const [toast, setToast] = useState<ActiveToast | null>(null);
  const [running, setRunning] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const onToast = (e: Event) => {
      const detail = (e as CustomEvent<ToastPayload>).detail;
      if (!detail?.message) return;
      if (timerRef.current) clearTimeout(timerRef.current);

      const next: ActiveToast = {
        id: detail.id ?? String(Date.now()),
        message: detail.message,
        tone: detail.tone ?? 'default',
        durationMs: detail.durationMs ?? 2600,
        action: detail.action,
      };
      setToast(next);
      setRunning(false);
      timerRef.current = setTimeout(() => {
        setToast((cur) => (cur?.id === next.id ? null : cur));
      }, next.durationMs);
    };

    window.addEventListener(TOAST_EVENT, onToast);
    return () => {
      window.removeEventListener(TOAST_EVENT, onToast);
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  if (!toast) return null;

  async function runAction() {
    if (!toast?.action || running) return;
    setRunning(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    try {
      await toast.action.onClick();
    } finally {
      setRunning(false);
      setToast(null);
    }
  }

  return (
    <div className="toast-host" role="status" aria-live="polite">
      <div className={`toast-pill is-${toast.tone}`}>
        <span className="toast-msg">{toast.message}</span>
        {toast.action ? (
          <button
            type="button"
            className="toast-action"
            onClick={() => void runAction()}
            disabled={running}
          >
            {running ? '处理中…' : toast.action.label}
          </button>
        ) : null}
        <button
          type="button"
          className="toast-close"
          onClick={() => setToast(null)}
          aria-label="关闭提示"
        >
          ×
        </button>
      </div>
    </div>
  );
}
