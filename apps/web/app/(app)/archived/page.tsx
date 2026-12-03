import AutoRefresh from '@/components/AutoRefresh';
import EmptyState from '@/components/EmptyState';
import ItemCard from '@/components/ItemCard';
import ListPage from '@/components/ListPage';
import { IconArchive } from '@/components/icons';
import { hasProcessing, listItems } from '@/lib/items';

export const dynamic = 'force-dynamic';

/**
 * 归档
 *
 * 侧栏把「网络摘取」分成未读/已收藏/待读/归档/回收站五档，
 * 归档原来没有独立页面（只能从卡片上归档，进去看不到）。
 */
export default async function ArchivedPage() {
  const items = await listItems({ status: 'archived' });
  const list = items ?? [];

  return (
    <ListPage title="归档" dbReady={items !== null}>
      <AutoRefresh active={hasProcessing(list)} />
      {list.length > 0 ? (
        <div className="cards">
          {list.map((item) => (
            <ItemCard key={item.id} item={item} />
          ))}
        </div>
      ) : (
        <EmptyState
          mark={<IconArchive width={24} height={24} />}
          title="还没有归档的内容"
          desc="读完了、暂时不想再看到的内容会收到这里。"
        />
      )}
    </ListPage>
  );
}
