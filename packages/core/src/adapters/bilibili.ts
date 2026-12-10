/**
 * 哔哩哔哩（B站）adapter：同时支持视频（BV/av/分P）、专栏（read/cv）、图文动态（opus）与短链（b23.tv）
 *
 * 设计思路：
 *   1. 视频（/video/BV... 或 /video/av...）：
 *      - 元信息走官方公开接口 /x/web-interface/view（支持分P、UP主、时长、封面、简介、发布时间）
 *      - 视频流走 /x/player/playurl?fnval=1（返回音视频合一的单文件 MP4 + 多条 CDN 备用地址，
 *        无需 ffmpeg 混流，可直接流式落盘并在本地 <VideoPlayer> 离线播放；配了 B 站 Cookie 还可解锁 1080P）
 *      - 也支持从扩展送来的 HTML（window.__INITIAL_STATE__）提取元信息
 *   2. 专栏文章（/read/cv... / /read/mobile/...）：
 *      - 并行请求 /x/article/viewinfo 元信息 + 移动版完整正文页 /read/mobile?id=...（服务端直出正文与全部图片，免无头浏览器）
 *   3. 新版图文/动态（/opus/... / t.bilibili.com/...）：
 *      - 解析页面 window.__INITIAL_STATE__ 的 opus modules（标题/作者/段落/配图）与 DOM .opus-module-content
 *   4. 短链（b23.tv / bili2233.cn）：
 *      - 先跟随重定向拿到真实目标 URL，再走对应分支
 */
import * as cheerio from 'cheerio';
import {
  DESKTOP_UA,
  MOBILE_UA,
  detectBlock,
  fetchHtml,
} from '../fetcher';
import type { Adapter, CaptureContext, CaptureImage, CaptureResult } from './types';
import {
  ensureProtocol,
  extractJsonObject,
  harvestImages,
  normalizeText,
} from './shared';

const BILI_REFERER = 'https://www.bilibili.com/';

type BiliViewData = {
  bvid?: string;
  aid?: number;
  title?: string;
  desc?: string;
  dynamic?: string;
  pic?: string;
  pubdate?: number;
  duration?: number;
  cid?: number;
  tname?: string;
  owner?: { name?: string; mid?: number };
  stat?: { view?: number; like?: number; favorite?: number; coin?: number; reply?: number };
  pages?: Array<{ page?: number; cid?: number; part?: string; duration?: number }>;
};

type BiliPlayUrlData = {
  quality?: number;
  format?: string;
  accept_description?: string[];
  durl?: Array<{
    url?: string;
    size?: number;
    length?: number;
    backup_url?: string[] | null;
  }>;
};

type BiliArticleViewInfo = {
  title?: string;
  author_name?: string;
  banner_url?: string;
  image_urls?: string[];
  origin_image_urls?: string[];
  publish_time?: number;
  summary?: string;
};

