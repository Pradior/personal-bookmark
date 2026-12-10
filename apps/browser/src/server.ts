/**
 * 无头浏览器服务（可选容器）
 *
 * 存在的理由：越来越多站点把正文改成前端渲染。服务端拿到的 HTML 只是
 * 空壳（微信部分文章 31KB / 0 张图 / 带 vite-legacy 标记，小红书整站如此），
 * 只有真正执行 JS 才会有内容。
 *
 * 这个服务只做一件事：给 URL，返回**渲染后的 HTML**。
 * 解析仍然由 worker 里现有的 adapter 负责 —— 渲染只补上"拿不到 HTML"
 * 这一环，不改变已有的解析与图片管线。
 *
 * 设计取舍：
 *   - 每次请求新建 context（用完就关）：避免 cookie/缓存串味
 *   - 单实例串行（并发 1）：N100 上并行渲染只会互相拖慢，而这里是后台任务
 *   - 失败一律返回 5xx + 原因：worker 据此退回"仅保存链接"，不让整条抓取卡死
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { chromium, type Browser } from 'playwright-core';

const PORT = Number(process.env.PORT ?? 3001);
const EXECUTABLE = process.env.CHROMIUM_PATH || undefined;
/** 单次渲染上限：站点慢的时候别把队列堵死 */
const TIMEOUT_MS = Number(process.env.RENDER_TIMEOUT_MS ?? 25_000);
/** 渲染完再等一会儿，让懒加载图片有机会发出请求 */
const SETTLE_MS = Number(process.env.RENDER_SETTLE_MS ?? 800);
const MAX_CONCURRENCY = Number(process.env.RENDER_CONCURRENCY ?? 1);

type RenderRequest = {
  url: string;
  /** 站点登录态，形如 "a=1; b=2" */
  cookie?: string;
  /** 凭据归属域名（例如 douyin.com），避免短链域名导致重定向后丢 Cookie */
  cookieDomain?: string;
  userAgent?: string;
  /** 等这个选择器出现再返回（可选） */
  waitFor?: string;
  /** 滚动到底，触发懒加载 */
  scroll?: boolean;
};

type VideoProbeRequest = {
  url: string;
  cookie?: string;
  cookieDomain?: string;
  userAgent?: string;
  /** 观察多久（毫秒）：太短抓不到分片列表，太长白等 */
  observeMs?: number;
};

/** 命中的媒体候选 */
type MediaHit = {
  url: string;
  mime: string;
  bytes: number;
  kind: 'mp4' | 'm3u8' | 'image';
};

let browser: Browser | null = null;
let active = 0;
const queue: Array<() => void> = [];

/**
 * 默认 UA。
 *
 * 必须覆盖：Playwright 默认 UA 里带 `HeadlessChrome/xxx`，部分站点直接给空壳；
 * 同时操作系统片段必须与当前容器真实平台一致（Linux 容器若伪装 Windows，
 * 会与 navigator.platform / Sec-CH-UA-Platform 矛盾）。
 */
function buildUa(version: string): string {
  const major = version.split('.')[0] ?? '120';
  const os =
    process.platform === 'win32'
      ? 'Windows NT 10.0; Win64; x64'
      : process.platform === 'darwin'
        ? 'Macintosh; Intel Mac OS X 10_15_7'
        : 'X11; Linux x86_64';
  return (
    `Mozilla/5.0 (${os}) AppleWebKit/537.36 ` +
    `(KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`
  );
}

/**
 * 推导 Cookie 归属域名：
 * v.douyin.com / iesdouyin.com 重定向到 www.douyin.com 时，
 * 若把 Cookie 绑死在 v.douyin.com，跳转后整套登录态会丢失。
 */
function resolveCookieDomain(targetUrl: string, explicitDomain?: string): string {
  const clean = explicitDomain?.trim().toLowerCase().replace(/^\.+/, '');
  if (clean) return `.${clean}`;
  const host = new URL(targetUrl).hostname.toLowerCase();
  if (host === 'douyin.com' || host.endsWith('.douyin.com') || host.endsWith('iesdouyin.com')) {
    return '.douyin.com';
  }
  if (host === 'xiaohongshu.com' || host.endsWith('.xiaohongshu.com') || host.endsWith('xhslink.com')) {
    return '.xiaohongshu.com';
  }
  if (host === 'bilibili.com' || host.endsWith('.bilibili.com') || host.endsWith('b23.tv')) {
    return '.bilibili.com';
  }
  return host;
}

