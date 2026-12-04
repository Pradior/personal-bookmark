/**
 * 抖音 adapter（SPEC §6.3 / P12c）
 *
 * 目标：把文案、封面、**视频直链**都拿到。
 *
 * 三条路径，按成功率排序：
 *   1. 页面里的 window._ROUTER_DATA / #RENDER_DATA（新版/旧版结构，深搜）
 *   2. 分享页 https://www.iesdouyin.com/share/video/<id>/ —— 不需要签名，
 *      是目前最稳的"无登录"路径，很多第三方工具也是这么拿的
 *   3. meta 兜底（og:title / og:image）
 *
 * 关于去水印：play_addr 里常带 `/playwm/`（带水印），换成 `/play/` 即无水印。
 * 用户说不强求去水印，但这是同一份 URL 的一次字符串替换，顺手就做了。
 *
 * 视频本体**在这里只解析地址**，真正下载由 worker 的 ingestVideo 负责 ——
 * 这样解析器保持纯函数，能单测。
 */
import * as cheerio from 'cheerio';
import { detectBlock, fetchHtml, FetchError, DESKTOP_UA, MOBILE_UA } from '../fetcher';
import type { Adapter, CaptureContext, CaptureImage, CaptureResult } from './types';
import {
  deepFind,
  ensureProtocol,
  extractJsonObject,
  metaContent,
  normalizeText,
} from './shared';

const DOUYIN_REFERER = 'https://www.douyin.com/';

type PlayAddr = { url_list?: string[] };

type VideoNode = {
  cover?: { url_list?: string[] };
  cover_original_scale?: { url_list?: string[] };
  duration?: number;
  play_addr?: PlayAddr;
  play_addr_h264?: PlayAddr;
  download_addr?: PlayAddr;
  bit_rate?: { play_addr?: PlayAddr }[];
};

type AwemeNode = {
  desc?: string;
  create_time?: number;
  aweme_id?: string;
  author?: { nickname?: string; unique_id?: string };
  video?: VideoNode;
};

/** 从 video 节点里挑一个封面地址 */
function pickCover(video: VideoNode | undefined): string | undefined {
  const lists = [video?.cover_original_scale?.url_list, video?.cover?.url_list];
  for (const list of lists) {
    for (const raw of list ?? []) {
      const url = ensureProtocol(raw);
      if (url) return url;
    }
  }
  return undefined;
}

