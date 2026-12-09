'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { HtmlHeading } from '@pb/core/htmlOutline';
import HighlightList, { type RichHighlight } from './HighlightList';
import ItemActions from './ItemActions';
import ItemAiPanel from './ItemAiPanel';
import ItemContentEditor from './ItemContentEditor';
import ItemManageControls from './ItemEditModal';
import ItemReadButton from './ItemReadButton';
import ItemStarButton from './ItemStarButton';
import ItemTaxonomy from './ItemTaxonomy';
import ItemTocBar from './ItemTocBar';
import ReaderFrame from './ReaderFrame';
import VideoPlayer from './VideoPlayer';
import ReaderSettings from './ReaderSettings';
import { useReadingProgress } from '@/lib/useReadingProgress';
import { IconCollapse, IconExpand, IconExternalLink, IconGlobe, IconLayers, IconPen } from './icons';
import { useWorkspace } from './WorkspaceContext';
import { DEFAULT_PREFS, fontStackOf, loadPrefs, savePrefs } from '@/lib/readerPrefs';

type Preview = {
  id: string;
  title: string | null;
  author: string | null;
  siteName: string | null;
  url: string | null;
  status: 'inbox' | 'reading' | 'archived' | 'trashed';
  starred: boolean;
  collectionId: string | null;
  wordCount: number;
  /** 服务端存的阅读进度 0~1（跨设备同步） */
  readProgress: number;
  contentHtml: string | null;
  /** 有视频时给播放器用 */
  videoAssetId?: string | null;
  pdfAssetId?: string | null;
  excerpt?: string | null;
  aiSummary?: string | null;
  aiKeyPoints?: string[];
  shareToken?: string | null;
  hasSnapshot?: boolean;
  headings?: HtmlHeading[];
  readMinutes?: number;
  highlights?: RichHighlight[];
  tags?: string[];
  collections?: { id: string; name: string; parentId: string | null; count: number }[];
  fetchState: string;
  fetchError: string | null;
};


/**
 * 右栏阅读器
 *
 * 单击列表卡片 → 在这里预览；双击才进独立阅读页（大屏时）。
 * 这是参考 Cubox / feed 阅读器的习惯：浏览列表时不该每点一下就整页跳走。
 *
 * 预览只拉这一条的正文（/api/v1/items/:id），不预取列表，
 * 所以首屏不变慢。请求带 AbortController，快速连点不会出现
 * "后发的请求先回来"导致的错位。
 */
