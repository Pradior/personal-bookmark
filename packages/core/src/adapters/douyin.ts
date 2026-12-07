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

type BitRateItem = {
  is_h265?: number | boolean;
  gear_name?: string;
  play_addr?: PlayAddr;
};

type VideoNode = {
  cover?: { url_list?: string[] };
  origin_cover?: { url_list?: string[] };
  cover_original_scale?: { url_list?: string[] };
  duration?: number;
  play_addr?: PlayAddr;
  play_addr_h264?: PlayAddr;
  download_addr?: PlayAddr;
  bit_rate?: BitRateItem[];
};

type AwemeImageNode = {
  url_list?: string[];
  download_url_list?: string[];
};

type AwemeNode = {
  desc?: string;
  caption?: string;
  item_title?: string;
  preview_title?: string;
  create_time?: number;
  aweme_id?: string;
  aweme_type?: number;
  author?: { nickname?: string; unique_id?: string };
  video?: VideoNode;
  images?: AwemeImageNode[] | null;
  video_tag?: Array<{ tag_name?: string }>;
};

/** 去掉页面 <title> 末尾站名；纯通用占位标题（如"抖音-记录美好生活"）返回空 */
function cleanDouyinPageTitle(raw: string): string | undefined {
  const stripped = raw.replace(/\s*[-–—]\s*抖音\s*$/i, '').trim();
  if (!stripped) return undefined;
  if (/^抖音[-–—]?记录美好生活$/i.test(stripped)) return undefined;
  if (/^在抖音记录美好生活\d*$/i.test(stripped)) return undefined;
  return stripped.slice(0, 120);
}

/** 从 url_list 里挑最稳的图：跳过 .heic（若存在 jpeg/webp），补全协议 */
function pickImageFromList(list: string[] | undefined): string | undefined {
  const candidates: string[] = [];
  for (const raw of list ?? []) {
    const url = ensureProtocol(raw);
    if (url) candidates.push(url);
  }
  if (candidates.length === 0) return undefined;
  return candidates.find((u) => !/\.heic(\?|$)/i.test(u)) ?? candidates[0];
}

/** 从 video 节点里挑一个封面地址 */
function pickCover(video: VideoNode | undefined): string | undefined {
  const lists = [
    video?.cover_original_scale?.url_list,
    video?.origin_cover?.url_list,
    video?.cover?.url_list,
  ];
  for (const list of lists) {
    const url = pickImageFromList(list);
    if (url) return url;
  }
  return undefined;
}

