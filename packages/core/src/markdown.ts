/**
 * 极简 Markdown → HTML
 *
 * 为什么自己写而不引 marked / markdown-it：
 *   1. 笔记场景只需要十来种语法，引一个通用库能带来几百 KB 与一堆配置
 *   2. **安全**：先在输入上转义 HTML 再套语法，产出天然不含未转义的标签 ——
 *      不用再挂一个 sanitizer（引库 + 清洗两套规则很容易漏）
 *
 * 支持：标题、粗体、斜体、删除线、行内代码、代码块、引用、有序/无序列表、
 * 分割线、链接、图片、自动换行。
 * 不支持：表格、脚注、嵌套列表、HTML 内联 —— 见 docs/notebook.md 的差异表。
 */
import { slugify, uniqueSlug } from './slug';

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 链接/图片地址白名单：只放行 http(s)、mailto、站内相对路径与锚点 */
function safeUrl(raw: string): string {
  const url = raw.trim();
  if (/^(https?:\/\/|mailto:|\/|#)/i.test(url)) return escapeHtml(url);
  // javascript: / data: 之类一律丢掉，宁可少一个链接
  return '';
}

/**
 * 行内语法。
 *
 * **处理顺序是关键**：先把代码、图片、链接抽成占位符（此时还在未转义的原文上，
 * 才能正确识别语法），再把剩余文本整体转义，最后做粗体/斜体替换并还原占位符。
 *
 * 反过来（先转义再做语法）有两个问题：`**` 会被转义破坏；
 * 而先做语法不转义，`<script>` 就直接进 HTML 了 —— 第一版就是这么错的。
 */
function inline(text: string): string {
  const tokens: string[] = [];
  const hold = (html: string): string => {
    tokens.push(html);
    return `\u0000T${tokens.length - 1}\u0000`;
  };

  // 1) 行内代码：内容整体转义，内部不再解析
  let s = text.replace(/`([^`]+)`/g, (_m, code: string) => hold(`<code>${escapeHtml(code)}</code>`));

  // 2) 图片：alt 与地址分别转义
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, alt: string, url: string) => {
    const href = safeUrl(url);
    if (!href) return hold('');
    return hold(
      `<img src="${href}" alt="${escapeHtml(alt)}" loading="lazy" decoding="async" />`,
    );
  });

  // 3) 链接
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, url: string) => {
    const href = safeUrl(url);
    if (!href) return hold(escapeHtml(label));
    return hold(
      `<a href="${href}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`,
    );
  });

  // 4) 剩下的文本整体转义
  s = escapeHtml(s);

  // 5) 强调：非贪婪，允许中间出现单个星号/下划线
  s = s
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/__(.+?)__/g, '<strong>$1</strong>')
    .replace(/(^|[^\w*])\*(?!\s)(.+?)\*(?!\w)/g, '$1<em>$2</em>')
    .replace(/(^|[^\w_])_(?!\s)(.+?)_(?!\w)/g, '$1<em>$2</em>')
    .replace(/~~(.+?)~~/g, '<del>$1</del>');

  // 6) 还原占位符
  return s.replace(/\u0000T(\d+)\u0000/g, (_m, idx: string) => tokens[Number(idx)] ?? '');
}

/**
 * 渲染 Markdown。
 *
 * 注意：入参是**纯文本**（不是 HTML）。如果笔记内容来自粘贴的 HTML，
 * 调用方要先转成 Markdown 再送进来。
 */