export default function DetailPane() {
  const router = useRouter();
  const workspace = useWorkspace();
  const selectedId = workspace?.selectedId ?? null;

  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [prefs, setPrefs] = useState(DEFAULT_PREFS);
  const [fullscreen, setFullscreen] = useState(false);
  const [editingContent, setEditingContent] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  /** 正文 iframe 加载完（高度撑开），进度恢复要等它 */
  const [frameReady, setFrameReady] = useState(false);

  const handleAutoStatus = useCallback(
    (nextStatus: Preview['status']) => {
      setPreview((prev) => (prev ? { ...prev, status: nextStatus } : prev));
      router.refresh();
    },
    [router],
  );

  // 滚动容器是右栏这一层，不是 window —— 所以要把 bodyRef 传给 hook
  const getScroller = useCallback(() => bodyRef.current, []);
  const { progress, flush } = useReadingProgress({
    itemId: selectedId ?? '',
    initialProgress: preview?.readProgress ?? 0,
    ready:
      !editingContent &&
      frameReady &&
      Boolean(preview?.contentHtml) &&
      preview?.fetchState === 'done',
    getScroller,
    onStatusChange: handleAutoStatus,
  });

  useEffect(() => {
    setPrefs(loadPrefs());
  }, []);

  // 全屏模式下按 Esc 退出全屏（编辑正文时由编辑器优先处理 Esc）
  useEffect(() => {
    if (!fullscreen || editingContent) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editingContent, fullscreen]);

  // 没有选中条目时自动退出全屏
  useEffect(() => {
    if (!selectedId && fullscreen) setFullscreen(false);
  }, [fullscreen, selectedId]);

  // 换条目先回到顶部、退出编辑；如果那条有存下来的进度，hook 会再把它恢复过去
  useEffect(() => {
    setEditingContent(false);
    bodyRef.current?.scrollTo({ top: 0 });
  }, [selectedId]);

  const load = useCallback(async (id: string) => {
    // 切走之前先把上一本的进度补发一次，否则快速翻条目会丢进度
    flush();
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setFrameReady(false);
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/items/${id}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!res.ok) {
        setError(`加载失败（HTTP ${res.status}）`);
        return;
      }
      const body = (await res.json()) as Preview;
      setPreview(body);
    } catch (err) {
      if ((err as Error).name === 'AbortError') return; // 被下一次点击取代，正常
      setError('网络请求失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!selectedId) {
      setPreview(null);
      return;
    }
    void load(selectedId);
  }, [load, selectedId]);

  if (!selectedId) {
    return (
      <div className="detail-empty">
        <div className="detail-empty-mark">
          <IconLayers width={24} height={24} />
        </div>
        <span className="detail-empty-title">单击左侧条目在这里预览</span>
        <span className="subtle" style={{ fontSize: 12.5 }}>
          双击进入独立阅读页
        </span>
        <div className="detail-empty-hints">
          <span>
            <kbd className="kbd">J</kbd> <kbd className="kbd">K</kbd> 切换
          </span>
          <span>
            <kbd className="kbd">N</kbd> 新增链接
          </span>
        </div>
      </div>
    );
  }

  const current = preview?.id === selectedId ? preview : null;

  return (
    <div className={`pane-reader${fullscreen ? ' is-fullscreen' : ''}`}>
      <div className="pane-reader-head">
        {fullscreen ? (
          <button
            type="button"
            className="reader-exit-btn"
            onClick={() => setFullscreen(false)}
            title="退出全屏（Esc）"
            aria-label="退出全屏"
          >
            <IconCollapse width={16} height={16} />
            <span>退出全屏</span>
          </button>
        ) : null}

        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="pane-reader-title">
            {current?.title ?? (loading ? '加载中…' : '（无标题）')}
          </div>
          {current ? (
            <div className="pane-reader-meta">
              {[current.author, current.siteName, current.wordCount ? `${current.wordCount} 字` : null]
                .filter(Boolean)
                .join(' · ')}
            </div>
          ) : null}
        </div>

        {current ? (
          <>
            <ItemStarButton
              itemId={current.id}
              starred={current.starred}
              onChanged={(next) => setPreview((p) => (p ? { ...p, starred: next } : p))}
            />
            <ItemReadButton
              itemId={current.id}
              status={current.status}
              onChanged={(next) => setPreview((p) => (p ? { ...p, status: next } : p))}
            />
            <button
              type="button"
              className={`tb-btn item-edit-btn${editingContent ? ' is-active' : ''}`}
              onClick={() => setEditingContent((v) => !v)}
              title={editingContent ? '退出正文编辑' : '编辑正文内容'}
              aria-label={editingContent ? '退出正文编辑' : '编辑正文内容'}
              aria-pressed={editingContent}
            >
              <IconPen />
            </button>
            <ReaderSettings
              prefs={prefs}
              onChange={(next) => {
                setPrefs(next);
                savePrefs(next);
              }}
            />
            <button
              type="button"
              className={fullscreen ? 'reader-exit-btn is-compact' : 'tb-btn'}
              onClick={() => setFullscreen((v) => !v)}
              title={fullscreen ? '退出全屏（Esc）' : '全屏阅读'}
              aria-label={fullscreen ? '退出全屏' : '全屏阅读'}
              aria-pressed={fullscreen}
            >
              {fullscreen ? <IconCollapse width={16} height={16} /> : <IconExpand />}
              {fullscreen ? <span>退出全屏</span> : null}
            </button>
            <Link
              href={`/item/${current.id}`}
              className="tb-btn"
              title="在独立阅读页打开（支持高亮与标签）"
              aria-label="在独立页面打开"
            >
              <IconExternalLink />
            </Link>
            {current.url ? (
              <a
                className="tb-btn"
                href={current.url}
                target="_blank"
                rel="noopener noreferrer"
                title="在新窗口打开原文"
                aria-label="打开原文"
              >
                <IconGlobe />
              </a>
            ) : null}
            <ItemActions
              variant="reader"
              item={{
                id: current.id,
                status: current.status,
                starred: current.starred,
                hasUrl: Boolean(current.url),
                collectionId: current.collectionId,
              }}
              onPatched={(patch) =>
                setPreview((p) =>
                  p
                    ? {
                        ...p,
                        ...(patch.status !== undefined ? { status: patch.status } : {}),
                        ...(patch.starred !== undefined ? { starred: patch.starred } : {}),
                        ...(patch.collectionId !== undefined ? { collectionId: patch.collectionId } : {}),
                      }
                    : p,
                )
              }
            />
          </>
        ) : null}
      </div>

      <div className="pane-reader-body" ref={bodyRef}>
        <div className={fullscreen ? 'pane-reader-inner' : undefined}>
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : loading && !current ? (
          <div className="detail-skeleton" aria-label="正在加载内容">
            <div className="sk-line sk-title" />
            <div className="sk-line sk-meta" />
            <div className="sk-box" />
            <div className="sk-line" />
            <div className="sk-line" />
            <div className="sk-line sk-short" />
            <div className="sk-line" />
            <div className="sk-line sk-mid" />
          </div>
        ) : current?.fetchState === 'failed' && !editingContent ? (
          <div className="banner is-warn" style={{ margin: 0 }}>
            <div>
              <strong>只保存了链接。</strong>
              {current.fetchError ? ` ${current.fetchError}` : ' 正文没能抓下来。'}
              <br />
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
                <Link href={`/item/${current.id}`}>去独立页面重试抓取 →</Link>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setEditingContent(true)}
                >
                  手动编辑/粘贴正文
                </button>
              </div>
            </div>
          </div>
        ) : current && (editingContent || current.contentHtml || current.videoAssetId || current.pdfAssetId) ? (
          <>
            <div className="read-progress" aria-hidden>
              <div className="read-progress-bar" style={{ transform: `scaleX(${progress})` }} />
            </div>
            <div className="pane-taxonomy-wrap">
              <ItemTaxonomy
                key={current.id}
                itemId={current.id}
                tags={current.tags ?? []}
                collectionId={current.collectionId}
                collections={current.collections ?? []}
              />
            </div>
            <ItemManageControls
              item={{
                id: current.id,
                title: current.title,
                author: current.author,
                siteName: current.siteName,
                excerpt: current.excerpt ?? null,
                shareToken: current.shareToken ?? null,
                hasSnapshot: current.hasSnapshot ?? false,
              }}
              editingContent={editingContent}
              onEditContent={() => setEditingContent((v) => !v)}
              onSaved={(next) =>
                setPreview((p) => (p ? { ...p, ...next } : p))
              }
            />
            {!editingContent ? (
              <>
                <ItemTocBar
                  headings={current.headings ?? []}
                  readMinutes={current.readMinutes ?? 0}
                />
                <ItemAiPanel
                  itemId={current.id}
                  initialSummary={current.aiSummary ?? null}
                  initialKeyPoints={current.aiKeyPoints ?? []}
                />
              </>
            ) : null}
            {current.pdfAssetId ? (
              <div className="pdf-viewer-wrap" style={{ marginBottom: 14 }}>
                <iframe
                  src={`/api/v1/assets/${current.pdfAssetId}`}
                  className="pdf-viewer"
                  title={current.title ?? 'PDF 文档'}
                />
              </div>
            ) : null}
            {current.videoAssetId ? (
              <VideoPlayer
                assetId={current.videoAssetId}
                posterAssetId={null}
                itemId={current.id}
                onCompleted={() => handleAutoStatus('archived')}
              />
            ) : null}
            {editingContent ? (
              <ItemContentEditor
                itemId={current.id}
                initialHtml={current.contentHtml ?? ''}
                fontSize={prefs.font}
                lineHeight={prefs.line}
                align={prefs.align}
                fontFamily={fontStackOf(prefs.family)}
                onCancel={() => setEditingContent(false)}
                onSaved={(saved) => {
                  setPreview((p) =>
                    p
                      ? {
                          ...p,
                          contentHtml: saved.contentHtml,
                          wordCount: saved.wordCount,
                          readMinutes: saved.readMinutes,
                          headings: saved.headings,
                          fetchState: saved.fetchState,
                          fetchError: saved.fetchError,
                        }
                      : p,
                  );
                  setEditingContent(false);
                  setFrameReady(false);
                  router.refresh();
                }}
              />
            ) : current.contentHtml ? (
              <>
                <ReaderFrame
                  itemId={current.id}
                  html={current.contentHtml}
                  highlights={current.highlights ?? []}
                  fontSize={prefs.font}
                  lineHeight={prefs.line}
                  align={prefs.align}
                  fontFamily={fontStackOf(prefs.family)}
                  onReady={() => setFrameReady(true)}
                />
                <HighlightList itemId={current.id} initial={current.highlights ?? []} />
              </>
            ) : null}
          </>
        ) : current ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'flex-start' }}>
            <p className="subtle" style={{ margin: 0 }}>
              还没有正文内容。
            </p>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setEditingContent(true)}
            >
              手动编辑正文
            </button>
          </div>
        ) : (
          <p className="subtle">还没有正文内容。</p>
        )}
        </div>
      </div>
    </div>
  );
}
