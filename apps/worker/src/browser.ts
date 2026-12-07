/**
 * worker 侧的浏览器渲染调用
 *
 * 只在"普通抓取失败"时才用，不是每次都渲染：
 *   - 渲染一次 2–5 秒，比直接 fetch 慢一个数量级
 *   - 大多数站点（公众号图文、普通网页）根本不需要
 *
 * 服务不可用时静默返回 null —— 抓取退回原来的行为，不让整个队列卡住。
 */
export type RenderResult = {
  html: string;
  finalUrl: string;
  title: string;
  /** 诊断：渲染后页面可见文字长度 */
  textLength?: number;
  /** 诊断：渲染后是否出现 #js_content 正文容器 */
  hasJsContent?: boolean;
  /** 诊断：抖音是否截获了 aweme/detail JSON */
  hasDouyinDetail?: boolean;
  /** 页面触发了人机验证（验证码拦截） */
  captchaBlocked?: boolean;
};

export type RenderOptions = {
  cookie?: string;
  cookieDomain?: string;
  userAgent?: string;
  waitFor?: string;
};

import { createBreaker } from './breaker';

/** 连续失败这么多次后，暂停使用浏览器一段时间，避免每条都白等 25 秒 */
const FAIL_THRESHOLD = 3;
const COOLDOWN_MS = 5 * 60_000;

const breaker = createBreaker({ threshold: FAIL_THRESHOLD, cooldownMs: COOLDOWN_MS, label: 'browser' });


/**
 * 浏览器服务的 base URL。
 *
 * 优先级：
 *   1. 显式的 BROWSER_URL（用户配了就用，绝不覆盖）
 *   2. 启动时自动探测到的地址（见 discoverBrowser）
 *
 * 为什么要有第 2 条：compose 里 pb-browser 是独立 profile，
 * 用户 `--profile browser up -d` 起了容器，但 BROWSER_URL 默认是空的，
 * worker 就看不出它存在 —— 容器白跑，还不报错。
 */
let discoveredUrl: string | null = null;

/** 候选地址：compose 服务名 → 本机端口（本地开发） */
const BROWSER_CANDIDATES = [
  'http://pb-browser:3001',
  'http://127.0.0.1:3001',
  'http://localhost:3001',
];

export function resolveBrowserUrl(): string | null {
  const explicit = process.env.BROWSER_URL?.trim();
  if (explicit) return explicit;
  return discoveredUrl;
}

/**
 * 启动时探一次。找到就记下来，并打一行日志说明"已自动启用"，
 * 免得用户以为自己配错了。
 */
export async function discoverBrowser(): Promise<string | null> {
  const explicit = process.env.BROWSER_URL?.trim();
  if (explicit) {
    console.log(`[browser] 使用配置的 BROWSER_URL=${explicit}`);
    return explicit;
  }

  for (const base of BROWSER_CANDIDATES) {
    try {
      const res = await fetch(`${base}/health`, {
        signal: AbortSignal.timeout(2000),
      });
      if (res.ok) {
        const body = (await res.json().catch(() => null)) as { ok?: boolean } | null;
        if (body?.ok) {
          discoveredUrl = base;
          console.log(`[browser] 自动发现浏览器服务 ${base}，已启用`);
          return base;
        }
      }
    } catch {
      // 连不上就试下一个
    }
  }

  console.log('[browser] 没有可用的浏览器服务（未启用，纯服务端抓取）');
  return null;
}

export function browserEnabled(): boolean {
  return Boolean(resolveBrowserUrl());
}

/** 供 /api/v1/health 或排障脚本读取 */
export function browserStatus(): {
  enabled: boolean;
  url: string | null;
  source: 'env' | 'discovered' | 'none';
} {
  const explicit = process.env.BROWSER_URL?.trim();
  if (explicit) return { enabled: true, url: explicit, source: 'env' };
  if (discoveredUrl) return { enabled: true, url: discoveredUrl, source: 'discovered' };
  return { enabled: false, url: null, source: 'none' };
}

