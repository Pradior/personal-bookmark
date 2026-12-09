'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';

type Props = {
  item: {
    id: string;
    title: string | null;
    author: string | null;
    siteName: string | null;
    excerpt: string | null;
    shareToken?: string | null;
    hasSnapshot?: boolean;
  };
  editingContent?: boolean;
  onEditContent?: () => void;
  onSaved?: (next: {
    title: string | null;
    author: string | null;
    siteName: string | null;
    excerpt: string | null;
  }) => void;
};

/**
 * 单条内容管理条：编辑正文 + 编辑元信息（标题/作者/来源/摘要）+ 公开分享链接 + 原始快照查看/下载
 */
export default function ItemManageControls({ item, editingContent, onEditContent, onSaved }: Props) {
  const router = useRouter();
  const [editOpen, setEditOpen] = useState(false);
  const [title, setTitle] = useState(item.title ?? '');
  const [author, setAuthor] = useState(item.author ?? '');
  const [siteName, setSiteName] = useState(item.siteName ?? '');
  const [excerpt, setExcerpt] = useState(item.excerpt ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [shareOpen, setShareOpen] = useState(false);
  const [shareToken, setShareToken] = useState<string | null>(item.shareToken ?? null);
  const [shareBusy, setShareBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [eventEditing, setEventEditing] = useState(false);

  useEffect(() => {
    if (editingContent !== undefined) return;
    const onState = (e: Event) => {
      const detail = (e as CustomEvent<{ itemId?: string; editing?: boolean }>).detail;
      if (detail?.itemId === item.id) {
        setEventEditing(Boolean(detail.editing));
      }
    };
    window.addEventListener('pb:edit-content-state', onState);
    return () => window.removeEventListener('pb:edit-content-state', onState);
  }, [editingContent, item.id]);

  const isEditingContent = editingContent ?? eventEditing;

  const shareUrl =
    shareToken && typeof window !== 'undefined'
      ? `${window.location.origin}/share/${shareToken}`
      : shareToken
        ? `/share/${shareToken}`
        : null;

  async function saveEdit() {
    if (saving || !title.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/items/${item.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          title: title.trim(),
          author: author.trim() || null,
          siteName: siteName.trim() || null,
          excerpt: excerpt.trim() || null,
        }),
      });
      if (!res.ok) {
        setError(`保存失败（HTTP ${res.status}）`);
        return;
      }
      const data = (await res.json()) as {
        title: string | null;
        author: string | null;
        siteName: string | null;
        excerpt: string | null;
      };
      onSaved?.(data);
      setEditOpen(false);
      router.refresh();
    } catch {
      setError('网络请求失败');
    } finally {
      setSaving(false);
    }
  }

  async function createShare() {
    setShareBusy(true);
    try {
      const res = await fetch(`/api/v1/items/${item.id}/share`, { method: 'POST' });
      if (res.ok) {
        const data = (await res.json()) as { shareToken: string };
        setShareToken(data.shareToken);
      }
    } finally {
      setShareBusy(false);
    }
  }

  async function revokeShare() {
    setShareBusy(true);
    try {
      const res = await fetch(`/api/v1/items/${item.id}/share`, { method: 'DELETE' });
      if (res.ok) {
        setShareToken(null);
        setCopied(false);
      }
    } finally {
      setShareBusy(false);
    }
  }

  async function copyShare() {
    if (!shareUrl) return;
    await navigator.clipboard?.writeText(shareUrl).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <>
      <div className="item-manage-strip">
        <button
          type="button"
          className={`btn btn-ghost btn-sm${isEditingContent ? ' is-active' : ''}`}
          onClick={() => {
            if (onEditContent) {
              onEditContent();
            } else {
              window.dispatchEvent(
                new CustomEvent('pb:edit-content', { detail: { itemId: item.id, toggle: true } }),
              );
            }
          }}
        >
          {isEditingContent ? '正在编辑正文' : '编辑正文'}
        </button>

        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => {
            setTitle(item.title ?? '');
            setAuthor(item.author ?? '');
            setSiteName(item.siteName ?? '');
            setExcerpt(item.excerpt ?? '');
            setError(null);
            setEditOpen(true);
          }}
        >
          编辑信息
        </button>

        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => setShareOpen(true)}
        >
          {shareToken ? '已公开分享' : '公开分享'}
        </button>

        {item.hasSnapshot ? (
          <>
            <a
              href={`/api/v1/items/${item.id}/snapshot`}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-ghost btn-sm"
              title="在沙箱中打开网页原始 HTML 快照"
            >
              原始快照 ↗
            </a>
            <a
              href={`/api/v1/items/${item.id}/snapshot?download=1`}
              className="btn btn-ghost btn-sm"
              title="下载离线 HTML 快照"
            >
              下载快照
            </a>
          </>
        ) : null}
      </div>

      {editOpen && typeof document !== 'undefined'
        ? createPortal(
            <div className="modal-backdrop" onClick={() => setEditOpen(false)}>
              <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
                <div className="modal-head">
                  <h2 className="modal-title">编辑条目信息</h2>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    onClick={() => setEditOpen(false)}
                    aria-label="关闭"
                  >
                    ×
                  </button>
                </div>
                <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <label className="field-label">
                    <span>标题</span>
                    <input
                      type="text"
                      className="input"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                    />
                  </label>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                    <label className="field-label">
                      <span>作者</span>
                      <input
                        type="text"
                        className="input"
                        value={author}
                        onChange={(e) => setAuthor(e.target.value)}
                      />
                    </label>
                    <label className="field-label">
                      <span>来源站点</span>
                      <input
                        type="text"
                        className="input"
                        value={siteName}
                        onChange={(e) => setSiteName(e.target.value)}
                      />
                    </label>
                  </div>
                  <label className="field-label">
                    <span>摘要</span>
                    <textarea
                      className="input"
                      style={{ height: 84, padding: '8px 12px', resize: 'vertical' }}
                      value={excerpt}
                      onChange={(e) => setExcerpt(e.target.value)}
                    />
                  </label>
                  {error ? <p className="form-error">{error}</p> : null}
                </div>
                <div className="modal-foot">
                  <button type="button" className="btn btn-ghost" onClick={() => setEditOpen(false)}>
                    取消
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void saveEdit()}
                    disabled={saving || !title.trim()}
                  >
                    {saving ? '保存中…' : '保存'}
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}

      {shareOpen && typeof document !== 'undefined'
        ? createPortal(
            <div className="modal-backdrop" onClick={() => setShareOpen(false)}>
              <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
                <div className="modal-head">
                  <h2 className="modal-title">公开只读分享</h2>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    onClick={() => setShareOpen(false)}
                    aria-label="关闭"
                  >
                    ×
                  </button>
                </div>
                <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <p className="subtle">
                    开启后将生成一条只读分享链接（包含标题、AI 摘要、高亮与正文文字，不会暴露你的其他内容与导航）。
                  </p>
                  {shareUrl ? (
                    <>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <input type="text" className="input" readOnly value={shareUrl} />
                        <button type="button" className="btn btn-primary" onClick={() => void copyShare()}>
                          {copied ? '已复制' : '复制'}
                        </button>
                      </div>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <a
                          href={shareUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn btn-ghost btn-sm"
                        >
                          新窗口预览 ↗
                        </a>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ color: 'var(--danger)' }}
                          onClick={() => void revokeShare()}
                          disabled={shareBusy}
                        >
                          {shareBusy ? '处理中…' : '停止分享'}
                        </button>
                      </div>
                    </>
                  ) : (
                    <div>
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => void createShare()}
                        disabled={shareBusy}
                      >
                        {shareBusy ? '生成中…' : '生成公开分享链接'}
                      </button>
                    </div>
                  )}
                </div>
                <div className="modal-foot">
                  <button type="button" className="btn" onClick={() => setShareOpen(false)}>
                    关闭
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