type OpusParagraph = {
  para_type?: number;
  text?: {
    nodes?: Array<{
      type?: string;
      word?: { words?: string };
      link?: { link?: string; show_text?: string };
      rich?: { text?: string; orig_text?: string };
    }>;
  };
  pic?: {
    pics?: Array<{ url?: string; width?: number; height?: number }>;
  };
  heading?: {
    level?: number;
    nodes?: Array<{ word?: { words?: string } }>;
  };
  blockquote?: {
    children?: OpusParagraph[];
  };
};

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDuration(sec: number | undefined): string | null {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return null;
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

function formatCount(n: number | undefined): string | null {
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return null;
  if (n >= 10000) return `${(n / 10000).toFixed(1).replace(/\.0$/, '')}万`;
  return String(n);
}

function isBiliShortHost(host: string): boolean {
  return host === 'b23.tv' || host.endsWith('.b23.tv') || host === 'bili2233.cn';
}

function isBiliMainHost(host: string): boolean {
  return host === 'bilibili.com' || host.endsWith('.bilibili.com');
}

export function extractBiliVideoId(url: URL): { bvid?: string; aid?: string; page: number } | null {
  const path = url.pathname;
  const bv = /\/video\/(BV[0-9A-Za-z]{10})/i.exec(path)?.[1];
  const av = /\/video\/av(\d+)/i.exec(path)?.[1];
  const pRaw = Number(url.searchParams.get('p') ?? '1');
  const page = Number.isFinite(pRaw) && pRaw >= 1 ? Math.floor(pRaw) : 1;
  if (bv) return { bvid: bv, page };
  if (av) return { aid: av, page };
  return null;
}

export function extractBiliCvId(url: URL): string | null {
  const m1 = /\/read\/cv(\d+)/i.exec(url.pathname);
  if (m1?.[1]) return m1[1];
  const m2 = /\/read\/mobile\/(\d+)/i.exec(url.pathname);
  if (m2?.[1]) return m2[1];
  if (/^\/read\/mobile\/?$/i.test(url.pathname)) {
    const id = url.searchParams.get('id');
    if (id && /^\d+$/.test(id)) return id;
  }
  return null;
}

export function extractBiliOpusId(url: URL): string | null {
  const m1 = /\/opus\/(\d+)/i.exec(url.pathname);
  if (m1?.[1]) return m1[1];
  if (url.hostname.toLowerCase() === 't.bilibili.com') {
    const m2 = /^\/(\d+)/.exec(url.pathname);
    if (m2?.[1]) return m2[1];
  }
  return null;
}

function safeJson<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function fetchJson<T>(
  url: string,
  opts: { referer?: string; userAgent?: string; cookie?: string; timeoutMs?: number },
): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 15_000);
  try {
    const headers: Record<string, string> = {
      'user-agent': opts.userAgent ?? DESKTOP_UA,
      referer: opts.referer ?? BILI_REFERER,
      accept: 'application/json, text/plain, */*',
      'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
    };
    if (opts.cookie) headers.cookie = opts.cookie;
    const res = await fetch(url, { headers, redirect: 'follow', signal: controller.signal });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** 跟随 b23.tv 短链重定向获取真实目标 URL */
async function resolveShortUrl(url: URL, ctx: CaptureContext): Promise<URL> {
  if (!isBiliShortHost(url.hostname.toLowerCase())) return url;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ctx.timeoutMs ?? 12_000);
  try {
    const res = await fetch(url.toString(), {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'user-agent': ctx.userAgent ?? DESKTOP_UA,
        'accept-language': 'zh-CN,zh;q=0.9',
      },
      signal: controller.signal,
    });
    await res.body?.cancel().catch(() => undefined);
    if (res.url && /^https?:\/\//i.test(res.url)) {
      return new URL(res.url);
    }
  } catch {
    // 失败则保留原链接继续尝试
  } finally {
    clearTimeout(timer);
  }
  return url;
}

/** 从 /x/player/playurl 拿到可离线落盘的单文件 MP4 地址列表（主链 + CDN 备用） */
async function fetchPlayableMp4Urls(
  id: { bvid?: string; aid?: number | string },
  cid: number,
  referer: string,
  ctx: CaptureContext,
): Promise<{ urls: string[]; quality?: number; format?: string }> {
  const idParam = id.bvid ? `bvid=${encodeURIComponent(id.bvid)}` : `avid=${id.aid}`;
  // 配了登录 Cookie 时尝试 1080P (qn=80)，未登录直接取最高可用的 720P (qn=64) 音画合一 MP4
  const attempts = [
    `https://api.bilibili.com/x/player/playurl?${idParam}&cid=${cid}&qn=${ctx.cookie ? 80 : 64}&fnval=1`,
    `https://api.bilibili.com/x/player/playurl?${idParam}&cid=${cid}&qn=64&fnval=1&platform=html5&high_quality=1`,
  ];

  for (const endpoint of attempts) {
    const resp = await fetchJson<{ code?: number; data?: BiliPlayUrlData }>(endpoint, {
      referer,
      userAgent: ctx.userAgent ?? DESKTOP_UA,
      cookie: ctx.cookie,
      timeoutMs: ctx.timeoutMs,
    });
    const durl = resp?.code === 0 ? resp.data?.durl?.[0] : undefined;
    if (!durl?.url) continue;

    const seen = new Set<string>();
    const urls: string[] = [];
    for (const raw of [durl.url, ...(durl.backup_url ?? [])]) {
      const normalized = ensureProtocol(raw);
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      urls.push(normalized);
    }
    if (urls.length > 0) {
      return { urls, quality: resp?.data?.quality, format: resp?.data?.format };
    }
  }

  return { urls: [] };
}

