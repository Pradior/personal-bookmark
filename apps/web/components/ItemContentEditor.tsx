'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { HtmlHeading } from '@pb/core/htmlOutline';
import {
  cleanupScrapedDom,
  estimateWordCount,
  purifyFormattingDom,
  stripEditorArtifacts,
} from '@/lib/contentCleanup';
import { showToast } from '@/lib/toast';
import {
  IconBold,
  IconCode,
  IconItalic,
  IconList,
  IconListOrdered,
  IconQuote,
  IconTrash,
} from './icons';

export type SavedContentPayload = {
  contentHtml: string;
  wordCount: number;
  readMinutes: number;
  headings: HtmlHeading[];
  fetchState: string;
  fetchError: string | null;
};

type Props = {
  itemId: string;
  initialHtml: string;
  fontSize?: number;
  lineHeight?: number;
  align?: 'left' | 'justify';
  fontFamily?: string;
  onSaved: (payload: SavedContentPayload) => void;
  onCancel: () => void;
};

type Mode = 'visual' | 'html';

function findScrollableAncestor(from: HTMLElement | null): HTMLElement | null {
  let node = from?.parentElement ?? null;
  while (node) {
    const style = window.getComputedStyle(node);
    const scrollable = style.overflowY === 'auto' || style.overflowY === 'scroll';
    if (scrollable && node.scrollHeight > node.clientHeight + 1) return node;
    node = node.parentElement;
  }
  return null;
}

