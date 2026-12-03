import AutoRefresh from '@/components/AutoRefresh';
import EmptyState from '@/components/EmptyState';
import InboxKeyboard from '@/components/InboxKeyboard';
import InstallHint from '@/components/InstallHint';
import ItemList from '@/components/ItemList';
import LoadMore from '@/components/LoadMore';
import ListPage from '@/components/ListPage';
import { IconInbox } from '@/components/icons';
import { hasProcessing, listItemsPage } from '@/lib/items';
import { listCollections } from '@/lib/taxonomy';
import { parseViewOptions } from '@/lib/viewOptions';

export const dynamic = 'force-dynamic';

type Props = {
  searchParams: Promise<{ source?: string; sort?: string; layout?: string }>;
};

export default async function InboxPage({ searchParams }: Props) {
  const params = await searchParams;
  const view = parseViewOptions(params);

  const [page, collections] = await Promise.all([
    listItemsPage({
      status: 'inbox',
      source: view.source === 'all' ? undefined : view.source,
      sort: view.sort,
    }),
    listCollections().catch(() => []),
  ]);
  const list = page?.items ?? [];

  return (
    <ListPage title="未读" dbReady={page !== null} basePath="/inbox" view={view}>
      <AutoRefresh active={hasProcessing(list)} />
      <InboxKeyboard itemCount={list.length} />
      <InstallHint />

      {list.length > 0 ? (
        <>
          <ItemList items={list} mode="inbox" collections={collections} />
          <LoadMore
            initialCursor={page?.nextCursor ?? null}
            filters={{ status: 'inbox', source: view.source === 'all' ? undefined : view.source, sort: view.sort }}
          />
        </>
      ) : (
        <EmptyState
          mark={<IconInbox width={24} height={24} />}
          title={view.source !== 'all' ? '这个类别下还没有条目' : '收件箱是空的'}
          desc={
            view.source !== 'all'
              ? '换个类别看看，或者点侧栏的「+」新增链接。'
              : '点侧栏搜索框右边的「+」粘贴链接，正文和图片会被抓下来存到本地。'
          }
          hint={
            <>
              <span className="kbd">Ctrl</span>
              <span className="kbd">V</span>
              <span>粘到上面的输入框</span>
            </>
          }
        />
      )}
    </ListPage>
  );
}
