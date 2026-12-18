'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { locateHighlights, type HighlightAnchor } from '@pb/core/highlight';
import { enhanceCodeBlocksInContainer } from '@/lib/codeBlockEnhance';
import { triggerNativeHaptic } from '@/lib/nativeBridge';
import { showToast } from '@/lib/toast';
import {
  buildTextIndex,
  readSelection,
  recolorHighlight,
  unwrapHighlight,
  wrapRange,
  type SelectionInfo,
} from '@/lib/highlightDom';

type HighlightColor = 'yellow' | 'green' | 'blue' | 'pink';

const HL_COLORS: { id: HighlightColor; label: string; hex: string }[] = [
  { id: 'yellow', label: '黄', hex: '#facc15' },
  { id: 'green', label: '绿', hex: '#4ade80' },
  { id: 'blue', label: '蓝', hex: '#60a5fa' },
  { id: 'pink', label: '粉', hex: '#f472b6' },
];

type ReaderHighlight = HighlightAnchor & { color?: string; note?: string | null };

type Lightbox = {
  displaySrc: string;
  sourceSrc?: string;
  width?: number;
  height?: number;
};

/**
 * 从 iframe 往上找最近的「真正可滚动」的祖先。
 * 只认 overflow-y: auto/scroll **且** 内容确实超出可视区的元素，
 * 否则会误抓到那些设了 overflow 但并没滚动的包装层。
 */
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

type Props = {
  html: string;
  /** 正文基准字号（px） */
  fontSize?: number;
  /** 行高倍率 */
  lineHeight?: number;
  /** 对齐方式；默认左对齐 */
  align?: 'left' | 'justify';
  /** 字体栈（CSS font-family 值） */
  fontFamily?: string;
  /** 条目 id；不传就不启用高亮 */
  itemId?: string;
  /** 已有高亮（服务端取来的） */
  highlights?: ReaderHighlight[];
  /**
   * 正文加载完成（iframe onLoad 且高度已算过）。
   * 阅读进度恢复要靠它：在这之前 scrollHeight 还没撑开，scrollTo 会落错位置。
   */
  onReady?: () => void;
};

/**
 * 阅读页正文渲染（SPEC §8.1 / §8.2）
 *
 * - iframe srcdoc：彻底隔离原站样式，避免公众号的 CSS 污染我们的界面
 * - sandbox="allow-same-origin"：不给 allow-scripts，所以正文里的脚本无法执行；
 *   但同源能让父页面给图片绑点击事件、并让图片请求带上登录 cookie
 * - 点图片 → 全屏 lightbox → 下侧「预览原图」按需回源（ADR-013）
 *
 * 字号/行高通过**直接改 iframe 文档的 CSS 变量**来生效，而不是重建 srcDoc ——
 * 重建会让 iframe 重新加载，阅读位置和图片都得重来。
 *
 * 高亮同理：mark 是父页面往 iframe 文档里插的，不重载 iframe。
 * 这样选中、保存、显示三步都不会打断阅读位置。
 */
