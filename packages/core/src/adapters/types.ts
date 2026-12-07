/** Adapter 契约（SPEC §6.1） */

export type PlatformId = 'wechat' | 'xhs' | 'douyin' | 'web';

export type CaptureImage = {
  /** 在 contentHtml 里用 data-pb-img="key" 占位 */
  key: string;
  url: string;
  referer?: string;
  userAgent?: string;
  /** 图片同样可能需要登录态（小红书图片就校验 referer+cookie） */
  cookie?: string;
};

export type CaptureResult = {
  type: 'article' | 'note' | 'image' | 'video' | 'link';
  source: 'wechat' | 'xhs' | 'douyin' | 'web' | 'manual';
  title?: string;
  author?: string;
  siteName?: string;
  excerpt?: string;

  /** 图片仍是 data-pb-img 占位符，下载完再替换成 /api/v1/assets/:id */
  contentHtml: string;
  contentText: string;

  publishedAt?: Date;
  coverUrl?: string;
  coverReferer?: string;

  /**
   * 视频直链（可选）。
   *
   * 有值时 worker 会把视频下到 assets、把条目 type 设成 video；
   * 拿不到（比如需要登录）就只有封面和链接 —— 这是刻意的降级。
   */
  video?: {
    url: string;
    /** 主地址下载失败时依次尝试的备用 CDN 直链 */
    fallbackUrls?: string[];
    coverUrl?: string | null;
    /** 平台给的时长（秒），没有就算了 */
    durationSec?: number;
  };

  images: CaptureImage[];

  /** 原始报文，进 snapshot 表（解析器升级后可重跑） */
  rawSnapshot?: string;

  meta: Record<string, unknown>;
  warnings: string[];
};

export type CaptureContext = {
  url: URL;
  /** 客户端送上来的整页 HTML（扩展/PWA）；为空则 adapter 自己抓 */
  html?: string;
  referer?: string;
  userAgent?: string;
  /** 该站点的登录态 Cookie（来自设置页的「站点凭据」） */
  cookie?: string;
  timeoutMs?: number;
  maxBytes?: number;
};

export type Adapter = {
  id: string;
  priority: number;
  match(url: URL): boolean;
  /**
   * 返回 null 表示"这个 adapter 认领了 URL 但解析不出正文"，
   * 调用方应降级到 generic 兜底（SPEC §6.2）。
   */
  capture(ctx: CaptureContext): Promise<CaptureResult | null>;
};

/** 从 HTML 里粗略估字数（中文按字，英文按词） */
export function countWords(text: string): number {
  const cjk = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const latin = (text.match(/[A-Za-z0-9]+/g) ?? []).length;
  return cjk + latin;
}
