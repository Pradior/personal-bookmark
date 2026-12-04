/**
 * 小红书视频提取（增强版）
 *
 * 实测发现：不同笔记的视频地址藏在不同位置，只认一种必然漏。
 * 这里按优先级把已知的几种都覆盖：
 *   1. video.consumer.originVideoKey  → 拼 sns-video-bd CDN（无水印源）
 *   2. video.media.stream.h264[0].masterUrl / backupUrls[]  （新版主要用这个）
 *   3. video.media.video.stream.* / video.url / video.playUrl
 *   4. 渲染后的 DOM：<meta property="og:video">、<video src>
 *
 * 另外 firstNoteId 不一定等于 URL 里的笔记 id（推荐流页面会有多个笔记），
 * 所以按「指定 id → firstNoteId → 任意含视频的笔记」的顺序找。
 */

export type VideoMeta = {
  videoUrl: string;
  coverUrl: string | null;
  title: string;
  desc: string;
};

const XHS_CDN = 'https://sns-video-bd.xhscdn.com/';

/** 从 HTML 里抠出 __INITIAL_STATE__ 的 JSON 文本 */
export function extractInitialState(html: string): unknown | null {
  const marker = '__INITIAL_STATE__';
  const at = html.indexOf(marker);
  if (at < 0) return null;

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
      if (depth === 0) return safeParse(html.slice(braceAt, i + 1));
    }
  }
  return null;
}

/** 小红书的 state 里带裸 undefined，不是合法 JSON */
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

function isObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object';
}

function unescapeUrl(url: string): string {
  return url.replace(/\\u002F/gi, '/').replace(/\\\//g, '/');
}

function normalizeUrl(url: unknown): string | null {
  if (typeof url !== 'string' || url.length < 8) return null;
  const fixed = unescapeUrl(url);
  return /^https?:\/\//i.test(fixed) ? fixed : null;
}

/** 在 video 子树里按优先级找可用的视频地址 */
export function videoUrlFromNote(note: unknown): string | null {
  if (!isObject(note)) return null;

  const video = note.video;
  if (!isObject(video)) return null;

  // ① originVideoKey：无水印源，最优
  const originKey =
    (isObject(video.consumer) ? video.consumer.originVideoKey : undefined) ??
    (typeof video.originVideoKey === 'string' ? video.originVideoKey : undefined);

  if (typeof originKey === 'string' && originKey.length > 0 && !/^https?:/i.test(originKey)) {
    return XHS_CDN + unescapeUrl(originKey).replace(/^\/+/, '');
  }

  // ② 从 video 子树里递归收集候选（masterUrl / backupUrls / url …）
  const candidates: { url: string; score: number }[] = [];

  const walk = (node: unknown, depth: number, inMedia: boolean): void => {
    if (depth > 6 || !isObject(node)) return;

    for (const [key, value] of Object.entries(node)) {
      if (typeof value === 'string') {
        const url = normalizeUrl(value);
        if (!url) continue;

        // 只收「像视频」的地址，别把封面图当视频
        const looksVideo =
          /masterUrl|master_url|playUrl|play_url|backupUrls|backup_urls/i.test(key) ||
          /\.mp4(\?|$)/i.test(url) ||
          /sns-video/i.test(url) ||
          /xhscdn\.com\/(stream|spectrum)/i.test(url);
        if (!looksVideo) continue;

        // 带签名的 masterUrl 优先；backupUrls 次之
        const score =
          (inMedia ? 10 : 0) +
          (/masterUrl|master_url/i.test(key) ? 5 : 0) +
          (/backupUrls|backup_urls/i.test(key) ? 3 : 0) +
          (/\.mp4/i.test(url) ? 2 : 0);
        candidates.push({ url, score });
      } else if (Array.isArray(value)) {
        for (const item of value) walk(item, depth + 1, inMedia);
      } else if (isObject(value)) {
        const childInMedia = inMedia || key === 'media' || key === 'stream' || key === 'video';
        walk(value, depth + 1, childInMedia);
      }
    }
  };

  walk(video, 0, true);

  if (candidates.length > 0) {
    candidates.sort((a, b) => b.score - a.score);
    return candidates[0]?.url ?? null;
  }

  // ③ 最后兜底：video.url
  return normalizeUrl(video.url);
}

/** state 里到底有没有视频（用于给出"有视频但没解析到地址"的提示） */
export function xhsStateHasVideo(state: unknown, preferredId?: string | null): boolean {
  const notes = collectNotes(state, preferredId);
  return notes.some((entry) => isObject(entry.note.video));
}

type NoteEntry = { id: string; note: Record<string, unknown> };

/** 按「指定 id → firstNoteId → 其余」的顺序列出候选笔记 */
function collectNotes(state: unknown, preferredId?: string | null): NoteEntry[] {
  if (!isObject(state)) return [];
  const noteRoot = state.note;
  if (!isObject(noteRoot)) return [];

  const map = noteRoot.noteDetailMap;
  if (!isObject(map)) return [];

  const firstNoteId =
    typeof noteRoot.firstNoteId === 'string' ? noteRoot.firstNoteId : null;

  const order = [preferredId ?? null, firstNoteId, ...Object.keys(map)];
  const seen = new Set<string>();
  const result: NoteEntry[] = [];

  for (const id of order) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const entry = map[id];
    if (!isObject(entry) || !isObject(entry.note)) continue;
    result.push({ id, note: entry.note as Record<string, unknown> });
  }

  return result;
}

