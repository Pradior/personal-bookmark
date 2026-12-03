import type { SidebarData } from '@/lib/queries';
import Link from 'next/link';
import BrandMark from './BrandMark';
import CollectionNav from './CollectionNav';
import NavItem from './NavItem';
import {
  IconBookOpen,
  IconInbox,
  IconLayers,
  IconPen,
  IconPlus,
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
      <div className="brand">
        <BrandMark />
        <span className="brand-name" title={appName}>
          {appName}
        </span>
      </div>

      {/*
        这里本来有两个 disabled 的占位按钮（「保存」「搜索」），
        是 Sprint 1/3 的预留位置，一直没接功能 —— 按下去没反应，还和
        顶栏的搜索框、收件箱的保存框重复。现在只留一个真能用的入口：
        「新建」跳到收件箱并把保存框聚焦（/inbox#save）。
      */}
      <div className="sidebar-actions">
        <Link className="btn btn-primary sidebar-new" href="/inbox#save">
          <IconPlus />
          新建
        </Link>
      </div>

      <div className="sidebar-scroll">
        <div className="nav-section">
          <NavItem href="/inbox">
            <IconInbox className="glyph" />
            <span className="label">收件箱</span>
            <Count n={counts.inbox} />
          </NavItem>
          <NavItem href="/reading">
            <IconBookOpen className="glyph" />
            <span className="label">待读</span>
            <Count n={counts.reading} />
          </NavItem>
          <NavItem href="/notes">
            <IconPen className="glyph" />
            <span className="label">笔记</span>
          </NavItem>
          <NavItem href="/canvas">
            <IconBookOpen className="glyph" />
            <span className="label">画布</span>
          </NavItem>
          <NavItem href="/tables">
            <IconLayers className="glyph" />
            <span className="label">表格</span>
          </NavItem>
          <NavItem href="/all">
            <IconLayers className="glyph" />
            <span className="label">全部条目</span>
            <Count n={counts.all} />
          </NavItem>
          <NavItem href="/trash">
            <IconTrash className="glyph" />
            <span className="label">回收站</span>
            <Count n={counts.trashed} />
          </NavItem>
        </div>

        <CollectionNav collections={all} />

        {data && data.tags.length > 0 && (
          <div className="nav-section">
            <div className="nav-label">
              <span>标签</span>
            </div>
            {data.tags.map((name) => (
              <NavItem key={name} href={`/tag/${encodeURIComponent(name)}`}>
                <IconTag className="glyph" />
                <span className="label">{name}</span>
              </NavItem>
            ))}
          </div>
        )}
      </div>

      <div className="sidebar-footer">
        <NavItem href="/settings">
          <IconSettings className="glyph" />
          <span className="label">设置</span>
        </NavItem>
      </div>
    </aside>
  );
}
