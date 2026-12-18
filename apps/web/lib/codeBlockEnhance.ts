/**
 * 文章阅读器与笔记预览共用的「IDE 风格代码块增强器」
 *
 * 作用：
 * 1. 把任意 <pre>（包括已入库的旧文章里的 CSDN/公众号/掘金/Markdown 代码块）
 *    原地包裹为暗色代码卡片：顶栏语言徽标 + 行数 + 一键「复制代码」按钮 + 不可选中行号栏；
 * 2. 清理旧文章残留的 .pre-numbering / .hljs-button / 复制按钮噪音；
 * 3. 复制时严格保留原始缩进与换行，绝不混入行号或按钮文字。
 */

const LANG_LABELS: Record<string, string> = {
  js: 'JavaScript',
  javascript: 'JavaScript',
  jsx: 'JSX',
  ts: 'TypeScript',
  typescript: 'TypeScript',
  tsx: 'TSX',
  py: 'Python',
  python: 'Python',
  sh: 'Shell',
  bash: 'Bash',
  zsh: 'Shell',
  shell: 'Shell',
  ps: 'PowerShell',
  ps1: 'PowerShell',
  powershell: 'PowerShell',
  cmd: 'CMD',
  bat: 'Batch',
  json: 'JSON',
  yaml: 'YAML',
  yml: 'YAML',
  toml: 'TOML',
  xml: 'XML',
  html: 'HTML',
  css: 'CSS',
  scss: 'SCSS',
  sql: 'SQL',
  go: 'Go',
  golang: 'Go',
  rs: 'Rust',
  rust: 'Rust',
  java: 'Java',
  kt: 'Kotlin',
  kotlin: 'Kotlin',
  swift: 'Swift',
  c: 'C',
  cpp: 'C++',
  'c++': 'C++',
  cs: 'C#',
  csharp: 'C#',
  'c#': 'C#',
  php: 'PHP',
  rb: 'Ruby',
  ruby: 'Ruby',
  docker: 'Dockerfile',
  dockerfile: 'Dockerfile',
  nginx: 'Nginx',
  md: 'Markdown',
  markdown: 'Markdown',
  diff: 'Diff',
  text: 'TEXT',
  plaintext: 'TEXT',
};

const NOISE_SELECTOR =
  '.pre-numbering, .code-snippet__line-index, .hljs-button, .copy-code-btn, .copy-btn, .code-copy, [class*="copy-button"], [class*="ai-code"], [data-title*="复制"], .pb-code-lines, .pb-code-head';

