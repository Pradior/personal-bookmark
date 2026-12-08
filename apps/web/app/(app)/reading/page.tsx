import AutoRefresh from '@/components/AutoRefresh';
import EmptyState from '@/components/EmptyState';
import ItemList from '@/components/ItemList';
import ListPage from '@/components/ListPage';
import { IconBookOpen } from '@/components/icons';
import { hasProcessing, listItems } from '@/lib/items';
import { listCollections } from '@/lib/taxonomy';
import { parseViewOptions } from '@/lib/viewOptions';

export const dynamic = 'force-dynamic';

type Props = { searchParams: Promise<{ sort?: string; source?: string; layout?: string }> };

export default async function ReadingPage({ searchParams }: Props) {
  const view = parseViewOptions(await searchParams);
  const [items, collections] = await Promise.all([
    listItems({
      status: 'todo',
      source: view.source === 'all' ? undefined : view.source,
      sort: view.sort,
    }),
    listCollections().catch(() => []),
  ]);
  const list = items ?? [];

  return (
    <ListPage title="待读" basePath="/reading" view={view} dbReady={items !== null}>
      <AutoRefresh active={hasProcessing(list)} />
      {list.length > 0 ? (
        <ItemList items={list} mode="browse" collections={collections} />
      ) : (
        <EmptyState
          mark={<IconBookOpen width={24} height={24} />}
          title="待读清单已清空"
          desc="新收录的文章和还没读完的内容会自动出现在这里；读完或点「标为已读」后会自动移入归档。"
        />
      )}
    </ListPage>
  );
}
