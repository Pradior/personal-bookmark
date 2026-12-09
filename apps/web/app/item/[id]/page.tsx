import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { desc, eq } from 'drizzle-orm';
import { estimateReadMinutes, extractHtmlOutline } from '@pb/core/htmlOutline';
import { getDb, snapshot } from '@pb/db';
import ItemActions from '@/components/ItemActions';
import ItemAiPanel from '@/components/ItemAiPanel';
import ItemManageControls from '@/components/ItemEditModal';
import ItemReadButton from '@/components/ItemReadButton';
import ItemStarButton from '@/components/ItemStarButton';
import ItemTocBar from '@/components/ItemTocBar';
import ReaderBackButton from '@/components/ReaderBackButton';
import ReaderFullscreen from '@/components/ReaderFullscreen';
import { IconArrowDown, IconArrowUp, IconGlobe } from '@/components/icons';
import ItemTaxonomy from '@/components/ItemTaxonomy';
import ReaderBody from '@/components/ReaderBody';
import RetryButton from '@/components/RetryButton';
import { authenticate } from '@/lib/session';
import { getItem, getNeighbors } from '@/lib/items';
import { listCollections, tagsOf } from '@/lib/taxonomy';
import HighlightList from '@/components/HighlightList';
import { listHighlights } from '@/lib/highlights';
import { getItemVideo } from '@/lib/video';
import VideoPlayer from '@/components/VideoPlayer';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Props = { params: Promise<{ id: string }> };