/**
 * 已知「服务端抓不到、必须跑 JS」的站点。
 *
 * 对这些站点直接走浏览器，而不是"先失败再重试" —— 省掉一次必然失败的
 * 请求，也避免 adapter 先写一堆解析失败的日志。
 *
 * 判断标准：实测或已知的服务端渲染缺失 / 反爬（返回空壳或 403）。
 * 注意：需要**登录**才能看的站点（Instagram / Facebook / X）即使渲染
 * 也只能拿到登录墙，必须配站点凭据（Cookie）。
 */
const BROWSER_FIRST_HOSTS = [
  // 小红书：整站 SPA，服务端 HTML 只有壳
  'xiaohongshu.com',
  'xhslink.com',
  // 抖音：同理
  'douyin.com',
  'iesdouyin.com',
  // 知乎：反爬强，服务端常返回验证页
  'zhihu.com',
  // 海外社交：内容靠 JS，且大多需要登录 Cookie
  'instagram.com',
  'facebook.com',
  'threads.net',
  'x.com',
  'twitter.com',
];

export function preferBrowser(url: string): boolean {
  if (!browserEnabled()) return false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return BROWSER_FIRST_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

/** 仅供自检使用：重置熔断状态 */
export function resetBrowserBreaker(): void {
  breaker.reset();
}

export async function renderWithBrowser(
  url: string,
  options: RenderOptions = {},
): Promise<RenderResult | null> {
  const base = resolveBrowserUrl();
  if (!base) return null;
  if (breaker.isOpen()) return null;

  const timeout = Number(process.env.BROWSER_TIMEOUT_MS ?? 30_000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const res = await fetch(`${base.replace(/\/+$/, '')}/render`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        url,
        cookie: options.cookie,
        cookieDomain: options.cookieDomain,
        userAgent: options.userAgent,
        waitFor: options.waitFor,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const body = (await res.text().catch(() => '')).slice(0, 200);
      console.warn(`[browser] 渲染失败 HTTP ${res.status}: ${body}`);
      breaker.fail();
      return null;
    }

    const data = (await res.json()) as RenderResult;
    if (!data?.html || data.html.length < 500) {
      console.warn('[browser] 返回的 HTML 太短，忽略');
      breaker.fail();
      return null;
    }

    breaker.succeed();
    return data;
  } catch (err) {
    console.warn(
      `[browser] 调用失败: ${err instanceof Error ? err.message : String(err)}`,
    );
    breaker.fail();
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export type MediaHit = {
  url: string;
  mime: string;
  bytes: number;
  kind: 'mp4' | 'm3u8' | 'image';
};
export type VideoProbe = {
  finalUrl: string;
  title: string;
  coverUrl: string | null;
  hits: MediaHit[];
  captchaBlocked?: boolean;
};

/**
 * 在浏览器里打开页面，从网络层抓媒体地址。
 *
 * 这是抖音这类"签名每次不同"的站点的主路径：让页面自己算签名，
 * 我们只旁观它请求了哪个 mp4 —— 比维护 a_bogus 稳定得多。
 */
export async function probeVideoWithBrowser(
  url: string,
  options: { cookie?: string; cookieDomain?: string; userAgent?: string } = {},
): Promise<VideoProbe | null> {
  const base = resolveBrowserUrl();
  if (!base) return null;
  if (breaker.isOpen()) return null;

  const timeout = Number(process.env.BROWSER_VIDEO_TIMEOUT_MS ?? 45_000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const res = await fetch(`${base.replace(/\/+$/, '')}/video`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        url,
        cookie: options.cookie,
        cookieDomain: options.cookieDomain,
        userAgent: options.userAgent,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const body = (await res.text().catch(() => '')).slice(0, 200);
      console.warn(`[browser] 探测视频失败 HTTP ${res.status}: ${body}`);
      breaker.fail();
      return null;
    }

    const data = (await res.json()) as VideoProbe;
    if (!data || !Array.isArray(data.hits)) {
      breaker.fail();
      return null;
    }

    breaker.succeed();
    return data;
  } catch (err) {
    console.warn(
      `[browser] 探测视频调用失败: ${err instanceof Error ? err.message : String(err)}`,
    );
    breaker.fail();
    return null;
  } finally {
    clearTimeout(timer);
  }
}