/** 从 <pre>/<code> 的属性、类名或内容特征推断展示语言名 */
export function detectCodeLanguage(pre: HTMLElement, codeText: string): string {
  const codeEl = pre.querySelector('code');
  const bag = [
    pre.getAttribute('data-lang') ?? '',
    pre.getAttribute('class') ?? '',
    codeEl?.getAttribute('data-lang') ?? '',
    codeEl?.getAttribute('class') ?? '',
  ].join(' ');

  const explicit = /(?:language|lang)-([A-Za-z0-9_+#.-]+)/i.exec(bag);
  if (explicit?.[1]) {
    const key = explicit[1].toLowerCase();
    return LANG_LABELS[key] ?? explicit[1].toUpperCase();
  }

  const directLang = pre.getAttribute('data-lang')?.trim().toLowerCase();
  if (directLang) {
    return LANG_LABELS[directLang] ?? directLang.toUpperCase();
  }

  // 轻量内容特征启发（只命中高置信特征，不误标）
  const sample = codeText.trim();
  if (!sample) return 'CODE';
  if (/^\$[A-Z_][A-Z0-9_]*\s*=|powershell\s+-|\bGet-[A-Z][a-z]+|\bSet-[A-Z][a-z]+/i.test(sample)) {
    return 'PowerShell';
  }
  if (/^#!\/bin\/(ba|z)?sh|\b(sudo|docker\s+compose|apt-get|systemctl|chmod|curl\s+-)\b/.test(sample)) {
    return 'Bash';
  }
  if (/^\s*[\[{][\s\S]*[\]}]\s*$/.test(sample) && /"[^"]+"\s*:/.test(sample)) {
    return 'JSON';
  }
  if (/^\s*(?:SELECT|INSERT|UPDATE|DELETE|CREATE\s+TABLE|ALTER\s+TABLE)\b/i.test(sample)) {
    return 'SQL';
  }
  if (/^\s*(?:import\s+[\s\S]+?\s+from\s+|export\s+(?:default\s+|async\s+)?(?:function|const|class|type|interface)\b)/m.test(sample)) {
    return 'TypeScript';
  }
  if (/^\s*(?:def\s+\w+\(|from\s+\w+\s+import\s+|class\s+\w+\(?.*?:)/m.test(sample)) {
    return 'Python';
  }
  if (/^\s*<(?:!doctype|html|div|section|script|style)\b/i.test(sample)) {
    return 'HTML';
  }
  return 'CODE';
}

/**
 * 提取干净的代码纯文本（保留缩进与换行，自动剔除外站行号列表与复制按钮文本）。
 */
export function extractCleanCodeText(pre: HTMLElement): string {
  const clone = pre.cloneNode(true) as HTMLElement;
  clone.querySelectorAll(NOISE_SELECTOR).forEach((el) => el.remove());

  // 部分站点用 <ol><li>每行代码</li></ol> 排布，直接 .textContent 会粘成一行
  const codeTarget = (clone.querySelector('code') as HTMLElement | null) ?? clone;
  const listItems = codeTarget.querySelectorAll(':scope > ol > li, :scope > ul > li');
  let raw: string;
  if (listItems.length >= 2) {
    raw = Array.from(listItems)
      .map((li) => (li.textContent ?? '').replace(/\r?\n$/, ''))
      .join('\n');
  } else {
    // 把 <br> 还原为真实换行
    codeTarget.querySelectorAll('br').forEach((br) => {
      br.replaceWith(codeTarget.ownerDocument.createTextNode('\n'));
    });
    raw = codeTarget.textContent ?? '';
  }

  // 统一换行符，只去掉首尾多余的纯空换行（保留第一行的前导缩进！）
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/^\n+/, '')
    .replace(/\n+$/, '');
}

/** 兼容 HTTPS 与局域网 HTTP 的可靠剪贴板复制 */
export async function copyCodeText(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 局域网非 HTTPS 环境下 clipboard API 可能被拒，走 textarea 兜底
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', 'true');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/**
 * 把容器内所有 <pre> 升级为带语言标签、行号栏、一键「复制代码」按钮的 IDE 风格代码卡片。
 * 返回本次增强的代码块数量。
 */
export function enhanceCodeBlocksInContainer(
  doc: Document,
  root: HTMLElement,
  onCopied?: (ok: boolean) => void,
): number {
  const pres = Array.from(root.querySelectorAll('pre')).filter(
    (pre) => !pre.closest('.pb-code-block'),
  );
  if (pres.length === 0) return 0;

  let enhanced = 0;

  for (const pre of pres) {
    // 清理旧数据里残留的外站复制按钮/行号列表
    pre.querySelectorAll(NOISE_SELECTOR).forEach((el) => el.remove());

    const cleanText = extractCleanCodeText(pre);
    if (!cleanText.trim()) continue;

    const lang = detectCodeLanguage(pre, cleanText);
    const lines = cleanText.split('\n');

    // 确保 <pre> 内部结构规整（若含外站 <ol><li> 拆行结构，标准化为纯文本 <code> 防止错行）
    const existingCode = pre.querySelector('code');
    const hasListLines = Boolean(
      (existingCode ?? pre).querySelector(':scope > ol > li, :scope > ul > li'),
    );
    if (hasListLines) {
      pre.textContent = '';
      const code = doc.createElement('code');
      code.textContent = cleanText;
      pre.appendChild(code);
    }

    const wrapper = doc.createElement('div');
    wrapper.className = 'pb-code-block';
    wrapper.setAttribute('data-lang', lang);

    // 顶栏：三色圆点 + 语言 + 行数 + 复制代码按钮
    const head = doc.createElement('div');
    head.className = 'pb-code-head';

    const left = doc.createElement('div');
    left.className = 'pb-code-meta';

    const dots = doc.createElement('span');
    dots.className = 'pb-code-dots';
    dots.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 3; i += 1) {
      dots.appendChild(doc.createElement('i'));
    }

    const langSpan = doc.createElement('span');
    langSpan.className = 'pb-code-lang';
    langSpan.textContent = lang;

    const countSpan = doc.createElement('span');
    countSpan.className = 'pb-code-count';
    countSpan.textContent = `${lines.length} 行`;

    left.appendChild(dots);
    left.appendChild(langSpan);
    left.appendChild(countSpan);

    const copyBtn = doc.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'pb-code-copy';
    copyBtn.textContent = '复制代码';
    copyBtn.setAttribute('aria-label', '复制代码');

    let timer: ReturnType<typeof setTimeout> | null = null;
    copyBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      void copyCodeText(cleanText).then((ok) => {
        if (ok) {
          copyBtn.textContent = '✓ 已复制';
          copyBtn.classList.add('is-copied');
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => {
            copyBtn.textContent = '复制代码';
            copyBtn.classList.remove('is-copied');
          }, 1800);
        }
        onCopied?.(ok);
      });
    });

    head.appendChild(left);
    head.appendChild(copyBtn);

    // 主体：行号列（不可选中）+ 原始 <pre>
    const body = doc.createElement('div');
    body.className = 'pb-code-body';

    if (lines.length >= 2) {
      const gutter = doc.createElement('div');
      gutter.className = 'pb-code-lines';
      gutter.setAttribute('aria-hidden', 'true');
      gutter.textContent = lines.map((_, idx) => String(idx + 1)).join('\n');
      body.appendChild(gutter);
    }

    const parent = pre.parentNode;
    if (!parent) continue;
    parent.insertBefore(wrapper, pre);
    body.appendChild(pre);
    wrapper.appendChild(head);
    wrapper.appendChild(body);
    enhanced += 1;
  }

  return enhanced;
}