/** 把视频元信息（UP主、时长、简介、分P列表）组织成清爽可读的 HTML */
export function buildBiliVideoHtml(
  data: BiliViewData,
  opts: { selectedPage: number; videoPageUrl: string; qualityLabel?: string },
): { html: string; text: string; excerpt: string } {
  const parts: string[] = [];
  const textParts: string[] = [];

  const metaItems: string[] = [];
  if (data.owner?.name) metaItems.push(`UP主：${data.owner.name}`);
  const dur = formatDuration(
    data.pages && data.pages.length > 1
      ? data.pages[opts.selectedPage - 1]?.duration ?? data.duration
      : data.duration,
  );
  if (dur) metaItems.push(`时长：${dur}`);
  if (data.tname) metaItems.push(`分区：${data.tname}`);
  const views = formatCount(data.stat?.view);
  if (views) metaItems.push(`播放：${views}`);
  const likes = formatCount(data.stat?.like);
  if (likes) metaItems.push(`点赞：${likes}`);
  const favs = formatCount(data.stat?.favorite);
  if (favs) metaItems.push(`收藏：${favs}`);
  if (opts.qualityLabel) metaItems.push(`画质：${opts.qualityLabel}`);

  if (metaItems.length > 0) {
    parts.push(`<p><strong>${escapeHtml(metaItems.join(' · '))}</strong></p>`);
    textParts.push(metaItems.join(' · '));
  }

  const desc = (data.desc ?? '').trim();
  if (desc && desc !== '-') {
    const paragraphs = desc
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);
    for (const para of paragraphs) {
      parts.push(`<p>${escapeHtml(para).replace(/\n/g, '<br>')}</p>`);
    }
    textParts.push(desc);
  }

  const dynamicText = (data.dynamic ?? '').trim();
  if (dynamicText && dynamicText !== desc && dynamicText !== '-') {
    parts.push(`<blockquote><p>${escapeHtml(dynamicText).replace(/\n/g, '<br>')}</p></blockquote>`);
    textParts.push(dynamicText);
  }

  if (data.pages && data.pages.length > 1) {
    const listItems = data.pages
      .slice(0, 50)
      .map((p, idx) => {
        const num = p.page ?? idx + 1;
        const pDur = formatDuration(p.duration);
        const label = `P${num} ${p.part || ''}${pDur ? `（${pDur}）` : ''}`.trim();
        const isCurrent = num === opts.selectedPage;
        return `<li>${isCurrent ? `<strong>${escapeHtml(label)}（当前）</strong>` : escapeHtml(label)}</li>`;
      })
      .join('');
    parts.push(`<h3>视频分 P（共 ${data.pages.length} 集）</h3><ol>${listItems}</ol>`);
    textParts.push(`共 ${data.pages.length} 个分 P`);
  }

  if (parts.length === 0) {
    const fallback = data.title?.trim() || 'B站视频';
    parts.push(`<p>${escapeHtml(fallback)}</p>`);
    textParts.push(fallback);
  }

  const text = normalizeText([data.title ?? '', ...textParts].join('\n'));
  const excerpt = normalizeText(desc && desc !== '-' ? desc : metaItems.join(' · ')).slice(0, 140);
  return { html: parts.join('\n'), text, excerpt };
}

/** 从页面 HTML 里的 window.__INITIAL_STATE__ 提取视频信息（离线解析 / 扩展兜底） */
export function parseVideoFromHtml(html: string): BiliViewData | null {
  const raw = extractJsonObject(html, 'window.__INITIAL_STATE__');
  const state = safeJson<{ videoData?: BiliViewData }>(raw);
  if (state?.videoData?.title || state?.videoData?.bvid) {
    return state.videoData;
  }
  return null;
}

