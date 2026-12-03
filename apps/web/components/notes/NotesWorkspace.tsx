'use client';

import {
  IconArchive,
  IconBold,
  IconClock,
  IconCode,
  IconCodeBlock,
  IconEye,
  IconHeading1,
  IconImage,
  IconItalic,
  IconLink,
  IconList,
  IconListOrdered,
  IconMindmap,
  IconPin,
  IconQuote,
  IconShare,
  IconSparkle,
  IconStrike,
  IconTemplate,
  IconToc,
  IconTrash,
} from '@/components/icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { mdToHtml } from '@pb/core/markdown';
import { mdToMindmap, outlineOf } from '@pb/core/outline';
import { NOTE_TEMPLATES } from '@/lib/noteTemplates';
import { AI_ACTIONS } from '@/lib/aiWriting';
import type { NoteDetail, NoteSummary, NotebookRow } from '@/lib/notebooks';
import { describeRevision } from '@/lib/noteRevisions';
import RichEditor from './RichEditor';

/**
 * 笔记本工作区：目录树 · 笔记列表 · 编辑器
 *
 * 参考 EdgeEver 的三栏布局，但只取"写作 + 整理 + 检索"这条主干
 * （差异清单见 docs/notebook.md）。
 *
 * 状态策略：
 *   - **选中哪条笔记**放在 URL 里（`?note=`），刷新/分享链接都能回到原处
 *   - 笔记本 / 搜索 / 标签也在 URL 里，这样浏览器后退是符合直觉的
 *   - 正文是本地 state + 防抖保存：不能每次按键都刷新服务端组件，
 *     否则光标位置会丢
 */

type Scope = 'all' | 'pinned' | 'archived';

type Props = {
  notebooks: NotebookRow[];
  notes: NoteSummary[];
  selected: NoteDetail | null;
  /** 当前筛选（来自 URL） */
  filter: { scope: Scope; notebookId: string | null; tag: string | null; q: string };
  /** 是否启用富文本编辑（RICH_EDITOR=1） */
  richEditor?: boolean;
};

const SAVE_DELAY = 800;

