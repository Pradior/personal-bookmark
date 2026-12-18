'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const CODE_LANGUAGES = [
  { id: 'powershell', label: 'PowerShell' },
  { id: 'bash', label: 'Bash / Shell' },
  { id: 'python', label: 'Python' },
  { id: 'javascript', label: 'JavaScript' },
  { id: 'typescript', label: 'TypeScript' },
  { id: 'json', label: 'JSON' },
  { id: 'yaml', label: 'YAML' },
  { id: 'sql', label: 'SQL' },
  { id: 'html', label: 'HTML' },
  { id: 'css', label: 'CSS' },
  { id: 'go', label: 'Go' },
  { id: 'rust', label: 'Rust' },
  { id: 'java', label: 'Java' },
  { id: 'cpp', label: 'C++' },
  { id: 'dockerfile', label: 'Dockerfile' },
  { id: '', label: '纯文本' },
] as const;

const QUICK_LANGS = ['powershell', 'bash', 'python', 'javascript', 'typescript', 'json', 'sql', 'yaml'];

type Props = {
  open: boolean;
  initialCode?: string;
  onClose: () => void;
  onInsert: (language: string, code: string) => void;
};

/**
 * 笔记专用「代码录入」弹窗：
 * - 支持选择语言（下拉 + 常用快捷胶囊）
 * - 暗色等宽代码录入区：支持 Tab / Shift+Tab 缩进、完整保留粘贴代码格式、显示行数
 * - 快捷键 Ctrl/Cmd + Enter 直接插入规范的 Markdown 代码块
 */
export default function CodeBlockModal({ open, initialCode = '', onClose, onInsert }: Props) {
  const [lang, setLang] = useState('bash');
  const [code, setCode] = useState(initialCode);
  const taRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setCode(initialCode);
    requestAnimationFrame(() => {
      taRef.current?.focus();
    });
  }, [initialCode, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, open]);

  if (!open || typeof document === 'undefined') return null;

  const lineCount = code ? code.replace(/\r\n?/g, '\n').split('\n').length : 1;

  function submit() {
    const normalized = code.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
    if (!normalized.trim()) return;
    onInsert(lang, normalized);
    onClose();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      submit();
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      if (e.shiftKey) {
        // 反向缩进：去掉当前行行首最多 2 个空格
        const lineStart = code.lastIndexOf('\n', start - 1) + 1;
        const prefix = code.slice(lineStart, lineStart + 2);
        const strip = prefix === '  ' ? 2 : prefix.startsWith(' ') || prefix.startsWith('\t') ? 1 : 0;
        if (strip > 0) {
          const next = code.slice(0, lineStart) + code.slice(lineStart + strip);
          setCode(next);
          requestAnimationFrame(() => {
            el.setSelectionRange(Math.max(lineStart, start - strip), Math.max(lineStart, end - strip));
          });
        }
        return;
      }
      const next = `${code.slice(0, start)}  ${code.slice(end)}`;
      setCode(next);
      requestAnimationFrame(() => {
        el.setSelectionRange(start + 2, start + 2);
      });
    }
  }

  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal code-modal"
        role="dialog"
        aria-modal="true"
        aria-label="插入代码块"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <h2 className="modal-title">插入代码块</h2>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={onClose}
            aria-label="关闭"
          >
            ×
          </button>
        </div>

        <div className="modal-body code-modal-body">
          <div className="code-modal-lang-row">
            <label className="code-modal-select-wrap">
              <span>代码语言</span>
              <select
                className="select"
                value={lang}
                onChange={(e) => setLang(e.target.value)}
                aria-label="代码语言"
              >
                {CODE_LANGUAGES.map((item) => (
                  <option key={item.id || 'plain'} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
            <span className="code-modal-lines">{lineCount} 行 · 支持 Tab 缩进</span>
          </div>

          <div className="code-modal-chips" role="group" aria-label="常用语言">
            {QUICK_LANGS.map((id) => {
              const info = CODE_LANGUAGES.find((l) => l.id === id);
              if (!info) return null;
              return (
                <button
                  key={id}
                  type="button"
                  className={`code-lang-chip${lang === id ? ' is-active' : ''}`}
                  onClick={() => setLang(id)}
                >
                  {info.label}
                </button>
              );
            })}
          </div>

          <textarea
            ref={taRef}
            className="code-modal-textarea"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={'粘贴或输入代码（自动保留缩进与换行）…\n例如：\n$TARGET_DRIVE = \'E\'\npowershell -ExecutionPolicy Bypass -File .\\01_copy.ps1'}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            aria-label="代码内容"
          />
        </div>

        <div className="modal-foot">
          <span className="subtle" style={{ fontSize: 12, marginRight: 'auto' }}>
            Ctrl / ⌘ + Enter 快速插入
          </span>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={submit}
            disabled={!code.trim()}
          >
            插入到笔记
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
