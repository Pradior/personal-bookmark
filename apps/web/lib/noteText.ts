/**
 * 纯文本速记的公共处理
 *
 * 抽出来的原因：网页速记、手机快捷指令两条入口都要做"首行当标题、换行分段、
 * 数一下字数"。各写一份的话，两条入口存出来的速记格式会悄悄不一致。
 */

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 纯文本 → 段落 HTML（换行分段，空行忽略） */
export function textToHtml(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      const lines = block.split('\n').map((l) => escapeHtml(l.trim()));
      return `<p>${lines.join('<br />')}</p>`;
    })
    .join('\n');
}

/** 首行当标题；太长就截断 */
export function titleFromText(text: string): string | null {
  const firstLine = text
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (!firstLine) return null;
  return firstLine.length > 80 ? `${firstLine.slice(0, 80)}…` : firstLine;
}

/** 列表卡片上显示的一行摘要 */
export function notePreview(text: string, max = 120): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/** 中文按字算、英文按词算，跟 worker 的口径大致一致 */
export function countWords(text: string): number {
  const cjk = (text.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) ?? []).length;
  const latin = (text.replace(/[\u4e00-\u9fff\u3400-\u4dbf]/g, ' ').match(/[A-Za-z0-9]+/g) ?? [])
    .length;
  return cjk + latin;
}