async function captureVideo(
  url: URL,
  id: { bvid?: string; aid?: string; page: number },
  ctx: CaptureContext,
): Promise<CaptureResult | null> {
  const warnings: string[] = [];
  const videoPageUrl = id.bvid
    ? `https://www.bilibili.com/video/${id.bvid}/${id.page > 1 ? `?p=${id.page}` : ''}`
    : `https://www.bilibili.com/video/av${id.aid}/${id.page > 1 ? `?p=${id.page}` : ''}`;

  let data: BiliViewData | null = ctx.html ? parseVideoFromHtml(ctx.html) : null;

  if (!data) {
    const query = id.bvid ? `bvid=${encodeURIComponent(id.bvid)}` : `aid=${id.aid}`;
    const viewResp = await fetchJson<{ code?: number; data?: BiliViewData }>(
      `https://api.bilibili.com/x/web-interface/view?${query}`,
      {
        referer: videoPageUrl,
        userAgent: ctx.userAgent ?? DESKTOP_UA,
        cookie: ctx.cookie,
        timeoutMs: ctx.timeoutMs,
      },
    );
    if (viewResp?.code === 0 && viewResp.data) {
      data = viewResp.data;
    }
  }

  if (!data?.title) return null;

  const pages = data.pages ?? [];
  const activePage = pages.length > 0 ? pages[Math.min(id.page - 1, pages.length - 1)] : undefined;
  const cid = activePage?.cid ?? data.cid;

  // 只有在网络可用（未处于纯离线夹具模式，或显式无 ctx.html）时才请求 playurl
  let videoUrls: string[] = [];
  let qualityLabel: string | undefined;
  if (cid && !ctx.html) {
    const play = await fetchPlayableMp4Urls(
      { bvid: data.bvid ?? id.bvid, aid: data.aid ?? id.aid },
      cid,
      videoPageUrl,
      ctx,
    );
    videoUrls = play.urls;
    if (play.quality === 80) qualityLabel = '1080P';
    else if (play.quality === 64) qualityLabel = '720P';
    else if (play.quality === 32) qualityLabel = '480P';
    else if (play.quality === 16) qualityLabel = '360P';
  }

  const coverUrl = ensureProtocol(data.pic);
  const partSuffix =
    pages.length > 1 && id.page > 1 && activePage?.part
      ? `（P${id.page}：${activePage.part}）`
      : '';
  const title = `${data.title.trim()}${partSuffix}`;
  const { html: contentHtml, text: contentText, excerpt } = buildBiliVideoHtml(data, {
    selectedPage: id.page,
    videoPageUrl,
    qualityLabel,
  });

  if (videoUrls.length === 0 && !ctx.html) {
    warnings.push('未能获取到直链 MP4 视频流（可能需要登录或地区限制），已保留封面与简介');
  }

  return {
    type: videoUrls.length > 0 ? 'video' : 'article',
    source: 'web',
    title,
    author: data.owner?.name?.trim() || undefined,
    siteName: 'B站',
    excerpt: excerpt || undefined,
    contentHtml,
    contentText,
    publishedAt: data.pubdate ? new Date(data.pubdate * 1000) : undefined,
    coverUrl,
    coverReferer: videoPageUrl,
    images: [],
    video: videoUrls[0]
      ? {
          url: videoUrls[0],
          ...(videoUrls.length > 1 ? { fallbackUrls: videoUrls.slice(1, 4) } : {}),
          coverUrl: coverUrl ?? null,
          durationSec: activePage?.duration ?? data.duration ?? undefined,
        }
      : undefined,
    rawSnapshot: ctx.html,
    meta: {
      finalUrl: videoPageUrl,
      kind: 'bilibili-video',
      bvid: data.bvid ?? id.bvid,
      aid: data.aid ?? id.aid,
      cid,
      page: id.page,
      durationSec: activePage?.duration ?? data.duration,
    },
    warnings,
  };
}