export function mdToHtml(md: string): string {
  const src = (md ?? '').replace(/\r\n/g, '\n');
  if (!src.trim()) return '';

  const lines = src.split('\n');
  const out: string[] = [];
  /** 标题锚点去重：同名标题不能都指向第一个 */
  const usedSlugs = new Set<string>();

  // 列表状态：连续的行要合进同一个 <ul>/<ol>
  let listType: 'ul' | 'ol' | null = null;
  let inCode = false;
  let codeLang = '';
  let codeLines: string[] = [];
  let paragraph: string[] = [];

  function closeList(): void {
    if (listType) {
      out.push(`</${listType}>`);
      listType = null;
    }
  }

  function flushParagraph(): void {
    if (paragraph.length > 0) {
      out.push(`<p>${paragraph.map((l) => inline(l)).join('<br />')}</p>`);
      paragraph = [];
    }
  }

  function closeBlocks(): void {
    flushParagraph();
    closeList();
  }

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+$/, '');

    // 代码块围栏（兼容 c++ / c# / docker-compose / powershell 等语言名）
    const fence = line.match(/^```([A-Za-z0-9_+#.-]*)\s*$/);
    if (fence) {
      if (inCode) {
        const cls = codeLang ? ` class="language-${escapeHtml(codeLang)}"` : '';
        out.push(`<pre><code${cls}>${codeLines.join('\n')}</code></pre>`);
        inCode = false;
        codeLang = '';
        codeLines = [];
      } else {
        closeBlocks();
        inCode = true;
        codeLang = fence[1] ?? '';
      }
      continue;
    }
    if (inCode) {
      codeLines.push(escapeHtml(rawLine));
      continue;
    }

    // 空行：结束当前块
    if (line.trim() === '') {
      closeBlocks();
      continue;
    }

    // 标题（带 id：章节导航点一下就能跳过去）
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      closeBlocks();
      const level = heading[1]?.length ?? 1;
      const text = (heading[2] ?? '').replace(/\s*#+\s*$/, '').trim();
      const id = uniqueSlug(slugify(text), usedSlugs);
      out.push(`<h${level} id="${id}">${inline(text)}</h${level}>`);
      continue;
    }

    // 分割线
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
      closeBlocks();
      out.push('<hr />');
      continue;
    }

    // 引用（连续引用行合并）
    const quote = line.match(/^>\s?(.*)$/);
    if (quote) {
      closeBlocks();
      out.push(`<blockquote>${inline(quote[1] ?? '')}</blockquote>`);
      continue;
    }

    // 无序列表
    const ul = line.match(/^\s*[-*+]\s+(.*)$/);
    if (ul) {
      flushParagraph();
      if (listType !== 'ul') {
        closeList();
        out.push('<ul>');
        listType = 'ul';
      }
      out.push(`<li>${inline(ul[1] ?? '')}</li>`);
      continue;
    }

    // 有序列表
    const ol = line.match(/^\s*\d+\.\s+(.*)$/);
    if (ol) {
      flushParagraph();
      if (listType !== 'ol') {
        closeList();
        out.push('<ol>');
        listType = 'ol';
      }
      out.push(`<li>${inline(ol[1] ?? '')}</li>`);
      continue;
    }

    // 普通段落行
    closeList();
    paragraph.push(line);
  }

  // 收尾：未闭合的代码块也渲染出来，别把内容吞掉
  if (inCode) {
    out.push(`<pre><code>${codeLines.join('\n')}</code></pre>`);
  }
  closeBlocks();

  return out.join('\n');
}

/** Markdown → 纯文本（列表摘要、搜索用） */
export function mdToText(md: string): string {
  return (md ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/[*_~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 中文按字、英文按词 */
export function countMdWords(md: string): number {
  const text = mdToText(md);
  const cjk = (text.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) ?? []).length;
  const latin = (text.replace(/[\u4e00-\u9fff\u3400-\u4dbf]/g, ' ').match(/[A-Za-z0-9]+/g) ?? [])
    .length;
  return cjk + latin;
}

/** 列表里的一行摘要 */
export function mdExcerpt(md: string, max = 120): string {
  const text = mdToText(md);
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/**
 * 从正文里抽 `#标签`（EdgeEver 也支持行内标签直觉）。
 * 只认中文/字母/数字/下划线，避免把 `#` 开头的 Markdown 标题当成标签。
 */
export function extractInlineTags(md: string): string[] {
  const found = new Set<string>();
  for (const match of (md ?? '').matchAll(/(^|\s)#([\u4e00-\u9fff\w-]{1,24})/g)) {
    const tag = match[2];
    if (tag) found.add(tag);
    if (found.size >= 20) break;
  }
  return [...found];
}
