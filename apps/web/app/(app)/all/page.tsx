import AutoRefresh from '@/components/AutoRefresh';
import EmptyState from '@/components/EmptyState';
import InboxKeyboard from '@/components/InboxKeyboard';
import InstallHint from '@/components/InstallHint';
import ItemList from '@/components/ItemList';
import ListPage from '@/components/ListPage';
import LoadMore from '@/components/LoadMore';
import { IconLayers } from '@/components/icons';
import { hasProcessing, listItemsPage } from '@/lib/items';
import { listCollections } from '@/lib/taxonomy';
import { parseViewOptions } from '@/lib/viewOptions';

export const dynamic = 'force-dynamic';

type Props = { searchParams: Promise<{ sort?: string; source?: string; layout?: string }> };

export default async function AllItemsPage({ searchParams }: Props) {
  const view = parseViewOptions(await searchParams);
  const [page, collections] = await Promise.all([
    listItemsPage({
      status: 'all',
      source: view.source === 'all' ? undefined : view.source,
      sort: view.sort,
    }),
    listCollections().catch(() => []),
  ]);
  const list = page?.items ?? [];

  return (
    <ListPage title="全部" basePath="/all" view={view} dbReady={page !== null}>
      <AutoRefresh active={hasProcessing(list)} />
      <InboxKeyboard itemCount={list.length} mode="all" />
      <InstallHint />
      {list.length > 0 ? (
        <>
          <ItemList items={list} mode="browse" collections={collections} />
          <LoadMore
            initialCursor={page?.nextCursor ?? null}
            filters={{
              status: 'all',
              source: view.source === 'all' ? undefined : view.source,
              sort: view.sort,
            }}
          />
        </>
      ) : (
        <EmptyState
          mark={<IconLayers width={24} height={24} />}
          title="还没有任何条目"
          desc="所有已保存的内容都会集中在这里（不含回收站）。点击侧栏「+」开始新增链接。"
        />
      )}
    </ListPage>
  );
}
