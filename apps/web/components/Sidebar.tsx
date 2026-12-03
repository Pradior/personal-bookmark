import type { SidebarData } from '@/lib/queries';
import { env } from '@/lib/env';
import BrandMark from './BrandMark';
import CollectionNav from './CollectionNav';
import NavItem from './NavItem';
import {
  IconBookOpen,
  IconInbox,
  IconLayers,
  IconPen,
  IconPlus,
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
      <div className="brand">
        <BrandMark />
        <span className="brand-name" title={appName}>
          {appName}
        </span>
      </div>

      <div className="sidebar-actions">
        {/* Sprint 1 接保存框；先占位，避免布局跳动 */}
        <button type="button" className="btn btn-primary" disabled title="Sprint 1 开放">
          <IconPlus />
          保存
        </button>
        <button type="button" className="btn btn-icon" disabled title="Sprint 3 开放">
          <IconSearch />
          <span className="sr-only">搜索</span>
        </button>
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
          {/* 装了 EdgeEver 才显示：富文本/多维表格/思维导图/海报/AI/插件都在那边 */}
          {env.edgeEverUrl ? (
            <a
              className="nav-item"
              href={env.edgeEverUrl}
              target="_blank"
              rel="noopener noreferrer"
              title="完整知识库（EdgeEver）"
            >
              <IconBookOpen className="glyph" />
              <span className="label">知识库 ↗</span>
            </a>
          ) : null}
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