/** 命中真实人机验证码资源（字节滑块验证码等） */
function isCaptchaAssetUrl(url: string): boolean {
  return /catpcha\.byteimg\.com|verifycenter\/captcha|\/captcha\/get/i.test(url);
}

/** 排除抖音/字节的验证码图、营业执照、表情、UI 静态资源 */
function isJunkImageUrl(url: string): boolean {
  return (
    /\/(icon|logo|avatar|emoji|sprite)\b/i.test(url) ||
    /fe-static|\/resource\//i.test(url) ||
    /catpcha\.byteimg\.com|captcha/i.test(url) ||
    /pc-weboff\.byteimg\.com|douyinstatic\.com|lf-douyin-pc-web/i.test(url)
  );
}

async function getBrowser(): Promise<Browser> {
  if (browser?.isConnected()) return browser;
  browser = await chromium.launch({
    executablePath: EXECUTABLE,
    // 去掉 --enable-automation：它会让 navigator.webdriver 为 true，
    // 而且会在部分浏览器里显示"正在受自动测试软件控制"的提示条
    ignoreDefaultArgs: ['--enable-automation'],
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--disable-blink-features=AutomationControlled',
    ],
  });
  return browser;
}

/** 简易信号量：同时只渲染 N 个 */
async function acquire(): Promise<void> {
  if (active < MAX_CONCURRENCY) {
    active += 1;
    return;
  }
  await new Promise<void>((resolve) => queue.push(resolve));
  active += 1;
}

function release(): void {
  active -= 1;
  const next = queue.shift();
  if (next) next();
}

/**
 * 抖音 URL 规整：把带 modal_id / aweme_id 的流页面（精选、发现、用户页）
 * 直接转到独立视频页 /video/<id>，确保页面会发出 /aweme/v1/web/aweme/detail/。
 */
function normalizeDouyinUrl(raw: string): string {
  try {
    const u = new URL(raw);
    const host = u.hostname.toLowerCase();
    if (!host.endsWith('douyin.com') && !host.endsWith('iesdouyin.com')) return raw;
    if (/^\/(?:video|note)\/\d{6,}/i.test(u.pathname)) return raw;
    const modalId = u.searchParams.get('modal_id') ?? u.searchParams.get('aweme_id');
    if (modalId && /^\d{6,}$/.test(modalId)) {
      return `https://www.douyin.com/video/${modalId}`;
    }
    return raw;
  } catch {
    return raw;
  }
}

function isDouyinUrl(raw: string): boolean {
  try {
    const host = new URL(raw).hostname.toLowerCase();
    return host === 'douyin.com' || host.endsWith('.douyin.com') || host.endsWith('iesdouyin.com');
  } catch {
    return false;
  }
}

/** 抖音前端用来测 H.265 硬解能力的 199KB 假视频，绝不能当正片 */
function isFakeProbeVideo(url: string): boolean {
  return (
    /douyinstatic\.com/i.test(url) ||
    /\/uuu_265\.mp4(\?|$)/i.test(url) ||
    /\/obj\/douyin-pc-web\//i.test(url)
  );
}

/** 从响应头取真实总字节数（206 分段请求要看 Content-Range 里的总数，而不是单段长度） */
function responseTotalBytes(headers: Record<string, string | undefined>): number {
  const range = headers['content-range'];
  if (range) {
    const m = /\/(\d+)\s*$/.exec(range);
    if (m?.[1]) {
      const total = Number(m[1]);
      if (Number.isFinite(total) && total > 0) return total;
    }
  }
  const len = Number(headers['content-length'] ?? 0);
  return Number.isFinite(len) ? len : 0;
}

type DouyinDetailBrief = {
  raw: string;
  desc: string;
  coverUrl: string | null;
  videoUrls: { url: string; bytes: number }[];
};

