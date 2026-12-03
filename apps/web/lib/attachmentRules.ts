/**
 * 笔记附件的纯规则（不依赖 sharp，可测）
 *
 * 这些判断错了不会报错：
 *   - 把 PDF 当图片送去转码 → 上传直接 500
 *   - 文件名没清洗 → 导出时路径穿越 / 换行注入
 *   - Markdown 片段拼错 → 图片显示成链接、或整段不渲染
 */

export type AttachmentKind = 'image' | 'pdf' | 'video' | 'audio' | 'file';

/** 单文件上限 25MB：够放 PDF/压缩包，又不至于把内存打爆 */
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
/** 单条笔记最多多少附件 */
export const MAX_ATTACHMENTS_PER_NOTE = 50;

/** MIME → 资源类型（决定要不要走图片管线） */
export function kindForMime(mime: string, fileName = ''): AttachmentKind {
  const m = (mime || '').toLowerCase().trim();
  if (m.startsWith('image/')) return 'image';
  if (m === 'application/pdf') return 'pdf';
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/')) return 'audio';

  // 浏览器有时给空 MIME（尤其拖拽 .md/.zip），按扩展名兜底
  const ext = extOf(fileName);
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'svg'].includes(ext)) return 'image';
  if (ext === 'pdf') return 'pdf';
  if (['mp4', 'mov', 'webm', 'mkv'].includes(ext)) return 'video';
  if (['mp3', 'm4a', 'wav', 'ogg'].includes(ext)) return 'audio';
  return 'file';
}

/** 小写扩展名（不含点）；没有则空串 */
export function extOf(fileName: string): string {
  const match = /\.([a-z0-9]{1,8})$/i.exec(fileName || '');
  return match?.[1]?.toLowerCase() ?? '';
}

/**
 * 清洗文件名。
 *
 * 只用于展示与导出（磁盘路径永远用 assetId），但仍然要清：
 * 导出 zip 时文件名会变成真实路径。
 */
export function safeFileName(name: string, fallback = 'file'): string {
  const cleaned = (name || '')
    // 控制字符（含换行）先变成空格，否则会粘成 a_b 这种怪名字
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    // 路径分隔符与 Windows 保留字符（导出 zip 时它们就是真实路径）
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return cleaned.length > 0 ? cleaned : fallback;
}

/**
 * 生成插入正文的 Markdown 片段。
 *
 * 图片用 `![](...)`，其它文件用 `[名字](...)` —— 这样预览里
 * 图片直接显示、PDF/zip 是可点的下载链接。
 */
export function attachmentMarkdown(input: {
  assetId: string;
  name: string;
  mime: string;
}): string {
  const kind = kindForMime(input.mime, input.name);
  const url = `/api/v1/assets/${input.assetId}`;
  const label = safeFileName(input.name).replace(/[[\]]/g, '');
  return kind === 'image' ? `![${label}](${url})` : `[${label}](${url})`;
}

/** 这个大小能不能传 */
export function isAllowedAttachmentSize(bytes: number): boolean {
  return Number.isFinite(bytes) && bytes > 0 && bytes <= MAX_ATTACHMENT_BYTES;
}

/** 人类可读的大小 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
