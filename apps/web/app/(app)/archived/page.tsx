import AutoRefresh from '@/components/AutoRefresh';
import EmptyState from '@/components/EmptyState';
import ItemList from '@/components/ItemList';
import ListPage from '@/components/ListPage';
import { IconArchive } from '@/components/icons';
import { hasProcessing, listItems } from '@/lib/items';
import { listCollections } from '@/lib/taxonomy';
import { parseViewOptions } from '@/lib/viewOptions';

export const dynamic = 'force-dynamic';

/**
 * 归档（已读）
 */
type Props = { searchParams: Promise<{ sort?: string; source?: string; layout?: string }> };

export default async function ArchivedPage({ searchParams }: Props) {
  const view = parseViewOptions(await searchParams);
  const [items, collections] = await Promise.all([
    listItems({
      status: 'archived',
      source: view.source === 'all' ? undefined : view.source,
      sort: view.sort,
    }),
    listCollections().catch(() => []),
  ]);
  const list = items ?? [];

  return (
    <ListPage title="归档" basePath="/archived" view={view} dbReady={items !== null}>
      <AutoRefresh active={hasProcessing(list)} />
      {list.length > 0 ? (
        <ItemList items={list} mode="browse" collections={collections} />
      ) : (
        <EmptyState
          mark={<IconArchive width={24} height={24} />}
          title="还没有归档的内容"
          desc="读完了、或手动标为已读的内容会收纳到这里。"
        />
      )}
    </ListPage>
  );
}
