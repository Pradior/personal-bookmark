import type { SVGProps } from 'react';

/** 手写的最小图标集（Lucide 风格线性图标，避免为 6 个图标引一个包） */

type Props = SVGProps<SVGSVGElement>;

function base(props: Props) {
  return {
    width: 16,
    height: 16,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.75,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
    ...props,
  };
}

export function IconTrash(props: Props) {
  return (
    <svg {...base(props)}>
      <path d="M3 6h18" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      <path d="M10 11v6" />
      <path d="M14 11v6" />
    </svg>
  );
}


export function IconPen(props: Props) {
  return (
    <svg {...base(props)}>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

export function IconInbox(props: Props) {
  return (
    <svg {...base(props)}>
      <path d="M22 12h-6l-2 3h-4l-2-3H2" />
      <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
    </svg>
  );
}

export function IconBookOpen(props: Props) {
  return (
    <svg {...base(props)}>
      <path d="M12 7v14" />
      <path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z" />
    </svg>
  );
}

export function IconLayers(props: Props) {
  return (
    <svg {...base(props)}>
      <path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z" />
      <path d="m6.08 9.5-3.5 1.6a1 1 0 0 0 0 1.81l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9a1 1 0 0 0 0-1.83l-3.5-1.59" />
    </svg>
  );
}

export function IconFolder(props: Props) {
  return (
    <svg {...base(props)}>
      <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2z" />
    </svg>
  );
}

export function IconTag(props: Props) {
  return (
    <svg {...base(props)}>
      <path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z" />
      <circle cx="7.5" cy="7.5" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function IconSearch(props: Props) {
  return (
    <svg {...base(props)}>
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );
}


export function IconSettings(props: Props) {
  return (
    <svg {...base(props)}>
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

/* ── 编辑器工具栏（参考 EdgeEver：图标 + tooltip） ─── */

export function IconBold(props: Props) {
  return (
    <svg {...base(props)}>
      <path d="M6 4h7a4 4 0 0 1 0 8H6z" />
      <path d="M6 12h8a4 4 0 0 1 0 8H6z" />
    </svg>
  );
}

export function IconItalic(props: Props) {
  return (
    <svg {...base(props)}>
      <path d="M19 4h-9" />
      <path d="M14 20H5" />
      <path d="m15 4-4 16" />
    </svg>
  );
}

export function IconStrike(props: Props) {
  return (
    <svg {...base(props)}>
      <path d="M16 4H9a3 3 0 0 0 0 6h6a3 3 0 0 1 0 6H6" />
      <path d="M4 12h16" />
    </svg>
  );
}

export function IconHeading1(props: Props) {
  return (
    <svg {...base(props)}>
      <path d="M4 6v12" />
      <path d="M12 6v12" />
      <path d="M4 12h8" />
      <path d="M17 10h2v8" />
    </svg>
  );
}


export function IconList(props: Props) {
  return (
    <svg {...base(props)}>
      <path d="M9 6h12" />
      <path d="M9 12h12" />
      <path d="M9 18h12" />
      <path d="M4 6h.01" />
      <path d="M4 12h.01" />
      <path d="M4 18h.01" />
    </svg>
  );
}

export function IconListOrdered(props: Props) {
  return (
    <svg {...base(props)}>
      <path d="M10 6h10" />
      <path d="M10 12h10" />
      <path d="M10 18h10" />
      <path d="M4 6h1v4" />
      <path d="M3 14h2l-2 3h2" />
    </svg>
  );
}

export function IconQuote(props: Props) {
  return (
    <svg {...base(props)}>
      <path d="M7 7h4v6H5V9a2 2 0 0 1 2-2Z" />
      <path d="M17 7h4v6h-6V9a2 2 0 0 1 2-2Z" />
    </svg>
  );
}

export function IconCode(props: Props) {
  return (
    <svg {...base(props)}>
      <path d="m16 18 6-6-6-6" />
      <path d="m8 6-6 6 6 6" />
    </svg>
  );
}

export function IconCodeBlock(props: Props) {
  return (
    <svg {...base(props)}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="m9 10-2 2 2 2" />
      <path d="m15 10 2 2-2 2" />
    </svg>
  );
}

export function IconLink(props: Props) {
  return (
    <svg {...base(props)}>
      <path d="M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1" />
      <path d="M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1" />
    </svg>
  );
}

export function IconImage(props: Props) {
  return (
    <svg {...base(props)}>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <circle cx="9" cy="9" r="1.6" />
      <path d="m21 15-5-5L5 21" />
    </svg>
  );
}

/** 思维导图：中心节点 + 两条分支 */
export function IconMindmap(props: Props) {
  return (
    <svg {...base(props)}>
      <rect x="9" y="10" width="6" height="4" rx="1" />
      <path d="M9 12H5" />
      <path d="M19 12h-4" />
      <circle cx="4" cy="12" r="1.4" />
      <circle cx="20" cy="12" r="1.4" />
      <path d="M12 10V6" />
      <circle cx="12" cy="5" r="1.4" />
    </svg>
  );
}

/** 章节导航：三条不同长度的线 */
export function IconToc(props: Props) {
  return (
    <svg {...base(props)}>
      <path d="M4 6h16" />
      <path d="M7 12h13" />
      <path d="M10 18h10" />
    </svg>
  );
}

export function IconEye(props: Props) {
  return (
    <svg {...base(props)}>
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="2.6" />
    </svg>
  );
}

export function IconClock(props: Props) {
  return (
    <svg {...base(props)}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

export function IconPin(props: Props) {
  return (
    <svg {...base(props)}>
      <path d="M12 17v5" />
      <path d="M9 3h6l-1 6 3 3v2H7v-2l3-3-1-6Z" />
    </svg>
  );
}

export function IconArchive(props: Props) {
  return (
    <svg {...base(props)}>
      <rect x="3" y="4" width="18" height="4" rx="1" />
      <path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8" />
      <path d="M10 12h4" />
    </svg>
  );
}

export function IconShare(props: Props) {
  return (
    <svg {...base(props)}>
      <circle cx="18" cy="5" r="2.6" />
      <circle cx="6" cy="12" r="2.6" />
      <circle cx="18" cy="19" r="2.6" />
      <path d="m8.3 10.8 7.4-4.3" />
      <path d="m8.3 13.2 7.4 4.3" />
    </svg>
  );
}

/** 模板：一页纸 + 折角 */
export function IconTemplate(props: Props) {
  return (
    <svg {...base(props)}>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" />
      <path d="M14 3v5h5" />
      <path d="M9 13h6" />
      <path d="M9 17h4" />
    </svg>
  );
}

/** AI：闪光 */
export function IconSparkle(props: Props) {
  return (
    <svg {...base(props)}>
      <path d="M12 3v4" />
      <path d="M12 17v4" />
      <path d="M3 12h4" />
      <path d="M17 12h4" />
      <path d="m5.6 5.6 2.8 2.8" />
      <path d="m15.6 15.6 2.8 2.8" />
      <path d="m18.4 5.6-2.8 2.8" />
      <path d="m8.4 15.6-2.8 2.8" />
    </svg>
  );
}

/** 画布：画框 + 两个图形 */
export function IconCanvas(props: Props) {
  return (
    <svg {...base(props)}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="8" cy="10" r="1.6" />
      <path d="m4 18 5-5 3 3 3-3 5 5" />
    </svg>
  );
}

/** 表格：网格 */
export function IconGrid(props: Props) {
  return (
    <svg {...base(props)}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 10h18" />
      <path d="M3 15h18" />
      <path d="M9 4v16" />
    </svg>
  );
}

/** 全屏 / 退出全屏 */
export function IconExpand(props: Props) {
  return (
    <svg {...base(props)}>
      <path d="M4 9V4h5" />
      <path d="M20 15v5h-5" />
      <path d="M15 4h5v5" />
      <path d="M9 20H4v-5" />
    </svg>
  );
}

export function IconCollapse(props: Props) {
  return (
    <svg {...base(props)}>
      <path d="M9 4v5H4" />
      <path d="M15 20v-5h5" />
      <path d="M20 9h-5V4" />
      <path d="M4 15h5v5" />
    </svg>
  );
}

/** 地球：打开原文 */
export function IconGlobe(props: Props) {
  return (
    <svg {...base(props)}>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <path d="M12 3a15 15 0 0 1 0 18a15 15 0 0 1 0-18Z" />
    </svg>
  );
}

export function IconArrowUp(props: Props) {
  return (
    <svg {...base(props)}>
      <path d="M12 19V5" />
      <path d="m6 11 6-6 6 6" />
    </svg>
  );
}

export function IconArrowDown(props: Props) {
  return (
    <svg {...base(props)}>
      <path d="M12 5v14" />
      <path d="m6 13 6 6 6-6" />
    </svg>
  );
}

export function IconChevronLeft(props: Props) {
  return (
    <svg {...base(props)}>
      <path d="m15 18-6-6 6-6" />
    </svg>
  );
}

export function IconPlus(props: Props) {
  return (
    <svg {...base(props)}>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </svg>
  );
}

/** 侧栏折叠/展开 */
export function IconSidebar(props: Props) {
  return (
    <svg {...base(props)}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16" />
    </svg>
  );
}

/** 收藏（星标） */
export function IconStar({ filled = false, ...props }: Props & { filled?: boolean }) {
  return (
    <svg {...base(props)} fill={filled ? 'currentColor' : 'none'}>
      <path d="m12 3.2 2.7 5.5 6.1.9-4.4 4.3 1 6-5.4-2.8-5.4 2.8 1-6-4.4-4.3 6.1-.9L12 3.2Z" />
    </svg>
  );
}

/** 已读 / 完成 */
export function IconCheck(props: Props) {
  return (
    <svg {...base(props)}>
      <circle cx="12" cy="12" r="9" />
      <path d="m8.5 12.2 2.4 2.4 4.8-5.2" />
    </svg>
  );
}

/** 在独立页面打开 */
export function IconExternalLink(props: Props) {
  return (
    <svg {...base(props)}>
      <path d="M14 4h6v6" />
      <path d="M10 14 20 4" />
      <path d="M18 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5" />
    </svg>
  );
}

/** 流程图：分支节点与连线 */
export function IconFlow(props: Props) {
  return (
    <svg {...base(props)}>
      <rect x="3" y="4" width="6" height="5" rx="1.5" />
      <rect x="15" y="4" width="6" height="5" rx="1.5" />
      <rect x="9" y="15" width="6" height="5" rx="1.5" />
      <path d="M6 9v3h12V9" />
      <path d="M12 12v3" />
    </svg>
  );
}

/** 架构图：三层系统模块 */
export function IconArch(props: Props) {
  return (
    <svg {...base(props)}>
      <rect x="4" y="3.5" width="16" height="4" rx="1.2" />
      <rect x="4" y="10" width="7" height="4" rx="1.2" />
      <rect x="13" y="10" width="7" height="4" rx="1.2" />
      <rect x="4" y="16.5" width="16" height="4" rx="1.2" />
    </svg>
  );
}

/** 信息图：柱状数据图 */
export function IconChart(props: Props) {
  return (
    <svg {...base(props)}>
      <path d="M4 19.5h16" />
      <rect x="5.5" y="11" width="3" height="8.5" rx="1" />
      <rect x="10.5" y="6.5" width="3" height="13" rx="1" />
      <rect x="15.5" y="9" width="3" height="10.5" rx="1" />
    </svg>
  );
}

/** 海报：竖版画框 */
export function IconPoster(props: Props) {
  return (
    <svg {...base(props)}>
      <rect x="5" y="3" width="14" height="18" rx="2" />
      <path d="M8.5 8h7" />
      <path d="M8.5 11.5h4.5" />
      <rect x="8.5" y="14.5" width="7" height="3.5" rx="0.8" />
    </svg>
  );
}