/** 把带水印的播放地址换成无水印的（同一份文件，只是路径不同） */
export function dewatermark(url: string): string {
  return url.replace(/\/playwm\//g, '/play/').replace(/\/aweme\/v1\/playwm\//g, '/aweme/v1/play/');
}

/** 从 video 节点里挑一个可下载的视频地址 */
export function pickPlayUrl(video: VideoNode | undefined): string | undefined {
  if (!video) return undefined;

  const lists: (string[] | undefined)[] = [
    video.play_addr_h264?.url_list,
    video.play_addr?.url_list,
    ...(video.bit_rate ?? []).map((b) => b.play_addr?.url_list),
    video.download_addr?.url_list,
  ];

  for (const list of lists) {
    for (const raw of list ?? []) {
      const url = ensureProtocol(raw);
      if (url) return dewatermark(url);
    }
  }
  return undefined;
}

/** 从链接里取 aweme id：/video/<id>、/note/<id>、?modal_id=<id> */
export function awemeIdFromUrl(url: string): string | null {
  const patterns = [
    /\/(?:video|note|share\/video|share\/note)\/(\d{6,})/i,
    /[?&]modal_id=(\d{6,})/i,
    /[?&]aweme_id=(\d{6,})/i,
  ];
  for (const re of patterns) {
    const m = re.exec(url);
    if (m?.[1]) return m[1];
  }
  return null;
}

/** 从 HTML 里解析出 aweme（新结构 → 旧结构） */
export function parseAweme(html: string): AwemeNode | null {
  const routerRaw = extractJsonObject(html, 'window._ROUTER_DATA');
  if (routerRaw) {
    const state = safeJson(routerRaw);
    const found = findAweme(state);
    if (found) return found;
  }

  // 旧结构：script#RENDER_DATA（URI 编码）
  const renderMatch = /<script[^>]+id=["']RENDER_DATA["'][^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (renderMatch?.[1]) {
    try {
      const state = safeJson(decodeURIComponent(renderMatch[1].trim()));
      const found = findAweme(state);
      if (found) return found;
    } catch {
      // 落空就返回 null，交给上层降级
    }
  }

  return null;
}

function findAweme(state: unknown): AwemeNode | null {
  return deepFind(state, (node) => {
    const hasDesc = typeof node.desc === 'string';
    const hasVideo = typeof node.video === 'object' && node.video !== null;
    const hasId = typeof node.aweme_id === 'string';
    return hasDesc && (hasVideo || hasId);
  }) as AwemeNode | null;
}

function safeJson(raw: string): unknown | null {
  try {
    return JSON.parse(raw.replace(/([:,[]\s*)undefined\b/g, '$1null'));
  } catch {
    return null;
  }
}

/** 把「一行行文案」转成段落 */
function toParagraphs(text: string): string {
  return text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join('\n');
}

export const douyinAdapter: Adapter = {
  id: 'douyin',
  priority: 80,

  match(url: URL): boolean {
    const host = url.hostname.toLowerCase();
    return (
      host === 'douyin.com' ||
      host.endsWith('.douyin.com') ||
      host.endsWith('iesdouyin.com')
    );
  },

  async capture(ctx: CaptureContext): Promise<CaptureResult | null> {
    let html = ctx.html;
    let finalUrl = ctx.url.toString();

    if (!html) {
      const res = await fetchHtml(ctx.url.toString(), {
        userAgent: ctx.userAgent ?? DESKTOP_UA,
        cookie: ctx.cookie,
        referer: DOUYIN_REFERER,
        timeoutMs: ctx.timeoutMs,
        maxBytes: ctx.maxBytes,
      });
      html = res.html;
      finalUrl = res.finalUrl;

      const blocked = detectBlock(res.html, res.finalUrl);
      if (blocked) {
        throw new FetchError(
          `${blocked}。抖音链接请在浏览器里打开后用扩展保存。`,
          'blocked',
          res.status,
        );
      }
    }

    const warnings: string[] = [];
    let aweme = parseAweme(html);

    /* ── 兜底一：iteminfo JSON 接口（不需要签名） ───────── */
    if (!aweme) {
      const id = awemeIdFromUrl(finalUrl) ?? awemeIdFromUrl(ctx.url.toString());
      if (id) {
        const fromApi = await fetchItemInfo(id, ctx).catch(() => null);
        if (fromApi) aweme = fromApi;
      }
    }

    /* ── 兜底二：分享页（移动端 UA） ────────────────────── */
    if (!aweme) {
      const id = awemeIdFromUrl(finalUrl) ?? awemeIdFromUrl(ctx.url.toString());
      if (id) {
        const share = await fetchSharePage(id, ctx).catch(() => null);
        if (share) {
          const fromShare = parseAweme(share.html);
          if (fromShare) {
            aweme = fromShare;
            finalUrl = share.finalUrl || finalUrl;
            html = share.html;
          }
        }
      }
    }

    const $ = cheerio.load(html);

    // ── 有结构化数据：自己拼正文 + 带出视频直链 ─────────
    if (aweme) {
      const desc = (aweme.desc ?? '').trim();
      const author = aweme.author?.nickname?.trim() || undefined;
      const coverUrl = pickCover(aweme.video);
      const videoUrl = pickPlayUrl(aweme.video);
      const durationSec =
        typeof aweme.video?.duration === 'number'
          ? Math.round(aweme.video.duration / 1000)
          : undefined;

      if (!videoUrl) {
        warnings.push('没找到视频下载地址（可能被风控），只保存了封面、文案与原链接');
      }

      const images: CaptureImage[] = [];
      const parts: string[] = [];

      if (desc) {
        const firstLine = desc.split(/\n/)[0]?.trim() ?? '';
        if (firstLine) parts.push(`<h1>${escapeHtml(firstLine.slice(0, 120))}</h1>`);
        parts.push(toParagraphs(desc));
      }

      if (coverUrl) {
        images.push({
          key: 'img-1',
          url: coverUrl,
          referer: DOUYIN_REFERER,
          userAgent: DESKTOP_UA,
          cookie: ctx.cookie,
        });
        parts.push('<p><img data-pb-img="img-1" /></p>');
      }

      parts.push(`<p><a href="${escapeHtml(finalUrl)}">在原站打开这条视频</a></p>`);

      const contentText = normalizeText(desc);
      if (contentText.length < 5 && images.length === 0) return null;

      return {
        type: 'video',
        source: 'douyin',
        title: desc ? desc.split(/\n/)[0]?.slice(0, 120) : undefined,
        author,
        siteName: '抖音',
        excerpt: contentText.slice(0, 120) || undefined,
        contentHtml: parts.join('\n'),
        contentText,
        publishedAt: aweme.create_time ? new Date(aweme.create_time * 1000) : undefined,
        coverUrl,
        coverReferer: DOUYIN_REFERER,
        images,
        ...(videoUrl ? { video: { url: videoUrl, coverUrl, durationSec } } : {}),
        rawSnapshot: html,
        meta: { finalUrl, imageCount: images.length, durationSec, via: 'router_data' },
        warnings,
      };
    }

    // ── 退回 meta ───────────────────────────────────────
    const ogTitle = metaContent($, 'meta[property="og:title"]');
    const ogDesc = metaContent($, 'meta[property="og:description"]');
    const ogImage = ensureProtocol(metaContent($, 'meta[property="og:image"]'));
    const ogVideo = ensureProtocol(metaContent($, 'meta[property="og:video"]'));

    if (!ogTitle && !ogDesc && !ogImage) return null;

    warnings.push('只拿到了页面 meta 信息，文案可能不完整');
    if (!ogVideo) warnings.push('没拿到视频直链，只保存了封面与链接');

    const images: CaptureImage[] = [];
    const parts: string[] = [];
    if (ogTitle) parts.push(`<h1>${escapeHtml(ogTitle)}</h1>`);
    if (ogDesc) parts.push(`<p>${escapeHtml(ogDesc)}</p>`);
    if (ogImage) {
      images.push({
        key: 'img-1',
        url: ogImage,
        referer: DOUYIN_REFERER,
        userAgent: DESKTOP_UA,
        cookie: ctx.cookie,
      });
      parts.push('<p><img data-pb-img="img-1" /></p>');
    }
    parts.push(`<p><a href="${escapeHtml(finalUrl)}">在原站打开这条视频</a></p>`);

    const contentText = normalizeText(`${ogTitle ?? ''}\n${ogDesc ?? ''}`);
    if (contentText.length < 5 && images.length === 0) return null;

    return {
      type: 'video',
      source: 'douyin',
      title: ogTitle,
      siteName: '抖音',
      excerpt: ogDesc,
      contentHtml: parts.join('\n'),
      contentText,
      coverUrl: ogImage,
      coverReferer: DOUYIN_REFERER,
      images,
      ...(ogVideo ? { video: { url: ogVideo, coverUrl: ogImage } } : {}),
      rawSnapshot: html,
      meta: { finalUrl, imageCount: images.length, via: 'meta' },
      warnings,
    };
  },
};

/**
 * 老接口：/web/api/v2/aweme/iteminfo/?item_ids=<id>
 *
 * 不需要签名，返回 JSON（item_list[0] 结构与页面里的一致）。
 * 抖音时不时会关掉它，所以只当兜底，失败就算了。
 */
async function fetchItemInfo(id: string, ctx: CaptureContext): Promise<AwemeNode | null> {
  const url = `https://www.iesdouyin.com/web/api/v2/aweme/iteminfo/?item_ids=${id}`;
  const res = await fetchHtml(url, {
    userAgent: MOBILE_UA,
    cookie: ctx.cookie,
    referer: DOUYIN_REFERER,
    timeoutMs: ctx.timeoutMs ?? 15_000,
    maxBytes: ctx.maxBytes,
  });

  const parsed = safeJson(res.html);
  if (!parsed) return null;

  const list = deepFind(parsed, (node) => Array.isArray((node as { item_list?: unknown }).item_list)) as
    | { item_list?: AwemeNode[] }
    | null;
  return list?.item_list?.[0] ?? null;
}

/** 分享页（无签名接口）：iesdouyin 的 /share/video/<id>/ */
async function fetchSharePage(
  id: string,
  ctx: CaptureContext,
): Promise<{ html: string; finalUrl: string } | null> {
  const candidates = [
    `https://www.iesdouyin.com/share/video/${id}/`,
    `https://www.iesdouyin.com/share/note/${id}/`,
  ];

  for (const url of candidates) {
    try {
      const res = await fetchHtml(url, {
        userAgent: MOBILE_UA,
        cookie: ctx.cookie,
        referer: DOUYIN_REFERER,
        timeoutMs: ctx.timeoutMs ?? 15_000,
        maxBytes: ctx.maxBytes,
      });
      if (res.html && parseAweme(res.html)) {
        return { html: res.html, finalUrl: res.finalUrl || url };
      }
    } catch {
      // 试下一个
    }
  }
  return null;
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export const __internal = { pickCover, pickPlayUrl, dewatermark, awemeIdFromUrl, parseAweme };
