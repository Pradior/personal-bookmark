/**
 * 高亮定位（纯函数）
 *
 * 存的是「引文 + 前后文 + 当时的字符偏移」三件套。
 * 单独把定位抽出来是因为这是整个高亮功能里唯一会**静默出错**的地方：
 * 标错句子不会报错，用户只会觉得"这功能不准"。
 *
 * 匹配策略（从强到弱）：
 *   1. 偏移处就是引文 → 直接用（最快、最准）
 *   2. 全文找引文，用前后文给每个候选打分，取最像的那个
 *   3. 找不到 → 放进 missed，由调用方决定怎么提示
 *
 * 注意：**不做任何文本归一化**。调用方传进来的 text 必须和计算 offset 时
 * 用的那份完全一致，否则偏移全错。宁可多写几行，也不要在这里"顺手清洗"。
 */

export type HighlightAnchor = {
  id: string;
  quote: string;
  prefix?: string;
  suffix?: string;
  /** 保存时的字符偏移，仅作为首选提示 */
  offset?: number;
};

export type HighlightRange = {
  id: string;
  start: number;
  end: number;
};

export type LocateResult = {
  ranges: HighlightRange[];
  /** 定位失败的引文，用于"这条高亮的位置对不上了"的提示 */
  missed: string[];
};

/** 前后文各取多少个字符做指纹 */
const CONTEXT = 24;

function occurrences(text: string, quote: string): number[] {
  const out: number[] = [];
  let from = 0;
  while (from <= text.length - quote.length) {
    const idx = text.indexOf(quote, from);
    if (idx === -1) break;
    out.push(idx);
    from = idx + 1;
  }
  return out;
}

/** 候选位置与存下来的前后文有多像：返回匹配到的字符数 */
function contextScore(text: string, start: number, anchor: HighlightAnchor): number {
  const q = anchor.quote.length;
  let score = 0;

  if (anchor.prefix) {
    const want = anchor.prefix.slice(-CONTEXT);
    const got = text.slice(Math.max(0, start - want.length), start);
    // 只比末尾若干字符：原页面可能在别处有细微差异
    if (got === want) score += 2;
    else if (want.length > 8 && got.endsWith(want.slice(-8))) score += 1;
  }

  if (anchor.suffix) {
    const want = anchor.suffix.slice(0, CONTEXT);
    const got = text.slice(start + q, start + q + want.length);
    if (got === want) score += 2;
    else if (want.length > 8 && got.startsWith(want.slice(0, 8))) score += 1;
  }

  return score;
}

/**
 * 把一组锚点映射到 text 上的区间。
 *
 * 结果按 start 排序，并且**丢掉落进已占用区间的新区间** ——
 * 嵌套或部分重叠的 <mark> 会让 DOM 结构变得难以收拾。
 */
export function locateHighlights(text: string, anchors: HighlightAnchor[]): LocateResult {
  const ranges: HighlightRange[] = [];
  const missed: string[] = [];

  for (const anchor of anchors) {
    const quote = anchor.quote;
    if (!quote) {
      missed.push(anchor.id);
      continue;
    }

    // 1) 偏移处直接命中
    let chosen: number | null = null;
    if (
      typeof anchor.offset === 'number' &&
      anchor.offset >= 0 &&
      text.slice(anchor.offset, anchor.offset + quote.length) === quote
    ) {
      chosen = anchor.offset;
    }

    // 2) 全文搜索 + 前后文打分
    if (chosen === null) {
      const candidates = occurrences(text, quote);
      if (candidates.length === 0) {
        missed.push(quote.slice(0, 40));
        continue;
      }
      if (candidates.length === 1) {
        chosen = candidates[0] as number;
      } else {
        let best = candidates[0] as number;
        let bestScore = -1;
        for (const c of candidates) {
          const s = contextScore(text, c, anchor);
          if (s > bestScore) {
            bestScore = s;
            best = c;
          }
        }
        chosen = best;
      }
    }

    const start = chosen;
    const end = start + quote.length;

    // 3) 跳过与已有区间重叠的
    const overlaps = ranges.some((r) => start < r.end && end > r.start);
    if (!overlaps) ranges.push({ id: anchor.id, start, end });
  }

  ranges.sort((a, b) => a.start - b.start);
  return { ranges, missed };
}

/** 从完整文本里取引文的前后文，用于保存时存指纹 */
export function contextAround(
  text: string,
  start: number,
  length: number,
): { prefix: string; suffix: string } {
  return {
    prefix: text.slice(Math.max(0, start - CONTEXT), start),
    suffix: text.slice(start + length, start + length + CONTEXT),
  };
}
