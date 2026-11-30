/**
 * 搜索命中切分（纯函数，不依赖 React）
 *
 * 单独抽出来的理由：分词、大小写、正则元字符这几件事都会静默出错 ——
 * 标错位置不会报错，只是高亮了不该高亮的字。
 */

export type Segment = { text: string; hit: boolean };

/**
 * 把 text 按查询词切成片段，命中段 hit=true。
 *
 * - 多词按空格分，最多取 8 个（再多就是"全篇都亮"，没有信息量）
 * - 长词优先，避免 "obsidian" 被 "obsi" 先切碎
 * - 查询词里的正则元字符要转义，否则 `c++` 会让整个正则编译失败
 */
export function splitByTerms(text: string, query?: string | null): Segment[] {
  const raw = text ?? '';
  if (!raw) return [];

  const words = (query ?? '')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length > 0)
    .slice(0, 8);

  if (words.length === 0) return [{ text: raw, hit: false }];

  const pattern = words
    .slice()
    .sort((a, b) => b.length - a.length)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|');

  let re: RegExp;
  try {
    re = new RegExp(`(${pattern})`, 'gi');
  } catch {
    // 理论上转义之后不会走到这里；真走到了就退化成不高亮，而不是让整块崩掉
    return [{ text: raw, hit: false }];
  }

  // 用捕获组 split：下标奇偶决定是否命中。
  // 必须先按原始下标判断再丢空串 —— 先 filter 会让奇偶整体错位，
  // 结果就是"高亮了不该高亮的片段"（这个 bug 真出现过）。
  const parts = raw.split(re);
  const segments: Segment[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (part === undefined || part === '') continue;
    segments.push({ text: part, hit: i % 2 === 1 });
  }
  return segments;
}
