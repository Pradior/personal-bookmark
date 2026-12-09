'use client';

import { openCommandPalette } from '@/lib/toast';

export default function SidebarCmdkTrigger() {
  return (
    <button
      type="button"
      className="sidebar-cmdk-kbd"
      onClick={openCommandPalette}
      title="打开全局命令面板（⌘K / Ctrl+K）"
      aria-label="打开全局命令面板"
    >
      ⌘K
    </button>
  );
}
