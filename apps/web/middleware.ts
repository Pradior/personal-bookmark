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

  if (pathname.startsWith('/api/')) {
    return NextResponse.json(
      { error: { code: 'UNAUTHORIZED', message: '未登录' } },
      { status: 401 },
    );
  }

  const url = req.nextUrl.clone();
  url.pathname = '/login';
  url.search = pathname === '/' ? '' : `?next=${encodeURIComponent(pathname)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|icon.svg).*)'],
};
