import type { SidebarData } from '@/lib/queries';
import BrandMark from './BrandMark';
import AddLinkDialog from './AddLinkDialog';
import CollectionNav from './CollectionNav';
import NotebookNav from './NotebookNav';
import NavItem from './NavItem';
import ThemeSwitch from './ThemeSwitch';
import {
  IconArchive,
  IconBookOpen,
  IconCanvas,
  IconGrid,
  IconInbox,
  IconLayers,
  IconPen,
  IconSearch,
  IconSettings,
  IconTag,
  IconTrash,
} from './icons';

type Props = {
  appName: string;
  data: SidebarData | null;
};

function Count({ n }: { n: number }) {
  return <span className={`count${n === 0 ? ' is-zero' : ''}`}>{n}</span>;
}

export default function Sidebar({ appName, data }: Props) {
  const counts = data?.counts ?? { inbox: 0, reading: 0, all: 0, archived: 0, trashed: 0 };
  const all = data?.collections ?? [];
  const roots = all.filter((c) => c.parentId === null);

  return (
    <aside className="sidebar" aria-label="导航">
      <div className="brand is-large">
        <BrandMark />
        <span className="brand-name" title={appName}>
          {appName}
        </span>
      </div>

      {/* 快速查找 + 新增（参考 Cubox：搜索框在 logo 下面，右侧是加号） */}
      <div className="sidebar-search">
        <form action="/search" method="get" role="search" className="sidebar-search-form">
          <IconSearch className="sidebar-search-icon" />
          <input
            className="sidebar-search-input"
            type="search"
            name="q"
            placeholder="快速查找"
            aria-label="快速查找"
          />
        </form>
        <AddLinkDialog variant="icon" />
      </div>

      <div className="sidebar-scroll">
        {/* ── 大类一：网络摘取 ── */}
        <div className="nav-group">
          <div className="nav-group-title">网络摘取</div>
          <NavItem href="/inbox">
            <IconInbox className="glyph" />
            <span className="label">未读</span>
            <Count n={counts.inbox} />
          </NavItem>
          <NavItem href="/all">
            <IconLayers className="glyph" />
            <span className="label">已收藏</span>
            <Count n={counts.all} />
          </NavItem>
          <NavItem href="/reading">
            <IconBookOpen className="glyph" />
            <span className="label">待读</span>
            <Count n={counts.reading} />
          </NavItem>
          <NavItem href="/archived">
            <IconArchive className="glyph" />
            <span className="label">归档</span>
            <Count n={counts.archived} />
          </NavItem>
          <NavItem href="/trash">
            <IconTrash className="glyph" />
            <span className="label">回收站</span>
            <Count n={counts.trashed} />
          </NavItem>

          <CollectionNav collections={all} />


        </div>

        {/* ── 大类二：笔记本（对齐 EdgeEver 的树） ── */}
        <div className="nav-group">
          <div className="nav-group-title">
            <span>笔记本</span>
          </div>

          <NavItem href="/notes">
            <IconPen className="glyph" />
            <span className="label">全部笔记</span>
          </NavItem>
          <NavItem href="/canvas">
            <IconCanvas className="glyph" />
            <span className="label">画布</span>
          </NavItem>
          <NavItem href="/tables">
            <IconGrid className="glyph" />
            <span className="label">表格</span>
          </NavItem>

          <NotebookNav notebooks={data?.notebooks ?? []} looseNotes={data?.looseNotes ?? 0} />

          <NavItem href="/notes/trash">
            <IconTrash className="glyph" />
            <span className="label">回收站</span>
          </NavItem>
          {data && data.tags.length > 0 ? (
            <div className="nav-section">
              <div className="nav-label">
                <span>标签</span>
              </div>
              {data.tags.slice(0, 8).map((name) => (
                <NavItem key={name} href={`/tag/${encodeURIComponent(name)}`}>
                  <IconTag className="glyph" />
                  <span className="label">{name}</span>
                </NavItem>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      <div className="sidebar-footer">
        <div className="sidebar-theme">
          <ThemeSwitch />
        </div>
        <NavItem href="/settings">
          <IconSettings className="glyph" />
          <span className="label">设置</span>
        </NavItem>
      </div>
    </aside>
  );
}