/** 把带水印的播放地址换成无水印的（同一份文件，只是路径不同） */
export function dewatermark(url: string): string {
  return url.replace(/\/playwm\//g, '/play/').replace(/\/aweme\/v1\/playwm\//g, '/aweme/v1/play/');
}

/**
 * 从 video 节点里按优先级收集可下载的直链列表（去重）。
 *
 * 优先级：H.264 优先于 H.265（浏览器 <video> 对 H.264 兼容性远高于 H.265），
 * 同一档位里保留所有 CDN 备用节点，主节点失败时由 worker 依次降级。
 */
export function pickPlayUrls(video: VideoNode | undefined): string[] {
  if (!video) return [];

  const bitRates = video.bit_rate ?? [];
  const h264Gears = bitRates.filter((b) => b.is_h265 === 0 || b.is_h265 === false);
  const otherGears = bitRates.filter((b) => b.is_h265 !== 0 && b.is_h265 !== false);

  const lists: (string[] | undefined)[] = [
    video.play_addr_h264?.url_list,
    ...h264Gears.map((b) => b.play_addr?.url_list),
    video.play_addr?.url_list,
    ...otherGears.map((b) => b.play_addr?.url_list),
    video.download_addr?.url_list,
  ];

  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists) {
    for (const raw of list ?? []) {
      const url = ensureProtocol(raw);
      if (!url) continue;
      const clean = dewatermark(url);
      if (seen.has(clean)) continue;
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

/** 从 video 节点里挑一个可下载的视频地址 */
export function pickPlayUrl(video: VideoNode | undefined): string | undefined {
  return pickPlayUrls(video)[0];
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

/** 从 HTML 里解析出 aweme（浏览器拦截的 detail JSON → _ROUTER_DATA → RENDER_DATA） */
export function parseAweme(html: string): AwemeNode | null {
  // 浏览器服务拦截 /aweme/v1/web/aweme/detail/ 后注入的完整 JSON
  const detailMatch =
    /<script[^>]+id=["']PB_DOUYIN_DETAIL["'][^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (detailMatch?.[1]) {
    const state = safeJson(detailMatch[1].trim());
    const found = findAweme(state);
    if (found) return found;
  }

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
  if (state && typeof state === 'object' && 'aweme_detail' in state) {
    const detail = (state as { aweme_detail?: unknown }).aweme_detail;
    if (detail && typeof detail === 'object') {
      const node = detail as AwemeNode;
      if (typeof node.aweme_id === 'string' && (node.video || Array.isArray(node.images) || typeof node.desc === 'string')) {
        return node;
      }
    }
  }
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

    // ── 有结构化数据：自己拼正文 + 带出视频直链（或图文笔记图片）─────────
    if (aweme) {
      const desc = (aweme.desc || aweme.caption || aweme.preview_title || '').trim();
      const itemTitle = (aweme.item_title ?? '').trim();
      const author = aweme.author?.nickname?.trim() || undefined;
      const slideUrls = (aweme.images ?? [])
        .map((img) => pickImageFromList(img.url_list) ?? pickImageFromList(img.download_url_list))
        .filter((u): u is string => Boolean(u));
      const isPhotoNote = slideUrls.length > 0;

      const pageTitle = cleanDouyinPageTitle($('title').first().text());
      const resolvedTitle =
        itemTitle.slice(0, 120) ||
        (desc ? desc.split(/\n/)[0]?.trim().slice(0, 120) : undefined) ||
        pageTitle ||
        (author ? `${author} 的抖音${isPhotoNote ? '图文' : '视频'}` : undefined);

      const coverUrl = isPhotoNote ? slideUrls[0] : pickCover(aweme.video);
      const playUrls = isPhotoNote ? [] : pickPlayUrls(aweme.video);
      const videoUrl = playUrls[0];
      const fallbackUrls = playUrls.slice(1, 5);
      const durationSec =
        !isPhotoNote && typeof aweme.video?.duration === 'number'
          ? Math.round(aweme.video.duration / 1000)
          : undefined;

      if (!isPhotoNote && !videoUrl) {
        warnings.push('没找到视频下载地址（可能被风控），只保存了封面、文案与原链接');
      }

      const images: CaptureImage[] = [];
      const parts: string[] = [];

      if (resolvedTitle) {
        parts.push(`<h1>${escapeHtml(resolvedTitle)}</h1>`);
      }
      if (desc) {
        // 单行文案与 h1 完全相同时不重复渲染一遍，避免阅读页连着出现两段一样的字
        if (desc !== resolvedTitle) {
          parts.push(toParagraphs(desc));
        }
      } else {
        const tagNames = (aweme.video_tag ?? [])
          .map((t) => t.tag_name?.trim())
          .filter((t): t is string => Boolean(t));
        if (tagNames.length > 0) {
          parts.push(`<p>${escapeHtml(tagNames.map((t) => `#${t}`).join(' '))}</p>`);
        }
      }

      if (isPhotoNote) {
        slideUrls.forEach((url, idx) => {
          const key = `img-${idx + 1}`;
          images.push({
            key,
            url,
            referer: DOUYIN_REFERER,
            userAgent: DESKTOP_UA,
            cookie: ctx.cookie,
          });
          parts.push(`<p><img data-pb-img="${key}" /></p>`);
        });
      } else if (coverUrl) {
        images.push({
          key: 'img-1',
          url: coverUrl,
          referer: DOUYIN_REFERER,
          userAgent: DESKTOP_UA,
          cookie: ctx.cookie,
        });
        parts.push('<p><img data-pb-img="img-1" /></p>');
      }

      parts.push(
        `<p><a href="${escapeHtml(finalUrl)}">在原站打开这条${isPhotoNote ? '图文' : '视频'}</a></p>`,
      );

      const contentText = normalizeText(desc || resolvedTitle || '');
      if (contentText.length < 5 && images.length === 0) return null;

      return {
        type: isPhotoNote ? 'image' : 'video',
        source: 'douyin',
        title: resolvedTitle,
        author,
        siteName: '抖音',
        excerpt: contentText.slice(0, 120) || undefined,
        contentHtml: parts.join('\n'),
        contentText,
        publishedAt: aweme.create_time ? new Date(aweme.create_time * 1000) : undefined,
        coverUrl,
        coverReferer: DOUYIN_REFERER,
        images,
        ...(videoUrl
          ? {
              video: {
                url: videoUrl,
                ...(fallbackUrls.length > 0 ? { fallbackUrls } : {}),
                coverUrl,
                durationSec,
              },
            }
          : {}),
        rawSnapshot: html,
        meta: {
          finalUrl,
          imageCount: images.length,
          durationSec,
          via: html.includes('PB_DOUYIN_DETAIL') ? 'browser_detail' : 'router_data',
        },
        warnings,
      };
    }

    // ── 退回 meta ───────────────────────────────────────
    const ogTitle = metaContent($, 'meta[property="og:title"]');
    const ogDesc = metaContent($, 'meta[property="og:description"]');
    const ogImage = ensureProtocol(metaContent($, 'meta[property="og:image"]'));
    const ogVideo = ensureProtocol(metaContent($, 'meta[property="og:video"]'));

    if (!ogTitle && !ogDesc && !ogImage) {
      // 抖音 SPA 空壳/验证页里往往有大量侧栏推荐图和菜单文字，
      // 直接返回 null 会落进 generic 被当成"图集"存下一堆无关缩略图。
      const bodyText = normalizeText($('body').text());
      const looksLikeDouyinShell =
        bodyText.includes('请完成下列验证') ||
        bodyText.includes('抱歉出错了') ||
        bodyText.includes('视频不见了') ||
        bodyText.includes('作品已被删除') ||
        (bodyText.includes('开启读屏标签') && bodyText.includes('精选'));
      if (looksLikeDouyinShell) {
        throw new FetchError(
          '抖音页面未返回视频数据（可能触发验证、作品已删除或需要登录 Cookie）',
          'blocked',
        );
      }
      return null;
    }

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

export const __internal = {
  pickCover,
  pickPlayUrl,
  pickPlayUrls,
  dewatermark,
  awemeIdFromUrl,
  parseAweme,
};
