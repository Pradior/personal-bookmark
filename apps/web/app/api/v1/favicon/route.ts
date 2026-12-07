import { NextResponse, type NextRequest } from 'next/server';
import { authenticate } from '@/lib/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type CacheEntry =
  | { hit: true; buf: Buffer; mime: string; expiresAt: number }
  | { hit: false; expiresAt: number };

const CACHE = new Map<string, CacheEntry>();
const MAX_CACHE = 250;
const HIT_TTL_MS = 24 * 60 * 60_000;
const MISS_TTL_MS = 60 * 60_000;
const MAX_ICON_BYTES = 512 * 1024;
const TIMEOUT_MS = 5500;
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const HOST_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

function isSafePublicHost(host: string): boolean {
  if (!host || host.length > 253 || !HOST_RE.test(host)) return false;
  if (/^\d+(?:\.\d+)+$/.test(host)) return false;
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.localhost') ||
    host.endsWith('.internal') ||
    host.endsWith('.lan') ||
    host.endsWith('.home')
  ) {
    return false;
  }
  return true;
}

function setCache(host: string, entry: CacheEntry) {
  if (CACHE.size >= MAX_CACHE) {
    const firstKey = CACHE.keys().next().value;
    if (firstKey) CACHE.delete(firstKey);
  }
  CACHE.set(host, entry);
}

function sniffIconMime(buf: Buffer, headerMime: string): string | null {
  const clean = headerMime.split(';')[0]?.trim().toLowerCase() ?? '';
  if (buf.length < 16 || buf.length > MAX_ICON_BYTES) return null;

  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  // ICO / CUR
  if (buf[0] === 0x00 && buf[1] === 0x00 && (buf[2] === 0x01 || buf[2] === 0x02) && buf[3] === 0x00) {
    return 'image/x-icon';
  }
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  // GIF
  if (buf.subarray(0, 4).toString('ascii') === 'GIF8') return 'image/gif';
  // WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  // SVG
  const head = buf.subarray(0, 256).toString('utf8').trimStart();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) {
    return 'image/svg+xml';
  }

  if (clean.startsWith('image/')) return clean;
  return null;
}

async function fetchIcon(url: string): Promise<{ buf: Buffer; mime: string } | null> {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (!isSafePublicHost(parsed.hostname.toLowerCase())) return null;

    const res = await fetch(url, {
      headers: { 'user-agent': UA, accept: 'image/*,*/*;q=0.8' },
      redirect: 'follow',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const declared = Number(res.headers.get('content-length') ?? 0);
    if (declared > MAX_ICON_BYTES) return null;

    const buf = Buffer.from(await res.arrayBuffer());
    const mime = sniffIconMime(buf, res.headers.get('content-type') ?? '');
    if (!mime) return null;
    return { buf, mime };
  } catch {
    return null;
  }
}

async function discoverIconFromHtml(host: string): Promise<string[]> {
  try {
    const res = await fetch(`https://${host}/`, {
      headers: { 'user-agent': UA, accept: 'text/html' },
      redirect: 'follow',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return [];
    const html = (await res.text()).slice(0, 48_000);
    const base = res.url || `https://${host}/`;

    const links: Array<{ href: string; priority: number }> = [];
    const tagRe = /<link\b[^>]*>/gi;
    let m: RegExpExecArray | null;
    while ((m = tagRe.exec(html))) {
      const tag = m[0];
      const rel = /\brel=["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase() ?? '';
      if (!rel.includes('icon')) continue;
      const href = /\bhref=["']([^"']+)["']/i.exec(tag)?.[1]?.trim();
      if (!href || href.startsWith('data:')) continue;
      try {
        const resolved = new URL(href, base).toString();
        const priority = rel.includes('apple-touch-icon') ? 1 : rel.includes('shortcut') ? 3 : 2;
        links.push({ href: resolved, priority });
      } catch {
        // 忽略非法 href
      }
    }
    return links.sort((a, b) => a.priority - b.priority).map((l) => l.href);
  } catch {
    return [];
  }
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const auth = await authenticate();
  if (!auth) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const host = (req.nextUrl.searchParams.get('host') ?? '').trim().toLowerCase();
  if (!isSafePublicHost(host)) {
    return new NextResponse(null, { status: 400 });
  }

  const now = Date.now();
  const cached = CACHE.get(host);
  if (cached && cached.expiresAt > now) {
    if (!cached.hit) return new NextResponse(null, { status: 404 });
    return new NextResponse(new Uint8Array(cached.buf), {
      status: 200,
      headers: {
        'content-type': cached.mime,
        'cache-control': 'private, max-age=86400',
        'x-content-type-options': 'nosniff',
      },
    });
  }

  // 1) 先直接试 /favicon.ico（最快最稳，大多数站点 200ms 内返回）；
  //    失败再解析首页 HTML 的 <link rel="icon" / "apple-touch-icon">
  const direct = await fetchIcon(`https://${host}/favicon.ico`);
  if (direct) {
    setCache(host, { hit: true, buf: direct.buf, mime: direct.mime, expiresAt: now + HIT_TTL_MS });
    return new NextResponse(new Uint8Array(direct.buf), {
      status: 200,
      headers: {
        'content-type': direct.mime,
        'cache-control': 'private, max-age=86400',
        'x-content-type-options': 'nosniff',
      },
    });
  }

  const discovered = (await discoverIconFromHtml(host)).slice(0, 3);
  for (const candidate of discovered) {
    const icon = await fetchIcon(candidate);
    if (icon) {
      setCache(host, { hit: true, buf: icon.buf, mime: icon.mime, expiresAt: now + HIT_TTL_MS });
      return new NextResponse(new Uint8Array(icon.buf), {
        status: 200,
        headers: {
          'content-type': icon.mime,
          'cache-control': 'private, max-age=86400',
          'x-content-type-options': 'nosniff',
        },
      });
    }
  }

  setCache(host, { hit: false, expiresAt: now + MISS_TTL_MS });
  return new NextResponse(null, {
    status: 404,
    headers: { 'cache-control': 'private, max-age=3600' },
  });
}
