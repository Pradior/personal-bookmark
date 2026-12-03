'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';

/**
 * 画布编辑器（Excalidraw，MIT）
 *
 * 为什么动态加载 + 关掉 SSR：
 *   Excalidraw 体积大且强依赖浏览器 API（canvas、ResizeObserver），
 *   服务端渲染会直接抛错。`ssr: false` 让它只在浏览器里加载，
 *   顺带把这块几 MB 的代码从首屏里摘出去。
 *
 * 保存策略：改动画布后防抖 1 秒存一次；切走/关页面时补发一次。
 * 画布数据量比笔记大得多，所以间隔比笔记的 800ms 稍长。
 */
const Excalidraw = dynamic(
  async () => {
    const mod = await import('@excalidraw/excalidraw');
    // 样式跟着组件一起加载，避免在 layout 里全局引入
    await import('@excalidraw/excalidraw/index.css');
    return mod.Excalidraw;
  },
  { ssr: false, loading: () => <div className="canvas-loading">画布加载中…</div> },
);

type Props = {
  canvasId: string;
  name: string;
  scene: { elements: unknown[]; appState: Record<string, unknown> };
};

const SAVE_DELAY = 1000;

export default function CanvasEditor({ canvasId, name, scene }: Props) {
  const router = useRouter();
  const [title, setTitle] = useState(name);
  const [editingTitle, setEditingTitle] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');

  const pending = useRef<unknown>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const apiRef = useRef<unknown>(null);

  const save = useCallback(async () => {
    const data = pending.current;
    if (!data) return;
    pending.current = null;
    setSaveState('saving');
    try {
      const res = await fetch(`/api/v1/canvases/${canvasId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ scene: data }),
        keepalive: true,
      });
      setSaveState(res.ok ? 'saved' : 'error');
    } catch {
      setSaveState('error');
    }
  }, [canvasId]);

  /** Excalidraw 每次改动都会回调，这里只记下最新快照并防抖 */
  const onChange = useCallback(
    (elements: readonly unknown[], appState: unknown) => {
      pending.current = {
        elements,
        // appState 里有 collaborator 之类的运行时对象，存之前只留持久化需要的
        appState: pickPersistedAppState(appState),
      };
      setSaveState('idle');
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void save(), SAVE_DELAY);
    },
    [save],
  );

  // 离开时补一次
  useEffect(() => {
    const flush = () => {
      if (timer.current) clearTimeout(timer.current);
      void save();
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [save]);

  async function rename() {
    setEditingTitle(false);
    const next = title.trim();
    if (!next || next === name) {
      setTitle(name);
      return;
    }
    await fetch(`/api/v1/canvases/${canvasId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: next }),
    });
    router.refresh();
  }

  /** 导出 PNG（用 Excalidraw 自带的导出，比截图清晰） */
  async function exportPng() {
    const api = apiRef.current as
      | {
          getSceneElements?: () => readonly unknown[];
          getAppState?: () => unknown;
          exportToBlob?: (opts: unknown) => Promise<Blob>;
        }
      | null;
    const exportToBlob = api?.exportToBlob;
    if (!api || !exportToBlob) return;

    try {
      const blob = await exportToBlob({
        elements: api.getSceneElements?.() ?? [],
        appState: { ...(api.getAppState?.() as object), exportWithDarkMode: false },
        files: null,
        mimeType: 'image/png',
        exportPadding: 16,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${title || '画布'}.png`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setSaveState('error');
    }
  }

  return (
    <div className="canvas-page">
      <div className="canvas-head">
        {editingTitle ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void rename();
            }}
          >
            <input
              className="canvas-title-input"
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={() => void rename()}
            />
          </form>
        ) : (
          <h1 className="canvas-title" onDoubleClick={() => setEditingTitle(true)} title="双击改名">
            {name}
          </h1>
        )}

        <div className="canvas-actions">
          <span className={`notes-save ${saveState}`}>
            {saveState === 'saving'
              ? '保存中…'
              : saveState === 'saved'
                ? '已保存'
                : saveState === 'error'
                  ? '保存失败'
                  : ''}
          </span>
          <button type="button" className="btn btn-sm" onClick={() => void exportPng()} title="导出 PNG">
            导出图片
          </button>
        </div>
      </div>

      <div className="canvas-holder">
        <Excalidraw
          initialData={{
            elements: scene.elements as never,
            appState: {
              ...scene.appState,
              // 打开时把内容铺满视口，而不是停在左上角
              scrollToContent: true,
            } as never,
          }}
          onChange={onChange as never}
          excalidrawAPI={(api: unknown) => {
            apiRef.current = api;
          }}
          langCode="zh-CN"
        />
      </div>
    </div>
  );
}

/**
 * 只保留需要持久化的 appState。
 *
 * 直接存整个 appState 会把 collaborator、剪贴板等运行时对象写进数据库，
 * 一是体积暴涨，二是下次加载时可能触发 Excalidraw 内部报错。
 */
function pickPersistedAppState(appState: unknown): Record<string, unknown> {
  const source = (appState ?? {}) as Record<string, unknown>;
  const keys = ['viewBackgroundColor', 'gridSize', 'currentItemStrokeColor', 'currentItemFontSize'];
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    if (source[key] !== undefined) out[key] = source[key];
  }
  return out;
}
