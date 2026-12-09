'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ItemSummary } from '@pb/contract';
import { estimateReadMinutes } from '@pb/core/htmlOutline';
import ItemActions from './ItemActions';
import SiteFaviconCover from './SiteFaviconCover';
import { IconStar } from './icons';
import { highlightTerms } from '@/lib/searchHighlight';
import { showToast } from '@/lib/toast';
import { useWorkspace } from './WorkspaceContext';
import { relativeTime } from '@/lib/time';

const SOURCE_LABEL: Record<string, string> = {
  wechat: '公众号',
  xhs: '小红书',
  douyin: '抖音',
  web: '网页',
  manual: '速记',
};


const PROCESSING_LABEL: Record<string, string> = {
  queued: '排队等待抓取…',
  fetching: '正在抓取正文…',
  assets: '正在下载图片…',
};

const PROCESSING_PCT: Record<string, number> = {
  queued: 22,
  fetching: 58,
  assets: 86,
};

/** 过滤历史版本写入的纯信息提示，避免已成功抓取的条目误报「内容不完整」 */
function cleanFetchWarning(raw: string | null): string | null {
  if (!raw) return null;
  const parts = raw
    .split(/\s*;\s*/)
    .map((s) => s.trim())
    .filter((s) => s && s !== '正文由无头浏览器渲染后解析');
  return parts.length > 0 ? parts.join('；') : null;
}

