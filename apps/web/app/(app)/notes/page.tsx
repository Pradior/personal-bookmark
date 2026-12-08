import NotesWorkspace from '@/components/notes/NotesWorkspace';
import { getNote, listNotebooks, listNotes } from '@/lib/notebooks';
import { env } from '@/lib/env';

export const dynamic = 'force-dynamic';

type Props = {
  searchParams: Promise<{
    nb?: string;
    q?: string;
    tag?: string;
    scope?: string;
    note?: string;
    panel?: string;
  }>;
};

/**
 * 笔记本（参考 EdgeEver 的三栏工作区）
 *
 * 选中状态全部走 URL：`?note=<id>&nb=<id>&q=&scope=`。
 * 这样刷新、后退、分享链接都能回到原处，组件里也不用维护"当前选中哪条"。
 */
export default async function NotesPage({ searchParams }: Props) {
  const params = await searchParams;

  const scope =
    params.scope === 'pinned' || params.scope === 'archived' ? params.scope : 'all';
  // nb=none 表示「未分类」；其它值当 UUID 用
  const onlyUnfiled = params.nb === 'none';
  const notebookId = onlyUnfiled ? null : (params.nb ?? null);
  const q = (params.q ?? '').slice(0, 120);
  const tag = params.tag ?? null;

  const notebooks = await listNotebooks().catch(() => []);

  const notes = await listNotes({
    // 指定了笔记本（或「未分类」）就按笔记本查，否则按 scope（全部/置顶/归档）
    scope: notebookId || onlyUnfiled ? 'notebook' : scope,
    notebookId,
    search: q,
    tag,
    limit: 300,
  }).catch(() => []);

  const selectedId = params.note ?? notes[0]?.id ?? null;
  const selected = selectedId ? await getNote(selectedId).catch(() => null) : null;

  return (
    <NotesWorkspace
      notebooks={notebooks}
      notes={notes}
      selected={selected}
      filter={{ scope, notebookId, tag, q }}
      richEditor={env.richEditor}
      initialMobileEditor={Boolean(params.note) || params.panel === 'templates'}
      initialPanel={params.panel === 'templates' ? 'templates' : null}
    />
  );
}
