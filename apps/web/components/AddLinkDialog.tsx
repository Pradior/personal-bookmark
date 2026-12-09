'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import {
  IconArch,
  IconCanvas,
  IconChart,
  IconFlow,
  IconGrid,
  IconLink,
  IconPen,
  IconPlus,
  IconPoster,
  IconTemplate,
} from './icons';

/**
 * 新增链接（弹窗）
 *
 * 参考 Cubox：一个输入框粘多个链接，一次提交。
 *
 * 两个坑：
 *   1. **必须用 portal 挂到 body**：这个按钮在侧栏/顶栏里，祖先一旦有
 *      transform / overflow，`position: fixed` 会退化成相对祖先定位，
 *      弹窗就会跑到屏幕外（截图里那次就是这样）。
 *   2. 一次最多 20 条：每条都会触发一次抓取任务，太多会把 worker 堵住。
 */
const MAX_LINKS = 20;

type Row = { url: string; state: 'pending' | 'ok' | 'dup' | 'fail'; message?: string };

/**
 * 从一段文本里拆出链接：支持每行一条，也支持直接粘贴抖音/小红书分享文案
 * （哪怕链接紧贴中文或括号，如「看看这个https://v.douyin.com/xxx/复制此链接」）。
 */
export function parseLinks(input: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const matches = input.match(/https?:\/\/[^\s<>"'，,、。！？；：（）()《》〈〉【】[\]\u4e00-\u9fff]+/gi) ?? [];
  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;!?]+$/, '');
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= MAX_LINKS) break;
  }
  return out;
}

type Props = {
  /** icon = 侧栏里的小方块；glass = 移动端顶栏液态玻璃胶囊里的 +；button = 顶栏的「+ 新增」 */
  variant?: 'button' | 'icon' | 'glass';
  /** 是否注册全局快捷键 n（页面同时挂两处触发器时避免重复弹两次） */
  shortcut?: boolean;
};

const CANVAS_TYPES: {
  kind: 'whiteboard' | 'flow' | 'arch' | 'chart' | 'poster';
  label: string;
  hint: string;
  Icon: typeof IconCanvas;
}[] = [
  { kind: 'whiteboard', label: '白板', hint: '自由画布，手绘与图形', Icon: IconCanvas },
  { kind: 'flow', label: '流程图', hint: '步骤节点与箭头起步', Icon: IconFlow },
  { kind: 'arch', label: '架构图', hint: '分层系统与模块关系', Icon: IconArch },
  { kind: 'chart', label: '信息图', hint: '标题与核心数据块', Icon: IconChart },
  { kind: 'poster', label: '海报', hint: '竖版画框，可导出图片', Icon: IconPoster },
];

