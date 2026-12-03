'use client';

import type { ReactNode } from 'react';
import DetailPane from './DetailPane';
import ThemeSwitch from './ThemeSwitch';
import ViewOptionsBar from './ViewOptionsBar';
import { WorkspaceProvider } from './WorkspaceContext';
import type { ViewOptions } from '@/lib/viewOptions';

type Props = {
  title: string;
  dbReady: boolean;
  children: ReactNode;
  /** 当前列表对应的路由（视图选项改参数时用） */
  basePath?: string;
  /** 视图选项（排序 / 类别 / 布局） */
  view?: ViewOptions;
  /** 非列表页（如搜索结果、设置）不显示视图按钮 */
  hideViewOptions?: boolean;
};

/**
 * 列表区 + 阅读区骨架（SPEC §9.2 / §9.4 / §9.9）。
 * 三栏断点由 .shell 的 grid 决定，这里只负责两栏的内容。
 *
 * 是客户端组件的唯一原因：右栏预览需要"当前选中哪一条"这个状态，
 * 而选中来自列表点击。状态必须活在两栏的共同祖先里。
 */
export default function ListPage({ title, dbReady, children, basePath, view, hideViewOptions }: Props) {
  return (
    <WorkspaceProvider>
      <main className="list-pane" data-layout={view?.layout ?? "grid"}>
        <div className="topbar">
          <h1 className="topbar-title">{title}</h1>
          <div className="topbar-tools">
            {view && !hideViewOptions ? <ViewOptionsBar basePath={basePath ?? '/'} view={view} /> : null}
            <ThemeSwitch />
          </div>
        </div>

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
