import AutoRefresh from '@/components/AutoRefresh';
import EmptyState from '@/components/EmptyState';
import ItemList from '@/components/ItemList';
import ListPage from '@/components/ListPage';
import { IconStar } from '@/components/icons';
import { hasProcessing, listItems } from '@/lib/items';
import { listCollections } from '@/lib/taxonomy';
import { parseViewOptions } from '@/lib/viewOptions';

export const dynamic = 'force-dynamic';

type Props = { searchParams: Promise<{ sort?: string; source?: string; layout?: string }> };

export default async function StarredPage({ searchParams }: Props) {
  const view = parseViewOptions(await searchParams);
  const [items, collections] = await Promise.all([
    listItems({
      status: 'all',
      starred: true,
      source: view.source === 'all' ? undefined : view.source,
      sort: view.sort,
    }),
    listCollections().catch(() => []),
  ]);
  const list = items ?? [];

  return (
    <ListPage title="收藏" basePath="/starred" view={view} dbReady={items !== null}>
      <AutoRefresh active={hasProcessing(list)} />
      {list.length > 0 ? (
        <ItemList items={list} mode="browse" collections={collections} />
      ) : (
        <EmptyState
          mark={<IconStar width={24} height={24} />}
          title="还没有收藏的内容"
          desc="新抓取的文章默认放在「未读」。点击文章顶栏的「☆」或在「⋯」菜单里选择「收藏」即可保存喜欢的内容。"
        />
      )}
    </ListPage>
  );
}
