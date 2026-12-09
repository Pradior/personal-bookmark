import { NextResponse, type NextRequest } from 'next/server';

const SESSION_COOKIE = 'pb_session';

/**
 * 登录前也要能拿到的静态资源：图标与 PWA 清单。
 * 漏掉的话，未登录时浏览器请求 favicon / manifest 会被 302 到登录页，
 * 控制台一片红，PWA 也装不上。
 */
const PUBLIC_ASSETS = [
  '/favicon.ico',
  '/favicon-16x16.png',
  '/favicon-32x32.png',
  '/apple-touch-icon.png',
  '/android-chrome-192x192.png',
  '/android-chrome-512x512.png',
  '/manifest.webmanifest',
  '/logo.png',
];

/**
 * 不需要登录 Cookie 的接口：由各自的凭证机制保护。
 *
 * - `capture/quick`：手机快捷指令带 PAT（header 或 ?token=），没有会话 Cookie
 * - `wecom/callback`：企业微信服务器带 msg_signature，它不可能有我们的 Cookie
 *
 * 这两个如果被 middleware 拦掉，表现是"配置全对但一直 401"，
 * 而且企业微信那边只会显示"服务器配置失败"，不给原因 —— 很难查。
 */
const PUBLIC_API = ['/api/v1/wecom/callback', '/api/v1/capture/quick'];

/** public/ 下的静态图一律放行：登录页的 logo 也在里面，拦掉就是裂图 */
const STATIC_IMAGE_RE = /^\/[\w.-]+\.(png|ico|svg|webp|jpe?g|gif)$/i;

function isPublicAsset(pathname: string): boolean {
  return PUBLIC_ASSETS.includes(pathname) || STATIC_IMAGE_RE.test(pathname);
}

/**
 * 只做「有没有 cookie」的粗筛，用于把未登录用户挡到登录页。
 * 真正的验签在服务端（RSC 与 route handler），所以这里被绕过也不影响安全。
 * 刻意不 import 任何 node 模块 —— middleware 跑在 Edge runtime。
 */
export function middleware(req: NextRequest): NextResponse {
  const { pathname } = req.nextUrl;

  if (
    pathname === '/login' ||
    // 公开分享的笔记与摘取：靠 URL 里的随机 token 授权，不需要登录
    pathname.startsWith('/s/') ||
    pathname.startsWith('/share/') ||
    pathname.startsWith('/api/v1/auth/login') ||
    pathname.startsWith('/api/v1/health') ||
    pathname.startsWith('/_next') ||
    pathname === '/icon.svg' ||
    PUBLIC_API.some((p) => pathname.startsWith(p)) ||
    isPublicAsset(pathname)
  ) {
    return NextResponse.next();
  }

  const hasSession = req.cookies.has(SESSION_COOKIE);
  if (hasSession) return NextResponse.next();

  /**
   * API 一律放行，交给各路由自己的 authenticate() 判断。
   *
   * 原来的写法在这里就直接 401 —— 但 API 有两种凭证：
   * 会话 Cookie（浏览器）和 Authorization: Bearer pb_...（扩展/脚本/快捷指令）。
   * middleware 跑在 Edge runtime，既没有数据库也验不了令牌，
   * 一律要求 Cookie 会让所有 PAT 请求在门口就被拦掉
   * （文档里的 curl 示例全是 Bearer，等于全都不能用）。
   *
   * 安全前提：**每个 API 路由都自己调用了 authenticate()**，
   * 有自检脚本枚举 app/api 下所有 route.ts 来保证这一点。
   */
  if (pathname.startsWith('/api/')) {
    return NextResponse.next();
  }

  const url = req.nextUrl.clone();
  url.pathname = '/login';
  url.search = pathname === '/' ? '' : `?next=${encodeURIComponent(pathname)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|icon.svg).*)'],
};
