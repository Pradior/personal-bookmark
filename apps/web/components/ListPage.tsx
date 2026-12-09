'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import DetailPane from './DetailPane';
import MobilePullRefresh from './MobilePullRefresh';
import { WorkspaceProvider } from './WorkspaceContext';
import { PaneResizeHandle, SidebarCollapseButton } from './WorkspaceLayoutControls';
import {
  LAYOUT_OPTIONS,
  SORT_OPTIONS,
  SOURCE_OPTIONS,
  buildViewHref,
  type ListLayout,
  type ListSort,
  type ListSource,
  type ViewOptions,
} from '@/lib/viewOptions';

type Props = {
  title: string;
  dbReady: boolean;
  children: ReactNode;
  /** 当前列表对应的路由（视图选项改参数时用） */
  basePath?: string;
  /** 视图选项（排序 / 类别 / 布局） */
  view?: ViewOptions;
  /** 顶栏右侧额外操作（如集合的重命名/删除按钮） */
  headerExtra?: ReactNode;
};

/**
 * 列表区骨架
 *
 * 顶栏只有三样：**当前在哪**（标题）、**怎么排**、**怎么显示**。
 * 类别做成标题下面的一排 chip —— 全部摊在外面，不用点开面板找。
 *
 * 之前试过「一个按钮弹出面板装三个下拉 + 两张布局卡片」，太绕：
 * 要改排序得先点按钮、再点下拉、再选，而且面板会把列表挡一半。
 *
 * 是客户端组件的唯一原因：右栏预览需要「当前选中哪一条」这个状态。
 */
export default function ListPage({ title, dbReady, children, basePath, view, headerExtra }: Props) {
  const path = basePath ?? '/';

  return (
    <WorkspaceProvider>
      <main className="list-pane" data-layout={view?.layout ?? 'grid'}>
        <MobilePullRefresh />
        <PaneResizeHandle target="sidebar" side="left" />
        <PaneResizeHandle target="list" side="right" />
        <div className="topbar">
          <div className="topbar-left">
            <SidebarCollapseButton />
            <h1 className="topbar-title">{title}</h1>
          </div>

          {headerExtra ? <div className="topbar-extra">{headerExtra}</div> : null}

          {view ? (
            <div className="topbar-tools">
              <select
                className="sort-select"
                value={view.sort}
                onChange={(e) => {
                  window.location.href = buildViewHref(path, {
                    ...view,
                    sort: e.target.value as ListSort,
                  });
                }}
                aria-label="排序"
                title="排序"
              >
                {SORT_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>

              <div className="layout-toggle" role="group" aria-label="布局">
                {LAYOUT_OPTIONS.map((o) => (
                  <button
                    key={o.value}
                    type="button"
                    className={`layout-btn${view.layout === o.value ? ' is-on' : ''}`}
                    onClick={() => {
                      window.location.href = buildViewHref(path, {
                        ...view,
                        layout: o.value as ListLayout,
                      });
                    }}
                    aria-pressed={view.layout === o.value}
                    title={o.label}
                    aria-label={o.label}
                  >
                    <span className={`layout-glyph is-${o.value}`} aria-hidden />
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        {view ? (
          <div className="source-chips" role="group" aria-label="类别">
            {SOURCE_OPTIONS.map((o) => (
              <Link
                key={o.value}
                href={buildViewHref(path, { ...view, source: o.value as ListSource })}
                className={`source-chip${view.source === o.value ? ' is-on' : ''}`}
                aria-current={view.source === o.value ? 'true' : undefined}
              >
                {o.label}
              </Link>
            ))}
          </div>
        ) : null}

        {!dbReady && (
          <div className="banner is-warn" role="status">
            <div>
              <strong>数据库未连接。</strong> 界面已就绪，但列表与计数都是空的。
              <br />
              本地开发：<code>docker compose up -d pb-db</code> 然后 <code>pnpm db:migrate</code>。
              也可以打开 <code>/api/v1/health</code> 看诊断。
            </div>
          </div>
        )}

        <div className="list-body">{children}</div>
      </main>

      <aside className="detail-pane" aria-label="阅读区">
        <DetailPane />
      </aside>
    </WorkspaceProvider>
  );
}
