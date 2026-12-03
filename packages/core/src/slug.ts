/**
 * 标题锚点用的 slug
 *
 * 为什么单独一个文件：Markdown 渲染（加 id）和目录/导图（生成链接）
 * 都要用同一套规则 —— 两边不一致就会出现"点了目录不跳转"。
 */

/** 生成锚点：中文保留，空格变 -，去掉标点 */
export function slugify(input: string): string {
  return (input || '')
    .trim()
    .toLowerCase()
    // 只保留中日韩、字母、数字、空格、连字符
    .replace(/[^\u4e00-\u9fff\u3400-\u4dbf\u3040-\u30ffa-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
}

/**
 * 同一篇里标题重复时，后面的加序号（和 GitHub 的做法一致）。
 * 不处理会导到"点第二个同名标题总跳到第一个"。
 */
export function uniqueSlug(base: string, used: Set<string>): string {
  const seed = base.length > 0 ? base : 'section';
  if (!used.has(seed)) {
    used.add(seed);
    return seed;
  }
  let n = 2;
  while (used.has(`${seed}-${n}`)) n += 1;
  const next = `${seed}-${n}`;
  used.add(next);
  return next;
}
