'use client';

import { useEffect, useRef } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { mdToHtml } from '@pb/core/markdown';
import { htmlToMarkdown } from '@/lib/htmlToMarkdown';

/**
 * 富文本编辑器（TipTap，MIT）
 *
 * **存储策略**：Markdown 仍是唯一真相。
 *   - 进来：`content_md` → `mdToHtml` → TipTap
 *   - 出去：TipTap HTML → `htmlToMarkdown` → `content_md`
 *
 * 为什么不把富文本 JSON 存成真相：
 *   1. 不用迁移任何历史笔记（现在全是 Markdown）
 *   2. 导出/搜索/公开分享全都依赖 Markdown，存 JSON 就都要重写
 *   3. 出问题时一个环境变量切回纯 Markdown 编辑，数据一个字都不用改
 *
 * 代价：Markdown → HTML → Markdown 的往返对边缘语法有损
 * （嵌套列表会被压平、表格本来就不支持）。这一点在 docs 里写明了。
 */
type Props = {
  /** Markdown 源 */
  value: string;
  onChange: (markdown: string) => void;
  placeholder?: string;
  /** 粘贴/拖入文件时交给上层上传（图片走附件管线） */
  onFiles?: (files: File[]) => void;
};

export default function RichEditor({ value, onChange, placeholder, onFiles }: Props) {
  /** 避免把 onChange 触发的回流再当成外部改动塞回编辑器（会丢光标） */
  const lastEmitted = useRef<string>(value);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        // 标题只要 1~3 级：笔记里用到 4 级以上基本是排版过度
        heading: { levels: [1, 2, 3] },
        // 代码块保留；链接由 StarterKit 内置
      }),
    ],
    content: mdToHtml(value),
    editorProps: {
      attributes: {
        class: 'rich-content',
        'aria-label': '笔记正文',
      },
    },
    onUpdate: ({ editor: ed }) => {
      const md = htmlToMarkdown(ed.getHTML());
      lastEmitted.current = md;
      onChange(md);
    },
    immediatelyRender: false,
  });

  // 外部换了内容（切换笔记、恢复版本）才重置编辑器
  useEffect(() => {
    if (!editor) return;
    if (value === lastEmitted.current) return;
    lastEmitted.current = value;
    editor.commands.setContent(mdToHtml(value), { emitUpdate: false });
  }, [editor, value]);

  if (!editor) {
    return <div className="notes-textarea" aria-busy="true" />;
  }

  const btn = (label: string, active: boolean, onClick: () => void, title: string) => (
    <button
      type="button"
      className={`btn btn-ghost btn-sm${active ? ' is-on' : ''}`}
      onClick={onClick}
      title={title}
    >
      {label}
    </button>
  );

  return (
    <div className="rich-editor">
      <div className="notes-toolbar" role="group" aria-label="格式">
        {btn('H1', editor.isActive('heading', { level: 1 }), () =>
          editor.chain().focus().toggleHeading({ level: 1 }).run(), '一级标题')}
        {btn('H2', editor.isActive('heading', { level: 2 }), () =>
          editor.chain().focus().toggleHeading({ level: 2 }).run(), '二级标题')}
        {btn('粗体', editor.isActive('bold'), () =>
          editor.chain().focus().toggleBold().run(), '粗体')}
        {btn('斜体', editor.isActive('italic'), () =>
          editor.chain().focus().toggleItalic().run(), '斜体')}
        {btn('列表', editor.isActive('bulletList'), () =>
          editor.chain().focus().toggleBulletList().run(), '无序列表')}
        {btn('编号', editor.isActive('orderedList'), () =>
          editor.chain().focus().toggleOrderedList().run(), '有序列表')}
        {btn('引用', editor.isActive('blockquote'), () =>
          editor.chain().focus().toggleBlockquote().run(), '引用')}
        {btn('代码', editor.isActive('codeBlock'), () =>
          editor.chain().focus().toggleCodeBlock().run(), '代码块')}
        {btn('链接', editor.isActive('link'), () => {
          const prev = editor.getAttributes('link').href as string | undefined;
          const url = window.prompt('链接地址', prev ?? 'https://');
          if (url === null) return;
          if (url === '') editor.chain().focus().unsetLink().run();
          else editor.chain().focus().setLink({ href: url }).run();
        }, '插入链接')}
        {btn('清除格式', false, () => editor.chain().focus().unsetAllMarks().run(), '清除行内格式')}
      </div>

      <div
        className="rich-surface"
        onPaste={(e) => {
          const files = Array.from(e.clipboardData.files);
          if (files.length > 0 && onFiles) {
            e.preventDefault();
            onFiles(files);
          }
        }}
        onDrop={(e) => {
          const files = Array.from(e.dataTransfer.files);
          if (files.length > 0 && onFiles) {
            e.preventDefault();
            onFiles(files);
          }
        }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) e.preventDefault();
        }}
      >
        <EditorContent editor={editor} />
        {editor.isEmpty && placeholder ? (
          <p className="rich-placeholder" aria-hidden>
            {placeholder}
          </p>
        ) : null}
      </div>
    </div>
  );
}
