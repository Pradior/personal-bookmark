/**
 * 高亮的 DOM 操作：文本索引、选区换算、把区间包成 <mark>
 *
 * 为什么不用 `selection.toString()` 直接当引文：
 * 跨段落选择时 `toString()` 会带上换行，而 iframe 里拼接文本节点时没有换行 ——
 * 两边对不上，定位就崩了。
 *
 * 所以引文从**我们自己拼接的文本**里切（用选区的节点+偏移换算成全局偏移），
 * 这样保存时切出来的引文，回来定位时必然能对上。
 */

export type TextIndex = {
  text: string;
  nodes: { node: Text; start: number; end: number }[];
};

/** 文本节点类型（不用全局 Node，测试环境里可能没有） */
const TEXT_NODE = 3;

/**
 * 取 SHOW_TEXT 常量。
 *
 * 从 doc.defaultView 拿而不是全局：jsdom 之类的环境里全局 NodeFilter 不存在，
 * 但每个 Document 都自带 defaultView。浏览器里两者等价。
 */
function showTextFlag(doc: Document): number {
  const view = doc.defaultView as (Window & typeof globalThis) | null;
  return view?.NodeFilter?.SHOW_TEXT ?? 4;
}

/** 按文档顺序把所有文本节点拼成一条字符串，并记住每段的区间 */
export function buildTextIndex(root: ParentNode): TextIndex {
  const doc = root.ownerDocument ?? (root as Document);
  const walker = doc.createTreeWalker(root as Node, showTextFlag(doc));
  const nodes: TextIndex['nodes'] = [];
  let text = '';
  let current = walker.nextNode();

  while (current) {
    const node = current as Text;
    const data = node.data;
    if (data.length > 0) {
      nodes.push({ node, start: text.length, end: text.length + data.length });
      text += data;
    }
    current = walker.nextNode();
  }

  return { text, nodes };
}

/** 把 (container, offset) 换算成全局字符偏移 */
export function pointToOffset(
  index: TextIndex,
  container: Node,
  offset: number,
): number | null {
  if (container.nodeType === TEXT_NODE) {
    const hit = index.nodes.find((n) => n.node === container);
    if (hit) return hit.start + Math.min(offset, hit.node.data.length);
  }

  // 容器是元素：取该位置之后第一个文本节点
  const doc = container.ownerDocument ?? (container as Document);
  const walker = doc.createTreeWalker(container, showTextFlag(doc as Document));
  const first = walker.nextNode() as Text | null;
  if (first) {
    const hit = index.nodes.find((n) => n.node === first);
    if (hit) return hit.start;
  }

  // 兜底：返回最后一个文本节点的末尾
  const last = index.nodes[index.nodes.length - 1];
  return last ? last.end : null;
}

export type Rect = { top: number; left: number; width: number; height: number };

export type SelectionInfo = {
  quote: string;
  prefix: string;
  suffix: string;
  offset: number;
  /** 视口坐标下的选区矩形，用于摆放浮动按钮 */
  rect: Rect;
};

/**
 * 读当前选区。返回 null 表示没有有效选区。
 *
 * 引文从 index.text 里切，保证与保存后定位时用的文本完全一致。
 */
export function readSelection(
  doc: Document,
  index: TextIndex,
  contextChars = 24,
): SelectionInfo | null {
  const sel = doc.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;

  const range = sel.getRangeAt(0);
  if (range.collapsed) return null;

  const start = pointToOffset(index, range.startContainer, range.startOffset);
  const end = pointToOffset(index, range.endContainer, range.endOffset);
  if (start === null || end === null || end <= start) return null;

  // 去掉两端空白，但把偏移同步修正，保证 quote 与偏移仍然对应
  let s = start;
  let e = end;
  while (s < e && /\s/.test(index.text[s] ?? '')) s += 1;
  while (e > s && /\s/.test(index.text[e - 1] ?? '')) e -= 1;
  if (e - s < 2) return null;

  const quote = index.text.slice(s, e);
  if (quote.length > 2000) return null;

  const rect = range.getBoundingClientRect();

  return {
    quote,
    prefix: index.text.slice(Math.max(0, s - contextChars), s),
    suffix: index.text.slice(e, e + contextChars),
    offset: s,
    rect: { top: rect.top, left: rect.left, width: rect.width, height: rect.height },
  };
}

/**
 * 把一个区间包成 <mark data-hl="id">。
 *
 * 每次都**重新建索引**：splitText 会改变节点对象，缓存下来的引用会失效。
 * 但拼接出来的文本不变，所以传入的绝对偏移始终有效。
 */
export function wrapRange(
  doc: Document,
  root: Node,
  id: string,
  start: number,
  end: number,
  color = 'yellow',
): boolean {
  const index = buildTextIndex(root as ParentNode);
  const segs = index.nodes.filter((n) => n.end > start && n.start < end);
  if (segs.length === 0) return false;

  for (const seg of segs) {
    const localStart = Math.max(0, start - seg.start);
    const localEnd = Math.min(seg.node.data.length, end - seg.start);
    if (localEnd <= localStart) continue;

    let node = seg.node;
    if (localStart > 0) node = node.splitText(localStart);
    if (localEnd - localStart < node.data.length) node.splitText(localEnd - localStart);

    const mark = doc.createElement('mark');
    mark.className = 'pb-hl';
    mark.setAttribute('data-hl', id);
    mark.setAttribute('data-hl-color', color);
    node.parentNode?.insertBefore(mark, node);
    mark.appendChild(node);
  }

  return true;
}

/** 更新某条高亮的展示颜色 */
export function recolorHighlight(doc: Document, id: string, color: string): void {
  doc.querySelectorAll(`mark[data-hl="${id}"]`).forEach((mark) => {
    mark.setAttribute('data-hl-color', color);
  });
}

/** 移除某条高亮的 mark（保留文字） */
export function unwrapHighlight(doc: Document, id: string): void {
  doc.querySelectorAll(`mark[data-hl="${id}"]`).forEach((mark) => {
    const parent = mark.parentNode;
    if (!parent) return;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
    parent.normalize();
  });
}
