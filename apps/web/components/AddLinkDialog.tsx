'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

/**
 * 新增链接（弹窗）
 *
 * 参考 Cubox：一个输入框粘多个链接，一次提交。
 *
 * 为什么做成弹窗而不是页内输入框：
 *   页内输入框只在收件箱顶部，人在别的页面想存东西得先回去；
 *   弹窗可以挂在任何页面的顶栏，且不占列表空间。
 *
 * 一次最多 20 条：每条都会触发一次抓取任务，太多会把 worker 堵住。
 */
const MAX_LINKS = 20;

type Row = { url: string; state: 'pending' | 'ok' | 'dup' | 'fail'; message?: string };

/** 从一段文本里拆出链接：按空白/换行切，去掉重复与明显不是链接的东西 */
export function parseLinks(input: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const token of input.split(/[\s,，、]+/)) {
    const raw = token.trim();
    if (!raw) continue;
    // 只认 http(s)；微信里复制出来的"#小程序://"之类直接跳过
    if (!/^https?:\/\//i.test(raw)) continue;
    if (seen.has(raw)) continue;
    seen.add(raw);
    out.push(raw);
    if (out.length >= MAX_LINKS) break;
  }
  return out;
}

export default function AddLinkDialog() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const openDialog = useCallback(() => {
    setOpen(true);
    setText('');
    setRows([]);
    // 等一帧，DOM 就绪后再聚焦
    requestAnimationFrame(() => inputRef.current?.focus());
  }, []);

  const close = useCallback(() => {
    if (busy) return;
    setOpen(false);
  }, [busy]);

  // 支持 /inbox#save 这种深链，和快捷键
  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.hash === '#save') openDialog();
    const onKey = (e: KeyboardEvent) => {
      // n 打开（输入框里不劫持）
      const target = e.target as HTMLElement | null;
      const typing =
        target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);
      if (!typing && (e.key === 'n' || e.key === 'N') && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        openDialog();
      }
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openDialog]);

  // 点遮罩关闭
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (dialogRef.current && !dialogRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  async function submit() {
    const links = parseLinks(text);
    if (links.length === 0) return;

    setBusy(true);
    setRows(links.map((url) => ({ url, state: 'pending' })));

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
        setRows((prev) => prev.map((row) => (row.url === url ? { ...row, state: 'fail' } : row)));
      }
    }

    setBusy(false);
    router.refresh();
  }

  const links = parseLinks(text);

  return (
    <>
      <button
        type="button"
        className="btn btn-primary btn-sm add-link-trigger"
        onClick={openDialog}
        title="新增链接（快捷键 n）"
      >
        + 新增
      </button>

      {open ? (
        <div className="modal-mask" role="presentation">
          <div className="modal" ref={dialogRef} role="dialog" aria-modal="true" aria-label="新增链接">
            <div className="modal-head">
              <h2>粘贴或输入链接</h2>
              <button type="button" className="modal-close" onClick={close} aria-label="关闭">
                ×
              </button>
            </div>

            <textarea
              ref={inputRef}
              className="modal-input"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="粘贴或输入链接&#10;可一次粘多个，每行一个"
              rows={4}
              spellCheck={false}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void submit();
              }}
            />

            <p className="modal-hint">
              💡 可以一次粘多个链接，用换行或空格分开，一次最多 {MAX_LINKS} 条。
              {links.length > 0 ? ` 已识别 ${links.length} 条。` : ''}
            </p>

            {rows.length > 0 ? (
              <ul className="modal-rows">
                {rows.map((row) => (
                  <li key={row.url} className={`modal-row is-${row.state}`}>
                    <span className="modal-row-url">{row.url}</span>
                    <span className="modal-row-state">
                      {row.state === 'pending'
                        ? '保存中…'
                        : row.state === 'ok'
                          ? '已保存，正在抓取'
                          : row.state === 'dup'
                            ? '已收藏过'
                            : `失败${row.message ? `：${row.message}` : ''}`}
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
                {busy ? '保存中…' : `收藏 ${links.length > 0 ? links.length : ''} 条`}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