export default function NotesWorkspace({ notebooks, notes, selected, filter, richEditor }: Props) {
  const router = useRouter();

  /* ── 目录树状态 ─────────────────────────────────── */
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  /* ── 编辑器状态 ─────────────────────────────────── */
  const [title, setTitle] = useState(selected?.title ?? '');
  const [content, setContent] = useState(selected?.contentMd ?? '');
  const [tags, setTags] = useState((selected?.tags ?? []).join(' '));
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [preview, setPreview] = useState(false);
  const [search, setSearch] = useState(filter.q);

  /* ── 附件 ───────────────────────────────────────── */
  const [attachments, setAttachments] = useState<
    { assetId: string; name: string; mime: string; bytes: number; kind: string }[]
  >([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  /** 右侧面板：历史 / 目录 / 分享 / 模板，同一时间只开一个 */
  const [panel, setPanel] = useState<
    'history' | 'toc' | 'share' | 'templates' | 'ai' | null
  >(null);
  const [revisions, setRevisions] = useState<
    { id: string; title: string; contentMd: string; wordCount: number; createdAt: string }[]
  >([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [restoring, setRestoring] = useState<string | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 上一次保存成功的快照，用来判断有没有真的变化 */
  const savedSnapshot = useRef({ title: selected?.title ?? '', content: selected?.contentMd ?? '', tags: (selected?.tags ?? []).join(' ') });
  const currentId = selected?.id ?? null;

  // 切换笔记：重置本地编辑状态（服务端已经把新内容传进来了）
  useEffect(() => {
    setTitle(selected?.title ?? '');
    setContent(selected?.contentMd ?? '');
    setTags((selected?.tags ?? []).join(' '));
    savedSnapshot.current = {
      title: selected?.title ?? '',
      content: selected?.contentMd ?? '',
      tags: (selected?.tags ?? []).join(' '),
    };
    setSaveState('idle');
    setPreview(false);
  }, [selected?.id, selected?.title, selected?.contentMd, selected?.tags]);

  // 附件列表跟着当前笔记走
  useEffect(() => {
    if (!currentId) {
      setAttachments([]);
      return;
    }
    let alive = true;
    void fetch(`/api/v1/notes/${currentId}/attachments`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { attachments?: typeof attachments } | null) => {
        if (alive && body?.attachments) setAttachments(body.attachments);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [currentId]);

  const navigate = useCallback(
    (patch: Record<string, string | null>) => {
      const params = new URLSearchParams();
      const merged: Record<string, string | null> = {
        scope: filter.scope === 'all' ? null : filter.scope,
        nb: filter.notebookId,
        tag: filter.tag,
        q: filter.q,
        note: currentId,
        ...patch,
      };
      for (const [k, v] of Object.entries(merged)) {
        if (v !== null && v !== '') params.set(k, v);
      }
      router.push(`/notes${params.size > 0 ? `?${params.toString()}` : ''}`);
    },
    [currentId, filter.notebookId, filter.q, filter.scope, filter.tag, router],
  );

  /** 立即保存（切换笔记、离开页面前调用） */
  const saveNow = useCallback(async () => {
    if (!currentId) return;
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    if (
      savedSnapshot.current.title === title &&
      savedSnapshot.current.content === content &&
      savedSnapshot.current.tags === tags
    ) {
      return;
    }

    setSaveState('saving');
    try {
      const res = await fetch(`/api/v1/notes/${currentId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title, contentMd: content, tags: tags.split(/\s+/).filter(Boolean) }),
        keepalive: true,
      });
      if (!res.ok) {
        setSaveState('error');
        return;
      }
      savedSnapshot.current = { title, content, tags };
      setSaveState('saved');
    } catch {
      setSaveState('error');
    }
  }, [content, currentId, tags, title]);

  /** 输入后防抖保存 */
  useEffect(() => {
    if (!currentId) return;
    const changed =
      savedSnapshot.current.title !== title ||
      savedSnapshot.current.content !== content ||
      savedSnapshot.current.tags !== tags;
    if (!changed) return;

    setSaveState('saving');
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void saveNow(), SAVE_DELAY);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [content, currentId, saveNow, tags, title]);

  // 关标签页/切走时补一次（keepalive 让请求能发出去）
  useEffect(() => {
    const onHide = () => void saveNow();
    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') onHide();
    });
    return () => window.removeEventListener('pagehide', onHide);
  }, [saveNow]);

  /* ── 笔记操作 ───────────────────────────────────── */

  async function createNote(notebookId: string | null) {
    await saveNow();
    const res = await fetch('/api/v1/notes', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ notebookId, title: '', contentMd: '' }),
    });
    if (!res.ok) return;
    const created = (await res.json()) as NoteDetail;
    router.push(`/notes?note=${created.id}${notebookId ? `&nb=${notebookId}` : ''}`);
    router.refresh();
  }

  async function patchNote(id: string, patch: Record<string, unknown>) {
    await fetch(`/api/v1/notes/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    });
    router.refresh();
  }

  async function removeNote(id: string) {
    if (!confirm('删除这条笔记？不可恢复。')) return;
    await fetch(`/api/v1/notes/${id}`, { method: 'DELETE' });
    router.push('/notes');
    router.refresh();
  }

  /* ── 笔记本操作 ─────────────────────────────────── */

  async function createNotebook() {
    const name = newName.trim();
    if (!name) return;
    await fetch('/api/v1/notebooks', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    setNewName('');
    setCreating(false);
    router.refresh();
  }

  async function renameNotebook(id: string) {
    const name = renameValue.trim();
    if (name) {
      await fetch(`/api/v1/notebooks?id=${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name }),
      });
    }
    setRenaming(null);
    router.refresh();
  }

  async function deleteNotebook(id: string, name: string) {
    if (!confirm(`删除笔记本「${name}」？里面的笔记会移到上一级，不会被删。`)) return;
    await fetch(`/api/v1/notebooks?id=${id}`, { method: 'DELETE' });
    router.refresh();
  }

  /** 打开/刷新版本历史 */
  async function openHistory() {
    if (!currentId) return;
    setPanel('history');
    setHistoryLoading(true);
    try {
      // 先把未保存的改动落盘，否则历史里缺最新一版
      await saveNow();
      const res = await fetch(`/api/v1/notes/${currentId}/revisions`, { cache: 'no-store' });
      if (res.ok) {
        const body = (await res.json()) as { revisions: typeof revisions };
        setRevisions(body.revisions);
      }
    } finally {
      setHistoryLoading(false);
    }
  }

  async function restoreRevision(revisionId: string) {
    if (!currentId || restoring) return;
    if (!confirm('恢复到这个版本？当前内容会先存一版历史，可以再回来。')) return;

    setRestoring(revisionId);
    try {
      const res = await fetch(`/api/v1/notes/${currentId}/revisions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'restore', revisionId }),
      });
      if (!res.ok) return;

      const restored = (await res.json()) as NoteDetail;
      // 直接把内容换掉，不等 router.refresh（否则编辑区会闪一下）
      setTitle(restored.title);
      setContent(restored.contentMd);
      setTags(restored.tags.join(' '));
      savedSnapshot.current = {
        title: restored.title,
        content: restored.contentMd,
        tags: restored.tags.join(' '),
      };
      setSaveState('saved');
      setPanel(null);
      router.refresh();
    } finally {
      setRestoring(null);
    }
  }

  /** 上传文件并插入 Markdown 片段 */
  async function uploadFiles(files: FileList | File[]) {
    if (!currentId) return;
    const list = Array.from(files);
    if (list.length === 0) return;

    setUploading(true);
    setUploadError(null);
    try {
      const form = new FormData();
      for (const file of list) form.append('file', file);

      const res = await fetch(`/api/v1/notes/${currentId}/attachments`, {
        method: 'POST',
        body: form,
      });

      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as
          | { error?: { message?: string } }
          | null;
        setUploadError(body?.error?.message ?? `上传失败（HTTP ${res.status}）`);
        return;
      }

      const body = (await res.json()) as {
        saved: { attachment: { assetId: string; name: string; mime: string; bytes: number; kind: string }; markdown: string }[];
      };

      // 插入到光标处；没有光标就追加到末尾
      const snippets = body.saved.map((s) => s.markdown).join('\n');
      const el = textareaRef.current;
      if (el) {
        const start = el.selectionStart;
        const next = `${content.slice(0, start)}${snippets}\n${content.slice(start)}`;
        setContent(next);
        requestAnimationFrame(() => {
          el.focus();
          const caret = start + snippets.length + 1;
          el.setSelectionRange(caret, caret);
        });
      } else {
        setContent(`${content}${snippets}\n`);
      }

      setAttachments((prev) => [...body.saved.map((s) => s.attachment), ...prev]);
    } catch {
      setUploadError('上传失败，请重试');
    } finally {
      setUploading(false);
    }
  }

  async function removeAttachment(assetId: string) {
    if (!currentId) return;
    if (!confirm('删除这个附件？正文里的引用会变成裂图。')) return;
    await fetch(`/api/v1/notes/${currentId}/attachments?assetId=${assetId}`, { method: 'DELETE' });
    setAttachments((prev) => prev.filter((a) => a.assetId !== assetId));
  }

  /* ── 目录 / 导图 / 分享 / 模板 ─────────────────── */
  const [mindmapOpen, setMindmapOpen] = useState(false);
  const [share, setShare] = useState<{ enabled: boolean; url: string | null }>({
    enabled: false,
    url: null,
  });
  const [shareBusy, setShareBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const outline = useMemo(() => outlineOf(content), [content]);
  const mindmap = useMemo(() => mdToMindmap(content, title || '笔记'), [content, title]);

  /** 点目录：预览态滚到锚点，编辑态把光标移到那一行 */
  function jumpTo(item: { id: string; line: number }) {
    if (preview) {
      const el = document.getElementById(item.id);
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    const el = textareaRef.current;
    if (!el) return;
    const offset = content.split('\n').slice(0, item.line).join('\n').length;
    el.focus();
    el.setSelectionRange(offset, offset);
  }

  /** 打开/关闭公开链接 */
  async function toggleShare() {
    if (!currentId || shareBusy) return;
    setShareBusy(true);
    try {
      const next = !share.enabled;
      const res = await fetch(`/api/v1/notes/${currentId}/share`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled: next }),
      });
      if (res.ok) {
        const body = (await res.json()) as { enabled: boolean; url: string | null };
        setShare(body);
      }
    } finally {
      setShareBusy(false);
    }
  }

  async function copyShareUrl() {
    if (!share.url) return;
    try {
      await navigator.clipboard.writeText(share.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // 剪贴板被拒（非 https）时选中让用户自己复制
      window.prompt('复制这个链接：', share.url);
    }
  }

  /** 从模板新建笔记 */
  async function createFromTemplate(templateId: string) {
    const template = NOTE_TEMPLATES.find((t) => t.id === templateId);
    if (!template) return;
    await saveNow();

    const res = await fetch('/api/v1/notes', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        notebookId: filter.notebookId,
        title: template.name,
        contentMd: template.content,
        tags: template.tags,
      }),
    });
    if (!res.ok) return;

    const created = (await res.json()) as NoteDetail;
    setPanel(null);
    router.push(`/notes?note=${created.id}`);
    router.refresh();
  }

  /* ── AI 写作 ────────────────────────────────────── */
  const [aiBusy, setAiBusy] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiPreview, setAiPreview] = useState<{
    action: string;
    model: string;
    result: string;
    nextContent: string;
  } | null>(null);

  /** 取当前选中的文字（Markdown 模式下读 textarea） */
  function currentSelection(): string | null {
    const el = textareaRef.current;
    if (!el) return null;
    const { selectionStart, selectionEnd } = el;
    if (selectionStart === selectionEnd) return null;
    const text = content.slice(selectionStart, selectionEnd).trim();
    return text.length > 0 ? text : null;
  }

  async function runAi(action: string) {
    if (!currentId || aiBusy) return;
    setAiBusy(action);
    setAiError(null);
    setAiPreview(null);
    try {
      const res = await fetch(`/api/v1/notes/${currentId}/ai`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, selection: currentSelection() ?? undefined }),
      });

      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as
          | { error?: { message?: string } }
          | null;
        setAiError(body?.error?.message ?? `失败（HTTP ${res.status}）`);
        return;
      }

      const body = (await res.json()) as {
        action: string;
        model: string;
        result: string;
        nextContent: string;
      };
      setAiPreview(body);
    } catch {
      setAiError('请求失败，检查网络或模型配置');
    } finally {
      setAiBusy(null);
    }
  }

  /** 应用 AI 结果：改本地内容 → 自动保存（会触发版本快照） */
  function applyAiPreview() {
    if (!aiPreview) return;
    setContent(aiPreview.nextContent);
    setAiPreview(null);
    setPanel(null);
  }

  /* ── 渲染 ───────────────────────────────────────── */
  const roots = notebooks.filter((n) => n.parentId === null);
  const childrenOf = (id: string) => notebooks.filter((n) => n.parentId === id);

  /* ── 新建菜单（对齐 EdgeEver 的「更多类型」） ─────── */
  const [moreOpen, setMoreOpen] = useState(false);
  /** 菜单用 fixed 定位：父级是 overflow:auto 的滚动容器，absolute 会被裁切 */
  const [morePos, setMorePos] = useState<{ top: number; right: number } | null>(null);
  const moreRef = useRef<HTMLDivElement | null>(null);
  const moreBtnRef = useRef<HTMLButtonElement | null>(null);

  // 点外面或按 Esc 关掉下拉
  useEffect(() => {
    if (!moreOpen) return;
    const onDown = (e: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) setMoreOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [moreOpen]);

  // 滚动或缩放时位置就失效了，直接关掉比错位好
  useEffect(() => {
    if (!moreOpen) return;
    const close = () => setMoreOpen(false);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [moreOpen]);

  /** 打开菜单前先量按钮位置；滚动/缩放时关掉（否则位置会错） */
  function toggleMore() {
    if (moreOpen) {
      setMoreOpen(false);
      return;
    }
    const rect = moreBtnRef.current?.getBoundingClientRect();
    if (rect) {
      setMorePos({ top: rect.bottom + 6, right: Math.max(8, window.innerWidth - rect.right) });
    }
    setMoreOpen(true);
  }

  /** 新建一张多维表格并跳过去 */
  async function createTableAndGo() {
    const res = await fetch('/api/v1/tables', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '未命名表格' }),
    });
    if (!res.ok) return;
    const table = (await res.json()) as { id: string };
    setMoreOpen(false);
    router.push(`/tables/${table.id}`);
  }


  /** 新建一块画布并跳过去（流程图/架构图/信息图/海报/白板） */
  async function createCanvasAndGo(kind: 'whiteboard' | 'flow' | 'arch' | 'chart' | 'poster') {
    const res = await fetch('/api/v1/canvases', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind }),
    });
    if (!res.ok) return;
    const created = (await res.json()) as { id: string };
    setMoreOpen(false);
    router.push(`/canvas/${created.id}`);
  }

  /** 菜单项：只放真能用的，未实现的明确标「待做」 */
  const noteTypes: {
    id: string;
    label: string;
    icon: string;
    hint: string;
    enabled: boolean;
    run?: () => void;
  }[] = [
    {
      id: 'note',
      label: '普通笔记',
      icon: '📄',
      hint: '空白笔记',
      enabled: true,
      run: () => void createNote(filter.notebookId ?? null),
    },
    {
      id: 'mindmap',
      label: '思维导图',
      icon: '🧠',
      hint: selected ? '用当前笔记的标题生成（只读）' : '先选一条笔记',
      enabled: Boolean(selected),
      run: () => {
        setMindmapOpen(true);
        setMoreOpen(false);
      },
    },
    {
      id: 'table',
      label: '多维表格',
      icon: '📊',
      hint: '新建一张表：书单、待购、任务都行',
      enabled: true,
      run: () => void createTableAndGo(),
    },
    {
      id: 'template',
      label: '从模板新建笔记',
      icon: '📋',
      hint: '会议纪要 / 读书 / 周报 / 复盘…',
      enabled: true,
      run: () => {
        setPanel('templates');
        setMoreOpen(false);
      },
    },
    {
      id: 'flow',
      label: '流程图',
      icon: '🔀',
      hint: '三个框 + 箭头起步',
      enabled: true,
      run: () => void createCanvasAndGo('flow'),
    },
    {
      id: 'arch',
      label: '架构图',
      icon: '🧩',
      hint: '分层：接入 / 服务 / 存储',
      enabled: true,
      run: () => void createCanvasAndGo('arch'),
    },
    {
      id: 'chart',
      label: '信息图',
      icon: '🥧',
      hint: '标题 + 三个数据块',
      enabled: true,
      run: () => void createCanvasAndGo('chart'),
    },
    {
      id: 'poster',
      label: '海报',
      icon: '🖼',
      hint: '竖版画框，可导出图片',
      enabled: true,
      run: () => void createCanvasAndGo('poster'),
    },
    {
      id: 'whiteboard',
      label: '白板',
      icon: '🎨',
      hint: '自由画，支持手绘与图形',
      enabled: true,
      run: () => void createCanvasAndGo('whiteboard'),
    },
  ];

  const renderedPreview = useMemo(() => mdToHtml(content), [content]);

  return (
    <div className="notes-shell">
      {/* ① 目录树 */}
      <nav className="notes-tree" aria-label="笔记本">
        {/* 顶部：新建笔记 + 更多类型（对齐 EdgeEver 的布局） */}
        <div className="tree-top" ref={moreRef}>
          <button
            type="button"
            className="tree-new"
            onClick={() => void createNote(filter.notebookId ?? null)}
            title="新建一条笔记"
          >
            <span className="tree-new-plus">+</span>
            新建笔记
          </button>
          <button
            ref={moreBtnRef}
            type="button"
            className={`tree-more${moreOpen ? ' is-open' : ''}`}
            onClick={toggleMore}
            aria-expanded={moreOpen}
          >
            更多类型
            <span className="tree-more-caret">{moreOpen ? '▴' : '▾'}</span>
          </button>

          {moreOpen ? (
            <ul
              className="tree-menu"
              role="menu"
              style={morePos ? { top: morePos.top, right: morePos.right } : undefined}
            >
              {noteTypes.map((type) => (
                <li key={type.id}>
                  <button
                    type="button"
                    role="menuitem"
                    className={`tree-menu-item${type.enabled ? '' : ' is-disabled'}`}
                    disabled={!type.enabled}
                    onClick={() => type.run?.()}
                    title={type.hint}
                  >
                    <span className="tree-menu-icon">{type.icon}</span>
                    <span className="tree-menu-label">{type.label}</span>
                    {type.enabled ? null : <span className="tree-menu-tag">待做</span>}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <button
          type="button"
          className={`tree-item${filter.scope !== 'all' || filter.notebookId ? '' : ' is-active'}`}
          onClick={() => navigate({ scope: null, nb: null })}
        >
          <span className="tree-icon">☰</span>
          <span className="tree-name">全部笔记</span>
          <span className="tree-count">{notes.length}</span>
        </button>

        <button
          type="button"
          className={`tree-item${filter.scope === 'pinned' ? ' is-active' : ''}`}
          onClick={() => navigate({ scope: 'pinned', nb: null })}
        >
          <span className="tree-icon">📌</span>
          <span className="tree-name">置顶</span>
        </button>

        <button
          type="button"
          className={`tree-item${filter.scope === 'archived' ? ' is-active' : ''}`}
          onClick={() => navigate({ scope: 'archived', nb: null })}
        >
          <span className="tree-icon">🗄</span>
          <span className="tree-name">归档</span>
        </button>

        <div className="tree-section">
          <span>笔记本</span>
          <button
            type="button"
            className="tree-section-add"
            onClick={() => setCreating(true)}
            title="新建笔记本"
          >
            +
          </button>
        </div>

        {creating ? (
          <form
            className="tree-form"
            onSubmit={(e) => {
              e.preventDefault();
              void createNotebook();
            }}
          >
            <input
              className="input"
              autoFocus
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="笔记本名，回车创建"
              onBlur={() => setCreating(false)}
            />
          </form>
        ) : null}

        {roots.length === 0 ? (
          <p className="tree-empty">还没有笔记本</p>
        ) : (
          roots.map((nb) => (
            <div key={nb.id}>
              <div className={`tree-item${filter.notebookId === nb.id ? ' is-active' : ''}`}>
                <button
                  type="button"
                  className="tree-toggle"
                  onClick={() => setCollapsed((c) => ({ ...c, [nb.id]: !c[nb.id] }))}
                  aria-label={collapsed[nb.id] ? '展开' : '收起'}
                >
                  {childrenOf(nb.id).length > 0 ? (collapsed[nb.id] ? '▸' : '▾') : ' '}
                </button>
                <button
                  type="button"
                  className="tree-main"
                  onClick={() => navigate({ nb: nb.id, scope: null })}
                  onDoubleClick={() => {
                    setRenaming(nb.id);
                    setRenameValue(nb.name);
                  }}
                  title="双击改名"
                >
                  <span className="tree-icon">📓</span>
                  <span className="tree-name">{nb.name}</span>
                  <span className="tree-count">{nb.noteCount}</span>
                </button>
                <button
                  type="button"
                  className="tree-del"
                  title="删除笔记本（笔记会移到上一级）"
                  onClick={() => void deleteNotebook(nb.id, nb.name)}
                >
                  ×
                </button>
              </div>

              {renaming === nb.id ? (
                <form
                  className="tree-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void renameNotebook(nb.id);
                  }}
                >
                  <input
                    className="input"
                    autoFocus
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    onBlur={() => setRenaming(null)}
                  />
                </form>
              ) : null}

              {collapsed[nb.id]
                ? null
                : childrenOf(nb.id).map((child) => (
                    <button
                      key={child.id}
                      type="button"
                      className={`tree-item is-child${filter.notebookId === child.id ? ' is-active' : ''}`}
                      onClick={() => navigate({ nb: child.id, scope: null })}
                    >
                      <span className="tree-icon">📄</span>
                      <span className="tree-name">{child.name}</span>
                      <span className="tree-count">{child.noteCount}</span>
                    </button>
                  ))}
            </div>
          ))
        )}
      </nav>

      {/* ② 笔记列表 */}
      <section className="notes-list" aria-label="笔记列表">
        <div className="notes-list-head">
          <form
            className="notes-search"
            onSubmit={(e) => {
              e.preventDefault();
              navigate({ q: search || null });
            }}
          >
            <input
              className="input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索标题与正文"
              aria-label="搜索笔记"
            />
          </form>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => void createNote(filter.notebookId ?? null)}
            title="新建笔记"
          >
            + 新笔记
          </button>
        </div>

        <div className="notes-list-body">
          {notes.length === 0 ? (
            <p className="notes-empty">这里还没有笔记</p>
          ) : (
            notes.map((n) => (
              <button
                key={n.id}
                type="button"
                className={`notes-card${n.id === currentId ? ' is-active' : ''}`}
                onClick={() => {
                  void saveNow();
                  navigate({ note: n.id });
                }}
              >
                <div className="notes-card-title">
                  {n.pinned ? <span className="notes-pin">📌</span> : null}
                  {n.title.trim() || '（无标题）'}
                </div>
                <div className="notes-card-excerpt">{n.excerpt || '空笔记'}</div>
                <div className="notes-card-meta">
                  <span>{formatWhen(n.updatedAt)}</span>
                  {n.wordCount > 0 ? <span>{n.wordCount} 字</span> : null}
                  {n.tags.slice(0, 2).map((t) => (
                    <span key={t} className="notes-chip">
                      #{t}
                    </span>
                  ))}
                </div>
              </button>
            ))
          )}
        </div>
      </section>

      {/* ③ 编辑器 */}
      <section className="notes-editor" aria-label="编辑器">
        {!selected ? (
          <div className="notes-editor-empty">
            <p>选一条笔记开始写，或者点「+ 新笔记」。</p>
            <p className="subtle">支持 Markdown：# 标题、**粗体**、- 列表、&gt; 引用、``` 代码块</p>
            <p className="subtle" style={{ marginTop: 10, fontSize: 12, lineHeight: 1.8 }}>
              打开一条笔记后：标题右边有 🗺 导图、☰ 目录、🕘 历史、📌 置顶、🗄 归档；
              格式栏右边有 📎 附件、分享、模板、AI。
            </p>
          </div>
        ) : (
          <>
            <div className="notes-editor-head">
              <input
                className="notes-title-input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="标题"
                aria-label="笔记标题"
              />

              <div className="notes-editor-actions">
                <span className={`notes-save ${saveState}`}>
                  {saveState === 'saving'
                    ? '保存中…'
                    : saveState === 'saved'
                      ? '已保存'
                      : saveState === 'error'
                        ? '保存失败'
                        : ''}
                </span>
                <button
                  type="button"
                  className={`tb-btn${mindmapOpen ? ' is-on' : ''}`}
                  onClick={() => {
                    setMindmapOpen((v) => !v);
                    setPanel(null);
                  }}
                  title="思维导图（只读）"
                  aria-label="思维导图"
                >
                  <IconMindmap />
                </button>
                <button
                  type="button"
                  className={`tb-btn${panel === 'toc' ? ' is-on' : ''}`}
                  onClick={() => setPanel(panel === 'toc' ? null : 'toc')}
                  title="章节导航"
                  aria-label="章节导航"
                >
                  <IconToc />
                </button>
                <button
                  type="button"
                  className="tb-btn"
                  onClick={() => setPreview((v) => !v)}
                  title={preview ? '回到编辑' : '预览'}
                  aria-label="预览"
                >
                  <IconEye />
                </button>
                <button
                  type="button"
                  className="tb-btn"
                  onClick={() => void openHistory()}
                  title="版本历史"
                  aria-label="版本历史"
                >
                  <IconClock />
                </button>
                <button
                  type="button"
                  className={`tb-btn${selected.pinned ? ' is-on' : ''}`}
                  onClick={() => void patchNote(selected.id, { pinned: !selected.pinned })}
                  title={selected.pinned ? '取消置顶' : '置顶'}
                  aria-label="置顶"
                >
                  <IconPin />
                </button>
                <button
                  type="button"
                  className={`tb-btn${selected.archived ? ' is-on' : ''}`}
                  onClick={() => void patchNote(selected.id, { archived: !selected.archived })}
                  title={selected.archived ? '取消归档' : '归档'}
                  aria-label="归档"
                >
                  <IconArchive />
                </button>
                <button
                  type="button"
                  className="tb-btn is-danger"
                  onClick={() => void removeNote(selected.id)}
                  title="删除笔记"
                  aria-label="删除笔记"
                >
                  <IconTrash />
                </button>
            </div>
            </div>

            <div className="notes-toolbar" role="toolbar" aria-label="格式">
              <ToolButton label="一级标题" onClick={() => insertAtCursor('# ', textareaRef.current, content, setContent)}>
                <IconHeading1 />
              </ToolButton>
              <ToolButton label="粗体" onClick={() => insertAtCursor('**', textareaRef.current, content, setContent)}>
                <IconBold />
              </ToolButton>
              <ToolButton label="斜体" onClick={() => insertAtCursor('*', textareaRef.current, content, setContent)}>
                <IconItalic />
              </ToolButton>
              <ToolButton label="删除线" onClick={() => insertAtCursor('~~', textareaRef.current, content, setContent)}>
                <IconStrike />
              </ToolButton>
              <span className="tb-sep" aria-hidden />
              <ToolButton label="无序列表" onClick={() => insertAtCursor('- ', textareaRef.current, content, setContent)}>
                <IconList />
              </ToolButton>
              <ToolButton label="有序列表" onClick={() => insertAtCursor('1. ', textareaRef.current, content, setContent)}>
                <IconListOrdered />
              </ToolButton>
              <ToolButton label="引用" onClick={() => insertAtCursor('> ', textareaRef.current, content, setContent)}>
                <IconQuote />
              </ToolButton>
              <ToolButton label="行内代码" onClick={() => insertAtCursor('`', textareaRef.current, content, setContent)}>
                <IconCode />
              </ToolButton>
              <ToolButton label="代码块" onClick={() => insertAtCursor('```', textareaRef.current, content, setContent)}>
                <IconCodeBlock />
              </ToolButton>
              <span className="tb-sep" aria-hidden />
              <ToolButton label="链接" onClick={() => insertAtCursor('[](https://)', textareaRef.current, content, setContent)}>
                <IconLink />
              </ToolButton>
              <ToolButton
                label="附件（图片 / PDF / 任意文件）"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
              >
                {uploading ? <span className="tb-loading" /> : <IconImage />}
              </ToolButton>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                hidden
                onChange={(e) => {
                  if (e.target.files) void uploadFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <ToolButton
                label="从模板新建"
                onClick={() => setPanel(panel === 'templates' ? null : 'templates')}
              >
                <IconTemplate />
              </ToolButton>
              <ToolButton
                label="生成公开只读链接"
                onClick={() => setPanel(panel === 'share' ? null : 'share')}
              >
                <IconShare />
              </ToolButton>
              <ToolButton
                label="AI 写作（润色 / 摘要 / 续写 / 翻译 / 待办）"
                onClick={() => {
                  setPanel(panel === 'ai' ? null : 'ai');
                  setAiError(null);
                }}
              >
                <IconSparkle />
              </ToolButton>
            </div>

            <div className="notes-editor-meta">
              <label className="notes-tags">
                <span>标签</span>
                <input
                  className="input"
                  value={tags}
                  onChange={(e) => setTags(e.target.value)}
                  placeholder="空格分隔，如 读书 灵感"
                />
              </label>
              <label className="notes-tags">
                <span>笔记本</span>
                <select
                  className="select"
                  value={selected.notebookId ?? ''}
                  onChange={(e) => void patchNote(selected.id, { notebookId: e.target.value || null })}
                >
                  <option value="">未分类</option>
                  {notebooks.map((nb) => (
                    <option key={nb.id} value={nb.id}>
                      {nb.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {uploadError ? (
              <p className="form-error" role="alert" style={{ padding: '0 16px' }}>
                {uploadError}
              </p>
            ) : null}

            {attachments.length > 0 ? (
              <div className="notes-attachments">
                <span className="notes-attachments-label">附件 {attachments.length}</span>
                {attachments.map((att) => (
                  <span key={att.assetId} className="notes-attachment" title={att.name}>
                    <span className="notes-attachment-name">{att.name}</span>
                    <button
                      type="button"
                      className="notes-attachment-del"
                      onClick={() => void removeAttachment(att.assetId)}
                      aria-label={`删除附件 ${att.name}`}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            ) : null}

            {panel === 'ai' ? (
              <div className="notes-history" role="dialog" aria-label="AI 写作">
                <div className="notes-history-head">
                  <strong>AI 写作</strong>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setPanel(null)}
                  >
                    ×
                  </button>
                </div>

                <div className="notes-ai">
                  <p className="subtle" style={{ fontSize: 12, lineHeight: 1.7 }}>
                    选中正文里的一段，就只处理那一段；没选就处理全文。
                    结果先预览，点「应用」才写进笔记（会自动存一版历史）。
                  </p>

                  <div className="notes-ai-actions">
                    {AI_ACTIONS.map((action) => (
                      <button
                        key={action.id}
                        type="button"
                        className="btn btn-sm"
                        disabled={aiBusy !== null}
                        onClick={() => void runAi(action.id)}
                        title={action.hint}
                      >
                        {aiBusy === action.id ? '处理中…' : action.label}
                      </button>
                    ))}
                  </div>

                  {aiError ? (
                    <p className="form-error" role="alert" style={{ fontSize: 12 }}>
                      {aiError}
                    </p>
                  ) : null}

                  {aiPreview ? (
                    <div className="notes-ai-preview">
                      <div className="notes-ai-meta subtle">{aiPreview.model}</div>
                      <pre className="notes-ai-text">{aiPreview.result}</pre>
                      <div className="notes-share-actions">
                        <button type="button" className="btn btn-primary btn-sm" onClick={applyAiPreview}>
                          应用
                        </button>
                        <button type="button" className="btn btn-sm" onClick={() => setAiPreview(null)}>
                          放弃
                        </button>
                      </div>
                      <p className="subtle" style={{ fontSize: 11, lineHeight: 1.6 }}>
                        应用后会走正常保存流程，改动前进度会存一版历史，可在 🕘 里回退。
                      </p>
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}

            {panel === 'toc' ? (
              <div className="notes-history" role="dialog" aria-label="章节导航">
                <div className="notes-history-head">
                  <strong>目录</strong>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setPanel(null)}
                  >
                    ×
                  </button>
                </div>
                {outline.length === 0 ? (
                  <p className="notes-history-empty">
                    还没有标题。
                    <br />
                    <span className="subtle">用 # 开头写一行就是标题。</span>
                  </p>
                ) : (
                  <ul className="notes-toc">
                    {outline.map((item) => (
                      <li
                        key={`${item.id}-${item.line}`}
                        style={{ paddingLeft: (item.level - 1) * 12 }}
                      >
                        <button type="button" onClick={() => jumpTo(item)}>
                          {item.text}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}

            {panel === 'share' ? (
              <div className="notes-history" role="dialog" aria-label="分享">
                <div className="notes-history-head">
                  <strong>公开链接</strong>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setPanel(null)}
                  >
                    ×
                  </button>
                </div>
                <div className="notes-share">
                  <p className="subtle" style={{ fontSize: 12, lineHeight: 1.7 }}>
                    打开后，任何拿到链接的人都能只读查看这条笔记。链接带随机 token，关掉即失效。
                    页面带 noindex，不会被搜索引擎收录。
                  </p>
                  {share.enabled && share.url ? (
                    <>
                      <input
                        className="input"
                        readOnly
                        value={share.url}
                        onFocus={(e) => e.target.select()}
                      />
                      <div className="notes-share-actions">
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => void copyShareUrl()}
                        >
                          {copied ? '已复制' : '复制链接'}
                        </button>
                        <a
                          className="btn btn-sm"
                          href={share.url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          打开
                        </a>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={shareBusy}
                          onClick={() => void toggleShare()}
                        >
                          关闭分享
                        </button>
                      </div>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={shareBusy}
                      onClick={() => void toggleShare()}
                    >
                      {shareBusy ? '生成中…' : '生成公开链接'}
                    </button>
                  )}
                </div>
              </div>
            ) : null}

            {panel === 'templates' ? (
              <div className="notes-history" role="dialog" aria-label="模板">
                <div className="notes-history-head">
                  <strong>从模板新建</strong>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setPanel(null)}
                  >
                    ×
                  </button>
                </div>
                <ul className="notes-templates">
                  {NOTE_TEMPLATES.map((tpl) => (
                    <li key={tpl.id}>
                      <button type="button" onClick={() => void createFromTemplate(tpl.id)}>
                        <strong>{tpl.name}</strong>
                        <span className="subtle">{tpl.desc}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {mindmapOpen ? (
              <div className="notes-mindmap" role="dialog" aria-label="思维导图">
                <div className="notes-history-head">
                  <strong>导图（只读）</strong>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setMindmapOpen(false)}
                  >
                    ×
                  </button>
                </div>
                <div className="notes-mindmap-body">
                  <MindmapBranch node={mindmap} />
                </div>
              </div>
            ) : null}

            {panel === 'history' ? (
              <div className="notes-history" role="dialog" aria-label="版本历史">
                <div className="notes-history-head">
                  <strong>版本历史</strong>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setPanel(null)}
                  >
                    ×
                  </button>
                </div>

                {historyLoading ? (
                  <p className="notes-history-empty">读取中…</p>
                ) : revisions.length === 0 ? (
                  <p className="notes-history-empty">
                    还没有历史版本。
                    <br />
                    <span className="subtle">
                      改动间隔超过 2 分钟或改得多，才会存一版。
                    </span>
                  </p>
                ) : (
                  <ul className="notes-history-list">
                    {revisions.map((rev) => (
                      <li key={rev.id} className="notes-history-item">
                        <div className="notes-history-meta">
                          <span>{describeRevision(new Date(rev.createdAt))}</span>
                          <span className="subtle">{rev.wordCount} 字</span>
                        </div>
                        <div className="notes-history-title">{rev.title || '（无标题）'}</div>
                        <div className="notes-history-snippet">
                          {rev.contentMd.replace(/\s+/g, ' ').slice(0, 90) || '（空）'}
                        </div>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={restoring !== null}
                          onClick={() => void restoreRevision(rev.id)}
                        >
                          {restoring === rev.id ? '恢复中…' : '恢复这一版'}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}

            {preview ? (
              <div
                className="notes-preview"
                // 渲染器自己会先转义再套语法，产出不含未转义标签
                dangerouslySetInnerHTML={{ __html: renderedPreview || '<p class="subtle">空笔记</p>' }}
              />
            ) : richEditor ? (
              <RichEditor
                value={content}
                onChange={setContent}
                onFiles={(files) => void uploadFiles(files)}
                placeholder="开始写…（支持粘贴截图、拖入文件）"
              />
            ) : (
              <textarea
                ref={textareaRef}
                className="notes-textarea"
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder={'开始写…\n\n# 标题\n- 列表\n**粗体**\n\n图片可以直接粘贴或拖进来'}
                spellCheck={false}
                aria-label="笔记正文"
                onPaste={(e) => {
                  // 截图直接粘贴：有文件就上传，不拦普通文本
                  const files = Array.from(e.clipboardData.files);
                  if (files.length > 0) {
                    e.preventDefault();
                    void uploadFiles(files);
                  }
                }}
                onDrop={(e) => {
                  const files = Array.from(e.dataTransfer.files);
                  if (files.length > 0) {
                    e.preventDefault();
                    void uploadFiles(files);
                  }
                }}
                onDragOver={(e) => {
                  // 不 preventDefault 的话浏览器会直接打开文件
                  if (e.dataTransfer.types.includes('Files')) e.preventDefault();
                }}
              />
            )}
          </>
        )}
      </section>
    </div>
  );
}

/** 在光标处插入标记；选中文字则包起来 */
function insertAtCursor(
  mark: string,
  el: HTMLTextAreaElement | null,
  value: string,
  setValue: (next: string) => void,
): void {
  if (!el) {
    setValue(value + mark);
    return;
  }
  const start = el.selectionStart;
  const end = el.selectionEnd;
  const selected = value.slice(start, end);

  // 成对标记：**、*、` 这类把选区包起来
  const isPaired = mark.length === 1 || mark === '**';
  const next = isPaired
    ? `${value.slice(0, start)}${mark}${selected || ''}${mark}${value.slice(end)}`
    : `${value.slice(0, start)}${mark}${selected}${value.slice(end)}`;

  setValue(next);
  const caret = start + mark.length + selected.length;
  requestAnimationFrame(() => {
    el.focus();
    el.setSelectionRange(caret, caret);
  });
}

function formatWhen(iso: string): string {
  const then = new Date(iso).getTime();
  const diff = Date.now() - then;
  const min = Math.round(diff / 60_000);
  if (min < 1) return '刚刚';
  if (min < 60) return `${min} 分钟前`;
  const hour = Math.round(min / 60);
  if (hour < 24) return `${hour} 小时前`;
  const day = Math.round(hour / 24);
  if (day < 30) return `${day} 天前`;
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/** 导图分支（只读）：缩进 + 竖线表示层级 */
function MindmapBranch({ node }: { node: import('@pb/core').MindmapNode }) {
  return (
    <div className="mm-node">
      <span className={`mm-label mm-d${Math.min(node.depth, 4)}`}>{node.text}</span>
      {node.children.length > 0 ? (
        <div className="mm-children">
          {node.children.map((child, i) => (
            <MindmapBranch key={`${child.text}-${i}`} node={child} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** 工具栏按钮：只有图标，靠 title/aria-label 说明（和 EdgeEver 一致） */
function ToolButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className="tb-btn"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
    >
      {children}
    </button>
  );
}