export default async function ReaderPage({ params }: Props) {
  const auth = await authenticate();
  if (!auth) redirect('/login');

  const { id } = await params;
  if (!UUID_RE.test(id)) notFound();

  const row = await getItem(id).catch(() => null);
  if (!row) notFound();

  // 前后邻居：列表顺序 = savedAt DESC，给 J/K 翻页用
  const neighbors = await getNeighbors(id).catch(() => ({
    prevId: null,
    nextId: null,
    prevTitle: null,
    nextTitle: null,
  }));

  // 分类、高亮、快照与视频并行取，失败不阻断阅读
  const db = getDb();
  const [collections, tagMap, highlights, video, snapRows] = await Promise.all([
    listCollections().catch(() => []),
    tagsOf([id]).catch(() => new Map<string, string[]>()),
    listHighlights(id).catch(() => []),
    getItemVideo(id).catch(() => null),
    db
      .select({ id: snapshot.id })
      .from(snapshot)
      .where(eq(snapshot.itemId, id))
      .orderBy(desc(snapshot.fetchedAt))
      .limit(1)
      .catch(() => []),
  ]);
  const itemTags = tagMap.get(id) ?? [];
  const hasSnapshot = snapRows.length > 0;
  const outlined = row.contentHtml
    ? extractHtmlOutline(row.contentHtml)
    : { html: null, headings: [] };
  const readMinutes = estimateReadMinutes(row.wordCount);
  const rowMeta = (row.meta ?? {}) as Record<string, unknown>;
  const pdfAssetId = typeof rowMeta.pdfAssetId === 'string' ? rowMeta.pdfAssetId : null;

  const published = row.publishedAt
    ? `${row.publishedAt.getFullYear()}-${String(row.publishedAt.getMonth() + 1).padStart(2, '0')}-${String(
        row.publishedAt.getDate(),
      ).padStart(2, '0')}`
    : null;

  const metaLine = [row.author, row.siteName, published, row.wordCount ? `${row.wordCount} 字` : null]
    .filter(Boolean)
    .join(' · ');

  const displayWarning = row.fetchError
    ? row.fetchError
        .split(/\s*;\s*/)
        .map((s) => s.trim())
        .filter((s) => s && s !== '正文由无头浏览器渲染后解析')
        .join('；') || null
    : null;

  return (
    <main className="reader-page">
      <header className="reader-topbar">
        <ReaderBackButton />
        {/* 桌面左上角：全屏（iOS PWA 下自动隐藏，改为左侧返回按钮） */}
        <span className="reader-fullscreen-slot">
          <ReaderFullscreen />
        </span>

        <div className="reader-head" style={{ flex: 1, minWidth: 0 }}>
          <h1 className="reader-title">{row.title ?? '（无标题）'}</h1>
          {metaLine ? <div className="reader-meta">{metaLine}</div> : null}
        </div>

        <div className="reader-nav">
          {neighbors.prevId ? (
            <Link
              href={`/item/${neighbors.prevId}`}
              className="tb-btn"
              title={neighbors.prevTitle ?? '上一篇'}
              aria-label="上一篇"
            >
              <IconArrowUp />
            </Link>
          ) : null}
          {neighbors.nextId ? (
            <Link
              href={`/item/${neighbors.nextId}`}
              className="tb-btn"
              title={neighbors.nextTitle ?? '下一篇'}
              aria-label="下一篇"
            >
              <IconArrowDown />
            </Link>
          ) : null}
        </div>

        <ItemStarButton itemId={row.id} starred={row.starred} />
        <ItemReadButton itemId={row.id} status={row.status} />

        {/* 速记没有来源链接，就不显示「原文」 */}
        {row.url ? (
          <a
            className="tb-btn"
            href={row.url}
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
            id: row.id,
            status: row.status,
            starred: row.starred,
            hasUrl: Boolean(row.url),
            collectionId: row.collectionId,
          }}
        />
      </header>

      {row.fetchState === 'failed' ? (
        <div className="banner is-warn" style={{ margin: '0 0 16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: 240 }}>
              <strong>只保存了链接。</strong>
              {row.fetchError ? ` ${row.fetchError}` : ' 正文没能抓下来。'}
              <br />
              也可以点右上角「原文 ↗」在浏览器里阅读。
            </div>
            <RetryButton itemId={row.id} />
          </div>
        </div>
      ) : row.fetchState !== 'done' ? (
        <div className="banner" style={{ margin: '0 0 16px' }}>
          <div>
            <strong>正在处理…</strong> 正文和图片还在下载，稍等片刻刷新本页。
          </div>
        </div>
      ) : displayWarning ? (
        // 抓取"成功"但有警告（图片缺失、只拿到摘要等）—— 把真实原因说出来，
        // 否则用户只看到内容不全却不知道该怎么补
        <div className="banner" style={{ margin: '0 0 16px' }}>
          <div style={{ fontSize: 12.5, lineHeight: 1.6 }}>
            <strong>内容可能不完整：</strong>
            {displayWarning}
            <br />
            <span className="subtle">
              用浏览器扩展在这个页面再保存一次（勾选「已收藏过则覆盖更新」）可以补全。
            </span>
          </div>
        </div>
      ) : null}

      <ItemTaxonomy
        itemId={row.id}
        tags={itemTags}
        collectionId={row.collectionId}
        collections={collections}
      />

      <div className="reader-body" style={{ paddingTop: 0, paddingBottom: 0 }}>
        <ItemManageControls
          item={{
            id: row.id,
            title: row.title,
            author: row.author,
            siteName: row.siteName,
            excerpt: row.excerpt,
            shareToken: row.shareToken,
            hasSnapshot,
          }}
        />
        <ItemTocBar headings={outlined.headings} readMinutes={readMinutes} />
        <ItemAiPanel
          itemId={row.id}
          initialSummary={row.aiSummary}
          initialKeyPoints={row.aiKeyPoints ?? []}
        />
      </div>

      {pdfAssetId ? (
        <div className="reader-body" style={{ paddingTop: 8 }}>
          <div className="pdf-viewer-wrap">
            <iframe
              src={`/api/v1/assets/${pdfAssetId}`}
              className="pdf-viewer"
              title={row.title ?? 'PDF 文档'}
            />
            <div style={{ marginTop: 8, textAlign: 'right' }}>
              <a
                href={`/api/v1/assets/${pdfAssetId}`}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-ghost btn-sm"
              >
                新窗口打开 PDF ↗
              </a>
            </div>
          </div>
        </div>
      ) : null}

      {video ? (
        <VideoPlayer
          assetId={video.assetId}
          posterAssetId={row.coverAssetId}
          itemId={row.id}
        />
      ) : null}

      {outlined.html ? (
        <>
          <ReaderBody
            itemId={row.id}
            html={outlined.html}
            prevId={neighbors.prevId}
            nextId={neighbors.nextId}
            prevTitle={neighbors.prevTitle}
            nextTitle={neighbors.nextTitle}
            sourceUrl={row.url}
            highlights={highlights}
            initialProgress={row.readProgress}
          />
          <HighlightList itemId={row.id} initial={highlights} />
        </>
      ) : video || pdfAssetId ? null : (
        <div className="reader-body">
          <p className="subtle">还没有正文内容。</p>
        </div>
      )}
    </main>
  );
}
