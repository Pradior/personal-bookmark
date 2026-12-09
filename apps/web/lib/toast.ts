/**
 * 全局轻量 Toast & 撤销（Undo）事件总线
 */

export type ToastAction = {
  label: string;
  onClick: () => void | Promise<void>;
};

export type ToastPayload = {
  id?: string;
  message: string;
  tone?: 'default' | 'success' | 'danger';
  action?: ToastAction;
  durationMs?: number;
};

export const TOAST_EVENT = 'pb:toast';
export const COMMAND_PALETTE_EVENT = 'pb:open-cmdk';

export function showToast(payload: ToastPayload): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<ToastPayload>(TOAST_EVENT, {
      detail: {
        id: payload.id ?? `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        durationMs: payload.durationMs ?? (payload.action ? 5000 : 2400),
        tone: payload.tone ?? 'default',
        ...payload,
      },
    }),
  );
}

export function openCommandPalette(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(COMMAND_PALETTE_EVENT));
}
