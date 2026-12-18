'use client';

import {
  IconArchive,
  IconBold,
  IconChevronLeft,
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
  IconTag,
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
import { enhanceCodeBlocksInContainer } from '@/lib/codeBlockEnhance';
import { triggerNativeHaptic } from '@/lib/nativeBridge';
import { relativeTime } from '@/lib/time';
import { showToast } from '@/lib/toast';
import CodeBlockModal from './CodeBlockModal';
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
  /** 移动端默认停在目录页；显式带 ?note= 时才直接进编辑页 */
  initialMobileEditor?: boolean;
  /** 从统一「+」入口进入时默认展开的面板（例如 templates） */
  initialPanel?: 'templates' | null;
};

const SAVE_DELAY = 800;

export default function NotesWorkspace({
  notebooks,
  notes,
  selected,
  filter,
  richEditor,
  initialMobileEditor,
  initialPanel = null,
}: Props) {
  const router = useRouter();
  const [mobileView, setMobileView] = useState<'list' | 'editor'>(
    initialMobileEditor && selected ? 'editor' : 'list',
  );
  const [mobileMetaOpen, setMobileMetaOpen] = useState(false);

  /* ── 编辑器状态 ─────────────────────────────────── */
  const [title, setTitle] = useState(selected?.title ?? '');
  const [content, setContent] = useState(selected?.contentMd ?? '');
  const [tags, setTags] = useState((selected?.tags ?? []).join(' '));
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [preview, setPreview] = useState(false);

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
  >(initialPanel);

  useEffect(() => {
    if (initialPanel) setPanel(initialPanel);
  }, [initialPanel]);
  const [revisions, setRevisions] = useState<
    { id: string; title: string; contentMd: string; wordCount: number; createdAt: string }[]
  >([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [restoring, setRestoring] = useState<string | null>(null);
  const [codeModalOpen, setCodeModalOpen] = useState(false);
  const [codeModalInitial, setCodeModalInitial] = useState('');

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const previewRef = useRef<HTMLDivElement | null>(null);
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
    setMobileView('editor');
    setMobileMetaOpen(false);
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
    if (!confirm('删除这条笔记？会进回收站，可以恢复。')) return;
    await fetch(`/api/v1/notes/${id}`, { method: 'DELETE' });
    setMobileView('list');
    router.push('/notes');
    router.refresh();
  }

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

  const renderedPreview = useMemo(() => mdToHtml(content), [content]);

  // 预览模式下把笔记里的所有代码块增强为暗色 IDE 卡片（带语言、行号与一键「复制代码」）
  useEffect(() => {
    if (!preview || !previewRef.current) return;
    enhanceCodeBlocksInContainer(document, previewRef.current, (ok) => {
      if (ok) {
        triggerNativeHaptic('success');
        showToast({ message: '代码已复制到剪贴板', tone: 'success' });
      } else {
        showToast({ message: '复制失败，请手动选中复制', tone: 'danger' });
      }
    });
  }, [preview, renderedPreview]);

  const openCodeModal = useCallback(() => {
    const el = textareaRef.current;
    const selectedText = el ? content.slice(el.selectionStart, el.selectionEnd) : '';
    setCodeModalInitial(selectedText);
    setCodeModalOpen(true);
  }, [content]);

  const insertFencedCodeBlock = useCallback(
    (language: string, code: string) => {
      const fence = `\`\`\`${language}\n${code}\n\`\`\``;
      const el = textareaRef.current;
      if (!el || preview || richEditor) {
        const sep = content.trim().length > 0 ? '\n\n' : '';
        setContent(`${content.replace(/\s+$/, '')}${sep}${fence}\n`);
        return;
      }
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const before = content.slice(0, start);
      const after = content.slice(end);
      const lead = before.length > 0 && !before.endsWith('\n') ? '\n\n' : '';
      const trail = after.length > 0 && !after.startsWith('\n') ? '\n\n' : '\n';
      const next = `${before}${lead}${fence}${trail}${after}`;
      const caret = before.length + lead.length + fence.length + trail.length;
      setContent(next);
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(caret, caret);
      });
    },
    [content, preview, richEditor],
  );

  return (
    <div
      className="notes-shell"
      data-mobile-view={mobileView}
      data-mobile-meta={mobileMetaOpen ? 'open' : 'closed'}
    >
      {/* ① 目录树 */}

      {/* ② 笔记列表（手机端默认全屏显示笔记目录；新建入口已合二为一到侧栏「+」） */}
      <section className="notes-list" aria-label="笔记列表">
        <div className="notes-list-topbar">
          <h1 className="notes-page-title">
            {filter.notebookId
              ? (notebooks.find((nb) => nb.id === filter.notebookId)?.name ?? '笔记本')
              : filter.scope === 'pinned'
                ? '置顶'
                : filter.scope === 'archived'
                  ? '归档'
                  : '全部笔记'}
          </h1>
          <span className="notes-count">共 {notes.length} 篇</span>
        </div>

        {filter.q ? (
          <div className="notes-filter-bar">
            <span>筛选：{filter.q}</span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => navigate({ q: null })}
            >
              清除
            </button>
          </div>
        ) : null}

        <div className="notes-list-body">
          {notes.length === 0 ? (
            <div className="notes-empty">
              <p style={{ margin: '0 0 10px' }}>这里还没有笔记</p>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void createNote(filter.notebookId ?? null)}
              >
                新建第一篇笔记
              </button>
            </div>
          ) : (
            notes.map((n) => (
              <button
                key={n.id}
                type="button"
                className={`notes-card${n.id === currentId ? ' is-active' : ''}`}
                onClick={() => {
                  void saveNow();
                  setMobileView('editor');
                  setMobileMetaOpen(false);
                  navigate({ note: n.id });
                }}
              >
                <div className="notes-card-title">
                  {n.pinned ? <span className="notes-pin">📌</span> : null}
                  {n.title.trim() || '（无标题）'}
                </div>
                <div className="notes-card-excerpt">{n.excerpt || '空笔记'}</div>
                <div className="notes-card-meta">
                  <span>{relativeTime(n.updatedAt)}</span>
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
            <p>选一条笔记开始写，或者点侧栏「+」新建笔记。</p>
            <p className="subtle">支持 Markdown：# 标题、**粗体**、- 列表、&gt; 引用、``` 代码块</p>
            <p className="subtle" style={{ marginTop: 10, fontSize: 12, lineHeight: 1.8 }}>
              打开一条笔记后：标题右边有 🗺 导图、☰ 目录、🕘 历史、📌 置顶、🗄 归档；
              格式栏右边有 📎 附件、分享、模板、AI。
            </p>
          </div>
        ) : (
          <>
            {/* 移动端专属顶部导航条：返回目录 + 保存状态 + 属性折叠 + 预览 + 删除 */}
            <div className="notes-mobile-bar">
              <button
                type="button"
                className="notes-mobile-back"
                onClick={() => {
                  void saveNow();
                  setMobileView('list');
                }}
              >
                <IconChevronLeft width={18} height={18} strokeWidth={2.2} />
                <span>目录</span>
              </button>

              <div className="notes-mobile-actions">
                {saveState !== 'idle' ? (
                  <span className={`notes-save ${saveState}`}>
                    {saveState === 'saving'
                      ? '保存中…'
                      : saveState === 'saved'
                        ? '已保存'
                        : '保存失败'}
                  </span>
                ) : null}
                <button
                  type="button"
                  className={`notes-mobile-pill${mobileMetaOpen ? ' is-on' : ''}`}
                  onClick={() => setMobileMetaOpen((v) => !v)}
                  aria-expanded={mobileMetaOpen}
                >
                  <IconTag width={14} height={14} />
                  <span>属性</span>
                </button>
                <button
                  type="button"
                  className={`notes-mobile-pill${preview ? ' is-on' : ''}`}
                  onClick={() => setPreview((v) => !v)}
                  aria-label="预览"
                >
                  <IconEye width={15} height={15} />
                </button>
                <button
                  type="button"
                  className="notes-mobile-pill is-danger"
                  onClick={() => void removeNote(selected.id)}
                  aria-label="删除笔记"
                >
                  <IconTrash width={15} height={15} />
                </button>
              </div>
            </div>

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
              <ToolButton label="插入代码块（支持选语言与缩进，Ctrl+Shift+C）" onClick={openCodeModal}>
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
                ref={previewRef}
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
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'c') {
                    e.preventDefault();
                    openCodeModal();
                    return;
                  }
                  if (e.key === 'Tab') {
                    const el = e.currentTarget;
                    const before = content.slice(0, el.selectionStart);
                    // 光标位于 ``` 代码围栏内部时，Tab 插入 2 空格缩进，不跳出编辑框
                    const fenceCount = (before.match(/^```/gm) ?? []).length;
                    if (fenceCount % 2 === 1) {
                      e.preventDefault();
                      const start = el.selectionStart;
                      const end = el.selectionEnd;
                      const next = `${content.slice(0, start)}  ${content.slice(end)}`;
                      setContent(next);
                      requestAnimationFrame(() => {
                        el.setSelectionRange(start + 2, start + 2);
                      });
                    }
                  }
                }}
                placeholder={'开始写…\n\n# 标题\n- 列表\n**粗体**\n点上方代码块图标或按 Ctrl+Shift+C 录入代码\n\n图片可以直接粘贴或拖进来'}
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

      <CodeBlockModal
        open={codeModalOpen}
        initialCode={codeModalInitial}
        onClose={() => setCodeModalOpen(false)}
        onInsert={insertFencedCodeBlock}
      />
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
