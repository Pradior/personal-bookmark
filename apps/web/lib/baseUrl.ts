import { headers } from 'next/headers';
import { env } from './env';

/**
 * 推断用户实际访问的地址
 *
 * 为什么需要：`PUBLIC_BASE_URL` 默认是 `http://localhost:3000`，
 * 但用户可能用 `https://xxx.top:18889` 或 Tailscale 的 `100.x` 访问。
 * 设置页把这个默认值直接显示出来，会让人以为配置错了
 * （截图里就出现过「对外地址 http://localhost:3000」）。
 *
 * 优先级：
 *   1. 显式配置的 PUBLIC_BASE_URL（只要不是默认值就当用户配了）
 *   2. 反向代理头 x-forwarded-host / x-forwarded-proto
 *   3. Host 头
 *   4. 兜底 localhost
 */
export type BaseUrlInfo = {
  baseUrl: string;
  /** true = 来自 PUBLIC_BASE_URL，false = 从请求头推断 */
  configured: boolean;
};

const DEFAULT_BASE_URL = 'http://localhost:3000';

export async function resolveBaseUrl(): Promise<BaseUrlInfo> {
  if (env.publicBaseUrl && env.publicBaseUrl !== DEFAULT_BASE_URL) {
    return { baseUrl: env.publicBaseUrl.replace(/\/+$/, ''), configured: true };
  }

  try {
    const h = await headers();
    const host = h.get('x-forwarded-host') ?? h.get('host');
    if (!host) return { baseUrl: DEFAULT_BASE_URL, configured: false };

    const proto =
      h.get('x-forwarded-proto') ??
      (host.startsWith('localhost') || host.startsWith('127.0.0.1') ? 'http' : 'https');

    return { baseUrl: `${proto}://${host}`, configured: false };
  } catch {
    // headers() 只能在请求上下文里调用；构建期或脚本里会抛
    return { baseUrl: DEFAULT_BASE_URL, configured: false };
  }
}
