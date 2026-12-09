'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { COMMAND_PALETTE_EVENT, showToast } from '@/lib/toast';
import { buildSmartViewHref, type SmartFilter } from '@/lib/smartViews';

type CmdEntry = {
  id: string;
  group: string;
  label: string;
  hint?: string;
  run: () => void | Promise<void>;
};

type SearchPayload = {
  items: { id: string; title: string | null; siteName: string | null; source: string }[];
  notes: { id: string; title: string }[];
  collections: { id: string; name: string }[];
  tags: string[];
  smartViews: { id: string; name: string; filter: SmartFilter }[];
};

export default function CommandPalette() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [query, setQuery] = useState('');
  const [data, setData] = useState<SearchPayload>({
    items: [],
    notes: [],
    collections: [],
    tags: [],
    smartViews: [],
  });
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => setMounted(true), []);

  const close = useCallback(() => {
    setOpen(false);
    setQuery('');
    setActive(0);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((v) => !v);
      } else if (e.key === 'Escape' && open) {
        close();
      }
    };
    const onEvent = () => setOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener(COMMAND_PALETTE_EVENT, onEvent);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener(COMMAND_PALETTE_EVENT, onEvent);
    };
  }, [close, open]);

  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => inputRef.current?.focus());
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/v1/command-search?q=${encodeURIComponent(query.trim())}`, {
        signal: ctrl.signal,
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((payload: SearchPayload | null) => {
          if (payload) {
            setData(payload);
            setActive(0);
          }
        })
        .catch(() => undefined);
    }, query.trim() ? 140 : 0);

    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [open, query]);

  const setTheme = useCallback((mode: 'light' | 'dark' | 'sepia') => {
    document.documentElement.dataset.theme = mode;
    document.documentElement.dataset.themePref = mode;
    try {
      localStorage.setItem('pb-theme', mode);
    } catch {
      /* ignore */
    }
    showToast({
      message: `已切换为${mode === 'dark' ? '深色' : mode === 'sepia' ? '护眼' : '浅色'}主题`,
    });
  }, []);

  const staticCommands: CmdEntry[] = useMemo(
    () => [
      { id: 'nav-all', group: '快速跳转', label: '全部摘取', hint: '/all', run: () => router.push('/all') },
      { id: 'nav-starred', group: '快速跳转', label: '已收藏', hint: '/starred', run: () => router.push('/starred') },
      { id: 'nav-inbox', group: '快速跳转', label: '未读清单', hint: '/inbox', run: () => router.push('/inbox') },
      { id: 'nav-hl', group: '快速跳转', label: '标注中心', hint: '/highlights', run: () => router.push('/highlights') },
      { id: 'nav-notes', group: '快速跳转', label: '全部笔记', hint: '/notes', run: () => router.push('/notes') },
      { id: 'nav-tables', group: '快速跳转', label: '多维表格', hint: '/tables', run: () => router.push('/tables') },
      { id: 'nav-canvas', group: '快速跳转', label: '画布', hint: '/canvas', run: () => router.push('/canvas') },
      { id: 'nav-feeds', group: '快速跳转', label: 'RSS 订阅管理', hint: '设置', run: () => router.push('/settings?tab=feeds') },
      { id: 'nav-maint', group: '快速跳转', label: '死链与重复体检', hint: '设置', run: () => router.push('/settings?tab=maintenance') },
      { id: 'nav-import', group: '快速跳转', label: '批量导入与备份', hint: '设置', run: () => router.push('/settings?tab=export') },
      {
        id: 'act-note',
        group: '快捷操作',
        label: '新建空白笔记',
        hint: 'Markdown',
        run: async () => {
          const res = await fetch('/api/v1/notes', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ title: '', contentMd: '' }),
          });
          if (res.ok) {
            const created = (await res.json()) as { id: string };
            router.push(`/notes?note=${created.id}`);
          }
        },
      },
      { id: 'act-light', group: '快捷操作', label: '切换为浅色主题', run: () => setTheme('light') },
      { id: 'act-dark', group: '快捷操作', label: '切换为深色主题', run: () => setTheme('dark') },
      { id: 'act-sepia', group: '快捷操作', label: '切换为护眼主题', run: () => setTheme('sepia') },
    ],
    [router, setTheme],
  );

  const entries: CmdEntry[] = useMemo(() => {
    const out: CmdEntry[] = [];
    const q = query.trim().toLowerCase();

    if (q) {
      out.push({
        id: 'full-search',
        group: '全文与语义检索',
        label: `搜索「${query.trim()}」`,
        hint: '进入完整多维搜索页',
        run: () => router.push(`/search?q=${encodeURIComponent(query.trim())}`),
      });
    }

    for (const it of data.items) {
      out.push({
        id: `item-${it.id}`,
        group: '网络摘取',
        label: it.title || '无标题',
        hint: it.siteName || it.source,
        run: () => router.push(`/item/${it.id}`),
      });
    }

    for (const n of data.notes) {
      out.push({
        id: `note-${n.id}`,
        group: '笔记',
        label: n.title || '无标题笔记',
        hint: '笔记本',
        run: () => router.push(`/notes?note=${n.id}`),
      });
    }

    for (const v of data.smartViews) {
      out.push({
        id: `sv-${v.id}`,
        group: '智能集合',
        label: v.name,
        hint: '筛选视图',
        run: () => router.push(buildSmartViewHref(v.filter)),
      });
    }

    for (const c of data.collections) {
      out.push({
        id: `col-${c.id}`,
        group: '集合',
        label: c.name,
        hint: '集合',
        run: () => router.push(`/collection/${c.id}`),
      });
    }

    for (const t of data.tags) {
      out.push({
        id: `tag-${t}`,
        group: '标签',
        label: `#${t}`,
        hint: '标签',
        run: () => router.push(`/tag/${encodeURIComponent(t)}`),
      });
    }

    const matchedStatic = q
      ? staticCommands.filter(
          (c) =>
            c.label.toLowerCase().includes(q) ||
            (c.hint?.toLowerCase().includes(q) ?? false),
        )
      : staticCommands;
    out.push(...matchedStatic);
    return out;
  }, [data, query, router, staticCommands]);

  async function execute(entry: CmdEntry | undefined) {
    if (!entry) return;
    close();
    await entry.run();
  }

  if (!open || !mounted) return null;

  return createPortal(
    <div className="cmdk-backdrop" onClick={close}>
      <div
        className="cmdk-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="全局命令面板"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="cmdk-input-row">
          <input
            ref={inputRef}
            type="search"
            className="cmdk-input"
            placeholder="搜索文章、笔记、集合、标签，或输入命令…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActive((i) => Math.min(entries.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActive((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                void execute(entries[active]);
              }
            }}
          />
          <kbd className="kbd">Esc</kbd>
        </div>

        <div className="cmdk-list" role="listbox">
          {entries.length === 0 ? (
            <p className="subtle" style={{ padding: '16px 12px', textAlign: 'center' }}>
              没有匹配结果
            </p>
          ) : (
            entries.map((entry, idx) => {
              const showGroup = idx === 0 || entries[idx - 1]?.group !== entry.group;
              return (
                <div key={entry.id}>
                  {showGroup ? <div className="cmdk-group">{entry.group}</div> : null}
                  <button
                    type="button"
                    role="option"
                    aria-selected={idx === active}
                    className={`cmdk-item${idx === active ? ' is-active' : ''}`}
                    onMouseEnter={() => setActive(idx)}
                    onClick={() => void execute(entry)}
                  >
                    <span className="cmdk-label">{entry.label}</span>
                    {entry.hint ? <span className="cmdk-hint">{entry.hint}</span> : null}
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