export default function ItemCard({
  item,
  selected,
  onToggle,
  previewing,
  query,
}: {
  item: ItemSummary;
  /** 传了 onToggle 才显示勾选框 */
  selected?: boolean;
  onToggle?: (id: string, next: boolean) => void;
  /** 正在右栏预览的条目 */
  previewing?: boolean;
  /** 搜索词：标题与摘要里命中的部分高亮 */
  query?: string | null;
}) {
  const processing = item.fetchState !== 'done' && item.fetchState !== 'failed';
  const failed = item.fetchState === 'failed';
  const read = item.status === 'archived';
  const unread = (item.status === 'inbox' || item.status === 'reading') && !processing && !failed;
  const readMin = estimateReadMinutes(item.wordCount);
  const selectable = Boolean(onToggle);

  const router = useRouter();
  const workspace = useWorkspace();
  // 只有在右栏真的存在（>=1280px）时才拦截单击
  const interceptClick = Boolean(workspace?.wide);

  // 移动端卡片左右滑快捷手势（右滑收藏 / 左滑标已读，垂直滚动绝不拦截）
  const [swipeX, setSwipeX] = useState(0);
  const touchRef = useRef<{ x: number; y: number; locked: 'h' | 'v' | null } | null>(null);

  async function quickToggleStar() {
    const next = !item.starred;
    const res = await fetch(`/api/v1/items/${item.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ starred: next }),
    });
    if (res.ok) {
      showToast({ tone: next ? 'success' : 'default', message: next ? '已加入收藏' : '已取消收藏' });
      router.refresh();
    }
  }

  async function quickToggleRead() {
    const next = read ? 'inbox' : 'archived';
    const prev = read ? 'archived' : 'inbox';
    const res = await fetch(`/api/v1/items/${item.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: next }),
    });
    if (res.ok) {
      showToast({
        message: next === 'archived' ? '已标为已读' : '已标为未读',
        action: {
          label: '撤销',
          onClick: async () => {
            await fetch(`/api/v1/items/${item.id}`, {
              method: 'PATCH',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ status: prev }),
            });
            router.refresh();
          },
        },
      });
      router.refresh();
    }
  }

  const warningText = failed ? item.fetchError : cleanFetchWarning(item.fetchError);

  return (
    /**
     * 外层用 div 而不是把菜单塞进 Link：
     * <button> 不能作为 <a> 的后代（HTML 非法），而且点击会冒泡触发跳转。
     * 所以勾选框与菜单都作为兄弟节点绝对定位。
     */
    <div
      className={`card-wrap${selected ? ' is-selected' : ''}${previewing ? ' is-previewing' : ''}${swipeX !== 0 ? ' is-swiping' : ''}`}
      data-item-id={item.id}
      // 键盘流（InboxKeyboard）据此定位卡片、取原文地址与状态
      data-item-url={item.url ?? ''}
      data-item-status={item.status}
      data-item-starred={item.starred ? '1' : '0'}
      draggable={!selectable}
      onDragStart={(e) => {
        if (selectable) return;
        e.dataTransfer.setData('application/x-pb-item-id', item.id);
        e.dataTransfer.setData('text/plain', item.title ?? item.url ?? item.id);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onTouchStart={(e) => {
        if (interceptClick || selectable) return;
        const t = e.touches[0];
        if (!t) return;
        touchRef.current = { x: t.clientX, y: t.clientY, locked: null };
      }}
      onTouchMove={(e) => {
        const st = touchRef.current;
        const t = e.touches[0];
        if (!st || !t) return;
        const dx = t.clientX - st.x;
        const dy = t.clientY - st.y;
        if (!st.locked) {
          if (Math.abs(dy) > 14 && Math.abs(dy) >= Math.abs(dx)) {
            st.locked = 'v';
            return;
          }
          if (Math.abs(dx) > 22 && Math.abs(dx) > Math.abs(dy) * 1.45) {
            st.locked = 'h';
          } else {
            return;
          }
        }
        if (st.locked === 'h') {
          setSwipeX(Math.max(-96, Math.min(96, dx)));
        }
      }}
      onTouchEnd={() => {
        const dx = swipeX;
        touchRef.current = null;
        setSwipeX(0);
        if (dx >= 72) {
          void quickToggleStar();
        } else if (dx <= -72) {
          void quickToggleRead();
        }
      }}
      onTouchCancel={() => {
        touchRef.current = null;
        setSwipeX(0);
      }}
    >
      {swipeX !== 0 ? (
        <div
          className={`card-swipe-bg${swipeX > 0 ? ' is-right' : ' is-left'}`}
          aria-hidden
        >
          <span>
            {swipeX > 0
              ? item.starred
                ? '取消收藏'
                : '收藏'
              : read
                ? '标为未读'
                : '标为已读'}
          </span>
        </div>
      ) : null}
      {selectable ? (
        <label className="card-check" title="选中">
          <input
            type="checkbox"
            checked={Boolean(selected)}
            onChange={(e) => onToggle?.(item.id, e.target.checked)}
            aria-label="选中条目"
          />
        </label>
      ) : null}
      <Link
        href={`/item/${item.id}`}
        className="card-link"
        style={swipeX !== 0 ? { transform: `translateX(${swipeX}px)` } : undefined}
        onClick={(e) => {
          if (!interceptClick) return; // 窄屏：保持默认整页跳转
          // 带修饰键 / 中键点击 = 用户想开新标签页，别拦
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          workspace?.select(item.id);
        }}
        onDoubleClick={(e) => {
          if (!interceptClick) return;
          e.preventDefault();
          router.push(`/item/${item.id}`);
        }}
      >
        <article className="card">
        <div className="card-cover">
          {item.coverAssetId ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img src={`/api/v1/assets/${item.coverAssetId}/thumb`} alt="" loading="lazy" />
          ) : item.videoAssetId ? (
            /* 没封面图时直接用视频首帧：#t=0.1 让浏览器取第 0.1 秒那一帧 */
            <video
              className="card-cover-video"
              src={`/api/v1/assets/${item.videoAssetId}#t=0.1`}
              preload="metadata"
              muted
              playsInline
            />
          ) : item.url ? (
            <SiteFaviconCover
              url={item.url}
              fallbackLabel={SOURCE_LABEL[item.source] ?? '网页'}
            />
          ) : (
            <div className="card-cover-empty">{SOURCE_LABEL[item.source] ?? '—'}</div>
          )}
          {/* 视频条目：封面上一个小播放角标，让人一眼知道点开是视频 */}
          {item.type === 'video' ? (
            <span className="card-play" aria-label="视频">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                <path d="M8 5v14l11-7z" />
              </svg>
            </span>
          ) : null}
          {/* 阅读进度画成封面底部的一条细线，比"读到 62%"更不吵 */}
          {item.readProgress > 0.02 && item.readProgress < 0.98 ? (
            <span className="card-read-bar" style={{ width: `${Math.round(item.readProgress * 100)}%` }} />
          ) : null}
        </div>

        <div className="card-text">
          <div className="card-title" style={read ? { opacity: 0.68 } : undefined}>
            {unread ? <span className="card-unread-dot" title="未读" aria-label="未读" /> : null}
            {item.title
              ? highlightTerms(item.title, query)
              : processing
                ? PROCESSING_LABEL[item.fetchState]
                : '（无标题）'}
          </div>

          {failed ? (
            <div className="card-note is-error">⚠ {item.fetchError ?? '抓取失败'}</div>
          ) : processing ? (
            <div className="card-fetch-stage">
              <div className="card-note is-working">{PROCESSING_LABEL[item.fetchState]}</div>
              <div className="card-fetch-track" aria-hidden>
                <span
                  className="card-fetch-fill"
                  style={{ width: `${PROCESSING_PCT[item.fetchState] ?? 40}%` }}
                />
              </div>
            </div>
          ) : warningText ? (
            <div className="card-note subtle" title={warningText}>
              ⚠ 内容不完整
            </div>
          ) : null}

          {item.tags.length > 0 ? (
            <div className="card-tags" aria-label="标签">
              {item.tags.slice(0, 3).map((t) => (
                <span key={t} className="card-tag">
                  #{t}
                </span>
              ))}
              {item.tags.length > 3 ? (
                <span className="card-tag is-more">+{item.tags.length - 3}</span>
              ) : null}
            </div>
          ) : null}

          <div className="card-meta">
            {item.starred ? (
              <span className="card-star" title="已收藏" aria-label="已收藏">
                <IconStar filled width={12} height={12} />
              </span>
            ) : null}
            <span className="card-source">{SOURCE_LABEL[item.source] ?? item.source}</span>
            {item.siteName &&
            item.source !== 'wechat' &&
            item.siteName !== SOURCE_LABEL[item.source] ? (
              <span>{item.siteName}</span>
            ) : null}
            {readMin > 0 ? <span>{readMin} 分钟</span> : null}
            <span>{relativeTime(item.savedAt)}</span>
          </div>
        </div>
        {item.readProgress > 0.02 && item.readProgress < 0.98 ? (
          <div className="card-progress-strip" aria-hidden>
            <span
              className="card-progress-fill"
              style={{ width: `${Math.round(item.readProgress * 100)}%` }}
            />
          </div>
        ) : null}
                </article>
      </Link>

      <ItemActions
        variant="card"
        item={{
          id: item.id,
          status: item.status,
          starred: item.starred,
          hasUrl: Boolean(item.url),
          collectionId: item.collectionId,
        }}
      />
    </div>
  );
}