/** 清洗并提取 B 站专栏正文容器 */
export function parseArticleFromHtml(
  html: string,
  info: BiliArticleViewInfo | null,
  ctx: CaptureContext,
  finalUrl: string,
): CaptureResult | null {
  const $ = cheerio.load(html);

  const $holder = $(
    '#read-article-holder, #article-content, .article-holder, .read-article-holder, .article-content, .opus-module-content',
  ).first();

  if ($holder.length === 0) return null;

  // 去掉干扰元素与 B 站内嵌推荐卡片
  $holder.find('script, style, noscript, iframe, .video-card, .article-card').remove();

  // B 站专栏图片常用 data-src 或协议相对地址 //i0.hdslb.com/...
  $holder.find('img').each((_, el) => {
    const $img = $(el);
    const raw =
      $img.attr('data-src') ||
      $img.attr('data-original') ||
      $img.attr('src') ||
      '';
    const fixed = ensureProtocol(raw.trim());
    if (fixed) {
      $img.attr('data-src', fixed);
    }
  });

  const { images } = harvestImages($, $holder, {
    referer: BILI_REFERER,
    userAgent: ctx.userAgent ?? DESKTOP_UA,
    cookie: ctx.cookie,
  });

  const contentHtml = ($holder.html() ?? '').trim();
  const contentText = normalizeText($holder.text());
  if (contentText.length < 20 && images.length === 0) return null;

  const title =
    info?.title?.trim() ||
    $('h1.title, .opus-module-title, h1').first().text().trim() ||
    $('title')
      .text()
      .replace(/\s*[-–—]\s*哔哩哔哩\s*$/i, '')
      .trim() ||
    undefined;

  const author =
    info?.author_name?.trim() ||
    $('.up-name, .author-name, .opus-module-author__name').first().text().trim() ||
    undefined;

  const coverUrl =
    ensureProtocol(info?.banner_url) ||
    ensureProtocol(info?.origin_image_urls?.[0]) ||
    images[0]?.url;

  return {
    type: 'article',
    source: 'web',
    title,
    author,
    siteName: 'B站专栏',
    excerpt: (info?.summary?.trim() || contentText).slice(0, 140) || undefined,
    contentHtml,
    contentText,
    publishedAt: info?.publish_time ? new Date(info.publish_time * 1000) : undefined,
    coverUrl,
    coverReferer: BILI_REFERER,
    images,
    rawSnapshot: html,
    meta: {
      finalUrl,
      kind: 'bilibili-article',
      imageCount: images.length,
    },
    warnings: [],
  };
}

async function captureArticle(
  cvId: string,
  ctx: CaptureContext,
): Promise<CaptureResult | null> {
  const canonicalUrl = `https://www.bilibili.com/read/cv${cvId}`;

  if (ctx.html) {
    return parseArticleFromHtml(ctx.html, null, ctx, canonicalUrl);
  }

  // 1) 优先尝试官方专栏接口（配了 Cookie 或未限流时可直接拿完整正文 HTML，无需启动浏览器）
  const [viewInfoResp, viewContentResp] = await Promise.all([
    fetchJson<{ code?: number; data?: BiliArticleViewInfo }>(
      `https://api.bilibili.com/x/article/viewinfo?id=${cvId}`,
      {
        referer: BILI_REFERER,
        userAgent: ctx.userAgent ?? DESKTOP_UA,
        cookie: ctx.cookie,
        timeoutMs: ctx.timeoutMs,
      },
    ),
    fetchJson<{ code?: number; data?: { content?: string; title?: string; author?: { name?: string }; banner_url?: string; publish_time?: number; summary?: string } }>(
      `https://api.bilibili.com/x/article/view?id=${cvId}`,
      {
        referer: canonicalUrl,
        userAgent: ctx.userAgent ?? DESKTOP_UA,
        cookie: ctx.cookie,
        timeoutMs: ctx.timeoutMs,
      },
    ),
  ]);

  const info: BiliArticleViewInfo | null =
    viewInfoResp?.code === 0 ? viewInfoResp.data ?? null : null;

  if (viewContentResp?.code === 0 && viewContentResp.data?.content) {
    const mergedInfo: BiliArticleViewInfo = {
      title: viewContentResp.data.title ?? info?.title,
      author_name: viewContentResp.data.author?.name ?? info?.author_name,
      banner_url: viewContentResp.data.banner_url ?? info?.banner_url,
      publish_time: viewContentResp.data.publish_time ?? info?.publish_time,
      summary: viewContentResp.data.summary ?? info?.summary,
      origin_image_urls: info?.origin_image_urls,
    };
    const wrapped = `<div id="read-article-holder">${viewContentResp.data.content}</div>`;
    const parsed = parseArticleFromHtml(wrapped, mergedInfo, ctx, canonicalUrl);
    if (parsed) return parsed;
  }

  // 2) 再试移动版页面；若仍是前端 SPA 空壳则返回 null，由 worker 自动交无头浏览器渲染后再走 ctx.html
  const mobilePage = await fetchHtml(`https://www.bilibili.com/read/mobile?id=${cvId}`, {
    referer: 'https://m.bilibili.com/',
    userAgent: MOBILE_UA,
    cookie: ctx.cookie,
    timeoutMs: ctx.timeoutMs,
    maxBytes: ctx.maxBytes,
  }).catch(() => null);

  if (!mobilePage?.html) return null;
  return parseArticleFromHtml(mobilePage.html, info, ctx, canonicalUrl);
}

