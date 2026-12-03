import AutoRefresh from '@/components/AutoRefresh';
import EmptyState from '@/components/EmptyState';
import ItemCard from '@/components/ItemCard';
import ListPage from '@/components/ListPage';
import { IconLayers } from '@/components/icons';
import { hasProcessing, listItems } from '@/lib/items';
import { parseViewOptions } from '@/lib/viewOptions';

export const dynamic = 'force-dynamic';

type Props = { searchParams: Promise<{ sort?: string; source?: string; layout?: string }> };

export default async function AllItemsPage({ searchParams }: Props) {
  const view = parseViewOptions(await searchParams);
  const items = await listItems({
    status: 'all',
    source: view.source === 'all' ? undefined : view.source,
    sort: view.sort,
  });
  const list = items ?? [];

  return (
    <ListPage title="已收藏" basePath="/all" view={view} dbReady={items !== null}>
      <AutoRefresh active={hasProcessing(list)} />
      {list.length > 0 ? (
        <div className="cards">
          {list.map((item) => (
            <ItemCard key={item.id} item={item} />
          ))}
        </div>
      ) : (
        <EmptyState
          mark={<IconLayers width={24} height={24} />}
          title="还没有任何条目"
          desc="所有保存过的内容都会出现在这里，包括已归档的。"
          hint={<span>公众号、小红书、抖音、速记，都在这一个列表里</span>}
        />
      )}
    </ListPage>
  );
}
