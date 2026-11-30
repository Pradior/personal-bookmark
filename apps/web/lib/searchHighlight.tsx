import type { ReactNode } from 'react';
import { splitByTerms } from './searchTerms';

/**
 * 把搜索命中的词包成 <mark>
 *
 * 为什么不返回 HTML 字符串：标题/摘要来自用户收藏的内容，拼 HTML 再
 * dangerouslySetInnerHTML 等于把注入面又打开一次。这里返回 React 节点，
 * 所有文本都走 React 的转义。
 */
export function highlightTerms(text: string | null | undefined, query?: string | null): ReactNode {
  if (!text) return text ?? '';

  const segments = splitByTerms(text, query);
  if (segments.length <= 1) return text;

  return segments.map((seg, i) =>
    seg.hit ? (
      <mark key={`${seg.text}-${i}`} className="search-hit">
        {seg.text}
      </mark>
    ) : (
      seg.text
    ),
  );
}
