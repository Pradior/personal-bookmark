/**
 * HTML -> Markdown
 *
 * 两个地方要用：
 *   1. 导出（把抓来的正文变成 Markdown）
 *   2. 富文本编辑器保存（TipTap 产 HTML，但我们只存 Markdown）
 *
 * 不做完整转换器（那是无底洞），只处理阅读与写作真正会丢信息的结构。
 * 认不出的标签直接剥掉但保留文字 —— 宁可丢样式，不能丢内容。
 */
export function htmlToMarkdown(html: string): string {
  let s = html;

  // 代码块先保护起来，避免里面的 < > 被后续规则破坏
  const codeBlocks: string[] = [];
  s = s.replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, (_m, inner: string) => {
    const text = inner
      .replace(/<[^>]+>/g, '')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");
    codeBlocks.push(`\n\`\`\`\n${text.trim()}\n\`\`\`\n`);
    return `\u0000CODE${codeBlocks.length - 1}\u0000`;
  });

  s = s
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, '\n# $1\n')
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, '\n## $1\n')
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, '\n### $1\n')
    .replace(/<h4[^>]*>([\s\S]*?)<\/h4>/gi, '\n#### $1\n')
    .replace(/<h5[^>]*>([\s\S]*?)<\/h5>/gi, '\n##### $1\n')
    .replace(/<h6[^>]*>([\s\S]*?)<\/h6>/gi, '\n###### $1\n')
    .replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_m, inner: string) => {
      const text = inner.replace(/<[^>]+>/g, '').trim();
      return `\n${text
        .split('\n')
        .map((l) => `> ${l}`)
        .join('\n')}\n`;
    })
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '\n- $1')
    .replace(/<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**')
    .replace(/<(em|i)[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*')
    .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
    .replace(/<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, '[$2]($1)')
    // 图片：属性顺序不定（src 可能在前也可能在后），所以整标签取出来再解析
    .replace(/<img\b[^>]*>/gi, (tag: string) => {
      const src = tag.match(/\ssrc="([^"]*)"/i)?.[1] ?? '';
      const alt = tag.match(/\salt="([^"]*)"/i)?.[1] ?? '';
      return src ? `![${alt}](${src})` : '';
    })
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");

  // 还原代码块
  s = s.replace(/\u0000CODE(\d+)\u0000/g, (_m, idx: string) => codeBlocks[Number(idx)] ?? '');

  return s
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
