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
import { listCollections } from '@/lib/taxonomy';
import { relativeTime } from '@/lib/time';

export const dynamic = 'force-dynamic';

type Props = { searchParams: Promise<{ q?: string }> };

export default async function SearchPage({ searchParams }: Props) {
  const { q } = await searchParams;
  const keyword = (q ?? '').trim().slice(0, 200);

  const [page, matchedNotes, collections] = keyword
    ? await Promise.all([
        listItemsPage({ status: 'all', search: keyword, limit: 50 }),
        listNotes({ scope: 'all', search: keyword, limit: 30 }).catch(() => []),
        listCollections().catch(() => []),
      ])
    : [{ items: [], nextCursor: null }, [], []];

  const list = page?.items ?? [];
  const hasAny = list.length > 0 || matchedNotes.length > 0;

  return (
    <ListPage title={keyword ? `搜索 · ${keyword}` : '搜索'} dbReady={page !== null}>
      <AutoRefresh active={hasProcessing(list)} />
      <InboxKeyboard itemCount={list.length} />

      <form action="/search" method="get" role="search" className="page-search-form">
        <IconSearch className="page-search-icon" width={18} height={18} />
        <input
          type="search"
          name="q"
          defaultValue={keyword}
          placeholder="搜索网络摘取与笔记的标题、正文或摘要…"
          aria-label="搜索摘取与笔记"
          className="page-search-input"
          autoComplete="off"
        />
        <button type="submit" className="page-search-btn">
          搜索
        </button>
      </form>

      {!keyword ? (
        <EmptyState
          mark={<IconSearch width={24} height={24} />}
          title="统一搜索摘取与笔记"
          desc="输入关键词，同时检索网络摘取（标题、正文、摘要）和笔记本里的全部笔记，不含回收站。"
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

          {list.length > 0 ? (
            <section className="search-section" aria-label="匹配的网络摘取">
              {matchedNotes.length > 0 ? (
                <div className="search-section-title">
                  <span>网络摘取（{list.length}）</span>
                </div>
              ) : null}
              <ItemList items={list} mode="browse" collections={collections} query={keyword} />
              <LoadMore
                initialCursor={page?.nextCursor ?? null}
                filters={{ status: 'all', q: keyword }}
                query={keyword}
              />
            </section>
          ) : null}
        </>
      ) : (
        <EmptyState
          mark={<IconSearch width={24} height={24} />}
          title={`没有找到「${keyword}」`}
          desc="换个关键词试试，或检查条目是否在回收站中。"
        />
      )}
    </ListPage>
  );
}
