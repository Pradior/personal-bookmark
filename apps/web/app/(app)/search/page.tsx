import Link from 'next/link';
import AutoRefresh from '@/components/AutoRefresh';
import EmptyState from '@/components/EmptyState';
import InboxKeyboard from '@/components/InboxKeyboard';
import ItemList from '@/components/ItemList';
import ListPage from '@/components/ListPage';
import LoadMore from '@/components/LoadMore';
import { IconPen, IconSearch } from '@/components/icons';
import { hasProcessing, listItemsPage } from '@/lib/items';
import { listNotes } from '@/lib/notebooks';
import { highlightTerms } from '@/lib/searchHighlight';
import { semanticSearchItems } from '@/lib/semantic';
import { listCollections } from '@/lib/taxonomy';
import { relativeTime } from '@/lib/time';

export const dynamic = 'force-dynamic';

type Props = { searchParams: Promise<{ q?: string; mode?: string }> };

export default async function SearchPage({ searchParams }: Props) {
  const { q, mode } = await searchParams;
  const keyword = (q ?? '').trim().slice(0, 200);
  const searchMode = mode === 'semantic' ? 'semantic' : 'hybrid';

  const [page, matchedNotes, semanticList, collections] = keyword
    ? await Promise.all([
        searchMode === 'semantic'
          ? Promise.resolve({ items: [], nextCursor: null })
          : listItemsPage({ status: 'all', search: keyword, limit: 50 }),
        listNotes({ scope: 'all', search: keyword, limit: 30 }).catch(() => []),
        semanticSearchItems(keyword, 24).catch(() => []),
        listCollections().catch(() => []),
      ])
    : [{ items: [], nextCursor: null }, [], [], []];

  const exactList = page?.items ?? [];
  const exactIds = new Set(exactList.map((i) => i.id));
  const extraSemantic =
    searchMode === 'semantic'
      ? semanticList
      : semanticList.filter((i) => !exactIds.has(i.id)).slice(0, 12);

  const hasAny =
    exactList.length > 0 || matchedNotes.length > 0 || extraSemantic.length > 0;

  return (
    <ListPage title={keyword ? `搜索 · ${keyword}` : '搜索'} dbReady={page !== null}>
      <AutoRefresh active={hasProcessing(exactList)} />
      <InboxKeyboard itemCount={exactList.length + extraSemantic.length} />

      <form action="/search" method="get" role="search" className="page-search-form">
        <IconSearch className="page-search-icon" width={18} height={18} />
        <input
          type="search"
          name="q"
          defaultValue={keyword}
          placeholder="搜索网络摘取与笔记（支持关键词与语义相关召回）…"
          aria-label="搜索摘取与笔记"
          className="page-search-input"
          autoComplete="off"
        />
        {searchMode === 'semantic' ? <input type="hidden" name="mode" value="semantic" /> : null}
        <button type="submit" className="page-search-btn">
          搜索
        </button>
      </form>

      {keyword ? (
        <div className="source-chips" style={{ paddingLeft: 0, paddingRight: 0, paddingTop: 0 }}>
          <Link
            href={`/search?q=${encodeURIComponent(keyword)}`}
            className={`source-chip${searchMode === 'hybrid' ? ' is-on' : ''}`}
          >
            混合检索（关键词 + 语义）
          </Link>
          <Link
            href={`/search?q=${encodeURIComponent(keyword)}&mode=semantic`}
            className={`source-chip${searchMode === 'semantic' ? ' is-on' : ''}`}
          >
            纯语义相似（pgvector）
          </Link>
        </div>
      ) : null}

      {!keyword ? (
        <EmptyState
          mark={<IconSearch width={24} height={24} />}
          title="统一搜索摘取与笔记"
          desc="输入关键词或一段大意，同时检索网络摘取（全文 + 语义向量）和笔记本里的全部笔记。"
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
            <section className="search-section" aria-label="关键词匹配的网络摘取">
              <div className="search-section-title">
                <span>网络摘取 · 精确匹配（{exactList.length}）</span>
              </div>
              <ItemList items={exactList} mode="browse" collections={collections} query={keyword} />
              <LoadMore
                initialCursor={page?.nextCursor ?? null}
                filters={{ status: 'all', q: keyword }}
                query={keyword}
              />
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
          title={`没有找到「${keyword}」`}
          desc="换个说法试试，或检查条目是否在回收站中。"
        />
      )}
    </ListPage>
  );
}
