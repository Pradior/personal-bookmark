/**
 * P12b：小红书视频提取（纯逻辑，可测）
 *
 * 小红书把笔记数据塞在页面里的 `window.__INITIAL_STATE__`。
 * 视频笔记的结构：
 *   note.noteDetailMap[firstNoteId].note.video.consumer.originVideoKey
 * 把它拼到 `https://sns-video-bd.xhscdn.com/` 后面就是无水印源。
 *
 * 为什么不用浏览器渲染：这条数据就在首屏 HTML 里（服务端渲染的），
 * 纯 HTTP 抓一次比起 Chromium 快两个数量级。拿不到时再由上层退回浏览器。
 */

export type VideoMeta = {
  /** 视频直链（可能带临时签名，有时效） */
  videoUrl: string;
  /** 封面图（也用于列表卡片） */
  coverUrl: string | null;
  title: string;
  desc: string;
};

/** 从 HTML 里抠出 __INITIAL_STATE__ 的 JSON 文本 */
export function extractInitialState(html: string): unknown | null {
  const marker = '__INITIAL_STATE__';
  const at = html.indexOf(marker);
  if (at < 0) return null;

  // 从等号后的第一个 { 开始做括号配对（跳过字符串里的括号）
  const braceAt = html.indexOf('{', at);
  if (braceAt < 0) return null;

  let depth = 0;
  let inString = false;
  let quote = '';
  let escaped = false;

  for (let i = braceAt; i < html.length; i += 1) {
    const ch = html[i];

    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) inString = false;
      continue;
    }

    if (ch === '"' || ch === "'") {
      inString = true;
      quote = ch;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        const raw = html.slice(braceAt, i + 1);
        return safeParse(raw);
      }
    }
  }
  return null;
}

/** 小红书的 state 里带 `undefined`，不是合法 JSON —— 先替换掉再解析 */
function safeParse(raw: string): unknown | null {
  const cleaned = raw
    .replace(/(:\s*)undefined(\s*[,}])/g, '$1null$2')
    .replace(/,\s*undefined(\s*[,}\]])/g, '$1');
  try {
    return JSON.parse(cleaned);
  } catch {
    return null;
  }
}

function pick<T = unknown>(node: unknown, path: string[]): T | null {
  let cur: unknown = node;
  for (const key of path) {
    if (cur === null || typeof cur !== 'object') return null;
    cur = (cur as Record<string, unknown>)[key];
  }
  return (cur ?? null) as T | null;
}

/** 小红书 CDN 前缀；originVideoKey 里带转义的斜杠 */
const XHS_CDN = 'https://sns-video-bd.xhscdn.com/';

export function xhsVideoFromState(state: unknown): VideoMeta | null {
  const firstNoteId = pick<string>(state, ['note', 'firstNoteId']);
  if (!firstNoteId) return null;

  const note = pick<Record<string, unknown>>(state, ['note', 'noteDetailMap', firstNoteId, 'note']);
  if (!note) return null;

  const originKey = pick<string>(note, ['video', 'consumer', 'originVideoKey']);
  const title = pick<string>(note, ['title']) ?? '';
  const desc = pick<string>(note, ['desc']) ?? '';

  // 封面：imageList[0].urlDefault，没有就用视频自带的首帧
  const coverUrl =
    pick<string>(note, ['imageList', '0', 'urlDefault']) ??
    pick<string>(note, ['video', 'image', 'firstFrameFileid']) ??
    null;

  if (originKey) {
    return {
      videoUrl: XHS_CDN + originKey.replace(/\\u002F/g, '/').replace(/^\/+/, ''),
      coverUrl: normalizeUrl(coverUrl),
      title,
      desc,
    };
  }

  // 有的笔记只有 video.url（带签名，短效），也能用
  const signed = pick<string>(note, ['video', 'url']);
  if (signed) {
    return {
      videoUrl: signed.replace(/\\u002F/g, '/'),
      coverUrl: normalizeUrl(coverUrl),
      title,
      desc,
    };
  }

  return null;
}

function normalizeUrl(url: string | null): string | null {
  if (!url) return null;
  const fixed = url.replace(/\\u002F/g, '/');
  return /^https?:\/\//i.test(fixed) ? fixed : null;
}

/** 一步到位：HTML → 视频信息 */
export function extractXhsVideo(html: string): VideoMeta | null {
  const state = extractInitialState(html);
  if (!state) return null;
  return xhsVideoFromState(state);
}

/**
 * 抖音：页面里没有稳定的 JSON（数据从接口拉、还带签名），
 * 所以这里只做"从已渲染 HTML 里找 video 标签的 src"这一层兜底，
 * 主路径是浏览器网络拦截。
 */
export function douyinVideoFromHtml(html: string): VideoMeta | null {
  const src =
    /<video[^>]+src="([^"]+\.mp4[^"]*)"/i.exec(html)?.[1] ??
    /"playAddr"\s*:\s*"([^"]+)"/.exec(html)?.[1] ??
    null;
  if (!src) return null;

  const url = src.replace(/\\u002F/g, '/').replace(/\\\//g, '/');
  const cover =
    /"cover"\s*:\s*"([^"]+)"/.exec(html)?.[1]?.replace(/\\u002F/g, '/') ?? null;
  const title = /"desc"\s*:\s*"([^"]*)"/.exec(html)?.[1] ?? '';

  return { videoUrl: url, coverUrl: normalizeUrl(cover), title, desc: '' };
}
