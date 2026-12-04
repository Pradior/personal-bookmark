/**
 * 阅读设置面板（参考 Cubox 的 Aa 面板）
 *
 * 四个分区：字号 / 布局（行高） / 对齐 / 字体。
 * 作用对象是右栏预览与独立阅读页共用的 iframe 正文，
 * 通过改 iframe 文档的 CSS 变量生效，不重载内容。
 */
import { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_PREFS,
  FONT_FAMILIES,
  FONT_STEPS,
  LINE_STEPS,
  type ReaderPrefs,
} from '@/lib/readerPrefs';

type Props = {
  prefs: ReaderPrefs;
  onChange: (next: ReaderPrefs) => void;
};

export default function ReaderSettings({ prefs, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const fontIndex = (FONT_STEPS as readonly number[]).indexOf(prefs.font);

  function bumpFont(delta: number) {
    const next = FONT_STEPS[Math.min(FONT_STEPS.length - 1, Math.max(0, fontIndex + delta))];
    if (next) onChange({ ...prefs, font: next });
  }

  function setLine(index: number) {
    const next = LINE_STEPS[Math.max(0, Math.min(LINE_STEPS.length - 1, index))];
    if (next) onChange({ ...prefs, line: next });
  }

  return (
    <div className="reader-settings" ref={boxRef}>
      <button
        type="button"
        className={`tb-btn${open ? ' is-on' : ''}`}
        onClick={() => setOpen((v) => !v)}
        title="阅读设置（字号 / 行高 / 对齐 / 字体）"
        aria-label="阅读设置"
        aria-expanded={open}
      >
        <span className="aa-glyph" aria-hidden>
          Aa
        </span>
      </button>

      {open ? (
        <div className="reader-settings-panel" role="dialog" aria-label="阅读设置">
          <div className="rs-group">
            <div className="rs-label">字号</div>
            <div className="rs-row">
              <button
                type="button"
                className="rs-btn"
                onClick={() => bumpFont(-1)}
                disabled={fontIndex <= 0}
              >
                A−
              </button>
              <button
                type="button"
                className="rs-btn"
                onClick={() => bumpFont(1)}
                disabled={fontIndex >= FONT_STEPS.length - 1}
              >
                A+
              </button>
            </div>
          </div>

          <div className="rs-group">
            <div className="rs-label">布局</div>
            <div className="rs-grid">
              {LINE_STEPS.map((value, index) => (
                <button
                  key={value}
                  type="button"
                  className={`rs-btn${prefs.line === value ? ' is-on' : ''}`}
                  onClick={() => setLine(index)}
                  title={`行高 ${value.toFixed(2)}`}
                  aria-pressed={prefs.line === value}
                >
                  <span className={`rs-line-glyph is-${index}`} aria-hidden />
                </button>
              ))}
              <button
                type="button"
                className="rs-btn"
                onClick={() => onChange(DEFAULT_PREFS)}
                title="恢复默认"
              >
                重置
              </button>
            </div>
          </div>

          <div className="rs-group">
            <div className="rs-label">对齐</div>
            <div className="rs-row">
              <button
                type="button"
                className={`rs-btn${prefs.align === 'left' ? ' is-on' : ''}`}
                onClick={() => onChange({ ...prefs, align: 'left' })}
                aria-pressed={prefs.align === 'left'}
              >
                左对齐
              </button>
              <button
                type="button"
                className={`rs-btn${prefs.align === 'justify' ? ' is-on' : ''}`}
                onClick={() => onChange({ ...prefs, align: 'justify' })}
                aria-pressed={prefs.align === 'justify'}
              >
                两端对齐
              </button>
            </div>
          </div>

          <div className="rs-group">
            <div className="rs-label">字体</div>
            <div className="rs-fonts">
              {FONT_FAMILIES.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`rs-font${prefs.family === f.id ? ' is-on' : ''}`}
                  onClick={() => onChange({ ...prefs, family: f.id })}
                  style={{ fontFamily: f.stack }}
                  aria-pressed={prefs.family === f.id}
                >
                  {prefs.family === f.id ? '✓ ' : ''}
                  {f.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
