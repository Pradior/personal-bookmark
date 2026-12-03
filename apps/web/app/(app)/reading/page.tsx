import AutoRefresh from '@/components/AutoRefresh';
import EmptyState from '@/components/EmptyState';
import ItemCard from '@/components/ItemCard';
import ListPage from '@/components/ListPage';
import { IconBookOpen } from '@/components/icons';
import { hasProcessing, listItems } from '@/lib/items';
import { parseViewOptions } from '@/lib/viewOptions';

export const dynamic = 'force-dynamic';

type Props = { searchParams: Promise<{ sort?: string; layout?: string }> };

export default async function ReadingPage({ searchParams }: Props) {
  const view = parseViewOptions(await searchParams);
  const items = await listItems({ status: 'reading', sort: view.sort });
  const list = items ?? [];

  return (
    <ListPage title="待读" basePath="/reading" view={view} dbReady={items !== null}>
      <AutoRefresh active={hasProcessing(list)} />
      {list.length > 0 ? (
        <div className="cards">
          {list.map((item) => (
            <ItemCard key={item.id} item={item} />
          ))}
        </div>
      ) : (
        <EmptyState
          mark={<IconBookOpen width={24} height={24} />}
          title="还没有在读的内容"
          desc="已经开读但没读完的条目会留在这里，方便接着读。"
          hint={<span>阅读进度会在 Sprint 4 接上</span>}
        />
      )}
    </ListPage>
  );
}