function parseDouyinDetailJson(raw: string): DouyinDetailBrief | null {
  try {
    const parsed = JSON.parse(raw) as {
      aweme_detail?: {
        aweme_id?: string;
        desc?: string;
        video?: {
          cover_original_scale?: { url_list?: string[] };
          origin_cover?: { url_list?: string[] };
          cover?: { url_list?: string[] };
          play_addr_h264?: { url_list?: string[]; data_size?: number };
          play_addr?: { url_list?: string[]; data_size?: number };
          bit_rate?: Array<{
            is_h265?: number | boolean;
            play_addr?: { url_list?: string[]; data_size?: number };
          }>;
        };
      };
    };
    const a = parsed?.aweme_detail;
    if (!a?.aweme_id) return null;

    const v = a.video;
    const coverUrl =
      v?.cover_original_scale?.url_list?.[0] ??
      v?.origin_cover?.url_list?.[0] ??
      v?.cover?.url_list?.[0] ??
      null;

    const videoUrls: { url: string; bytes: number }[] = [];
    const seen = new Set<string>();
    const pushList = (list?: string[], size?: number) => {
      for (const u of list ?? []) {
        if (!u || seen.has(u)) continue;
        seen.add(u);
        videoUrls.push({
          url: u.replace(/\/playwm\//g, '/play/'),
          bytes: typeof size === 'number' && Number.isFinite(size) ? size : 0,
        });
      }
    };

    pushList(v?.play_addr_h264?.url_list, v?.play_addr_h264?.data_size);
    const h264Gears = (v?.bit_rate ?? []).filter((b) => !b.is_h265);
    for (const g of h264Gears) pushList(g.play_addr?.url_list, g.play_addr?.data_size);
    pushList(v?.play_addr?.url_list, v?.play_addr?.data_size);

    return {
      raw,
      desc: (a.desc ?? '').trim(),
      coverUrl,
      videoUrls,
    };
  } catch {
    return null;
  }
}

/** 把拦截到的抖音 aweme_detail JSON 安全注入 HTML，让下游 adapter 保持纯函数 */
function injectDouyinDetail(html: string, rawJson: string): string {
  const safe = rawJson.replace(/<\/script/gi, '<\\/script');
  const tag = `<script id="PB_DOUYIN_DETAIL" type="application/json">${safe}</script>`;
  if (/<\/body>/i.test(html)) {
    return html.replace(/<\/body>/i, `${tag}</body>`);
  }
  return `${html}\n${tag}`;
}

/**
 * 打开页面并在网络层收集媒体请求。
 *
 * 为什么不逆向签名：抖音的 a_bogus 每次请求都不同，页面自己会算；
 * 我们只要在 Network 层旁观它发出的 aweme/detail JSON 和 .mp4 请求 ——
 * 这是"用页面当翻译"，比维护签名算法稳定得多。
 *
 * 返回按体积从大到小排序（大的通常是正片，不是预览片）。
 */
async function probeVideo(req: VideoProbeRequest): Promise<{
  finalUrl: string;
  title: string;
  coverUrl: string | null;
  hits: MediaHit[];
  captchaBlocked?: boolean;
}> {
  const targetUrl = normalizeDouyinUrl(req.url);
  const douyin = isDouyinUrl(targetUrl);
  const b = await getBrowser();
  const context = await b.newContext({
    userAgent: req.userAgent || buildUa(b.version()),
    viewport: { width: 1280, height: 900 },
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    extraHTTPHeaders: {
      'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
    },
  });

  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
    Object.defineProperty(navigator, 'languages', { get: () => ['zh-CN', 'zh'] });
    Object.defineProperty(navigator, 'plugins', { get: () => [1, 2, 3, 4, 5] });
    (window as unknown as { chrome?: unknown }).chrome = { runtime: {} };
  });

  const hits = new Map<string, MediaHit>();
  let douyinDetail: DouyinDetailBrief | null = null;
  let captchaHit = false;

  try {
    if (req.cookie) {
      const { protocol } = new URL(targetUrl);
      const domain = resolveCookieDomain(targetUrl, req.cookieDomain);
      const cookies = req.cookie
        .split(';')
        .map((part) => part.trim())
        .filter(Boolean)
        .map((pair) => {
          const idx = pair.indexOf('=');
          return {
            name: pair.slice(0, idx),
            value: pair.slice(idx + 1),
            domain,
            path: '/',
            secure: protocol === 'https:',
          };
        })
        .filter((c) => c.name);
      if (cookies.length > 0) await context.addCookies(cookies);
    }

    const page = await context.newPage();

    // 关键：在页面开始请求之前就挂上监听
    page.on('response', async (res) => {
      const url = res.url();
      const mime = (res.headers()['content-type'] ?? '').toLowerCase();

      if (isCaptchaAssetUrl(url)) {
        captchaHit = true;
        return;
      }

      if (douyin && !douyinDetail && url.includes('/aweme/v1/web/aweme/detail/') && res.status() === 200) {
        try {
          const txt = await res.text();
          const brief = parseDouyinDetailJson(txt);
          if (brief) douyinDetail = brief;
        } catch {
          // 响应体读失败就退回普通媒体监听
        }
      }

      if (isFakeProbeVideo(url)) return;

      const isM3u8 = /\.m3u8(\?|$)/i.test(url) || mime.includes('mpegurl');
      const isMp4 = /\.mp4(\?|$)/i.test(url) || mime.includes('video/mp4');

      /**
       * 图片：只收"像内容图"的，把图标/头像/统计像素/验证码图/营业执照排掉。
       */
      const isImage = mime.startsWith('image/') && !isJunkImageUrl(url);

      if (!isM3u8 && !isMp4 && !isImage) return;

      const bytes = responseTotalBytes(res.headers());
      const prev = hits.get(url);
      if (prev && prev.bytes >= bytes) return;

      hits.set(url, {
        url,
        mime: mime || (isM3u8 ? 'application/vnd.apple.mpegurl' : 'video/mp4'),
        bytes,
        kind: isM3u8 ? 'm3u8' : isImage ? 'image' : 'mp4',
      });
    });

    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: TIMEOUT_MS }).catch(() => {});

    // 短链跳转后如果落到带 modal_id 的流页，再转一次独立视频页
    if (douyin && !douyinDetail) {
      const redirected = normalizeDouyinUrl(page.url());
      if (redirected !== page.url()) {
        await page.goto(redirected, { waitUntil: 'domcontentloaded', timeout: TIMEOUT_MS }).catch(() => {});
      }
    }

    /**
     * 有些站点要"真的开播"才会请求正片：
     * 先静音自动播，不行就点播放控件，再不行点画面中央。
     * 都不生效也没关系，后面还会等 observeMs。
     */
    const tryClickPlay = async () => {
      await page
        .evaluate(() => {
          const v = document.querySelector('video');
          if (v) {
            v.muted = true;
            void v.play?.().catch(() => {});
          }
        })
        .catch(() => {});

      const selectors = [
        '.play-icon',
        '.xgplayer-play',
        '[class*="play-btn"]',
        '[class*="playIcon"]',
        'video',
      ];
      for (const sel of selectors) {
        const el = page.locator(sel).first();
        if ((await el.count()) > 0) {
          await el.click({ timeout: 1200 }).catch(() => {});
          break;
        }
      }
    };

    await tryClickPlay();

    const observeMs = req.observeMs ?? (douyin ? 10_000 : 7000);
    if (douyin) {
      // 抖音一旦拿到 aweme/detail 就直接返回，不必干等满 10 秒
      const deadline = Date.now() + observeMs;
      while (!douyinDetail && Date.now() < deadline) {
        await page.waitForTimeout(250);
      }
    } else {
      await page.waitForTimeout(observeMs);
    }

    const detail = douyinDetail as DouyinDetailBrief | null;
    const captchaBlocked = captchaHit && !detail;
    if (captchaBlocked) {
      return {
        finalUrl: page.url(),
        title: '',
        coverUrl: null,
        hits: [],
        captchaBlocked: true,
      };
    }

    const title = detail?.desc || (await page.title().catch(() => ''));
    const coverUrl =
      detail?.coverUrl ||
      (await page
        .evaluate(() => {
          const og = document.querySelector('meta[property="og:image"]')?.getAttribute('content');
          if (og) return og;
          const img = document.querySelector('img');
          return img?.getAttribute('src') ?? null;
        })
        .catch(() => null));

    /**
     * 图片过滤：content-length 太小的通常是角标/分隔线。
     * 没有 content-length 的保留（分块传输拿不到长度），
     * 由调用方下载时再从真实字节数筛。
     */
    const MIN_IMAGE_BYTES = 8 * 1024;
    const all = [...hits.values()].filter(
      (h) => h.kind !== 'image' || h.bytes === 0 || h.bytes >= MIN_IMAGE_BYTES,
    );

    // 抖音 detail 里的 H.264 直链是完整音视频合流文件，排在最前
    const detailVideos: MediaHit[] = (detail?.videoUrls ?? []).map((v) => ({
      url: v.url,
      mime: 'video/mp4',
      bytes: v.bytes,
      kind: 'mp4',
    }));
    const seenVideo = new Set(detailVideos.map((v) => v.url));

    // 视频优先在前，图片按体积从大到小
    const videos = [
      ...detailVideos,
      ...all
        .filter((h) => h.kind !== 'image' && !seenVideo.has(h.url))
        .sort((a, b2) => b2.bytes - a.bytes),
    ];
    const images = all.filter((h) => h.kind === 'image').sort((a, b2) => b2.bytes - a.bytes);

    return { finalUrl: page.url(), title, coverUrl, hits: [...videos, ...images] };
  } finally {
    await context.close().catch(() => {});
  }
}