export function xhsVideoFromState(state: unknown, preferredId?: string | null): VideoMeta | null {
  for (const { note } of collectNotes(state, preferredId)) {
    const videoUrl = videoUrlFromNote(note);
    if (!videoUrl) continue;

    const imageList = note.imageList;
    const fromList =
      Array.isArray(imageList) && isObject(imageList[0])
        ? normalizeUrl((imageList[0] as Record<string, unknown>).urlDefault) ??
          normalizeUrl((imageList[0] as Record<string, unknown>).urlPre)
        : null;

    /**
     * 视频笔记的 imageList 常常是空数组 —— 以前只认这一处，所以没封面。
     * 依次再找：视频首帧 → video.image 的 url → cover 字段。
     */
    const videoObj = isObject(note.video) ? note.video : null;
    const videoImage = videoObj && isObject(videoObj.image) ? videoObj.image : null;

    const coverUrl =
      fromList ??
      normalizeUrl(videoImage?.firstFrameUrl) ??
      normalizeUrl(videoImage?.urlDefault) ??
      normalizeUrl(videoImage?.url) ??
      normalizeUrl(videoObj?.cover) ??
      normalizeUrl(note.cover) ??
      normalizeUrl(note.coverUrl);

    return {
      videoUrl,
      coverUrl,
      title: typeof note.title === 'string' ? note.title : '',
      desc: typeof note.desc === 'string' ? note.desc : '',
    };
  }
  return null;
}

/** DOM 兜底：og:video / <video src> / masterUrl 字面量 */
export function videoFromHtml(html: string): string | null {
  const patterns = [
    /<meta[^>]+property=["']og:video(?::url)?["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:video/i,
    /<video[^>]+src=["']([^"']+)["']/i,
    /"playAddr"\s*:\s*"([^"]+)"/i,
    /"play_addr"\s*:\s*"([^"]+)"/i,
    /"masterUrl"\s*:\s*"([^"]+)"/i,
    /"backupUrls"\s*:\s*\[\s*"([^"]+)"/i,
  ];

  for (const re of patterns) {
    const m = re.exec(html);
    const url = normalizeUrl(m?.[1]);
    if (url) return url;
  }
  return null;
}

/** 一步到位：HTML → 视频信息 */
export function extractXhsVideo(html: string, noteId?: string | null): VideoMeta | null {
  const fromState = xhsVideoFromState(extractInitialState(html), noteId);
  if (fromState) return fromState;

  // state 没给出来时，从 DOM 里找
  const fromDom = videoFromHtml(html);
  if (fromDom) {
    return { videoUrl: fromDom, coverUrl: null, title: '', desc: '' };
  }
  return null;
}

/**
 * 抖音：页面里没有稳定 JSON，这里只做 HTML 兜底。
 * 主路径是浏览器网络拦截（见 /video 接口）。
 */
export function douyinVideoFromHtml(html: string): VideoMeta | null {
  const src = videoFromHtml(html);
  if (!src) return null;

  const cover =
    /"cover"\s*:\s*"([^"]+)"/.exec(html)?.[1]?.replace(/\\u002F/g, '/') ?? null;
  const title = /"desc"\s*:\s*"([^"]*)"/.exec(html)?.[1] ?? '';

  return { videoUrl: src, coverUrl: normalizeUrl(cover), title, desc: '' };
}