function readOuterTheme(): 'light' | 'dark' | 'sepia' {
  if (typeof document === 'undefined') return 'light';
  const t = document.documentElement.dataset.theme;
  if (t === 'dark' || t === 'sepia' || t === 'light') return t;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function buildEditorDoc(
  html: string,
  opts: {
    fontSize: number;
    lineHeight: number;
    align: 'left' | 'justify';
    fontFamily?: string;
    theme: 'light' | 'dark' | 'sepia';
  },
): string {
  const safeBody = html.trim().length > 0 ? html : '<p><br></p>';
  return `<!doctype html><html lang="zh-CN" data-theme="${opts.theme}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  :root {
    --pb-font-size: ${opts.fontSize}px;
    --pb-line-height: ${opts.lineHeight};
    --pb-text-align: ${opts.align};
    ${opts.fontFamily ? `--pb-font-family: ${opts.fontFamily};` : ''}
  }
  * { box-sizing: border-box; }
  html {
    height: auto !important;
    overflow: hidden !important;
    margin: 0;
    padding: 0;
    background: transparent;
  }
  body {
    min-height: 360px;
    height: auto !important;
    max-width: 100%;
    overflow: hidden !important;
    margin: 0;
    padding: 16px 18px 36px;
    background: transparent;
    font-family: var(--pb-font-family, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif);
    font-size: var(--pb-font-size, 18px);
    line-height: var(--pb-line-height, 1.85);
    text-align: var(--pb-text-align, left);
    color: #1c1b19;
    word-break: break-word;
    overflow-wrap: anywhere;
    outline: none;
    caret-color: #0f766e;
  }
  body * { max-width: 100%; }
  p { margin: 0 0 1.1em; }
  h1,h2,h3,h4 { line-height: 1.4; margin: 1.4em 0 0.6em; font-weight: 600; }
  h1 { font-size: 1.4em; } h2 { font-size: 1.25em; } h3 { font-size: 1.1em; }
  a { color: #0f766e; }
  img {
    max-width: 100%;
    height: auto;
    display: block;
    margin: 1em auto;
    border-radius: 8px;
    cursor: pointer;
    transition: outline-color 120ms ease, opacity 120ms ease;
  }
  img[data-pb-selected="1"] {
    outline: 3px solid #ef4444;
    outline-offset: 2px;
    opacity: 0.92;
  }
  blockquote { margin: 1.2em 0; padding: 0.4em 1em; border-left: 3px solid #d6d1c7; color: #55524c; }
  pre, code { font-family: ui-monospace, Menlo, monospace; font-size: 0.88em; }
  pre { overflow-x: auto; padding: 12px; background: #f4f2ee; border-radius: 8px; white-space: pre-wrap; }
  table { width: 100%; border-collapse: collapse; font-size: 0.92em; }
  th, td { border: 1px solid #e6e2da; padding: 6px 8px; }
  hr { border: 0; border-top: 1px solid #e6e2da; margin: 1.8em 0; }
  ul, ol { padding-left: 1.5em; }
  section, span { max-width: 100%; }
  [data-theme="dark"] body { color: #edeae4; caret-color: #2dd4bf; }
  [data-theme="dark"] blockquote { border-left-color: #3a3733; color: #a29e96; }
  [data-theme="dark"] pre { background: #24231f; }
  [data-theme="dark"] th, [data-theme="dark"] td { border-color: #3a3733; }
  [data-theme="dark"] hr { border-top-color: #2a2825; }
  [data-theme="dark"] a { color: #2dd4bf; }
  [data-theme="sepia"] body { color: #362e23; }
</style></head><body>${safeBody}</body></html>`;
}

/**
 * 文章正文内联编辑器：
 * - 支持「可视化编辑（所见即所得，保留本地图片与排版）」与「HTML 源码」双模式
 * - 内置「清理空点/空行」「纯化排版」「选中图片一键删除」「快捷键 Ctrl/Cmd+S 保存」
 */
export default function ItemContentEditor({
  itemId,
  initialHtml,
  fontSize = 18,
  lineHeight = 1.85,
  align = 'left',
  fontFamily,
  onSaved,
  onCancel,
}: Props) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const frameCleanupRef = useRef<(() => void) | null>(null);
  const selectedImgRef = useRef<HTMLImageElement | null>(null);
  const undoStackRef = useRef<string[]>([]);

  const [mode, setMode] = useState<Mode>('visual');
  const [visualSeed, setVisualSeed] = useState(initialHtml);
  const [sourceHtml, setSourceHtml] = useState(initialHtml);
  const [hasSelectedImg, setHasSelectedImg] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wordCount, setWordCount] = useState(() => {
    const plain = initialHtml.replace(/<[^>]+>/g, ' ');
    return estimateWordCount(plain);
  });

  const theme = useMemo(() => readOuterTheme(), []);
  const srcDoc = useMemo(
    () => buildEditorDoc(visualSeed, { fontSize, lineHeight, align, fontFamily, theme }),
    [visualSeed, fontSize, lineHeight, align, fontFamily, theme],
  );

  const readCurrentHtml = useCallback((): string => {
    if (mode === 'html') return sourceHtml;
    const body = frameRef.current?.contentDocument?.body;
    if (!body) return sourceHtml;
    return stripEditorArtifacts(body);
  }, [mode, sourceHtml]);

  const syncStatsFromDoc = useCallback((doc: Document | null | undefined) => {
    if (!doc?.body) return;
    setWordCount(estimateWordCount(doc.body.textContent ?? ''));
    const frame = frameRef.current;
    if (frame) {
      const h = Math.ceil(Math.max(380, doc.body.scrollHeight, doc.body.getBoundingClientRect().height));
      frame.style.height = `${h + 36}px`;
    }
  }, []);

  useEffect(() => {
    return () => {
      frameCleanupRef.current?.();
      frameCleanupRef.current = null;
    };
  }, []);

  const pushSnapshot = useCallback((html: string) => {
    const stack = undoStackRef.current;
    if (stack[stack.length - 1] !== html) {
      stack.push(html);
      if (stack.length > 25) stack.shift();
    }
  }, []);

  const clearImgSelection = useCallback(() => {
    if (selectedImgRef.current) {
      selectedImgRef.current.removeAttribute('data-pb-selected');
      selectedImgRef.current = null;
    }
    setHasSelectedImg(false);
  }, []);

  const save = useCallback(async () => {
    if (saving) return;
    const html = readCurrentHtml();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/items/${itemId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ contentHtml: html }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { message?: string };
        setError(data.message ?? `保存失败（HTTP ${res.status}）`);
        return;
      }
      const data = (await res.json()) as Partial<SavedContentPayload>;
      setDirty(false);
      showToast({ message: '正文修改已保存', tone: 'success' });
      onSaved({
        contentHtml: data.contentHtml ?? html,
        wordCount: data.wordCount ?? wordCount,
        readMinutes: data.readMinutes ?? 1,
        headings: data.headings ?? [],
        fetchState: data.fetchState ?? 'done',
        fetchError: data.fetchError ?? null,
      });
    } catch {
      setError('网络请求失败，请稍后重试');
    } finally {
      setSaving(false);
    }
  }, [itemId, onSaved, readCurrentHtml, saving, wordCount]);

  const handleCancel = useCallback(() => {
    if (dirty && !window.confirm('正文有未保存的修改，确定放弃吗？')) {
      return;
    }
    onCancel();
  }, [dirty, onCancel]);

  // 外层快捷键：Ctrl/Cmd+S 保存，Esc 退出编辑
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void save();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleCancel();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [handleCancel, save]);

  const undoAction = useCallback(() => {
    const doc = frameRef.current?.contentDocument;
    if (mode === 'visual' && doc?.body) {
      if (undoStackRef.current.length > 0) {
        const prev = undoStackRef.current.pop();
        if (prev !== undefined) {
          clearImgSelection();
          doc.body.innerHTML = prev;
          setDirty(true);
          syncStatsFromDoc(doc);
          return;
        }
      }
      doc.execCommand('undo');
      syncStatsFromDoc(doc);
    } else if (mode === 'html' && undoStackRef.current.length > 0) {
      const prev = undoStackRef.current.pop();
      if (prev !== undefined) {
        setSourceHtml(prev);
        setDirty(true);
        setWordCount(estimateWordCount(prev.replace(/<[^>]+>/g, ' ')));
      }
    }
  }, [clearImgSelection, mode, syncStatsFromDoc]);

  const onFrameLoad = useCallback(() => {
    frameCleanupRef.current?.();
    frameCleanupRef.current = null;

    const doc = frameRef.current?.contentDocument;
    if (!doc?.body) return;

    doc.body.contentEditable = 'true';
    doc.body.spellcheck = false;
    syncStatsFromDoc(doc);

    const resize = () => syncStatsFromDoc(doc);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    ro?.observe(doc.body);
    if (frameRef.current) ro?.observe(frameRef.current);

    const onInput = () => {
      setDirty(true);
      syncStatsFromDoc(doc);
    };

    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && target.tagName === 'IMG') {
        e.preventDefault();
        if (selectedImgRef.current && selectedImgRef.current !== target) {
          selectedImgRef.current.removeAttribute('data-pb-selected');
        }
        selectedImgRef.current = target as HTMLImageElement;
        target.setAttribute('data-pb-selected', '1');
        setHasSelectedImg(true);
      } else {
        clearImgSelection();
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void save();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        handleCancel();
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedImgRef.current) {
        e.preventDefault();
        pushSnapshot(stripEditorArtifacts(doc.body));
        selectedImgRef.current.remove();
        clearImgSelection();
        setDirty(true);
        syncStatsFromDoc(doc);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey && undoStackRef.current.length > 0) {
        e.preventDefault();
        undoAction();
      }
    };

    const onWheel = (event: WheelEvent) => {
      const frame = frameRef.current;
      if (!frame) return;
      const scroller = findScrollableAncestor(frame);
      if (!scroller) {
        window.scrollBy(0, event.deltaY);
        event.preventDefault();
        return;
      }
      const atTop = scroller.scrollTop <= 0;
      const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1;
      if ((event.deltaY < 0 && atTop) || (event.deltaY > 0 && atBottom)) {
        if (window.scrollY > 0 || window.innerHeight < document.body.scrollHeight) {
          window.scrollBy(0, event.deltaY);
        }
        event.preventDefault();
        return;
      }
      scroller.scrollTop += event.deltaY;
      event.preventDefault();
    };

    doc.body.addEventListener('input', onInput);
    doc.addEventListener('click', onClick);
    doc.addEventListener('keydown', onKeyDown);
    doc.addEventListener('wheel', onWheel, { passive: false });

    frameCleanupRef.current = () => {
      ro?.disconnect();
      doc.body.removeEventListener('input', onInput);
      doc.removeEventListener('click', onClick);
      doc.removeEventListener('keydown', onKeyDown);
      doc.removeEventListener('wheel', onWheel);
    };
  }, [clearImgSelection, handleCancel, pushSnapshot, save, syncStatsFromDoc, undoAction]);

  function execCmd(command: string, value?: string) {
    const doc = frameRef.current?.contentDocument;
    if (!doc?.body) return;
    doc.body.focus();
    doc.execCommand(command, false, value);
    setDirty(true);
    syncStatsFromDoc(doc);
  }

  function insertCodeBlock() {
    const doc = frameRef.current?.contentDocument;
    if (!doc?.body) return;
    doc.body.focus();
    const sel = doc.getSelection()?.toString() || '代码内容';
    const escaped = sel
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    doc.execCommand('insertHTML', false, `<pre><code>${escaped}</code></pre><p><br></p>`);
    setDirty(true);
    syncStatsFromDoc(doc);
  }

  function deleteSelectedImage() {
    const doc = frameRef.current?.contentDocument;
    if (!doc?.body || !selectedImgRef.current) return;
    pushSnapshot(stripEditorArtifacts(doc.body));
    selectedImgRef.current.remove();
    clearImgSelection();
    setDirty(true);
    syncStatsFromDoc(doc);
    showToast({ message: '已删除图片', action: { label: '撤销', onClick: undoAction } });
  }

  function runCleanup() {
    if (mode === 'visual') {
      const doc = frameRef.current?.contentDocument;
      if (!doc?.body) return;
      pushSnapshot(stripEditorArtifacts(doc.body));
      clearImgSelection();
      const stats = cleanupScrapedDom(doc.body);
      const total = stats.removedBullets + stats.removedEmptyBlocks + stats.collapsedBreaks;
      if (total === 0) {
        undoStackRef.current.pop();
        showToast({ message: '未发现多余空圆点或空段落' });
        return;
      }
      setDirty(true);
      syncStatsFromDoc(doc);
      const parts: string[] = [];
      if (stats.removedBullets > 0) parts.push(`${stats.removedBullets} 个空列表项`);
      if (stats.removedEmptyBlocks > 0) parts.push(`${stats.removedEmptyBlocks} 个空段落`);
      if (stats.collapsedBreaks > 0) parts.push(`${stats.collapsedBreaks} 处多余换行`);
      showToast({
        message: `已清理 ${parts.join('、')}`,
        tone: 'success',
        action: { label: '撤销', onClick: undoAction },
      });
      return;
    }

    const parser = new DOMParser();
    const parsed = parser.parseFromString(`<div>${sourceHtml}</div>`, 'text/html');
    const root = parsed.body.firstElementChild as HTMLElement | null;
    if (!root) return;
    pushSnapshot(sourceHtml);
    const stats = cleanupScrapedDom(root);
    const total = stats.removedBullets + stats.removedEmptyBlocks + stats.collapsedBreaks;
    if (total === 0) {
      undoStackRef.current.pop();
      showToast({ message: '未发现多余空圆点或空段落' });
      return;
    }
    const next = root.innerHTML.trim();
    setSourceHtml(next);
    setDirty(true);
    setWordCount(estimateWordCount(root.textContent ?? ''));
    showToast({
      message: `已清理 ${total} 处杂乱空行/空点`,
      tone: 'success',
      action: { label: '撤销', onClick: undoAction },
    });
  }

  function runPurify() {
    if (mode === 'visual') {
      const doc = frameRef.current?.contentDocument;
      if (!doc?.body) return;
      pushSnapshot(stripEditorArtifacts(doc.body));
      clearImgSelection();
      const count = purifyFormattingDom(doc.body);
      if (count === 0) {
        undoStackRef.current.pop();
        showToast({ message: '当前排版已经很干净' });
        return;
      }
      setDirty(true);
      syncStatsFromDoc(doc);
      showToast({
        message: `已清除 ${count} 处杂乱外站样式`,
        tone: 'success',
        action: { label: '撤销', onClick: undoAction },
      });
      return;
    }

    const parser = new DOMParser();
    const parsed = parser.parseFromString(`<div>${sourceHtml}</div>`, 'text/html');
    const root = parsed.body.firstElementChild as HTMLElement | null;
    if (!root) return;
    pushSnapshot(sourceHtml);
    const count = purifyFormattingDom(root);
    if (count === 0) {
      undoStackRef.current.pop();
      showToast({ message: '当前排版已经很干净' });
      return;
    }
    setSourceHtml(root.innerHTML.trim());
    setDirty(true);
    showToast({
      message: `已清除 ${count} 处杂乱外站样式`,
      tone: 'success',
      action: { label: '撤销', onClick: undoAction },
    });
  }

  function switchMode(next: Mode) {
    if (next === mode) return;
    clearImgSelection();
    if (next === 'html') {
      const html = readCurrentHtml();
      setSourceHtml(html);
      setMode('html');
    } else {
      setVisualSeed(sourceHtml);
      setMode('visual');
    }
  }

  const keepSelection = (e: React.MouseEvent) => e.preventDefault();

  return (
    <div className="content-editor">
      <div className="content-editor-bar" role="toolbar" aria-label="正文编辑工具栏">
        <div className="content-editor-row">
          <div className="content-editor-modes" role="tablist" aria-label="编辑模式">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'visual'}
              className={`ce-mode-btn${mode === 'visual' ? ' is-active' : ''}`}
              onClick={() => switchMode('visual')}
            >
              可视化编辑
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'html'}
              className={`ce-mode-btn${mode === 'html' ? ' is-active' : ''}`}
              onClick={() => switchMode('html')}
            >
              HTML 源码
            </button>
          </div>

          <div className="content-editor-smart">
            <button
              type="button"
              className="ce-pill-btn"
              onMouseDown={keepSelection}
              onClick={runCleanup}
              title="自动删除公众号代码块空圆点、空列表项、空段落与多余换行"
            >
              清理空点/空行
            </button>
            <button
              type="button"
              className="ce-pill-btn"
              onMouseDown={keepSelection}
              onClick={runPurify}
              title="剥离原站杂乱字号、颜色与内联样式，统一为纯净阅读排版"
            >
              纯化排版
            </button>
          </div>

          <div className="content-editor-actions">
            <span className="ce-meta">
              {wordCount} 字{dirty ? ' · 未保存' : ''}
            </span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={handleCancel} disabled={saving}>
              取消
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => void save()}
              disabled={saving}
              title="保存正文（Ctrl/Cmd+S）"
            >
              {saving ? '保存中…' : '保存正文'}
            </button>
          </div>
        </div>

        {mode === 'visual' ? (
          <div className="content-editor-fmt">
            <button type="button" className="ce-btn" onMouseDown={keepSelection} onClick={undoAction} title="撤销（Ctrl+Z）">
              ↶
            </button>
            <button
              type="button"
              className="ce-btn"
              onMouseDown={keepSelection}
              onClick={() => execCmd('redo')}
              title="重做"
            >
              ↷
            </button>
            <span className="ce-sep" aria-hidden />
            <button
              type="button"
              className="ce-btn"
              onMouseDown={keepSelection}
              onClick={() => execCmd('formatBlock', 'P')}
              title="正文段落"
            >
              P
            </button>
            <button
              type="button"
              className="ce-btn"
              onMouseDown={keepSelection}
              onClick={() => execCmd('formatBlock', 'H2')}
              title="二级标题"
            >
              H2
            </button>
            <button
              type="button"
              className="ce-btn"
              onMouseDown={keepSelection}
              onClick={() => execCmd('formatBlock', 'H3')}
              title="三级标题"
            >
              H3
            </button>
            <span className="ce-sep" aria-hidden />
            <button
              type="button"
              className="ce-btn"
              onMouseDown={keepSelection}
              onClick={() => execCmd('bold')}
              title="加粗"
              aria-label="加粗"
            >
              <IconBold width={14} height={14} />
            </button>
            <button
              type="button"
              className="ce-btn"
              onMouseDown={keepSelection}
              onClick={() => execCmd('italic')}
              title="斜体"
              aria-label="斜体"
            >
              <IconItalic width={14} height={14} />
            </button>
            <button
              type="button"
              className="ce-btn"
              onMouseDown={keepSelection}
              onClick={() => execCmd('formatBlock', 'BLOCKQUOTE')}
              title="引用"
              aria-label="引用"
            >
              <IconQuote width={14} height={14} />
            </button>
            <button
              type="button"
              className="ce-btn"
              onMouseDown={keepSelection}
              onClick={insertCodeBlock}
              title="代码块"
              aria-label="代码块"
            >
              <IconCode width={14} height={14} />
            </button>
            <button
              type="button"
              className="ce-btn"
              onMouseDown={keepSelection}
              onClick={() => execCmd('insertUnorderedList')}
              title="无序列表"
              aria-label="无序列表"
            >
              <IconList width={14} height={14} />
            </button>
            <button
              type="button"
              className="ce-btn"
              onMouseDown={keepSelection}
              onClick={() => execCmd('insertOrderedList')}
              title="有序列表"
              aria-label="有序列表"
            >
              <IconListOrdered width={14} height={14} />
            </button>
            <button
              type="button"
              className="ce-btn ce-btn-wide"
              onMouseDown={keepSelection}
              onClick={() => execCmd('removeFormat')}
              title="清除所选文字格式"
            >
              清格式
            </button>
            {hasSelectedImg ? (
              <button
                type="button"
                className="ce-pill-btn is-danger"
                onMouseDown={keepSelection}
                onClick={deleteSelectedImage}
              >
                <IconTrash width={13} height={13} />
                <span>删除选中图片</span>
              </button>
            ) : null}
          </div>
        ) : null}

        <div className="content-editor-tip">
          {mode === 'visual'
            ? '直接选中杂乱内容按 Delete 删除，单击图片可选中删除；Ctrl/Cmd+S 快速保存。'
            : 'HTML 源码模式：适合精确删改复杂嵌套标签；保存时自动清洗脚本并重算字数与目录。'}
        </div>

        {error ? (
          <p className="form-error" role="alert" style={{ margin: '6px 0 0' }}>
            {error}
          </p>
        ) : null}
      </div>

      {mode === 'visual' ? (
        <div className="content-editor-surface">
          <iframe
            ref={frameRef}
            className="reader-frame content-editor-frame"
            sandbox="allow-same-origin"
            scrolling="no"
            srcDoc={srcDoc}
            onLoad={onFrameLoad}
            title="正文可视化编辑"
          />
        </div>
      ) : (
        <textarea
          className="content-editor-source"
          value={sourceHtml}
          onChange={(e) => {
            setSourceHtml(e.target.value);
            setDirty(true);
            setWordCount(estimateWordCount(e.target.value.replace(/<[^>]+>/g, ' ')));
          }}
          spellCheck={false}
          aria-label="文章 HTML 源码"
        />
      )}
    </div>
  );
}