export default function AddLinkDialog({ variant = 'button', shortcut = true }: Props) {
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const [creating, setCreating] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [modalTab, setModalTab] = useState<'link' | 'note' | 'file'>('link');
  const [mounted, setMounted] = useState(false);
  const [text, setText] = useState('');
  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [fileNote, setFileNote] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const assetInputRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  // portal 只在浏览器里可用
  useEffect(() => setMounted(true), []);

  const openDialog = useCallback((initialTab: 'link' | 'note' | 'file' = 'link') => {
    setMenuOpen(false);
    setModalTab(initialTab);
    setOpen(true);
    setText('');
    setNoteTitle('');
    setNoteBody('');
    setFileNote('');
    setUploadError(null);
    setRows([]);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, []);

  const toggleMenu = useCallback(() => {
    if (menuOpen) {
      setMenuOpen(false);
      return;
    }
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const menuWidth = 268;
      const vw = window.innerWidth || 1200;
      const vh = window.innerHeight || 800;
      const left = Math.max(12, Math.min(rect.left, vw - menuWidth - 12));
      const top = Math.max(12, Math.min(rect.bottom + 8, Math.max(12, vh - 520)));
      setMenuPos({ top, left });
    }
    setMenuOpen(true);
  }, [menuOpen]);

  const close = useCallback(() => {
    if (busy) return;
    setOpen(false);
  }, [busy]);

  // 菜单：点外部、按 Esc、缩放时关闭
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      const node = e.target as Node;
      if (menuRef.current?.contains(node) || triggerRef.current?.contains(node)) return;
      setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    const onResize = () => setMenuOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }, [menuOpen]);

  async function createNoteAndGo() {
    if (creating) return;
    setCreating('note');
    try {
      // 如果当前就在某个笔记本下，顺手建在该笔记本里
      const nbParam =
        typeof window !== 'undefined'
          ? new URLSearchParams(window.location.search).get('nb')
          : null;
      const notebookId = nbParam && nbParam !== 'none' ? nbParam : null;
      const res = await fetch('/api/v1/notes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ notebookId, title: '', contentMd: '' }),
      });
      if (!res.ok) return;
      const created = (await res.json()) as { id: string };
      setMenuOpen(false);
      router.push(`/notes?note=${created.id}${notebookId ? `&nb=${notebookId}` : ''}`);
      router.refresh();
    } finally {
      setCreating(null);
    }
  }

  async function createTableAndGo() {
    if (creating) return;
    setCreating('table');
    try {
      const res = await fetch('/api/v1/tables', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: '未命名表格' }),
      });
      if (!res.ok) return;
      const table = (await res.json()) as { id: string };
      setMenuOpen(false);
      router.push(`/tables/${table.id}`);
      router.refresh();
    } finally {
      setCreating(null);
    }
  }

  async function createCanvasAndGo(kind: 'whiteboard' | 'flow' | 'arch' | 'chart' | 'poster') {
    if (creating) return;
    setCreating(kind);
    try {
      const res = await fetch('/api/v1/canvases', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind }),
      });
      if (!res.ok) return;
      const created = (await res.json()) as { id: string };
      setMenuOpen(false);
      router.push(`/canvas/${created.id}`);
      router.refresh();
    } finally {
      setCreating(null);
    }
  }

  // /inbox#save 深链 + 快捷键 n
  useEffect(() => {
    if (!shortcut) return;
    if (typeof window !== 'undefined' && window.location.hash === '#save') openDialog();
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);
      if (!typing && (e.key === 'n' || e.key === 'N') && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        openDialog();
      }
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openDialog, shortcut]);

  // 打开后锁住背景滚动
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (dialogRef.current && !dialogRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  /** 上传本地视频（流式，不拼 multipart） */
  async function uploadVideo(file: File) {
    if (!/^video\//i.test(file.type) && !/\.(mp4|webm|mov|m4v)$/i.test(file.name)) {
      setUploadError('只能上传视频文件（mp4 / webm / mov）');
      return;
    }

    setUploading(file.name);
    setUploadError(null);
    try {
      const res = await fetch(
        `/api/v1/items/video?title=${encodeURIComponent(file.name.replace(/\.[^.]+$/, ''))}`,
        {
          method: 'POST',
          headers: {
            'content-type': file.type || 'video/mp4',
            'x-pb-filename': encodeURIComponent(file.name),
          },
          body: file,
        },
      );

      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as
          | { error?: { message?: string } }
          | null;
        setUploadError(body?.error?.message ?? `上传失败（HTTP ${res.status}）`);
        return;
      }

      const body = (await res.json()) as { itemId: string };
      router.push(`/item/${body.itemId}`);
      router.refresh();
    } catch {
      setUploadError('上传失败，请重试');
    } finally {
      setUploading(null);
    }
  }

  async function submit() {
    const links = parseLinks(text);
    if (links.length === 0) return;

    setBusy(true);
    setRows(links.map((url) => ({ url, state: 'pending' })));

    let anyFailed = false;

    for (const url of links) {
      try {
        const res = await fetch('/api/v1/capture', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ url, mode: 'auto' }),
        });
        const body = (await res.json().catch(() => null)) as
          | { error?: { message?: string }; duplicate?: boolean }
          | null;

        if (!res.ok && res.status !== 409) anyFailed = true;

        setRows((prev) =>
          prev.map((row) =>
            row.url === url
              ? {
                  ...row,
                  state: res.status === 409 ? 'dup' : res.ok ? 'ok' : 'fail',
                  message: body?.error?.message ?? undefined,
                }
              : row,
          ),
        );
      } catch {
        anyFailed = true;
        setRows((prev) => prev.map((row) => (row.url === url ? { ...row, state: 'fail' } : row)));
      }
    }

    setBusy(false);
    router.refresh();

    // 全部成功（或有重复但没有失败）就立刻关窗：
    // 用户的心智是"加完就结束"，停在弹窗上看"已保存"没有意义。
    // 有失败则保持打开，让用户看到哪条失败、可以改完重试。
    if (!anyFailed) close();
  }

  async function submitQuickNote() {
    if (!noteBody.trim() || busy) return;
    setBusy(true);
    setUploadError(null);
    try {
      const res = await fetch('/api/v1/items/manual', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: noteTitle.trim() || undefined, content: noteBody.trim() }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        setUploadError(data?.error?.message ?? '保存速记失败');
        return;
      }
      setOpen(false);
      router.refresh();
    } catch {
      setUploadError('网络异常，请重试');
    } finally {
      setBusy(false);
    }
  }

  async function uploadAssetFile(file: File) {
    if (uploading) return;
    setUploading(file.name);
    setUploadError(null);
    try {
      const qs = new URLSearchParams();
      if (fileNote.trim()) qs.set('note', fileNote.trim());
      const res = await fetch(`/api/v1/items/upload${qs.toString() ? `?${qs.toString()}` : ''}`, {
        method: 'POST',
        headers: {
          'content-type': file.type || 'application/octet-stream',
          'x-pb-filename': encodeURIComponent(file.name),
        },
        body: file,
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        setUploadError(body?.error?.message ?? `上传失败（HTTP ${res.status}）`);
        return;
      }
      setOpen(false);
      router.refresh();
    } catch {
      setUploadError('上传失败，请重试');
    } finally {
      setUploading(null);
    }
  }

  const links = parseLinks(text);

  const trigger =
    variant === 'glass' ? (
      <button
        ref={triggerRef}
        type="button"
        className={`mobile-top-btn${menuOpen ? ' is-active' : ''}`}
        onClick={toggleMenu}
        title="新建（链接 / 笔记 / 表格 / 画布）"
        aria-label="新建内容"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
      >
        <IconPlus width={20} height={20} strokeWidth={2} />
      </button>
    ) : variant === 'icon' ? (
      <button
        ref={triggerRef}
        type="button"
        className={`sidebar-search-add${menuOpen ? ' is-open' : ''}`}
        onClick={toggleMenu}
        title="新建（链接 / 笔记 / 表格 / 画布；快捷键 n 直接新增链接）"
        aria-label="新建内容"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
      >
        <IconPlus width={17} height={17} strokeWidth={2.2} />
      </button>
    ) : (
      <button
        ref={triggerRef}
        type="button"
        className="btn btn-primary btn-sm add-link-trigger"
        onClick={() => openDialog('link')}
        title="新增链接（快捷键 n）"
      >
        + 新增
      </button>
    );

  return (
    <>
      {trigger}

      {menuOpen && mounted
        ? createPortal(
            <div
              ref={menuRef}
              className="quick-create-menu"
              role="menu"
              aria-label="新建内容"
              style={menuPos ? { top: menuPos.top, left: menuPos.left } : undefined}
            >
              <div className="quick-create-section">网络摘取</div>
              <button
                type="button"
                role="menuitem"
                className="quick-create-item"
                onClick={() => openDialog('link')}
              >
                <span className="quick-create-icon">
                  <IconLink width={16} height={16} />
                </span>
                <span className="quick-create-text">
                  <span className="quick-create-label">新增链接 / 速记 / 文件</span>
                  <span className="quick-create-hint">网页、公众号、PDF、图片、视频（N）</span>
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="quick-create-item"
                onClick={() => {
                  setMenuOpen(false);
                  router.push('/settings?tab=feeds');
                }}
              >
                <span className="quick-create-icon">
                  <IconLink width={16} height={16} />
                </span>
                <span className="quick-create-text">
                  <span className="quick-create-label">RSS / Atom 订阅</span>
                  <span className="quick-create-hint">订阅博客与信息源，自动拉取到未读</span>
                </span>
              </button>

              <div className="quick-create-sep" role="separator" />
              <div className="quick-create-section">笔记本</div>

              <button
                type="button"
                role="menuitem"
                className="quick-create-item"
                onClick={() => void createNoteAndGo()}
                disabled={creating !== null}
              >
                <span className="quick-create-icon">
                  <IconPen width={16} height={16} />
                </span>
                <span className="quick-create-text">
                  <span className="quick-create-label">
                    {creating === 'note' ? '正在创建笔记…' : '新建笔记'}
                  </span>
                  <span className="quick-create-hint">空白 Markdown 笔记</span>
                </span>
              </button>

              <button
                type="button"
                role="menuitem"
                className="quick-create-item"
                onClick={() => {
                  setMenuOpen(false);
                  router.push('/notes?panel=templates');
                }}
              >
                <span className="quick-create-icon">
                  <IconTemplate width={16} height={16} />
                </span>
                <span className="quick-create-text">
                  <span className="quick-create-label">从模板新建笔记</span>
                  <span className="quick-create-hint">会议纪要 / 读书 / 周报 / 复盘</span>
                </span>
              </button>

              <button
                type="button"
                role="menuitem"
                className="quick-create-item"
                onClick={() => void createTableAndGo()}
                disabled={creating !== null}
              >
                <span className="quick-create-icon">
                  <IconGrid width={16} height={16} />
                </span>
                <span className="quick-create-text">
                  <span className="quick-create-label">
                    {creating === 'table' ? '正在创建表格…' : '新建多维表格'}
                  </span>
                  <span className="quick-create-hint">书单、待办、资料清单</span>
                </span>
              </button>

              <div className="quick-create-sep" role="separator" />
              <div className="quick-create-section">新建画布</div>

              {CANVAS_TYPES.map((c) => {
                const CanvasIcon = c.Icon;
                return (
                  <button
                    key={c.kind}
                    type="button"
                    role="menuitem"
                    className="quick-create-item"
                    onClick={() => void createCanvasAndGo(c.kind)}
                    disabled={creating !== null}
                  >
                    <span className="quick-create-icon">
                      <CanvasIcon width={16} height={16} />
                    </span>
                    <span className="quick-create-text">
                      <span className="quick-create-label">
                        {creating === c.kind ? '正在创建画布…' : c.label}
                      </span>
                      <span className="quick-create-hint">{c.hint}</span>
                    </span>
                  </button>
                );
              })}
            </div>,
            document.body,
          )
        : null}

      {open && mounted
        ? createPortal(
            <div className="modal-mask" role="presentation">
              <div
                className="modal"
                ref={dialogRef}
                role="dialog"
                aria-modal="true"
                aria-label="新增链接"
              >
                <div className="modal-head">
                  <h2>网络摘取</h2>
                  <button type="button" className="modal-close" onClick={close} aria-label="关闭">
                    ×
                  </button>
                </div>

                <div className="modal-tabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={modalTab === 'link'}
                    className={`source-chip${modalTab === 'link' ? ' is-on' : ''}`}
                    onClick={() => setModalTab('link')}
                  >
                    网页链接
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={modalTab === 'note'}
                    className={`source-chip${modalTab === 'note' ? ' is-on' : ''}`}
                    onClick={() => setModalTab('note')}
                  >
                    文本速记
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={modalTab === 'file'}
                    className={`source-chip${modalTab === 'file' ? ' is-on' : ''}`}
                    onClick={() => setModalTab('file')}
                  >
                    图片 / PDF / 视频
                  </button>
                </div>

                {modalTab === 'link' ? (
                  <>
                    <textarea
                      ref={inputRef}
                      className="modal-input"
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      placeholder={'粘贴或输入链接\n可以一次粘多条，每行一个'}
                      rows={4}
                      spellCheck={false}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void submit();
                      }}
                    />

                    <p className="modal-hint">
                      一次最多 {MAX_LINKS} 条，用换行或空格分开
                      {links.length > 0 ? `；已识别 ${links.length} 条` : ''}
                    </p>

                    {rows.length > 0 ? (
                      <ul className="modal-rows">
                        {rows.map((row) => (
                          <li key={row.url} className={`modal-row is-${row.state}`}>
                            <span className="modal-row-url">{row.url}</span>
                            <span className="modal-row-state">
                              {row.state === 'pending'
                                ? '保存中'
                                : row.state === 'ok'
                                  ? '已保存'
                                  : row.state === 'dup'
                                    ? '已存在'
                                    : '失败'}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : null}

                    <div className="modal-actions">
                      <button type="button" className="btn" onClick={close} disabled={busy}>
                        取消
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary modal-submit"
                        onClick={() => void submit()}
                        disabled={busy || links.length === 0}
                      >
                        {busy ? '保存中…' : links.length > 0 ? `保存 ${links.length} 条` : '保存'}
                      </button>
                    </div>
                  </>
                ) : modalTab === 'note' ? (
                  <>
                    <input
                      type="text"
                      className="input"
                      style={{ marginBottom: 8 }}
                      placeholder="标题（可选，默认取首行）"
                      value={noteTitle}
                      onChange={(e) => setNoteTitle(e.target.value)}
                    />
                    <textarea
                      className="modal-input"
                      rows={5}
                      placeholder="粘贴一段摘录、灵感或 Markdown 速记…"
                      value={noteBody}
                      onChange={(e) => setNoteBody(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void submitQuickNote();
                      }}
                    />
                    {uploadError ? (
                      <p className="form-error" role="alert">
                        {uploadError}
                      </p>
                    ) : null}
                    <div className="modal-actions">
                      <button type="button" className="btn" onClick={close} disabled={busy}>
                        取消
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary modal-submit"
                        onClick={() => void submitQuickNote()}
                        disabled={busy || !noteBody.trim()}
                      >
                        {busy ? '保存中…' : '保存速记'}
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <input
                      type="text"
                      className="input"
                      style={{ marginBottom: 10 }}
                      placeholder="补充说明 / 检索关键词（可选）"
                      value={fileNote}
                      onChange={(e) => setFileNote(e.target.value)}
                    />

                    <div className="modal-upload">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={uploading !== null}
                        onClick={() => assetInputRef.current?.click()}
                      >
                        {uploading ? `上传中：${uploading}` : '上传图片或 PDF'}
                      </button>
                      <span className="subtle">JPG / PNG / WebP / GIF（≤25MB）或 PDF（≤50MB）</span>
                      <input
                        ref={assetInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/gif,application/pdf"
                        hidden
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void uploadAssetFile(file);
                          e.target.value = '';
                        }}
                      />
                    </div>

                    <div className="modal-upload">
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={uploading !== null}
                        onClick={() => videoInputRef.current?.click()}
                      >
                        {uploading ? `上传中：${uploading}` : '上传本地视频'}
                      </button>
                      <span className="subtle">视频号录屏、本地 MP4 文件</span>
                      <input
                        ref={videoInputRef}
                        type="file"
                        accept="video/*"
                        hidden
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void uploadVideo(file);
                          e.target.value = '';
                        }}
                      />
                    </div>

                    {uploadError ? (
                      <p className="form-error" role="alert">
                        {uploadError}
                      </p>
                    ) : null}

                    <div className="modal-actions">
                      <button type="button" className="btn" onClick={close} disabled={uploading !== null}>
                        关闭
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
