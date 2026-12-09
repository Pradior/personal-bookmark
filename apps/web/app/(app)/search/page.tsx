import Link from 'next/link';
import AutoRefresh from '@/components/AutoRefresh';
import EmptyState from '@/components/EmptyState';
import InboxKeyboard from '@/components/InboxKeyboard';
import ItemList from '@/components/ItemList';
import ListPage from '@/components/ListPage';
import LoadMore from '@/components/LoadMore';
import SearchFiltersBar from '@/components/SearchFiltersBar';
import { IconPen, IconSearch } from '@/components/icons';
import { hasProcessing, listItemsPage } from '@/lib/items';
import { listNotes } from '@/lib/notebooks';
import { highlightTerms } from '@/lib/searchHighlight';
import { semanticSearchItems } from '@/lib/semantic';
import { buildSmartViewHref, type SmartFilter } from '@/lib/smartViews';
import { listCollections } from '@/lib/taxonomy';
import { getSidebarData } from '@/lib/queries';
import { relativeTime } from '@/lib/time';

export const dynamic = 'force-dynamic';

type Props = {
  searchParams: Promise<{
    q?: string;
    mode?: string;
    source?: string;
    status?: string;
    collection?: string;
    tag?: string;
    days?: string;
  }>;
};

const VALID_SOURCES = new Set(['wechat', 'xhs', 'douyin', 'web', 'manual']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function SearchPage({ searchParams }: Props) {
  const sp = await searchParams;
  const keyword = (sp.q ?? '').trim().slice(0, 200);
  const searchMode: 'hybrid' | 'semantic' = sp.mode === 'semantic' ? 'semantic' : 'hybrid';
  const source = sp.source && VALID_SOURCES.has(sp.source) ? sp.source : 'all';
  const statusParam: SmartFilter['status'] =
    sp.status === 'todo' || sp.status === 'starred' || sp.status === 'read' ? sp.status : 'all';
  const collectionId = sp.collection && UUID_RE.test(sp.collection) ? sp.collection : undefined;
  const tagName = sp.tag?.trim() || undefined;
  const sinceDays =
    sp.days === '7' || sp.days === '30' || sp.days === '90' ? Number(sp.days) : undefined;

  const filter: SmartFilter = {
    q: keyword || undefined,
    mode: searchMode,
    source,
    status: statusParam,
    collection: collectionId,
    tag: tagName,
    days: sinceDays ? String(sinceDays) : 'all',
  };

  const hasCriteria = Boolean(
    keyword ||
      source !== 'all' ||
      statusParam !== 'all' ||
      collectionId ||
      tagName ||
      sinceDays,
  );

  const [collections, sidebar] = await Promise.all([
    listCollections().catch(() => []),
    getSidebarData().catch(() => null),
  ]);
  const allTags = sidebar?.tags ?? [];

  const [page, matchedNotes, semanticList] = hasCriteria
    ? await Promise.all([
        searchMode === 'semantic' && keyword
          ? Promise.resolve({ items: [], nextCursor: null })
          : listItemsPage({
              status:
                statusParam === 'todo'
                  ? 'todo'
                  : statusParam === 'read'
                    ? 'archived'
                    : 'all',
              starred: statusParam === 'starred' ? true : undefined,
              source:
                source !== 'all'
                  ? (source as 'wechat' | 'xhs' | 'douyin' | 'web' | 'manual')
                  : undefined,
              collectionId,
              tagName,
              sinceDays,
              search: keyword || undefined,
              limit: 50,
            }),
        keyword && statusParam === 'all' && source === 'all' && !collectionId
          ? listNotes({ scope: 'all', search: keyword, limit: 30 }).catch(() => [])
          : Promise.resolve([]),
        keyword
          ? semanticSearchItems(keyword, 24).catch(() => [])
          : Promise.resolve([]),
      ])
    : [{ items: [], nextCursor: null }, [], []];

  const exactList = page?.items ?? [];
  const exactIds = new Set(exactList.map((i) => i.id));
  const extraSemantic =
    searchMode === 'semantic'
      ? semanticList
      : semanticList.filter((i) => !exactIds.has(i.id)).slice(0, 12);

  const hasAny =
    exactList.length > 0 || matchedNotes.length > 0 || extraSemantic.length > 0;

  return (
    <ListPage
      title={keyword ? `搜索 · ${keyword}` : hasCriteria ? '多维组合筛选' : '搜索'}
      dbReady={page !== null}
    >
      <AutoRefresh active={hasProcessing(exactList)} />
      <InboxKeyboard itemCount={exactList.length + extraSemantic.length} />

      <form action="/search" method="get" role="search" className="page-search-form">
        <IconSearch className="page-search-icon" width={18} height={18} />
        <input
          type="search"
          name="q"
          defaultValue={keyword}
          placeholder="搜索网络摘取与笔记（支持关键词、语义与多维筛选）…"
          aria-label="搜索摘取与笔记"
          className="page-search-input"
          autoComplete="off"
        />
        {source !== 'all' ? <input type="hidden" name="source" value={source} /> : null}
        {statusParam !== 'all' ? <input type="hidden" name="status" value={statusParam} /> : null}
        {collectionId ? <input type="hidden" name="collection" value={collectionId} /> : null}
        {tagName ? <input type="hidden" name="tag" value={tagName} /> : null}
        {sinceDays ? <input type="hidden" name="days" value={String(sinceDays)} /> : null}
        {searchMode === 'semantic' ? <input type="hidden" name="mode" value="semantic" /> : null}
        <button type="submit" className="page-search-btn">
          搜索
        </button>
      </form>

      <SearchFiltersBar filter={filter} collections={collections} tags={allTags} />

      {keyword ? (
        <div className="source-chips" style={{ paddingLeft: 0, paddingRight: 0, paddingTop: 0 }}>
          <Link
            href={buildSmartViewHref({ ...filter, mode: 'hybrid' })}
            className={`source-chip${searchMode === 'hybrid' ? ' is-on' : ''}`}
          >
            混合检索（关键词 + 语义）
          </Link>
          <Link
            href={buildSmartViewHref({ ...filter, mode: 'semantic' })}
            className={`source-chip${searchMode === 'semantic' ? ' is-on' : ''}`}
          >
            纯语义相似（pgvector）
          </Link>
        </div>
      ) : null}

      {!hasCriteria ? (
        <EmptyState
          mark={<IconSearch width={24} height={24} />}
          title="统一搜索与多维筛选"
          desc="输入关键词或选择上方来源 / 状态 / 时间 / 集合 / 标签组合筛选，还可以一键存为侧栏「智能集合」。"
        />
      ) : hasAny ? (
        <>
          {matchedNotes.length > 0 ? (
            <section className="search-section" aria-label="匹配的笔记">
              <div className="search-section-title">
                <IconPen width={14} height={14} />
                <span>笔记（{matchedNotes.length}）</span>
              </div>
              <div className="search-notes-list">
                {matchedNotes.map((n) => (
                  <Link
                    key={n.id}
                    href={`/notes?note=${n.id}`}
                    className="search-note-card"
                  >
                    <div className="search-note-title">
                      {n.pinned ? <span className="notes-pin">📌</span> : null}
                      {highlightTerms(n.title.trim() || '（无标题笔记）', keyword)}
                    </div>
                    {n.excerpt ? (
                      <div className="search-note-excerpt">
                        {highlightTerms(n.excerpt, keyword)}
                      </div>
                    ) : null}
                    <div className="search-note-meta">
                      <span>笔记</span>
                      <span>{relativeTime(n.updatedAt)}</span>
                      {n.wordCount > 0 ? <span>{n.wordCount} 字</span> : null}
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          ) : null}

          {exactList.length > 0 ? (
            <section className="search-section" aria-label="匹配的网络摘取">
              <div className="search-section-title">
                <span>
                  {keyword ? `网络摘取 · 精确匹配（${exactList.length}）` : `筛选结果（${exactList.length}）`}
                </span>
              </div>
              <ItemList items={exactList} mode="browse" collections={collections} query={keyword || undefined} />
              {keyword && source === 'all' && statusParam === 'all' && !collectionId && !tagName && !sinceDays ? (
                <LoadMore
                  initialCursor={page?.nextCursor ?? null}
                  filters={{ status: 'all', q: keyword }}
                  query={keyword}
                />
              ) : null}
            </section>
          ) : null}

          {extraSemantic.length > 0 ? (
            <section className="search-section" aria-label="语义相关推荐">
              <div className="search-section-title">
                <span>
                  {searchMode === 'semantic'
                    ? `语义相似结果（${extraSemantic.length}）`
                    : `语义相关召回（${extraSemantic.length}）`}
                </span>
              </div>
              <ItemList items={extraSemantic} mode="browse" collections={collections} />
            </section>
          ) : null}
        </>
      ) : (
        <EmptyState
          mark={<IconSearch width={24} height={24} />}
          title={keyword ? `没有找到「${keyword}」` : '当前筛选条件下没有内容'}
          desc="放宽筛选条件或换个关键词试试。"
        />
      )}
    </ListPage>
  );
}
