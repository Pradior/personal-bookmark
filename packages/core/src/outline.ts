/**
 * 大纲与思维导图（纯逻辑，来自 Markdown 源）
 *
 * 两者共用同一份"扫一遍 Markdown"的结果，所以抽在一起：
 *   - 大纲（章节导航）：只要标题
 *   - 思维导图：标题构成主干，标题下的列表项构成分支
 *
 * 为什么不做双向编辑：图上的拖动改文本需要图编辑器 + 反写 Markdown，
 * 这一步先只做**只读渲染**，把"能看见结构"这个价值拿到。
 */
import { slugify, uniqueSlug } from './slug';

export type OutlineItem = {
  level: number;
  text: string;
  /** 与 markdown.ts 渲染出的 heading id 一致 */
  id: string;
  /** 在源文本里的行号（0 基），用于编辑器内定位 */
  line: number;
};

/**
 * 抽取标题大纲。
 *
 * 会跳过代码块里的 `# 注释` —— 否则 Python/YAML 的注释会把目录撑爆。
 */
export function outlineOf(md: string): OutlineItem[] {
  const lines = (md ?? '').replace(/\r\n/g, '\n').split('\n');
  const used = new Set<string>();
  const out: OutlineItem[] = [];
  let inCode = false;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';

    if (/^```/.test(line.trim())) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;

    const match = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (!match) continue;

    const level = match[1]?.length ?? 1;
    const text = (match[2] ?? '').replace(/\s*#+\s*$/, '').trim();
    if (text.length === 0) continue;

    out.push({ level, text, id: uniqueSlug(slugify(text), used), line: i });
  }

  return out;
}

export type MindmapNode = {
  text: string;
  /** 1 = 根，2 = 一级标题，3 = 二级标题…（标题层级会压平到 2~4） */
  depth: number;
  children: MindmapNode[];
};

/**
 * Markdown → 思维导图树。
 *
 * 规则：
 *   - 根是笔记标题（调用方传入）
 *   - 每个标题成为一个节点，比它更深的前一个标题是它的父
 *   - 标题下面的列表项作为它的子节点（只取一层，不递归嵌套列表 ——
 *     Markdown 的嵌套列表缩进规则很不统一，硬解析容易错）
 */
export function mdToMindmap(md: string, rootTitle = '笔记'): MindmapNode {
  const lines = (md ?? '').replace(/\r\n/g, '\n').split('\n');
  const root: MindmapNode = { text: rootTitle || '笔记', depth: 1, children: [] };

  /** 每条标题节点，按层级入栈 */
  const stack: { level: number; node: MindmapNode }[] = [];
  let inCode = false;
  /** 当前正在收列表项的标题节点 */
  let current: MindmapNode = root;

  const top = (): MindmapNode => stack[stack.length - 1]?.node ?? root;

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+$/, '');

    if (/^```/.test(line.trim())) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;

    const heading = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (heading) {
      const level = heading[1]?.length ?? 1;
      const text = (heading[2] ?? '').trim();
      if (text.length === 0) continue;

      // 找出比当前标题更浅的那个作为父
      while (stack.length > 0 && (stack[stack.length - 1]?.level ?? 0) >= level) {
        stack.pop();
      }
      const parent = top();
      const node: MindmapNode = { text, depth: parent.depth + 1, children: [] };
      parent.children.push(node);
      stack.push({ level, node });
      current = node;
      continue;
    }

    // 列表项：挂到当前标题下
    const bullet = /^\s*[-*+]\s+(.+)$/.exec(line);
    if (bullet) {
      const text = (bullet[1] ?? '').trim();
      if (text.length === 0) continue;
      current.children.push({ text, depth: current.depth + 1, children: [] });
      continue;
    }

    // 有序列表同理
    const ordered = /^\s*\d+\.\s+(.+)$/.exec(line);
    if (ordered) {
      const text = (ordered[1] ?? '').trim();
      if (text.length === 0) continue;
      current.children.push({ text, depth: current.depth + 1, children: [] });
    }
  }

  return root;
}

/** 导图节点总数（界面上显示"共 N 个节点"，也用于"内容太少不画图"的判断） */
export function countMindmapNodes(node: MindmapNode): number {
  let n = 1;
  for (const child of node.children) n += countMindmapNodes(child);
  return n;
}
