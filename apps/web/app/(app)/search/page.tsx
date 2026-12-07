import AutoRefresh from '@/components/AutoRefresh';
import EmptyState from '@/components/EmptyState';
import InboxKeyboard from '@/components/InboxKeyboard';
import ItemList from '@/components/ItemList';
import ListPage from '@/components/ListPage';
import LoadMore from '@/components/LoadMore';
import { IconSearch } from '@/components/icons';
import { hasProcessing, listItemsPage } from '@/lib/items';

export const dynamic = 'force-dynamic';

type Props = { searchParams: Promise<{ q?: string }> };

export default async function SearchPage({ searchParams }: Props) {
  const { q } = await searchParams;
  const keyword = (q ?? '').trim().slice(0, 200);

  // 第一页 50 条；剩下的靠"加载更多"用游标续拉。
  // 之前是硬取 100 条然后没了 —— 超过 100 条的结果直接看不到。
  const page = keyword
    ? await listItemsPage({ status: 'all', search: keyword, limit: 50 })
    : { items: [], nextCursor: null };

  const list = page?.items ?? [];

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
          placeholder="搜索标题、正文或摘要…"
          aria-label="搜索"
          className="page-search-input"
          autoComplete="off"
        />
        <button type="submit" className="page-search-btn">
          搜索
        </button>
      </form>

      <div className="banner" style={{ marginBottom: 12 }}>
        <div style={{ fontSize: 12.5, lineHeight: 1.6 }}>
          搜索范围：标题、正文、摘要。中文按子串匹配（不依赖分词），所以「面包超人」也能命中
          「面包超人的新单元」。不含回收站。命中的词在标题和摘要里会高亮。
        </div>
      </div>

      {!keyword ? (
        <EmptyState
          mark={<IconSearch width={24} height={24} />}
          title="输入关键词开始搜索"
          desc="在上方搜索框里输入关键词，点击搜索即可。"
        />
      ) : list.length > 0 ? (
        <>
          <ItemList items={list} mode="browse" query={keyword} />
          <LoadMore
            initialCursor={page?.nextCursor ?? null}
            filters={{ status: 'all', q: keyword }}
            query={keyword}
          />
        </>
      ) : (
        <EmptyState
          mark={<IconSearch width={24} height={24} />}
          title={`没有找到「${keyword}」`}
          desc="换个说法试试，或者确认这条内容是否还在收件箱里。"
        />
      )}
    </ListPage>
  );
}