/** 把新版 B 站 opus 富文本段落列表渲染成干净 HTML + 图片清单 */
function renderOpusParagraphs(
  paragraphs: OpusParagraph[],
  images: CaptureImage[],
  ctx: CaptureContext,
): string {
  const blocks: string[] = [];

  const textFromNodes = (
    nodes?: Array<{
      type?: string;
      word?: { words?: string };
      link?: { link?: string; show_text?: string };
      rich?: { text?: string; orig_text?: string };
    }>,
  ): string => {
    if (!Array.isArray(nodes)) return '';
    return nodes
      .map((n) => {
        if (n.word?.words) return escapeHtml(n.word.words);
        if (n.link?.link) {
          const href = ensureProtocol(n.link.link) ?? n.link.link;
          const label = n.link.show_text || href;
          return `<a href="${escapeHtml(href)}">${escapeHtml(label)}</a>`;
        }
        if (n.rich?.text || n.rich?.orig_text) {
          return escapeHtml(n.rich.text ?? n.rich.orig_text ?? '');
        }
        return '';
      })
      .join('');
  };

  for (const para of paragraphs) {
    if (para.pic?.pics && para.pic.pics.length > 0) {
      for (const pic of para.pic.pics) {
        const url = ensureProtocol(pic.url);
        if (!url) continue;
        const key = `opus-${images.length + 1}`;
        images.push({
          key,
          url,
          referer: BILI_REFERER,
          userAgent: ctx.userAgent ?? DESKTOP_UA,
          cookie: ctx.cookie,
        });
        const dims = [
          pic.width ? `width="${pic.width}"` : '',
          pic.height ? `height="${pic.height}"` : '',
        ]
          .filter(Boolean)
          .join(' ');
        blocks.push(`<p><img data-pb-img="${key}"${dims ? ` ${dims}` : ''} /></p>`);
      }
      continue;
    }

    if (para.heading?.nodes) {
      const lvl = Math.min(4, Math.max(2, para.heading.level ?? 2));
      const inner = textFromNodes(para.heading.nodes).trim();
      if (inner) blocks.push(`<h${lvl}>${inner}</h${lvl}>`);
      continue;
    }

    if (para.blockquote?.children) {
      const inner = renderOpusParagraphs(para.blockquote.children, images, ctx);
      if (inner) blocks.push(`<blockquote>${inner}</blockquote>`);
      continue;
    }

    if (para.text?.nodes) {
      const inner = textFromNodes(para.text.nodes).trim();
      if (inner) blocks.push(`<p>${inner.replace(/\n/g, '<br>')}</p>`);
    }
  }

  return blocks.join('\n');
}