async function render(req: RenderRequest): Promise<{
  html: string;
  finalUrl: string;
  title: string;
  /** 诊断用：渲染后页面里的可见文字长度、是否出现某个正文容器 */
  textLength: number;
  hasJsContent: boolean;
  /** 诊断用：抖音页面是否成功截获 aweme/detail JSON */
  hasDouyinDetail?: boolean;
  /** 页面触发了人机验证码（且未拿到正文数据） */
  captchaBlocked?: boolean;
}> {
  const targetUrl = normalizeDouyinUrl(req.url);
  const douyin = isDouyinUrl(targetUrl);
  const b = await getBrowser();
  const context = await b.newContext({
    userAgent: req.userAgent || buildUa(b.version()),
    viewport: { width: 1280, height: 900 },
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    extraHTTPHeaders: {
      'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
    },
  });

  // 抹掉最明显的自动化痕迹
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
    Object.defineProperty(navigator, 'languages', { get: () => ['zh-CN', 'zh'] });
    Object.defineProperty(navigator, 'plugins', {
      get: () => [1, 2, 3, 4, 5],
    });
    // 有些检测只看 window.chrome 是否存在
    (window as unknown as { chrome?: unknown }).chrome = { runtime: {} };
  });

  try {
    if (req.cookie) {
      // 把 "a=1; b=2" 拆成 playwright 要的 cookie 数组；根域名覆盖短链重定向
      const { protocol } = new URL(targetUrl);
      const domain = resolveCookieDomain(targetUrl, req.cookieDomain);
      const cookies = req.cookie
        .split(';')
        .map((part) => part.trim())
        .filter(Boolean)
        .map((pair) => {
          const idx = pair.indexOf('=');
          return {
            name: pair.slice(0, idx),
            value: pair.slice(idx + 1),
            domain,
            path: '/',
            secure: protocol === 'https:',
          };
        })
        .filter((c) => c.name);
      if (cookies.length > 0) await context.addCookies(cookies);
    }

    const page = await context.newPage();
    page.setDefaultTimeout(TIMEOUT_MS);

    // 抖音 SPA 不会把视频数据写进 DOM，而是在前端调 /aweme/v1/web/aweme/detail/。
    // 提前挂上监听，旁观页面自己签完名拿回来的完整 JSON；同时监听人机验证。
    let douyinDetailRaw: string | null = null;
    let captchaHit = false;
    page.on('response', async (res) => {
      const rurl = res.url();
      if (isCaptchaAssetUrl(rurl)) {
        captchaHit = true;
      }
      if (!douyin || douyinDetailRaw) return;
      if (!rurl.includes('/aweme/v1/web/aweme/detail/') || res.status() !== 200) return;
      try {
        const txt = await res.text();
        if (parseDouyinDetailJson(txt)) {
          douyinDetailRaw = txt;
        }
      } catch {
        // 忽略读取异常
      }
    });

    const response = await page.goto(targetUrl, {
      waitUntil: 'domcontentloaded',
      timeout: TIMEOUT_MS,
    });

    if (douyin) {
      // 短链（v.douyin.com）跳转后若落在带 modal_id 的信息流页，转到独立视频页以触发 detail 接口
      const afterGoto = normalizeDouyinUrl(page.url());
      if (!douyinDetailRaw && afterGoto !== page.url()) {
        await page.goto(afterGoto, { waitUntil: 'domcontentloaded', timeout: TIMEOUT_MS }).catch(() => {});
      }

      // 等 aweme/detail 返回（拿到或明确触发验证码就提前结束，不白等）
      const deadline = Date.now() + 12_000;
      while (!douyinDetailRaw && Date.now() < deadline) {
        if (captchaHit && Date.now() > deadline - 8_000) break;
        await page.waitForTimeout(250);
      }
    } else {
      // networkidle 在这类站点上经常永远不空闲（有轮询），所以给个上限
      await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});

      if (req.waitFor) {
        await page.waitForSelector(req.waitFor, { timeout: 8000 }).catch(() => {});
      }

      if (req.scroll !== false) {
        // 分几步滚到底，逼出懒加载图片
        await page
          .evaluate(async () => {
            const step = Math.max(400, window.innerHeight * 0.8);
            for (let y = 0; y < document.body.scrollHeight; y += step) {
              window.scrollTo(0, y);
              await new Promise((r) => setTimeout(r, 120));
            }
            window.scrollTo(0, 0);
          })
          .catch(() => {});
      }

      await page.waitForTimeout(SETTLE_MS);
    }

    let html = await page.content();
    if (douyinDetailRaw) {
      html = injectDouyinDetail(html, douyinDetailRaw);
    }
    const finalUrl = page.url();
    const title = await page.title().catch(() => '');

    // 诊断信息：能直接看出渲染后到底有没有正文，省得再猜
    const diag = await page
      .evaluate(() => ({
        textLength: (document.body?.innerText ?? '').length,
        hasJsContent: Boolean(document.querySelector('#js_content')),
      }))
      .catch(() => ({ textLength: 0, hasJsContent: false }));

    if (!response) {
      // 拿不到 response 一般是导航被中断，但 DOM 已经可用
      console.warn(`[browser] 无响应对象，但仍取到 DOM：${req.url}`);
    }

    const captchaBlocked = captchaHit && !douyinDetailRaw;
    return {
      html,
      finalUrl,
      title,
      ...diag,
      ...(douyin ? { hasDouyinDetail: Boolean(douyinDetailRaw) } : {}),
      ...(captchaBlocked ? { captchaBlocked: true } : {}),
    };
  } finally {
    await context.close().catch(() => {});
  }
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 1024 * 1024) throw new Error('请求体过大');
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const server = createServer(async (req, res) => {
  const url = req.url ?? '/';

  if (req.method === 'GET' && url === '/health') {
    json(res, 200, { ok: true, browser: browser?.isConnected() ? 'ready' : 'idle', active });
    return;
  }

  if (req.method === 'POST' && url === '/video') {
    let body: VideoProbeRequest;
    try {
      body = JSON.parse(await readBody(req)) as VideoProbeRequest;
    } catch (err) {
      json(res, 400, { error: `请求体不是合法 JSON：${(err as Error).message}` });
      return;
    }
    if (!body.url || !/^https?:\/\//i.test(body.url)) {
      json(res, 400, { error: 'url 必须是 http(s)' });
      return;
    }

    await acquire();
    try {
      const started = Date.now();
      const result = await probeVideo(body);
      console.log(
        `[browser] 探测视频 ${Math.round((Date.now() - started) / 100) / 10}s ` +
          (result.captchaBlocked ? '触发人机验证（已中止）' : '') +
          `命中 ${result.hits.length} 个媒体地址（图 ${result.hits.filter((h) => h.kind === 'image').length}）：` +
          result.hits.slice(0, 4).map((h) => `${h.kind}/${Math.round(h.bytes / 1024)}KB`).join(' '),
      );
      json(res, 200, result);
    } catch (err) {
      console.error('[browser] 探测视频失败', err);
      json(res, 500, { error: (err as Error).message });
    } finally {
      release();
    }
    return;
  }

  if (req.method !== 'POST' || url !== '/render') {
    json(res, 404, { error: 'not found' });
    return;
  }

  let body: RenderRequest;
  try {
    body = JSON.parse(await readBody(req)) as RenderRequest;
  } catch (err) {
    json(res, 400, { error: `请求体不是合法 JSON：${(err as Error).message}` });
    return;
  }

  if (!body.url || !/^https?:\/\//i.test(body.url)) {
    json(res, 400, { error: 'url 必须是 http(s)' });
    return;
  }

  await acquire();
  try {
    const started = Date.now();
    const result = await render(body);
    console.log(
      `[browser] 渲染完成 ${Math.round((Date.now() - started) / 100) / 10}s ` +
        `${result.html.length}B 文字${result.textLength} ` +
        `js_content=${result.hasJsContent ? '有' : '无'} ` +
        (result.hasDouyinDetail !== undefined
          ? `douyin_detail=${result.hasDouyinDetail ? '有' : '无'} `
          : '') +
        (result.captchaBlocked ? 'captcha=是 ' : '') +
        `title=${JSON.stringify(result.title.slice(0, 30))} ${body.url.slice(0, 70)}`,
    );
    json(res, 200, result);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`[browser] 渲染失败 ${body.url.slice(0, 80)}: ${message}`);
    json(res, 502, { error: message });
  } finally {
    release();
  }
});

server.listen(PORT, () => {
  console.log(`[browser] 监听 :${PORT}，并发 ${MAX_CONCURRENCY}，超时 ${TIMEOUT_MS}ms`);
});

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    console.log(`[browser] 收到 ${signal}，关闭中…`);
    void browser?.close().finally(() => process.exit(0));
  });
}