export default function ReaderFrame({
  html,
  fontSize = 18,
  lineHeight = 1.85,
  align = 'left',
  fontFamily,
  itemId,
  highlights,
  onReady,
}: Props) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const frameCleanupRef = useRef<(() => void) | null>(null);

  /**
   * srcDoc 必须稳定：只在正文变化时重建。
   * 否则 React 每次 render 都重设 srcdoc → iframe 重载 →
   * 字号/字体/对齐全部失效（实测过）。
   */
  const srcDoc = useMemo(
    () => buildDoc(html, { fontSize, lineHeight, align, fontFamily }),
    [html, fontSize, lineHeight, align, fontFamily],
  );
  const [box, setBox] = useState<Lightbox | null>(null);
  const [sourceShown, setSourceShown] = useState(false);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [sourceError, setSourceError] = useState<string | null>(null);

  /** 当前选区（决定是否显示"保存高亮"） */
  const [selection, setSelection] = useState<SelectionInfo | null>(null);
  /** 本地已知的高亮（保存后立即生效，不等刷新） */
  const knownRef = useRef<ReaderHighlight[]>(highlights ?? []);
  const [saving, setSaving] = useState(false);
  const [pickColor, setPickColor] = useState<HighlightColor>('yellow');
  const [noteDraft, setNoteDraft] = useState('');
  const [noteOpen, setNoteOpen] = useState(false);
  const [activeMark, setActiveMark] = useState<string | null>(null);
  const [editNote, setEditNote] = useState('');
  const [hint, setHint] = useState<string | null>(null);

  const syncFrameHeight = useCallback((doc: Document | null | undefined) => {
    const frame = frameRef.current;
    if (!frame || !doc?.body) return;
    const h = Math.ceil(Math.max(doc.body.scrollHeight, doc.body.getBoundingClientRect().height));
    if (h > 0) frame.style.height = `${h + 24}px`;
  }, []);

  /**
   * 把排版偏好写进 iframe 的 CSS 变量。
   *
   * 为什么不重建 srcDoc：重建会让 iframe 重新加载，
   * 阅读位置、图片、以及已插入的高亮全都没了。
   */
  const applyPrefs = useCallback(
    (doc: Document | null | undefined) => {
      const root = doc?.documentElement;
      if (!root) return;
      root.style.setProperty('--pb-font-size', `${fontSize}px`);
      root.style.setProperty('--pb-line-height', String(lineHeight));
      root.style.setProperty('--pb-text-align', align);
      if (fontFamily) root.style.setProperty('--pb-font-family', fontFamily);
      requestAnimationFrame(() => syncFrameHeight(doc));
    },
    [fontSize, lineHeight, align, fontFamily, syncFrameHeight],
  );

  useEffect(() => {
    applyPrefs(frameRef.current?.contentDocument);
  }, [applyPrefs]);

  useEffect(() => {
    return () => {
      frameCleanupRef.current?.();
      frameCleanupRef.current = null;
    };
  }, []);

  const onFrameLoad = useCallback(() => {
    frameCleanupRef.current?.();
    frameCleanupRef.current = null;

    const doc = frameRef.current?.contentDocument;
    if (!doc) return;

    // 首次加载后要再设一次（srcDoc 的新文档没有继承父页面的变量）
    applyPrefs(doc);

    // iframe 里没有脚本，所以高度由父页面算：内容多高、框就多高，
    // 彻底避免 iframe 内部再出现第二条嵌套滚动条
    const resize = () => syncFrameHeight(doc);
    resize();
    requestAnimationFrame(resize);
    void doc.fonts?.ready?.then(resize).catch(() => undefined);
    // 高度算完才算"正文就绪"：阅读进度恢复要等这一刻
    onReady?.();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(resize);
      if (doc.body) ro.observe(doc.body);
      if (frameRef.current) ro.observe(frameRef.current);
    }

    /**
     * 滚轮转发（这是"有滚动条但滚轮不管用"的解法）
     *
     * iframe 是独立的浏览上下文：鼠标停在正文上时，滚轮事件进的是
     * iframe 自己的文档。而我们把 iframe 撑成了内容全高、它内部没有可滚动
     * 区域，于是事件滚不动任何东西，也不会冒泡到外层容器。
     *
     * 所以这里接管 iframe 内的 wheel，手动滚最近的可滚动祖先
     * （右栏 = .pane-reader-body；独立阅读页没有可滚祖先 → 滚窗口）。
     */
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
      const atBottom =
        scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1;

      // 到顶/到底就不再拦，把剩下的滚动交给页面（或干脆不动）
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

    // 必须 passive:false，否则 preventDefault 无效
    doc.addEventListener('wheel', onWheel, { passive: false });

    doc.querySelectorAll('img').forEach((img) => {
      img.addEventListener('load', resize);
      img.addEventListener('error', resize);
      img.style.cursor = 'zoom-in';
      if (img.dataset.pbBound === '1') return;
      img.dataset.pbBound = '1';
      img.addEventListener('click', (event) => {
        event.preventDefault();
        const w = Number(img.getAttribute('width')) || undefined;
        const h = Number(img.getAttribute('height')) || undefined;
        setBox({
          displaySrc: img.getAttribute('src') ?? '',
          sourceSrc: img.getAttribute('data-source') ?? undefined,
          width: w,
          height: h,
        });
        setSourceShown(false);
        setSourceError(null);
        setSourceLoading(false);
      });
    });

    /* ── 高亮 ─────────────────────────────────────────── */

    // 1) 把已有高亮包成 <mark>。定位失败的不标，也不报错
    //    （正文改版、来源页面变化都可能导致对不上，这不是错误状态）
    applyKnownHighlights(doc);

    // 1b) 在高亮定位完成后，把所有 <pre> 升级为暗色 IDE 代码卡片（含语言徽标、行号与一键「复制代码」）
    if (doc.body) {
      const enhancedCount = enhanceCodeBlocksInContainer(doc, doc.body, (ok) => {
        if (ok) {
          triggerNativeHaptic('success');
          showToast({ message: '代码已复制到剪贴板', tone: 'success' });
        } else {
          showToast({ message: '复制失败，请手动选中复制', tone: 'danger' });
        }
      });
      if (enhancedCount > 0) {
        requestAnimationFrame(resize);
      }
    }

    // 2) 选区变化 → 决定要不要显示"保存高亮"
    const onSelectionChange = () => {
      if (!doc.body) return;
      if (!itemId) return;
      const index = buildTextIndex(doc.body);
      const info = readSelection(doc, index);
      setSelection(info);
    };
    doc.addEventListener('selectionchange', onSelectionChange);

    // 3) 点已有的 mark → 显示删除按钮
    const onMarkClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const mark = target?.closest?.('mark[data-hl]') as HTMLElement | null;
      if (!mark) {
        setActiveMark(null);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      setActiveMark(mark.getAttribute('data-hl'));
    };
    doc.addEventListener('click', onMarkClick);

    frameCleanupRef.current = () => {
      ro?.disconnect();
      doc.removeEventListener('wheel', onWheel);
      doc.removeEventListener('selectionchange', onSelectionChange);
      doc.removeEventListener('click', onMarkClick);
    };
  }, [applyPrefs, itemId, onReady, syncFrameHeight]);

  const close = useCallback(() => {
    setBox(null);
    setSourceShown(false);
    setSourceError(null);
  }, []);

  useEffect(() => {
    if (!box) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [box, close]);

  function previewSource() {
    if (!box?.sourceSrc) return;
    setSourceLoading(true);
    setSourceError(null);
    setSourceShown(true);
  }

  /* ── 高亮：应用 / 保存 / 删除 ─────────────────────── */

  /**
   * 文末清单发来的两个事件：
   *   pb:hl-scroll  滚到某条 mark 并闪一下
   *   pb:hl-removed 该条已在清单里删掉，正文同步拆掉 mark
   */
  useEffect(() => {
    const onScroll = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      const doc = frameRef.current?.contentDocument;
      const mark = doc?.querySelector(`mark[data-hl="${id}"]`);
      if (!mark) {
        setHint('这条高亮在正文里找不到位置了（正文可能已更新）');
        setTimeout(() => setHint(null), 2600);
        return;
      }
      mark.scrollIntoView({ behavior: 'smooth', block: 'center' });
      mark.animate?.(
        [{ background: 'rgba(250, 204, 21, 0.9)' }, { background: 'rgba(250, 204, 21, 0.35)' }],
        { duration: 900, easing: 'ease-out' },
      );
    };

    const onRemoved = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      const doc = frameRef.current?.contentDocument;
      if (doc) unwrapHighlight(doc, id);
      knownRef.current = knownRef.current.filter((h) => h.id !== id);
    };

    const onUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ id: string; color?: string; note?: string | null }>).detail;
      if (!detail?.id) return;
      knownRef.current = knownRef.current.map((h) =>
        h.id === detail.id
          ? {
              ...h,
              color: detail.color ?? h.color,
              note: detail.note !== undefined ? detail.note : h.note,
            }
          : h,
      );
      const doc = frameRef.current?.contentDocument;
      if (doc && detail.color) recolorHighlight(doc, detail.id, detail.color);
    };

    const onTocScroll = (event: Event) => {
      const headingId = (event as CustomEvent<string>).detail;
      const doc = frameRef.current?.contentDocument;
      const target = doc?.getElementById(headingId);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    };

    window.addEventListener('pb:hl-scroll', onScroll);
    window.addEventListener('pb:hl-removed', onRemoved);
    window.addEventListener('pb:hl-updated', onUpdated);
    window.addEventListener('pb:toc-scroll', onTocScroll);
    return () => {
      window.removeEventListener('pb:hl-scroll', onScroll);
      window.removeEventListener('pb:hl-removed', onRemoved);
      window.removeEventListener('pb:hl-updated', onUpdated);
      window.removeEventListener('pb:toc-scroll', onTocScroll);
    };
  }, []);

  /**
   * 把已知高亮包成 mark。
   *
   * 定位失败的直接跳过 —— 正文改版、来源页面变化都可能让引文对不上，
   * 这不是错误状态，标错位置才是（所以宁可少标）。
   */
  const applyKnownHighlights = useCallback((doc: Document) => {
    if (!doc.body || knownRef.current.length === 0) return;
    const index = buildTextIndex(doc.body);
    const { ranges } = locateHighlights(index.text, knownRef.current);
    const colorById = new Map(knownRef.current.map((h) => [h.id, h.color ?? 'yellow']));
    for (const range of ranges) {
      wrapRange(doc, doc.body, range.id, range.start, range.end, colorById.get(range.id) ?? 'yellow');
    }
  }, []);

  const saveSelection = useCallback(
    async (colorOverride?: HighlightColor) => {
      const doc = frameRef.current?.contentDocument;
      if (!doc?.body || !itemId || !selection || saving) return;

      const color = colorOverride ?? pickColor;
      setSaving(true);
      try {
        const res = await fetch(`/api/v1/items/${itemId}/highlights`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            quote: selection.quote,
            prefix: selection.prefix,
            suffix: selection.suffix,
            offset: selection.offset,
            color,
            note: noteDraft.trim() || null,
          }),
        });

        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { message?: string };
          setHint(data.message ?? '保存失败');
          return;
        }

        const row = (await res.json()) as ReaderHighlight & { createdAt?: string };
        knownRef.current = [row, ...knownRef.current];
        wrapRange(
          doc,
          doc.body,
          row.id,
          selection.offset,
          selection.offset + selection.quote.length,
          row.color ?? color,
        );
        window.dispatchEvent(new CustomEvent('pb:hl-created', { detail: row }));

        // 清掉选区，免得按钮一直挂着
        doc.getSelection()?.removeAllRanges();
        setSelection(null);
        setNoteDraft('');
        setNoteOpen(false);
        setHint('已保存高亮');
        setTimeout(() => setHint(null), 1600);
      } catch {
        setHint('网络异常，保存失败');
      } finally {
        setSaving(false);
      }
    },
    [itemId, noteDraft, pickColor, saving, selection],
  );

  const updateActiveHighlight = useCallback(
    async (id: string, patch: { color?: HighlightColor; note?: string | null }) => {
      const doc = frameRef.current?.contentDocument;
      try {
        const res = await fetch(`/api/v1/highlights/${id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(patch),
        });
        if (!res.ok) {
          setHint('更新失败');
          return;
        }
        const updated = (await res.json()) as ReaderHighlight;
        knownRef.current = knownRef.current.map((h) => (h.id === id ? { ...h, ...updated } : h));
        if (doc && patch.color) recolorHighlight(doc, id, patch.color);
        window.dispatchEvent(new CustomEvent('pb:hl-updated', { detail: updated }));
        setHint('已更新标注');
        setTimeout(() => setHint(null), 1400);
      } catch {
        setHint('网络异常，更新失败');
      }
    },
    [],
  );

  useEffect(() => {
    if (!activeMark) return;
    const found = knownRef.current.find((h) => h.id === activeMark);
    setEditNote(found?.note ?? '');
  }, [activeMark]);

  const removeHighlight = useCallback(async (id: string) => {
    const doc = frameRef.current?.contentDocument;
    try {
      const res = await fetch(`/api/v1/highlights/${id}`, { method: 'DELETE' });
      if (!res.ok) {
        setHint('删除失败');
        return;
      }
      knownRef.current = knownRef.current.filter((h) => h.id !== id);
      if (doc) unwrapHighlight(doc, id);
      setActiveMark(null);
      setHint('已删除高亮');
      setTimeout(() => setHint(null), 1600);
    } catch {
      setHint('网络异常，删除失败');
    }
  }, []);

  /**
   * 浮动按钮的位置。
   *
   * iframe 被撑成了内容全高、内部不滚动，所以选区在 iframe 视口里的坐标
   * 加上 iframe 在页面里的位置，就是父页面的绝对坐标。
   */
  const anchorPos = (() => {
    if (!selection) return null;
    const frame = frameRef.current;
    if (!frame) return null;
    const box = frame.getBoundingClientRect();
    // 右栏和独立页都可能滚动，统一换算成视口坐标
    const top = box.top + selection.rect.top;
    const left = box.left + selection.rect.left;
    const vh = window.innerHeight || 800;
    const vw = window.innerWidth || 1200;
    return {
      top: Math.max(8, Math.min(top + selection.rect.height + 10, vh - 56)),
      left: Math.max(8, Math.min(left, vw - 180)),
    };
  })();

  return (
    <>
      <iframe
        ref={frameRef}
        className="reader-frame"
        sandbox="allow-same-origin"
        scrolling="no"
        srcDoc={srcDoc}
        onLoad={onFrameLoad}
        title="正文"
      />

      {anchorPos && selection ? (
        <div
          className="hl-popover"
          style={{ top: anchorPos.top, left: anchorPos.left }}
          onMouseDown={(e) => {
            if ((e.target as HTMLElement).tagName !== 'INPUT') e.preventDefault();
          }}
        >
          <div className="hl-popover-row">
            {HL_COLORS.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`hl-dot${pickColor === c.id ? ' is-on' : ''}`}
                style={{ background: c.hex }}
                title={`${c.label}色高亮`}
                aria-label={`${c.label}色高亮`}
                disabled={saving}
                onClick={() => {
                  setPickColor(c.id);
                  if (!noteOpen) void saveSelection(c.id);
                }}
              />
            ))}
            <button
              type="button"
              className={`btn btn-ghost btn-sm${noteOpen ? ' is-active' : ''}`}
              onClick={() => setNoteOpen((v) => !v)}
              disabled={saving}
            >
              写批注
            </button>
          </div>
          {noteOpen ? (
            <div className="hl-note-row">
              <input
                type="text"
                className="input hl-note-input"
                placeholder="写下你的想法…"
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void saveSelection();
                }}
                autoFocus
              />
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void saveSelection()}
                disabled={saving}
              >
                {saving ? '保存中…' : '保存'}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {activeMark ? (
        <div className="hl-bar" role="toolbar">
          <div className="hl-popover-row">
            {HL_COLORS.map((c) => (
              <button
                key={c.id}
                type="button"
                className="hl-dot"
                style={{ background: c.hex }}
                title={`切换为${c.label}色`}
                aria-label={`切换为${c.label}色`}
                onClick={() => void updateActiveHighlight(activeMark, { color: c.id })}
              />
            ))}
          </div>
          <input
            type="text"
            className="input hl-note-input"
            placeholder="添加或修改批注…"
            value={editNote}
            onChange={(e) => setEditNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                void updateActiveHighlight(activeMark, { note: editNote });
              }
            }}
          />
          <button
            className="btn btn-primary btn-sm"
            type="button"
            onClick={() => void updateActiveHighlight(activeMark, { note: editNote })}
          >
            存批注
          </button>
          <button className="btn btn-sm" type="button" onClick={() => void removeHighlight(activeMark)}>
            删除
          </button>
          <button className="btn btn-ghost btn-sm" type="button" onClick={() => setActiveMark(null)}>
            关闭
          </button>
        </div>
      ) : null}

      {hint ? <div className="hl-toast">{hint}</div> : null}

      {box ? (
        <div className="lightbox" role="dialog" aria-modal="true" onClick={close}>
          <div className="lightbox-inner" onClick={(e) => e.stopPropagation()}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              className="lightbox-img"
              src={sourceShown && box.sourceSrc ? box.sourceSrc : box.displaySrc}
              alt=""
              onLoad={() => setSourceLoading(false)}
              onError={() => {
                setSourceLoading(false);
                if (sourceShown) setSourceError('原图已不可获取（原文可能已删除）');
              }}
            />

            <div className="lightbox-bar">
              {box.sourceSrc ? (
                <button
                  className="btn"
                  type="button"
                  onClick={previewSource}
                  disabled={sourceLoading || (sourceShown && !sourceError)}
                >
                  {sourceLoading ? '正在获取原图…' : sourceShown && !sourceError ? '已是原图' : '预览原图'}
                </button>
              ) : (
                <span className="subtle" style={{ fontSize: 12 }}>
                  这张图没有可回源的原始地址
                </span>
              )}
              <button className="btn btn-ghost" type="button" onClick={close}>
                关闭
              </button>
            </div>

            {sourceError ? (
              <div className="lightbox-error" role="status">
                {sourceError}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}

/**
 * 正文外壳：只放排版相关的 CSS，不含任何脚本。
 *
 * 偏好**直接内联**进 <style>，而不是事后改 CSS 变量 ——
 * 因为 srcdoc 一旦重设（React 重渲染），iframe 会重新加载，
 * 之前通过 contentDocument 设的变量全丢。
 */
type DocPrefs = {
  fontSize: number;
  lineHeight: number;
  align: 'left' | 'justify';
  fontFamily?: string;
};

function buildDoc(html: string, prefs: DocPrefs): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  :root {
    color-scheme: light dark;
    --pb-font-size: ${prefs.fontSize}px;
    --pb-line-height: ${prefs.lineHeight};
    --pb-text-align: ${prefs.align};
    ${prefs.fontFamily ? `--pb-font-family: ${prefs.fontFamily};` : ''}
  }
  * { box-sizing: border-box; }
  html {
    height: auto !important;
    overflow: hidden !important;
  }
  body {
    margin: 0;
    padding: 0;
    height: auto !important;
    max-width: 100%;
    overflow: hidden !important;
    font-family: var(--pb-font-family, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif);
    font-size: var(--pb-font-size, 18px);
    line-height: var(--pb-line-height, 1.85);
    text-align: var(--pb-text-align, left);
    color: #1c1b19;
    background: transparent;
    word-break: break-word;
    overflow-wrap: anywhere;
  }
  body * { max-width: 100%; }
  p { margin: 0 0 1.1em; }
  h1,h2,h3,h4 { line-height: 1.4; margin: 1.6em 0 0.6em; font-weight: 600; }
  h1 { font-size: 1.4em; } h2 { font-size: 1.25em; } h3 { font-size: 1.1em; }
  a { color: #0f766e; }
  img { max-width: 100% !important; height: auto; display: block; margin: 1em auto; border-radius: 8px; }
  blockquote { margin: 1.2em 0; padding: 0.4em 1em; border-left: 3px solid #d6d1c7; color: #55524c; }
  pre, code {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
    font-size: 0.88em;
  }
  :not(pre) > code {
    padding: 0.14em 0.42em;
    margin: 0 0.12em;
    border-radius: 5px;
    background: rgba(180, 35, 82, 0.08);
    color: #b42352;
    font-size: 0.86em;
    word-break: break-word;
  }
  pre {
    max-width: 100%;
    overflow-x: auto;
    padding: 14px 16px;
    margin: 1.1em 0;
    background: #1e232a;
    color: #e6edf3;
    border-radius: 10px;
    line-height: 1.65;
    white-space: pre !important;
    word-break: normal !important;
    overflow-wrap: normal !important;
    tab-size: 4;
  }
  pre code {
    background: transparent !important;
    color: inherit !important;
    padding: 0 !important;
    margin: 0 !important;
    border-radius: 0 !important;
    font-size: 1em;
    line-height: inherit;
    white-space: pre !important;
    word-break: normal !important;
    overflow-wrap: normal !important;
    display: block;
  }
  .pb-code-block {
    margin: 1.25em 0;
    border-radius: 12px;
    border: 1px solid #2d333b;
    background: #1e232a;
    box-shadow: 0 4px 14px rgba(15, 23, 42, 0.14);
    overflow: hidden;
  }
  .pb-code-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 12px;
    background: #161b22;
    border-bottom: 1px solid #2d333b;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
    user-select: none;
  }
  .pb-code-meta {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .pb-code-dots {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .pb-code-dots i {
    display: inline-block;
    width: 9px;
    height: 9px;
    border-radius: 999px;
    background: #484f58;
  }
  .pb-code-dots i:nth-child(1) { background: #ff5f56; }
  .pb-code-dots i:nth-child(2) { background: #ffbd2e; }
  .pb-code-dots i:nth-child(3) { background: #27c93f; }
  .pb-code-lang {
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.03em;
    color: #c9d1d9;
  }
  .pb-code-count {
    font-size: 11px;
    color: #8b949e;
  }
  .pb-code-copy {
    appearance: none;
    border: 1px solid rgba(240, 246, 252, 0.16);
    border-radius: 7px;
    background: rgba(240, 246, 252, 0.08);
    color: #e6edf3;
    font-size: 12px;
    font-weight: 500;
    line-height: 1;
    padding: 5px 10px;
    cursor: pointer;
    transition: background 140ms ease, border-color 140ms ease, color 140ms ease;
  }
  .pb-code-copy:hover {
    background: rgba(240, 246, 252, 0.16);
    border-color: rgba(240, 246, 252, 0.3);
  }
  .pb-code-copy.is-copied {
    background: rgba(34, 197, 94, 0.18);
    border-color: rgba(34, 197, 94, 0.55);
    color: #4ade80;
  }
  .pb-code-body {
    display: flex;
    align-items: stretch;
    overflow: hidden;
  }
  .pb-code-lines {
    flex: none;
    padding: 14px 10px 14px 12px;
    border-right: 1px solid rgba(240, 246, 252, 0.08);
    background: rgba(0, 0, 0, 0.16);
    color: #6e7681;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 0.88em;
    line-height: 1.65;
    text-align: right;
    white-space: pre;
    user-select: none;
    -webkit-user-select: none;
  }
  .pb-code-body pre {
    flex: 1;
    min-width: 0;
    margin: 0;
    border-radius: 0;
    background: transparent;
  }
  table { display: block; max-width: 100%; overflow-x: auto; border-collapse: collapse; font-size: 0.92em; }
  th, td { border: 1px solid #e6e2da; padding: 6px 8px; }
  hr { border: 0; border-top: 1px solid #e6e2da; margin: 2em 0; }
  section, span, div, figure { max-width: 100%; }
  ::selection { background: rgba(15, 118, 110, 0.18); }
  /* 多色高亮：底色 + 细下划线，深浅主题都清晰 */
  mark.pb-hl {
    background: rgba(250, 204, 21, 0.35);
    color: inherit;
    border-bottom: 2px solid rgba(234, 179, 8, 0.78);
    border-radius: 2px;
    padding: 0 1px;
    cursor: pointer;
    transition: background 120ms ease;
  }
  mark.pb-hl[data-hl-color="green"] {
    background: rgba(74, 222, 128, 0.28);
    border-bottom-color: rgba(22, 163, 74, 0.75);
  }
  mark.pb-hl[data-hl-color="blue"] {
    background: rgba(96, 165, 250, 0.26);
    border-bottom-color: rgba(37, 99, 235, 0.75);
  }
  mark.pb-hl[data-hl-color="pink"] {
    background: rgba(244, 114, 182, 0.26);
    border-bottom-color: rgba(219, 39, 119, 0.75);
  }
  mark.pb-hl:hover { filter: brightness(0.95); }
  @media (prefers-color-scheme: dark) {
    body { color: #edeae4; }
    blockquote { border-left-color: #3a3733; color: #a29e96; }
    :not(pre) > code { background: rgba(244, 114, 182, 0.14); color: #f472b6; }
    pre { background: #161b22; }
    .pb-code-block { border-color: #30363d; background: #161b22; }
    .pb-code-head { background: #0d1117; border-bottom-color: #30363d; }
    th, td { border-color: #3a3733; }
    hr { border-top-color: #2a2825; }
    a { color: #2dd4bf; }
    ::selection { background: rgba(45, 212, 191, 0.25); }
    mark.pb-hl {
      background: rgba(250, 204, 21, 0.22);
      border-bottom-color: rgba(250, 204, 21, 0.55);
    }
    mark.pb-hl[data-hl-color="green"] {
      background: rgba(74, 222, 128, 0.2);
      border-bottom-color: rgba(74, 222, 128, 0.55);
    }
    mark.pb-hl[data-hl-color="blue"] {
      background: rgba(96, 165, 250, 0.22);
      border-bottom-color: rgba(96, 165, 250, 0.55);
    }
    mark.pb-hl[data-hl-color="pink"] {
      background: rgba(244, 114, 182, 0.22);
      border-bottom-color: rgba(244, 114, 182, 0.55);
    }
    mark.pb-hl:hover { filter: brightness(1.15); }
  }
</style></head><body>${html}</body></html>`;
}
