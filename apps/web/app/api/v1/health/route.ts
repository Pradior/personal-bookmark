import { NextResponse } from 'next/server';
import { ping } from '@pb/db';
import { APP_VERSION, env } from '@/lib/env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 无认证的健康检查：给容器 healthcheck 与首启排障用 */
/**
 * 无头浏览器是否可用。
 *
 * 这里由 web 自己探一次 pb-browser，不查 worker 的内部状态 ——
 * 两个容器之间没有共享内存，而"容器起没起"是部署期问题，探一下最直接。
 *
 * 并行探测 + 800ms 超时：这个接口同时被 docker healthcheck 使用
 * （timeout 5s），串行探两个候选最坏要 1.8s，太接近上限了。
 */
async function probeBrowser(): Promise<{ enabled: boolean; url: string | null }> {
  const explicit = process.env.BROWSER_URL?.trim();
  const candidates = [
    explicit,
    'http://pb-browser:3001',
    'http://127.0.0.1:3001',
  ].filter((v): v is string => Boolean(v));

  const results = await Promise.all(
    candidates.map(async (base) => {
      try {
        const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(800) });
        return res.ok ? base : null;
      } catch {
        return null;
      }
    }),
  );

  const hit = results.find((v): v is string => Boolean(v));
  return { enabled: Boolean(hit), url: hit ?? explicit ?? null };
}

export async function GET(): Promise<NextResponse> {
  const db = await ping();
  const browser = await probeBrowser();
  return NextResponse.json(
    {
      ok: db,
      db,
      app: env.appName,
      version: APP_VERSION,
      /**
       * browser.enabled=false 时，小红书/抖音这类纯前端站点
       * 只能拿到空壳 —— 排障第一眼看这里。
       */
      browser,
    },
    { status: db ? 200 : 503 },
  );
}
