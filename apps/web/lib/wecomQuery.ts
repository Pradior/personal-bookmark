/**
 * 从请求里取查询参数（**不经过 URL 解码的 `+`→空格 转换**）
 *
 * 为什么不能用 `req.nextUrl.searchParams`：
 * `+` 在 query 里按 application/x-www-form-urlencoded 会被解成空格。
 * 企业微信的 echostr 是 base64，里面完全可能出现 `+`；
 * 如果它没做百分号编码（`%2B`），我们拿到的就是"少了一个字符"的密文，
 * 签名必然对不上，返回 403 —— 而企业微信只会显示"回调地址请求不通过"。
 *
 * 这里从原始 URL 里手工切，再用 decodeURIComponent（它不会把 + 变空格）。
 */
export function readQueryRaw(req: Request, name: string): string | null {
  const url = req.url ?? '';
  const qIndex = url.indexOf('?');
  if (qIndex === -1) return null;

  const query = url.slice(qIndex + 1).split('#')[0] ?? '';
  for (const pair of query.split('&')) {
    const eq = pair.indexOf('=');
    if (eq === -1) continue;
    if (pair.slice(0, eq) === name) {
      const rawValue = pair.slice(eq + 1);
      try {
        return decodeURIComponent(rawValue);
      } catch {
        // 非法百分号编码：原样返回，让签名去判
        return rawValue;
      }
    }
  }
  return null;
}

/** 一次性取回调需要的四个参数 */
export function readCallbackParams(req: Request): {
  signature: string;
  timestamp: string;
  nonce: string;
  echostr: string;
} {
  return {
    signature: readQueryRaw(req, 'msg_signature') ?? '',
    timestamp: readQueryRaw(req, 'timestamp') ?? '',
    nonce: readQueryRaw(req, 'nonce') ?? '',
    echostr: readQueryRaw(req, 'echostr') ?? '',
  };
}