export function parseOpusFromHtml(
  html: string,
  ctx: CaptureContext,
  finalUrl: string,
): CaptureResult | null {
  const raw = extractJsonObject(html, 'window.__INITIAL_STATE__');
  const state = safeJson<{
    detail?: {
      basic?: { title?: string };
      modules?: Array<{
        module_type?: string;
        module_author?: { name?: string; pub_ts?: number };
        module_title?: { text?: string };
        module_top?: { display?: { album?: { pics?: Array<{ url?: string; width?: number; height?: number }> } } };
        module_content?: { paragraphs?: OpusParagraph[] };
      }>;
    };
  }>(raw);

  const modules = state?.detail?.modules;
  if (Array.isArray(modules) && modules.length > 0) {
    const authorMod = modules.find((m) => m.module_author)?.module_author;
    const titleMod = modules.find((m) => m.module_title)?.module_title;
    const topPics = modules.find((m) => m.module_top)?.module_top?.display?.album?.pics ?? [];
    const contentMod = modules.find((m) => m.module_content)?.module_content;

    const images: CaptureImage[] = [];
    const topHtml: string[] = [];
    for (const pic of topPics) {
      const url = ensureProtocol(pic.url);
      if (!url) continue;
      const key = `opus-${images.length + 1}`;
      images.push({
        key,
        url,
        referer: BILI_REFERER,
        userAgent: ctx.userAgent ?? DESKTOP_UA,
        cookie: ctx.cookie,
      });
      topHtml.push(`<p><img data-pb-img="${key}" /></p>`);
    }

    const bodyHtml = renderOpusParagraphs(contentMod?.paragraphs ?? [], images, ctx);
    const contentHtml = [...topHtml, bodyHtml].filter(Boolean).join('\n');
    const $t = cheerio.load(`<div>${contentHtml}</div>`);
    const contentText = normalizeText($t.text());

    if (contentText.length >= 10 || images.length > 0) {
      const title =
        titleMod?.text?.trim() ||
        state?.detail?.basic?.title?.trim() ||
        contentText.slice(0, 60) ||
        undefined;

      return {
        type: images.length > 0 && contentText.length < 40 ? 'image' : 'article',
        source: 'web',
        title,
        author: authorMod?.name?.trim() || undefined,
        siteName: 'B站专栏',
        excerpt: contentText.slice(0, 140) || undefined,
        contentHtml,
        contentText: normalizeText(`${title ?? ''}\n${contentText}`),
        publishedAt: authorMod?.pub_ts ? new Date(authorMod.pub_ts * 1000) : undefined,
        coverUrl: images[0]?.url,
        coverReferer: BILI_REFERER,
        images,
        rawSnapshot: html,
        meta: {
          finalUrl,
          kind: 'bilibili-opus',
          imageCount: images.length,
        },
        warnings: [],
      };
    }
  }

  // DOM 兜底（例如无头浏览器或扩展渲染后的 opus 页面）
  return parseArticleFromHtml(html, null, ctx, finalUrl);
}

async function captureOpus(url: URL, ctx: CaptureContext): Promise<CaptureResult | null> {
  let html = ctx.html;
  let finalUrl = url.toString();

  if (!html) {
    const res = await fetchHtml(url.toString(), {
      referer: BILI_REFERER,
      userAgent: ctx.userAgent ?? DESKTOP_UA,
      cookie: ctx.cookie,
      timeoutMs: ctx.timeoutMs,
      maxBytes: ctx.maxBytes,
    }).catch(() => null);
    if (!res) return null;
    if (detectBlock(res.html, res.finalUrl)) return null;
    html = res.html;
    finalUrl = res.finalUrl;
  }

  return parseOpusFromHtml(html, ctx, finalUrl);
}

export const bilibiliAdapter: Adapter = {
  id: 'bilibili',
  priority: 95,

  match(url: URL): boolean {
    const host = url.hostname.toLowerCase();
    return isBiliMainHost(host) || isBiliShortHost(host);
  },

  async capture(ctx: CaptureContext): Promise<CaptureResult | null> {
    const resolvedUrl = ctx.html ? ctx.url : await resolveShortUrl(ctx.url, ctx);

    const videoId = extractBiliVideoId(resolvedUrl);
    if (videoId) {
      return captureVideo(resolvedUrl, videoId, ctx);
    }

    const cvId = extractBiliCvId(resolvedUrl);
    if (cvId) {
      return captureArticle(cvId, ctx);
    }

    const opusId = extractBiliOpusId(resolvedUrl);
    if (opusId) {
      return captureOpus(resolvedUrl, ctx);
    }

    return null;
  },
};
