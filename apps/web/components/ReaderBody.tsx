'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { HighlightAnchor } from '@pb/core/highlight';
import ItemContentEditor from './ItemContentEditor';
import ReaderFrame from './ReaderFrame';
import ReaderSettings from './ReaderSettings';
import { useReadingProgress } from '@/lib/useReadingProgress';
import { DEFAULT_PREFS, FONT_STEPS, fontStackOf, loadPrefs, savePrefs } from '@/lib/readerPrefs';
import type { ReaderPrefs } from '@/lib/readerPrefs';


type Props = {
  itemId: string;
  html: string;
  prevId: string | null;
  nextId: string | null;
  prevTitle: string | null;
  nextTitle: string | null;
  /** 原文链接（速记为 null） */
  sourceUrl: string | null;
  /** 已有高亮（服务端取来） */
  highlights?: HighlightAnchor[];
  /** 服务端存下来的阅读进度 0~1（跨设备同步） */
  initialProgress?: number;
  /** 是否已有视频/PDF 附件（无正文且无附件时才显示空提示） */
  hasMedia?: boolean;
};

/**
 * 阅读页的交互层：排版偏好 + 阅读进度 + 键盘。
 *
 * 键盘（不用改任何服务端逻辑）：
 *   J / K      下一篇 / 上一篇
 *   + / -      字号增减
 *   E          归档并返回列表
 *   O          新窗口打开原文
 *
 * 进度条按父页面滚动算 —— 正文 iframe 被撑成内容全高，滚动的是外层窗口。
 */
export default function ReaderBody({
  itemId,
  html,
  prevId,
  nextId,
  prevTitle,
  nextTitle,
  sourceUrl,
  highlights,
  initialProgress = 0,
  hasMedia = false,
}: Props) {
  const router = useRouter();
  const [prefs, setPrefs] = useState<ReaderPrefs>(DEFAULT_PREFS);
  const [archiving, setArchiving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [currentHtml, setCurrentHtml] = useState(html);
  const ready = useRef(false);
  /** 正文 iframe 加载完（高度已撑开），进度恢复要等它 */
  const [frameReady, setFrameReady] = useState(false);

  useEffect(() => {
    setCurrentHtml(html);
  }, [html]);

  useEffect(() => {
    const onToggle = (e: Event) => {
      const detail = (e as CustomEvent<{ itemId?: string; toggle?: boolean }>).detail;
      if (detail?.itemId && detail.itemId !== itemId) return;
      setEditing((v) => (detail?.toggle ? !v : true));
    };
    window.addEventListener('pb:edit-content', onToggle);
    return () => window.removeEventListener('pb:edit-content', onToggle);
  }, [itemId]);

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent('pb:edit-content-state', { detail: { itemId, editing } }),
    );
  }, [editing, itemId]);

  useEffect(() => {
    setPrefs(loadPrefs());
    ready.current = true;
  }, []);

  useEffect(() => {
    if (!ready.current) return;
    try {
      savePrefs(prefs);
    } catch {
      /* 忽略 */
    }
  }, [prefs]);

  /**
   * 阅读进度：读进度条 + 上报到服务端（跨设备同步）。
   * 独立阅读页滚的是 window，所以 getScroller 返回 null。
   */
  const { progress } = useReadingProgress({
    itemId,
    initialProgress,
    ready: !editing && frameReady && Boolean(currentHtml),
    getScroller: useCallback(() => null, []),
    onStatusChange: useCallback(() => {
      router.refresh();
    }, [router]),
  });

  const archive = useCallback(async () => {
    if (archiving) return;
    setArchiving(true);
    try {
      const res = await fetch(`/api/v1/items/${itemId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'archived' }),
      });
      if (res.ok) router.push('/all');
    } finally {
      setArchiving(false);
    }
  }, [archiving, itemId, router]);

  const bumpFont = useCallback((delta: number) => {
    setPrefs((p) => {
      const index = (FONT_STEPS as readonly number[]).indexOf(p.font);
      const next = Math.min(FONT_STEPS.length - 1, Math.max(0, index + delta));
      return { ...p, font: FONT_STEPS[next] ?? p.font };
    });
  }, []);

  // 键盘
  useEffect(() => {
    if (editing) return;
    const onKey = (e: KeyboardEvent) => {
      // 输入框/可编辑区域里不劫持
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (target?.isContentEditable) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const key = e.key.toLowerCase();
      if (key === 'j' && nextId) {
        e.preventDefault();
        router.push(`/item/${nextId}`);
      } else if (key === 'k' && prevId) {
        e.preventDefault();
        router.push(`/item/${prevId}`);
      } else if (key === '+' || key === '=') {
        e.preventDefault();
        bumpFont(1);
      } else if (key === '-' || key === '_') {
        e.preventDefault();
        bumpFont(-1);
      } else if (key === 'e') {
        e.preventDefault();
        void archive();
      } else if (key === 'o' && sourceUrl) {
        e.preventDefault();
        window.open(sourceUrl, '_blank', 'noopener,noreferrer');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [archive, bumpFont, editing, nextId, prevId, router, sourceUrl]);


  return (
    <>
      <div className="read-progress" aria-hidden>
        <div className="read-progress-bar" style={{ transform: `scaleX(${progress})` }} />
      </div>

      <div className="reader-body">
        {editing ? (
          <ItemContentEditor
            itemId={itemId}
            initialHtml={currentHtml}
            fontSize={prefs.font}
            lineHeight={prefs.line}
            align={prefs.align}
            fontFamily={fontStackOf(prefs.family)}
            onCancel={() => setEditing(false)}
            onSaved={(saved) => {
              setCurrentHtml(saved.contentHtml);
              setEditing(false);
              setFrameReady(false);
              router.refresh();
            }}
          />
        ) : currentHtml ? (
          <ReaderFrame
            html={currentHtml}
            fontSize={prefs.font}
            lineHeight={prefs.line}
            align={prefs.align}
            fontFamily={fontStackOf(prefs.family)}
            itemId={itemId}
            highlights={highlights}
            onReady={() => setFrameReady(true)}
          />
        ) : !hasMedia ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'flex-start' }}>
            <p className="subtle" style={{ margin: 0 }}>
              还没有正文内容。
            </p>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>
              手动编辑正文
            </button>
          </div>
        ) : null}
      </div>

      <div className="reader-fab" role="group" aria-label="阅读设置">
        <ReaderSettings prefs={prefs} onChange={setPrefs} />
        {prevId ? (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => router.push(`/item/${prevId}`)}
            title={prevTitle ?? '上一篇（K）'}
          >
            ↑ K
          </button>
        ) : null}
        {nextId ? (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => router.push(`/item/${nextId}`)}
            title={nextTitle ?? '下一篇（J）'}
          >
            ↓ J
          </button>
        ) : null}
      </div>
    </>
  );
}
