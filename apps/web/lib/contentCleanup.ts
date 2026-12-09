/**
 * 正文编辑器的 DOM / HTML 清理工具
 *
 * 解决已抓取文章最常见的两类排版问题：
 * 1. 微信公众号代码块行号（.code-snippet__line-index）及空列表项渲染出满屏空圆点「•」；
 * 2. 外部站点（知乎/公众号/博客）残留的空段落、过多连续换行、杂乱 inline style。
 */

export type CleanupStats = {
  removedBullets: number;
  removedEmptyBlocks: number;
  collapsedBreaks: number;
};

const MEDIA_SELECTOR = 'img, video, audio, svg, hr, table, iframe, canvas, pre, code';

function hasVisibleText(el: Element): boolean {
  const text = (el.textContent ?? '').replace(/[\u200b\u200c\u200d\ufeff\u00a0\s]+/g, '');
  return text.length > 0;
}

function hasMedia(el: Element): boolean {
  return Boolean(el.querySelector(MEDIA_SELECTOR));
}

/**
 * 保存前移除阅读器/编辑器临时标记，保证入库 HTML 干净。
 */
export function stripEditorArtifacts(root: HTMLElement): string {
  const clone = root.cloneNode(true) as HTMLElement;

  // 展开高亮 mark（保留内部文字）
  clone.querySelectorAll('mark[data-hl], mark.pb-hl').forEach((mark) => {
    const parent = mark.parentNode;
    if (!parent) return;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
  });

  // 移除编辑器临时属性与选中样式
  clone.querySelectorAll('*').forEach((el) => {
    el.removeAttribute('contenteditable');
    el.removeAttribute('spellcheck');
    el.removeAttribute('data-pb-bound');
    el.removeAttribute('data-pb-selected');
    if (el.tagName === 'IMG') {
      const style = el.getAttribute('style');
      if (style && /^\s*cursor\s*:\s*zoom-in\s*;?\s*$/i.test(style)) {
        el.removeAttribute('style');
      }
    }
  });

  return clone.innerHTML.trim();
}

/**
 * 一键清理抓取残留的空圆点列表、空段落、连续过多空行。
 */
export function cleanupScrapedDom(root: HTMLElement): CleanupStats {
  let removedBullets = 0;
  let removedEmptyBlocks = 0;
  let collapsedBreaks = 0;

  // 1) 公众号代码块行号列表（必为空 li 堆叠）
  root.querySelectorAll('ul.code-snippet__line-index, ol.code-snippet__line-index').forEach((list) => {
    const count = Math.max(1, list.querySelectorAll('li').length);
    removedBullets += count;
    list.remove();
  });

  // 2) 空 <li>（无文字且无图片/代码/媒体）
  root.querySelectorAll('li').forEach((li) => {
    if (!hasVisibleText(li) && !hasMedia(li)) {
      removedBullets += 1;
      li.remove();
    }
  });

  // 3) 清理被清空后的 <ul> / <ol>
  root.querySelectorAll('ul, ol').forEach((list) => {
    if (list.querySelectorAll('li').length === 0 && !hasVisibleText(list) && !hasMedia(list)) {
      removedEmptyBlocks += 1;
      list.remove();
    }
  });

  // 4) 从内向外删除空容器（最多 4 轮，覆盖嵌套 section > div > p）
  for (let round = 0; round < 4; round += 1) {
    let changed = false;
    const blocks = Array.from(root.querySelectorAll('p, div, section, article, blockquote, span'));
    for (let i = blocks.length - 1; i >= 0; i -= 1) {
      const el = blocks[i];
      if (!el || !el.isConnected) continue;
      if (!hasVisibleText(el) && !hasMedia(el)) {
        el.remove();
        removedEmptyBlocks += 1;
        changed = true;
      }
    }
    if (!changed) break;
  }

  // 5) 连续 3 个以上 <br> 折叠为最多 2 个
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  const toRemove: Element[] = [];
  let node = walker.nextNode();
  while (node) {
    const el = node as Element;
    if (el.tagName === 'BR') {
      let run = 1;
      let prev = el.previousSibling;
      while (prev) {
        if (prev.nodeType === 3 && !(prev.textContent ?? '').trim()) {
          prev = prev.previousSibling;
          continue;
        }
        if (prev.nodeType === 1 && (prev as Element).tagName === 'BR') {
          run += 1;
          prev = prev.previousSibling;
          continue;
        }
        break;
      }
      if (run > 2) toRemove.push(el);
    }
    node = walker.nextNode();
  }
  for (const br of toRemove) {
    br.remove();
    collapsedBreaks += 1;
  }

  return { removedBullets, removedEmptyBlocks, collapsedBreaks };
}

/**
 * 纯化排版：清除外站遗留的杂乱 inline style 与无关 class，
 * 保留语义结构（标题/段落/列表/引用/代码/表格/链接）与本地图片属性。
 */
export function purifyFormattingDom(root: HTMLElement): number {
  let stripped = 0;
  root.querySelectorAll('*').forEach((el) => {
    const tag = el.tagName;
    if (tag === 'IMG') {
      if (el.hasAttribute('style')) {
        el.removeAttribute('style');
        stripped += 1;
      }
      if (el.hasAttribute('class')) {
        el.removeAttribute('class');
        stripped += 1;
      }
      return;
    }

    for (const attr of ['style', 'class', 'bgcolor', 'align', 'color', 'face', 'size', 'width', 'height']) {
      if (el.hasAttribute(attr)) {
        el.removeAttribute(attr);
        stripped += 1;
      }
    }
  });
  return stripped;
}

/**
 * 粗略估算字数（中文字 + 英文/数字词），用于编辑工具栏实时反馈。
 */
export function estimateWordCount(text: string): number {
  const cleaned = text.replace(/[\u200b\ufeff]/g, '').trim();
  if (!cleaned) return 0;
  const cjk = (cleaned.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) ?? []).length;
  const latin = (cleaned.replace(/[\u4e00-\u9fff\u3400-\u4dbf]/g, ' ').match(/[A-Za-z0-9_]+/g) ?? []).length;
  return cjk + latin;
}
